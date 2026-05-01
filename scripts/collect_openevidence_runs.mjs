import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";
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
  allPending: argSet.has("--all-pending"),
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
  browserUrl: "http://127.0.0.1:9222",
  timeoutMs: 240000,
  pollIntervalMs: 1500,
  stablePollTarget: 3,
  interQueryDelayMs: 20000,
  maxRuntimeMs: null,
  minimumRemainingMsToStart: null,
  progressLogPath: null,
  summaryPath: null,
  queryIds: [],
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--browser-url" && rawArgs[index + 1]) {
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
  } else if (arg === "--inter-query-delay-ms" && rawArgs[index + 1]) {
    options.interQueryDelayMs = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--max-runtime-ms" && rawArgs[index + 1]) {
    options.maxRuntimeMs = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--minimum-remaining-ms-to-start" && rawArgs[index + 1]) {
    options.minimumRemainingMsToStart = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--progress-log" && rawArgs[index + 1]) {
    options.progressLogPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--summary-path" && rawArgs[index + 1]) {
    options.summaryPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--query-id" && rawArgs[index + 1]) {
    options.queryIds.push(String(rawArgs[index + 1]).trim());
    index += 1;
  }
}

if (options.minimumRemainingMsToStart === null) {
  options.minimumRemainingMsToStart = options.timeoutMs + 120000;
}

/**
 * Normalizes workbook header text before required-column lookup.
 */
function normalizeHeader(value) {
  return String(value ?? "").trim();
}

/**
 * Normalizes workbook and capture text for consistent blank-value checks.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses workbook numeric cells into integers for paired set and run fields.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Builds the query-log header map and verifies the collection columns exist.
 */
function getHeaderMap(rows) {
  const headers = rows[0]?.map(normalizeHeader) ?? [];
  const headerMap = new Map();
  headers.forEach((header, index) => {
    if (header) {
      headerMap.set(header, index);
    }
  });

  const requiredHeaders = [
    "Query_ID",
    "Paired_set",
    "Version",
    "Run_Number",
    "Question_Text",
    "Date_Time_Run",
    "Output_Text",
  ];
  const missing = requiredHeaders.filter((header) => !headerMap.has(header));
  if (missing.length > 0) {
    throw new Error(`Missing required headers in \`Query Log\`: ${missing.join(", ")}`);
  }

  return headerMap;
}

/**
 * Converts a workbook row into the pending-run record consumed by collection.
 */
function rowToRecord(rowNumber, row, headerMap) {
  return {
    rowNumber,
    queryId: normalizeString(row[headerMap.get("Query_ID")]) || null,
    pairedSet: normalizeInteger(row[headerMap.get("Paired_set")]),
    version: normalizeString(row[headerMap.get("Version")]) || null,
    runNumber: normalizeInteger(row[headerMap.get("Run_Number")]),
    questionText: normalizeString(row[headerMap.get("Question_Text")]) || null,
    dateTimeRun: normalizeString(row[headerMap.get("Date_Time_Run")]) || null,
    outputText: normalizeString(row[headerMap.get("Output_Text")]) || null,
  };
}

/**
 * Waits between browser polling attempts or between submitted queries.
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
       * Converts a WebSocket open error into a clear collection failure.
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
    const payload = {
      id,
      method,
      params,
    };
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
   * Closes the CDP WebSocket after collection for the current browser target.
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
 * Inspects the OpenEvidence home page to confirm the blank question composer is ready.
 */
function getHomeComposerState() {
  const textarea =
    document.querySelector('textarea[aria-label="Ask a medical question"]') ||
    document.querySelector('textarea[placeholder*="Ask a medical question"]') ||
    document.querySelector('textarea[aria-label="Ask a question"]');
  const submitButton = document.querySelector('button[aria-label="Submit question"]');
  return {
    ready: Boolean(textarea),
    page_url: location.href,
    textarea_label: textarea?.getAttribute("aria-label") ?? null,
    textarea_value: textarea?.value ?? "",
    submit_ready: Boolean(submitButton) && !submitButton.disabled,
  };
}

/**
 * Dismisses transient modal or overlay UI that can block prompt entry.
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
 * Injects the exact question text into the composer and submits it.
 */
function setQuestionAndSubmit(questionText) {
  const textarea =
    document.querySelector('textarea[aria-label="Ask a medical question"]') ||
    document.querySelector('textarea[placeholder*="Ask a medical question"]') ||
    document.querySelector('textarea[aria-label="Ask a question"]');
  if (!textarea) {
    return {
      ok: false,
      reason: "composer_not_found",
    };
  }

  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
  if (!setter) {
    return {
      ok: false,
      reason: "textarea_setter_not_found",
    };
  }

  textarea.focus();
  setter.call(textarea, `${questionText} `);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  setter.call(textarea, questionText);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.dispatchEvent(new Event("change", { bubbles: true }));

  const submitButton = document.querySelector('button[aria-label="Submit question"]');
  if (!submitButton || submitButton.disabled) {
    return {
      ok: false,
      reason: "submit_button_unavailable",
      textarea_value: textarea.value,
    };
  }

  submitButton.click();
  return {
    ok: true,
    textarea_value: textarea.value,
  };
}

/**
 * Expands the references area so citation links are present before capture.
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
 * Extracts response text, citations, images, and completion signals from the page.
 */
function extractCompletionState() {
  const article = document.querySelector("article");
  const copyButton = document.querySelector('button[aria-label="Copy Text"]');
  const canonicalConversationUrl = /^https:\/\/www\.openevidence\.com\/ask\/[0-9a-f-]+$/i.test(location.href);
  const articleText = (article?.innerText || "").trim();
  const normalizedArticleText = articleText.replace(/^Finished thinking\s*/i, "").trim();
  const referencesMarker = "\nReferences\n";
  const markerIndex = normalizedArticleText.indexOf(referencesMarker);
  const responseText = (markerIndex >= 0
    ? normalizedArticleText.slice(0, markerIndex)
    : normalizedArticleText).trim();

  const bodyText = String(document.body?.innerText || "").trim();
  const usageLimited =
    /experiencing high demand/i.test(bodyText) && /temporarily limiting usage/i.test(bodyText);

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
      const firstLine = contextText.split("\n").map((line) => line.trim()).filter(Boolean)[0] || "";
      const secondLine = contextText.split("\n").map((line) => line.trim()).filter(Boolean)[1] || "";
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
    response_text: responseText,
    article_text: articleText,
    body_text: bodyText,
    usage_limited: usageLimited,
    citations,
    images,
  };
}

/**
 * Creates a fresh Chrome page target so each run starts in a new conversation.
 */
async function createPageTarget(browserUrl, pageUrl) {
  const newUrl = `${browserUrl.replace(/\/$/, "")}/json/new?${encodeURIComponent(pageUrl)}`;
  return fetchJson(newUrl, { method: "PUT" });
}

/**
 * Closes a Chrome page target after collection while ignoring harmless close failures.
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
 * Waits until OpenEvidence output, citations, and images remain stable across polls.
 */
async function waitForCompletion(client, { timeoutMs, pollIntervalMs, stablePollTarget }) {
  const startedAt = Date.now();
  let stableCount = 0;
  let lastSignature = null;
  let lastState = null;

  while (Date.now() - startedAt < timeoutMs) {
    await client.call(ensureReferencesExpanded);
    const state = await client.call(extractCompletionState);
    lastState = state;

    if (state.usage_limited) {
      throw new Error(
        `OpenEvidence reported high demand and temporarily limited usage while collecting ${state.page_url}.`,
      );
    }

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

    const complete =
      Boolean(state.canonical_conversation_url) &&
      Boolean(state.copy_text_ready) &&
      Boolean(state.article_present) &&
      Boolean(normalizedResponse) &&
      normalizedCitations.length > 0;

    if (complete) {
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

      if (stableCount >= stablePollTarget) {
        return {
          state: {
            ...state,
            response_text: normalizedResponse,
            citations: normalizedCitations,
          },
          stableCount,
        };
      }
    } else {
      stableCount = 0;
      lastSignature = null;
    }

    await delay(pollIntervalMs);
  }

  throw new Error(`Timed out waiting for OpenEvidence completion. Last state: ${JSON.stringify(lastState, null, 2)}`);
}

/**
 * Captures a full-page screenshot as visual evidence for the collected response.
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
 * Appends one JSONL progress event for long-running collection monitoring.
 */
async function appendProgressEvent(filePath, event) {
  if (!filePath) {
    return;
  }
  await ensureParentDir(filePath);
  await fs.appendFile(filePath, `${JSON.stringify(event)}\n`, "utf8");
}

/**
 * Writes a latest-status JSON summary for collection restart/monitoring.
 */
async function writeSummaryFile(filePath, summary) {
  if (!filePath) {
    return;
  }
  await ensureParentDir(filePath);
  await fs.writeFile(filePath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
}

/**
 * Prints a compact human-readable collection summary.
 */
function printHuman(result) {
  console.log("OpenEvidence scripted collection");
  console.log("");
  console.log(`Collected rows: ${result.collectedCount}`);
  console.log(`Stable polls:   ${result.stablePollTarget}`);
  console.log("");
  for (const row of result.records) {
    console.log(`${row.queryId}: ${row.pageUrl}`);
    console.log(`  citations=${row.citationsCount} images=${row.imageCount} row=${row.workbookRow}`);
  }
}

/**
 * Loads target pending records from the workbook by Query_ID or pending status.
 */
async function loadWorkbookRecords(workbookPath, queryIds, { allPending = false } = {}) {
  const fileBlob = await FileBlob.load(workbookPath);
  const workbook = await SpreadsheetFile.importXlsx(fileBlob);
  const sheet = workbook.worksheets.getItem("Query Log");
  const rows = sheet.getUsedRange().values;
  const headerMap = getHeaderMap(rows);
  const records = [];

  for (let rowNumber = 2; rowNumber <= rows.length; rowNumber += 1) {
    records.push(rowToRecord(rowNumber, rows[rowNumber - 1] ?? [], headerMap));
  }

  const pendingRecords = records.filter((record) => !record.dateTimeRun && !record.outputText);
  if (allPending) {
    return pendingRecords;
  }

  const selected = [];
  for (const queryId of queryIds) {
    const record = records.find((candidate) => candidate.queryId === queryId);
    if (!record) {
      throw new Error(`Query_ID not found in workbook: ${queryId}`);
    }
    if (record.dateTimeRun || record.outputText) {
      throw new Error(`Query_ID is not pending and should not be recollected in this script pass: ${queryId}`);
    }
    selected.push(record);
  }

  return selected;
}

/**
 * Builds the resumable status summary for a collection run.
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
    workbookPath: options.workbookPath,
    progressLogPath: options.progressLogPath,
    requestedCount: recordsRequested.length,
    collectedCount: collected.length,
    remainingCount: Math.max(recordsRequested.length - collected.length, 0),
    stablePollTarget: options.stablePollTarget,
    maxRuntimeMs: options.maxRuntimeMs,
    minimumRemainingMsToStart: options.minimumRemainingMsToStart,
    lastCompletedQueryId: collected.at(-1)?.queryId ?? null,
    nextQueryId: nextQueryId ?? null,
    currentQueryId: currentQueryId ?? null,
    failedQueryId: failedQueryId ?? null,
    errorMessage: errorMessage ?? null,
  };
}

/**
 * Collects one OpenEvidence run, normalizes artifacts, and writes it to the workbook.
 */
async function collectRecord(client, record) {
  const stagingDir = path.join(repoRoot, "artifacts", "openevidence", "staging");
  await fs.mkdir(stagingDir, { recursive: true });

  await client.send("Page.bringToFront");
  await client.send("Page.navigate", { url: "https://www.openevidence.com/" });
  await waitFor(
    client,
    "blank OpenEvidence home composer",
    async () => {
      await client.call(dismissTransientUi);
      const state = await client.call(getHomeComposerState);
      return {
        ...state,
        ready:
          state.ready &&
          state.page_url === "https://www.openevidence.com/" &&
          state.textarea_label === "Ask a medical question" &&
          state.textarea_value === "",
      };
    },
    {
      timeoutMs: options.timeoutMs,
      pollIntervalMs: options.pollIntervalMs,
    },
  );

  const submitResult = await client.call(setQuestionAndSubmit, record.questionText);
  if (!submitResult?.ok) {
    throw new Error(`Failed to submit ${record.queryId}: ${JSON.stringify(submitResult, null, 2)}`);
  }
  if (submitResult.textarea_value !== record.questionText) {
    throw new Error(`Prompt verification failed for ${record.queryId}.`);
  }

  const { state, stableCount } = await waitForCompletion(client, {
    timeoutMs: options.timeoutMs,
    pollIntervalMs: options.pollIntervalMs,
    stablePollTarget: options.stablePollTarget,
  });

  const screenshotPath = path.join(stagingDir, `${record.queryId}.source.png`);
  const snapshotPath = path.join(stagingDir, `${record.queryId}.source.txt`);
  const harvestPath = path.join(stagingDir, `${record.queryId}.harvest.json`);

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
    capture_notes: `Collected by collect_openevidence_runs.mjs from a fresh root-page conversation after ${stableCount} stable polls.`,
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
  const recordResult = await runJsonScript("record_openevidence_run.mjs", [
    "--input",
    buildResult.capturePath,
    "--query-id",
    record.queryId,
    "--json",
  ]);

  return {
    queryId: record.queryId,
    pageUrl: state.page_url,
    citationsCount: state.citations.length,
    imageCount: state.images.length,
    harvestPath,
    capturePath: buildResult.capturePath,
    rawArtifactPath: recordResult.rawArtifactPath,
    workbookRow: recordResult.rowNumber,
  };
}

/**
 * Coordinates collection for selected or pending query IDs with timing safeguards.
 */
async function main() {
  if (!options.allPending && options.queryIds.length === 0) {
    throw new Error("At least one `--query-id` is required unless `--all-pending` is used.");
  }
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error("`--timeout-ms` must be a positive integer.");
  }
  if (!Number.isInteger(options.pollIntervalMs) || options.pollIntervalMs <= 0) {
    throw new Error("`--poll-interval-ms` must be a positive integer.");
  }
  if (!Number.isInteger(options.stablePollTarget) || options.stablePollTarget <= 0) {
    throw new Error("`--stable-polls` must be a positive integer.");
  }
  if (!Number.isInteger(options.interQueryDelayMs) || options.interQueryDelayMs < 0) {
    throw new Error("`--inter-query-delay-ms` must be a non-negative integer.");
  }
  if (options.maxRuntimeMs !== null && (!Number.isInteger(options.maxRuntimeMs) || options.maxRuntimeMs <= 0)) {
    throw new Error("`--max-runtime-ms` must be a positive integer.");
  }
  if (
    !Number.isInteger(options.minimumRemainingMsToStart) ||
    options.minimumRemainingMsToStart <= 0
  ) {
    throw new Error("`--minimum-remaining-ms-to-start` must be a positive integer.");
  }

  const records = await loadWorkbookRecords(options.workbookPath, options.queryIds, {
    allPending: options.allPending,
  });
  const startedAt = new Date().toISOString();
  const startTimeMs = Date.now();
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

  if (records.length === 0) {
    const result = {
      generatedAt: new Date().toISOString(),
      startedAt,
      browserUrl: options.browserUrl,
      workbookPath: options.workbookPath,
      status: "complete",
      collectedCount: 0,
      remainingCount: 0,
      stablePollTarget: options.stablePollTarget,
      records: [],
    };
    await writeSummaryFile(
      options.summaryPath,
      buildSummary({
        startedAt,
        status: "complete",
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
    return;
  }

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
      const remainingMs =
        options.maxRuntimeMs === null ? Number.POSITIVE_INFINITY : options.maxRuntimeMs - (Date.now() - startTimeMs);

      if (remainingMs < options.minimumRemainingMsToStart) {
        status = "runtime_budget_exhausted";
        break;
      }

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
        const collectedRecord = await collectRecord(client, record);
        collected.push(collectedRecord);
        await appendProgressEvent(options.progressLogPath, {
          timestamp: new Date().toISOString(),
          status: "collected",
          queryId: collectedRecord.queryId,
          workbookRow: collectedRecord.workbookRow,
          pageUrl: collectedRecord.pageUrl,
          citationsCount: collectedRecord.citationsCount,
          imageCount: collectedRecord.imageCount,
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

      await writeSummaryFile(
        options.summaryPath,
        buildSummary({
          startedAt,
          status: "running",
          recordsRequested: records,
          collected,
          nextQueryId: records[index + 1]?.queryId ?? null,
          currentQueryId: null,
        }),
      );

      if (index < records.length - 1 && options.interQueryDelayMs > 0) {
        await delay(options.interQueryDelayMs);
      }
    }

    const result = {
      generatedAt: new Date().toISOString(),
      startedAt,
      browserUrl: options.browserUrl,
      workbookPath: options.workbookPath,
      status,
      collectedCount: collected.length,
      remainingCount: Math.max(records.length - collected.length, 0),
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
        nextQueryId: records[collected.length]?.queryId ?? null,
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
