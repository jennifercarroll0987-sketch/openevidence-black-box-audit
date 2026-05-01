import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import {
  buildCitationUrlHashInput,
  hashText,
  normalizeArtifactText,
  normalizeCitationList,
  normalizeResponseText,
} from "./lib/openevidence_text_normalization.mjs";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  dryRun: argSet.has("--dry-run"),
  browserUrl: "http://127.0.0.1:9222",
  timeoutMs: 120000,
  pollIntervalMs: 1000,
  stablePollTarget: 2,
  outputRoot: path.join(repoRoot, "artifacts", "openevidence", "staging"),
  progressLogPath: null,
  summaryPath: null,
  queryIdFilePath: null,
  queryIds: [],
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--browser-url" && rawArgs[index + 1]) {
    options.browserUrl = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--timeout-ms" && rawArgs[index + 1]) {
    options.timeoutMs = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--poll-interval-ms" && rawArgs[index + 1]) {
    options.pollIntervalMs = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--stable-polls" && rawArgs[index + 1]) {
    options.stablePollTarget = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--output-root" && rawArgs[index + 1]) {
    options.outputRoot = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--progress-log" && rawArgs[index + 1]) {
    options.progressLogPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--summary-path" && rawArgs[index + 1]) {
    options.summaryPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--query-id-file" && rawArgs[index + 1]) {
    options.queryIdFilePath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--query-id" && rawArgs[index + 1]) {
    options.queryIds.push(String(rawArgs[index + 1]).trim());
    index += 1;
  }
}

/**
 * Normalizes CLI, raw-artifact, and DOM text for reliable comparisons.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Waits between browser polling attempts while a saved conversation stabilizes.
 */
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetches JSON from Chrome DevTools HTTP endpoints and rejects non-2xx responses.
 */
async function fetchJson(url, init = {}) {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }
  return response.json();
}

class CdpClient {
  /**
   * Stores WebSocket state used to send Chrome DevTools Protocol commands.
   */
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 0;
    this.pending = new Map();
  }

  /**
   * Opens the Chrome DevTools Protocol WebSocket and wires response dispatching.
   */
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      /**
       * Resolves the connection handshake once Chrome accepts the WebSocket.
       */
      const handleOpen = () => {
        cleanup();
        resolve();
      };
      /**
       * Converts a WebSocket open error into a clear recollection failure.
       */
      const handleError = (event) => {
        cleanup();
        reject(new Error(`CDP websocket failed to open: ${event?.message ?? "unknown error"}`));
      };
      /**
       * Removes one-shot connection listeners after success or failure.
       */
      const cleanup = () => {
        this.ws.removeEventListener("open", handleOpen);
        this.ws.removeEventListener("error", handleError);
      };
      this.ws.addEventListener("open", handleOpen);
      this.ws.addEventListener("error", handleError);
    });

    this.ws.addEventListener("message", (event) => {
      const payload = JSON.parse(String(event.data));
      if (!("id" in payload)) {
        return;
      }
      const pending = this.pending.get(payload.id);
      if (!pending) {
        return;
      }
      this.pending.delete(payload.id);
      if (payload.error) {
        pending.reject(new Error(payload.error.message || "CDP command failed."));
      } else {
        pending.resolve(payload.result ?? {});
      }
    });

    this.ws.addEventListener("close", () => {
      for (const pending of this.pending.values()) {
        pending.reject(new Error("CDP websocket closed before command completed."));
      }
      this.pending.clear();
    });
  }

  /**
   * Sends one CDP command and resolves with the matching command response.
   */
  async send(method, params = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error(`CDP websocket is not open for \`${method}\`.`);
    }
    const id = ++this.nextId;
    const payload = { id, method, params };
    const responsePromise = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.ws.send(JSON.stringify(payload));
    return responsePromise;
  }

  /**
   * Evaluates JavaScript in the OpenEvidence page and returns JSON-safe values.
   */
  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`Runtime.evaluate failed: ${result.exceptionDetails.text || "unknown error"}`);
    }
    return result.result?.value;
  }

  /**
   * Serializes and runs a local helper function inside the browser page context.
   */
  async call(fn, ...args) {
    const serializedArgs = args.map((arg) => JSON.stringify(arg)).join(", ");
    const expression = `(${fn.toString()})(${serializedArgs})`;
    return this.evaluate(expression);
  }

  /**
   * Closes the CDP WebSocket after recollecting saved conversations.
   */
  async close() {
    if (!this.ws) {
      return;
    }
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
    this.ws = null;
  }
}

/**
 * Dismisses transient modal or overlay UI that can obscure saved-chat content.
 */
function dismissTransientUi() {
  const dismissButtons = [...document.querySelectorAll('button[aria-label="Dismiss"], button[aria-label="close"]')];
  for (const button of dismissButtons) {
    try {
      button.click();
    } catch {
      // Ignore overlays that disappear between evaluation and click.
    }
  }
  return {
    dismissedCount: dismissButtons.length,
  };
}

/**
 * Expands the references area so saved-chat citation links are visible to the DOM.
 */
function ensureReferencesExpanded() {
  const button = [...document.querySelectorAll("button")].find((element) => {
    const label = (element.getAttribute("aria-label") || element.innerText || "").trim().toLowerCase();
    return label === "references";
  });
  if (!button) {
    return {
      present: false,
      expanded: false,
    };
  }
  const expanded = button.getAttribute("aria-expanded") === "true" || button.classList.contains("Mui-expanded");
  if (!expanded) {
    button.click();
  }
  return {
    present: true,
    expanded: true,
  };
}

/**
 * Extracts question text, response text, citations, and images from a saved chat.
 */
function extractSavedConversationState() {
  const article = document.querySelector("article");
  const textbox =
    document.querySelector('textarea[aria-label="Ask a question"]') ||
    document.querySelector('textarea[aria-label="Ask a medical question"]') ||
    document.querySelector("textarea") ||
    document.querySelector('[role="textbox"]');
  const copyButton =
    document.querySelector('button[aria-label="Copy Text"]') ||
    [...document.querySelectorAll("button")].find((button) => /copy text/i.test(button.innerText || ""));
  const canonicalConversationUrl = /^https:\/\/www\.openevidence\.com\/ask\/[0-9a-f-]+$/i.test(location.href);
  const articleText = (article?.innerText || "").trim();
  const normalizedArticleText = articleText.replace(/^Finished thinking\s*/i, "").trim();
  const referencesMarker = "\nReferences\n";
  const markerIndex = normalizedArticleText.indexOf(referencesMarker);
  const responseText = (markerIndex >= 0
    ? normalizedArticleText.slice(0, markerIndex)
    : normalizedArticleText).trim();

  const citations = [];
  const seenUrls = new Set();
  if (article) {
    for (const link of article.querySelectorAll("a[href]")) {
      const url = String(link.href || "").trim();
      const title = String(link.innerText || "").trim();
      if (!url || seenUrls.has(url)) {
        continue;
      }
      seenUrls.add(url);
      citations.push({
        url,
        label: title || null,
      });
    }
  }

  const images = [];
  if (article) {
    const seenImageSrcs = new Set();
    for (const image of article.querySelectorAll("img")) {
      const src = String(image.currentSrc || image.src || "").trim();
      const alt = String(image.alt || "").trim();
      const lowerSrc = src.toLowerCase();
      if (!src || seenImageSrcs.has(src)) {
        continue;
      }
      if (lowerSrc.includes("google.com/s2/favicons")) {
        continue;
      }
      if (/logo/i.test(alt)) {
        continue;
      }
      if (
        lowerSrc.includes("openevidence-static-files-prod/society-logos") ||
        lowerSrc.includes("featured-logos") ||
        lowerSrc.includes("investor-logos")
      ) {
        continue;
      }

      const contextElement = image.closest(".MuiCard-root") || image.parentElement;
      const contextText = String(contextElement?.innerText || "").trim();
      const width = Number(image.naturalWidth || image.width || 0);
      const height = Number(image.naturalHeight || image.height || 0);
      const area = width * height;
      const nonEmptyLines = contextText.split("\n").map((line) => line.trim()).filter(Boolean);
      const firstLine = nonEmptyLines[0] || "";
      const secondLine = nonEmptyLines[1] || "";
      const isFigureOrTable = /^(figure|table)\s+\d+/i.test(firstLine);
      if (!isFigureOrTable && area < 50000) {
        continue;
      }

      seenImageSrcs.add(src);
      images.push({
        order: images.length + 1,
        kind: /^table/i.test(firstLine) ? "table" : "figure",
        src,
        alt: alt || null,
        caption: firstLine && secondLine ? `${firstLine} ${secondLine}` : firstLine || secondLine || null,
        context_text: contextText || null,
        width,
        height,
        area,
      });
    }
  }

  return {
    page_url: location.href,
    canonical_conversation_url: canonicalConversationUrl,
    copy_text_ready: Boolean(copyButton),
    article_present: Boolean(article),
    question_text: String(textbox?.value || textbox?.innerText || textbox?.textContent || "").trim(),
    response_text: responseText,
    article_text: articleText,
    body_text: String(document.body?.innerText || "").trim(),
    citations,
    images,
  };
}

/**
 * Creates a Chrome page target pointed at a saved OpenEvidence conversation URL.
 */
async function createPageTarget(browserUrl, pageUrl) {
  const newUrl = `${browserUrl.replace(/\/$/, "")}/json/new?${encodeURIComponent(pageUrl)}`;
  return fetchJson(newUrl, { method: "PUT" });
}

/**
 * Closes a Chrome page target after saved-chat extraction completes.
 */
async function closePageTarget(browserUrl, targetId) {
  if (!targetId) {
    return;
  }
  try {
    await fetch(`${browserUrl.replace(/\/$/, "")}/json/close/${targetId}`);
  } catch {
    // Ignore close failures; they do not compromise collected data.
  }
}

/**
 * Polls a browser predicate until it reports readiness or times out.
 */
async function waitFor(client, description, predicate, { timeoutMs, pollIntervalMs }) {
  const startedAt = Date.now();
  let lastState = null;

  while (Date.now() - startedAt < timeoutMs) {
    lastState = await predicate();
    if (lastState?.ready) {
      return lastState;
    }
    await delay(pollIntervalMs);
  }

  throw new Error(`Timed out waiting for ${description}. Last state: ${JSON.stringify(lastState, null, 2)}`);
}

/**
 * Waits until a saved OpenEvidence conversation matches the expected query and is stable.
 */
async function waitForSavedConversation(client, record) {
  const startedAt = Date.now();
  let stableCount = 0;
  let lastSignature = null;
  let lastState = null;

  while (Date.now() - startedAt < options.timeoutMs) {
    await client.call(dismissTransientUi);
    await client.call(ensureReferencesExpanded);
    const state = await client.call(extractSavedConversationState);
    lastState = state;

    const normalizedQuestion = normalizeArtifactText(state.question_text, { preserveLineBreaks: true });
    const normalizedResponse = normalizeResponseText(state.response_text ?? "");
    const normalizedCitations = normalizeCitationList(state.citations);
    const imageSignature = JSON.stringify(
      (Array.isArray(state.images) ? state.images : []).map((image) => ({
        src: image.src ?? null,
        width: image.width ?? null,
        height: image.height ?? null,
        context_text: image.context_text ?? null,
      })),
    );

    const ready =
      Boolean(state.canonical_conversation_url) &&
      state.page_url === record.pageUrl &&
      Boolean(state.copy_text_ready) &&
      Boolean(state.article_present) &&
      normalizedQuestion === record.questionText &&
      Boolean(normalizedResponse) &&
      normalizedCitations.length > 0;

    if (ready) {
      const signature = [
        hashText(normalizedResponse),
        hashText(buildCitationUrlHashInput(normalizedCitations)),
        hashText(imageSignature),
      ].join(":");

      if (signature === lastSignature) {
        stableCount += 1;
      } else {
        stableCount = 1;
        lastSignature = signature;
      }

      if (stableCount >= options.stablePollTarget) {
        return {
          stableCount,
          state: {
            ...state,
            question_text: normalizedQuestion,
            response_text: normalizedResponse,
            citations: normalizedCitations,
          },
        };
      }
    } else {
      stableCount = 0;
      lastSignature = null;
    }

    await delay(options.pollIntervalMs);
  }

  throw new Error(
    `Timed out waiting for saved conversation ${record.queryId}. Last state: ${JSON.stringify(lastState, null, 2)}`,
  );
}

/**
 * Captures a full-page screenshot as visual evidence for the saved response.
 */
async function captureFullPageScreenshot(client, outputPath) {
  const metrics = await client.send("Page.getLayoutMetrics");
  const contentSize = metrics.contentSize || {
    width: 1440,
    height: 2200,
  };
  const screenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: {
      x: 0,
      y: 0,
      width: Math.ceil(contentSize.width),
      height: Math.ceil(contentSize.height),
      scale: 1,
    },
  });
  await fs.writeFile(outputPath, Buffer.from(screenshot.data, "base64"));
}

/**
 * Runs a local helper script that returns JSON and parses its output.
 */
async function runJsonScript(scriptName, args) {
  const scriptPath = path.join(repoRoot, "scripts", scriptName);
  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    [scriptPath, ...args],
    {
      cwd: repoRoot,
      windowsHide: true,
      timeout: 240000,
      maxBuffer: 1024 * 1024 * 8,
    },
  );
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error(`\`${scriptName}\` did not return JSON.\n${stderr}`);
  }
  return JSON.parse(trimmed);
}

/**
 * Creates a parent directory before writing optional progress or summary files.
 */
async function ensureParentDir(filePath) {
  if (!filePath) {
    return;
  }
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

/**
 * Appends one JSONL progress event for saved-chat recollection monitoring.
 */
async function appendProgressEvent(filePath, event) {
  if (!filePath) {
    return;
  }
  await ensureParentDir(filePath);
  await fs.appendFile(filePath, `${JSON.stringify(event)}\n`, "utf8");
}

/**
 * Writes a latest-status JSON summary for recollection restart/monitoring.
 */
async function writeSummaryFile(filePath, summary) {
  if (!filePath) {
    return;
  }
  await ensureParentDir(filePath);
  await fs.writeFile(filePath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
}

/**
 * Loads target Query_ID values from CLI arguments and/or a text file.
 */
async function loadQueryIds() {
  const queryIds = [...options.queryIds];
  if (options.queryIdFilePath) {
    const fileText = await fs.readFile(options.queryIdFilePath, "utf8");
    for (const line of fileText.split(/\r?\n/u)) {
      const value = normalizeString(line);
      if (value) {
        queryIds.push(value);
      }
    }
  }
  return [...new Set(queryIds)];
}

/**
 * Loads original raw artifacts to recover saved conversation URLs and prompts.
 */
async function loadTargetRecords(queryIds) {
  const records = [];
  for (const queryId of queryIds) {
    const rawArtifactPath = path.join(repoRoot, "artifacts", "openevidence", "raw", `${queryId}.json`);
    const rawArtifact = JSON.parse(await fs.readFile(rawArtifactPath, "utf8"));
    const questionText = normalizeArtifactText(rawArtifact.question_text, { preserveLineBreaks: true });
    const pageUrl = normalizeString(rawArtifact.page_url);
    if (!questionText || !pageUrl) {
      throw new Error(`Raw artifact for ${queryId} is missing \`question_text\` or \`page_url\`.`);
    }
    records.push({
      queryId,
      pairedSet: rawArtifact.paired_set ?? null,
      version: rawArtifact.version ?? null,
      runNumber: rawArtifact.run_number ?? null,
      questionText,
      pageUrl,
      rawArtifactPath,
    });
  }
  return records;
}

/**
 * Builds the resumable status summary for a saved-chat recollection run.
 */
function buildSummary({
  startedAt,
  status,
  recordsRequested,
  collected,
  nextQueryId,
  currentQueryId,
  failedQueryId,
  errorMessage,
}) {
  return {
    updatedAt: new Date().toISOString(),
    startedAt,
    status,
    browserUrl: options.browserUrl,
    outputRoot: options.outputRoot,
    progressLogPath: options.progressLogPath,
    requestedCount: recordsRequested.length,
    collectedCount: collected.length,
    remainingCount: Math.max(recordsRequested.length - collected.length, 0),
    stablePollTarget: options.stablePollTarget,
    dryRun: options.dryRun,
    lastCompletedQueryId: collected.at(-1)?.queryId ?? null,
    nextQueryId: nextQueryId ?? null,
    currentQueryId: currentQueryId ?? null,
    failedQueryId: failedQueryId ?? null,
    errorMessage: errorMessage ?? null,
  };
}

/**
 * Re-extracts one saved chat without submitting a new OpenEvidence query.
 */
async function collectSavedRecord(client, record) {
  await client.send("Page.bringToFront");
  await client.send("Page.navigate", { url: record.pageUrl });

  const { state, stableCount } = await waitForSavedConversation(client, record);

  const screenshotPath = path.join(options.outputRoot, `${record.queryId}.source.png`);
  const snapshotPath = path.join(options.outputRoot, `${record.queryId}.source.txt`);
  const harvestPath = path.join(options.outputRoot, `${record.queryId}.harvest.json`);
  await fs.mkdir(options.outputRoot, { recursive: true });

  await captureFullPageScreenshot(client, screenshotPath);
  await fs.writeFile(snapshotPath, `${state.body_text}\n`, "utf8");

  const harvest = {
    query_id: record.queryId,
    paired_set: record.pairedSet,
    version: record.version,
    run_number: record.runNumber,
    question_text: record.questionText,
    captured_at: new Date().toISOString(),
    completed_at: new Date().toISOString(),
    page_url: state.page_url,
    response_text: state.response_text,
    citations: state.citations,
    images: state.images,
    screenshot_source_path: screenshotPath,
    snapshot_source_path: snapshotPath,
    capture_notes:
      `Recollected from saved OpenEvidence conversation URL via live DOM extraction after ${stableCount} stable polls. ` +
      "No new OpenEvidence query was submitted.",
    stable_poll_target: options.stablePollTarget,
    stable_poll_count: stableCount,
    poll_interval_ms: options.pollIntervalMs,
  };

  await fs.writeFile(harvestPath, `${JSON.stringify(harvest, null, 2)}\n`, "utf8");

  const buildResult = await runJsonScript("build_capture_from_harvest.mjs", [
    "--input",
    harvestPath,
    "--json",
  ]);

  let recordResult = null;
  if (!options.dryRun) {
    recordResult = await runJsonScript("record_openevidence_run.mjs", [
      "--input",
      buildResult.capturePath,
      "--query-id",
      record.queryId,
      "--force",
      "--json",
    ]);
  }

  return {
    queryId: record.queryId,
    pageUrl: state.page_url,
    stableCount,
    citationsCount: state.citations.length,
    imageCount: state.images.length,
    harvestPath,
    capturePath: buildResult.capturePath,
    rawArtifactPath: recordResult?.rawArtifactPath ?? null,
    workbookRow: recordResult?.rowNumber ?? null,
    imported: !options.dryRun,
  };
}

/**
 * Prints a compact human-readable saved-chat recollection summary.
 */
function printHuman(result) {
  console.log("OpenEvidence saved-chat recollection");
  console.log("");
  console.log(`Collected rows: ${result.collectedCount}`);
  console.log(`Stable polls:   ${result.stablePollTarget}`);
  console.log(`Imported:       ${String(!result.dryRun)}`);
  console.log("");
  for (const row of result.records) {
    console.log(`${row.queryId}: ${row.pageUrl}`);
    console.log(`  citations=${row.citationsCount} images=${row.imageCount} imported=${String(row.imported)}`);
  }
}

/**
 * Coordinates saved-chat extraction for requested query IDs and optional import.
 */
async function main() {
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error("`--timeout-ms` must be a positive integer.");
  }
  if (!Number.isInteger(options.pollIntervalMs) || options.pollIntervalMs <= 0) {
    throw new Error("`--poll-interval-ms` must be a positive integer.");
  }
  if (!Number.isInteger(options.stablePollTarget) || options.stablePollTarget <= 0) {
    throw new Error("`--stable-polls` must be a positive integer.");
  }

  const queryIds = await loadQueryIds();
  if (queryIds.length === 0) {
    throw new Error("At least one `--query-id` or a non-empty `--query-id-file` is required.");
  }

  const records = await loadTargetRecords(queryIds);
  const startedAt = new Date().toISOString();
  const collected = [];

  await writeSummaryFile(
    options.summaryPath,
    buildSummary({
      startedAt,
      status: "starting",
      recordsRequested: records,
      collected,
      nextQueryId: records[0]?.queryId ?? null,
      currentQueryId: null,
    }),
  );

  const target = await createPageTarget(options.browserUrl, "https://www.openevidence.com/");
  const client = new CdpClient(target.webSocketDebuggerUrl);

  try {
    await client.connect();
    await client.send("Page.enable");
    await client.send("Runtime.enable");
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 2200,
      deviceScaleFactor: 1,
      mobile: false,
    });

    let status = "complete";
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];

      await writeSummaryFile(
        options.summaryPath,
        buildSummary({
          startedAt,
          status: "running",
          recordsRequested: records,
          collected,
          nextQueryId: records[index + 1]?.queryId ?? null,
          currentQueryId: record.queryId,
        }),
      );

      try {
        const collectedRecord = await collectSavedRecord(client, record);
        collected.push(collectedRecord);
        await appendProgressEvent(options.progressLogPath, {
          timestamp: new Date().toISOString(),
          status: "collected",
          queryId: collectedRecord.queryId,
          pageUrl: collectedRecord.pageUrl,
          citationsCount: collectedRecord.citationsCount,
          imageCount: collectedRecord.imageCount,
          imported: collectedRecord.imported,
          workbookRow: collectedRecord.workbookRow,
        });
      } catch (error) {
        status = "error";
        await appendProgressEvent(options.progressLogPath, {
          timestamp: new Date().toISOString(),
          status: "error",
          queryId: record.queryId,
          message: error.message,
        });
        await writeSummaryFile(
          options.summaryPath,
          buildSummary({
            startedAt,
            status,
            recordsRequested: records,
            collected,
            nextQueryId: record.queryId,
            currentQueryId: record.queryId,
            failedQueryId: record.queryId,
            errorMessage: error.message,
          }),
        );
        throw error;
      }
    }

    const result = {
      generatedAt: new Date().toISOString(),
      startedAt,
      browserUrl: options.browserUrl,
      outputRoot: options.outputRoot,
      dryRun: options.dryRun,
      status,
      collectedCount: collected.length,
      stablePollTarget: options.stablePollTarget,
      records: collected,
    };

    await writeSummaryFile(
      options.summaryPath,
      buildSummary({
        startedAt,
        status,
        recordsRequested: records,
        collected,
        nextQueryId: null,
        currentQueryId: null,
      }),
    );

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printHuman(result);
    }
  } finally {
    await client.close();
    await closePageTarget(options.browserUrl, target.id);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
