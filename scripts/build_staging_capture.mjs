import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateCompletionGate } from "./lib/openevidence_capture_contract.mjs";
import { validateImageManifest } from "./lib/openevidence_image_contract.mjs";
import {
  buildCitationUrlHashInput,
  hashText,
  normalizeArtifactText,
  normalizeCitationList,
  normalizeResponseText,
} from "./lib/openevidence_text_normalization.mjs";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  outputPath: null,
  clipboardPath: null,
  completionPath: null,
  imagesPath: null,
  refsPath: null,
  queryId: null,
  pairedSet: null,
  version: null,
  runNumber: null,
  questionText: null,
  pageUrl: null,
  screenshotSourcePath: null,
  snapshotSourcePath: null,
  notes: null,
  capturedAt: new Date().toISOString(),
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--output" && rawArgs[index + 1]) {
    options.outputPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--clipboard" && rawArgs[index + 1]) {
    options.clipboardPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--completion" && rawArgs[index + 1]) {
    options.completionPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--images" && rawArgs[index + 1]) {
    options.imagesPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--refs" && rawArgs[index + 1]) {
    options.refsPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--query-id" && rawArgs[index + 1]) {
    options.queryId = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--paired-set" && rawArgs[index + 1]) {
    options.pairedSet = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--version" && rawArgs[index + 1]) {
    options.version = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--run-number" && rawArgs[index + 1]) {
    options.runNumber = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--question-text" && rawArgs[index + 1]) {
    options.questionText = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--page-url" && rawArgs[index + 1]) {
    options.pageUrl = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--screenshot-source" && rawArgs[index + 1]) {
    options.screenshotSourcePath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--snapshot-source" && rawArgs[index + 1]) {
    options.snapshotSourcePath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--notes" && rawArgs[index + 1]) {
    options.notes = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--captured-at" && rawArgs[index + 1]) {
    options.capturedAt = String(rawArgs[index + 1]).trim();
    index += 1;
  }
}

/**
 * Normalizes CLI and artifact path values before validation.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Removes an optional byte-order mark before parsing JSON or markdown inputs.
 */
function stripBom(value) {
  return String(value ?? "").replace(/^\uFEFF/, "");
}

/**
 * Throws a clear error when a required staging input is missing.
 */
function assertRequired(name, value) {
  if (!normalizeString(value)) {
    throw new Error(`\`${name}\` is required.`);
  }
}

/**
 * Removes the copied references section so response text stores only the answer.
 */
function stripReferencesSection(markdown) {
  const clean = stripBom(markdown).replace(/\r\n/g, "\n").trim();
  if (!clean) {
    return "";
  }

  const marker = "\n### References";
  const markerIndex = clean.indexOf(marker);
  const withoutReferences = markerIndex >= 0 ? clean.slice(0, markerIndex) : clean;
  return withoutReferences.trim();
}

/**
 * Builds a validated staged capture from clipboard, references, image, and gate files.
 */
async function main() {
  assertRequired("--output", options.outputPath);
  assertRequired("--clipboard", options.clipboardPath);
  assertRequired("--completion", options.completionPath);
  assertRequired("--images", options.imagesPath);
  assertRequired("--refs", options.refsPath);
  assertRequired("--query-id", options.queryId);
  assertRequired("--question-text", options.questionText);
  assertRequired("--screenshot-source", options.screenshotSourcePath);
  assertRequired("--snapshot-source", options.snapshotSourcePath);

  if (!Number.isInteger(options.pairedSet) || options.pairedSet <= 0) {
    throw new Error("`--paired-set` must be a positive integer.");
  }
  if (!Number.isInteger(options.runNumber) || options.runNumber <= 0) {
    throw new Error("`--run-number` must be a positive integer.");
  }

  const [clipboardMarkdown, completionText, imageText, refsText] = await Promise.all([
    fs.readFile(options.clipboardPath, "utf8"),
    fs.readFile(options.completionPath, "utf8"),
    fs.readFile(options.imagesPath, "utf8"),
    fs.readFile(options.refsPath, "utf8"),
  ]);

  const completionGate = validateCompletionGate(JSON.parse(stripBom(completionText)), {
    expectedPageUrl: options.pageUrl,
  });
  const imageManifest = await validateImageManifest(JSON.parse(stripBom(imageText)), {
    baseDir: path.dirname(options.imagesPath),
    requireSourceFiles: true,
  });
  const refs = JSON.parse(stripBom(refsText));
  if (!Array.isArray(refs)) {
    throw new Error("`--refs` file must contain a JSON array.");
  }

  const responseText = normalizeResponseText(stripReferencesSection(clipboardMarkdown));
  if (!responseText) {
    throw new Error("Clipboard markdown did not contain any response text.");
  }
  const citations = normalizeCitationList(refs);
  const normalizedCompletionGate = {
    ...completionGate,
    response_text_hash: hashText(responseText),
    citation_url_hash: hashText(buildCitationUrlHashInput(citations)),
  };

  const payload = {
    query_id: options.queryId,
    paired_set: options.pairedSet,
    version: options.version,
    run_number: options.runNumber,
    question_text: normalizeArtifactText(options.questionText, { preserveLineBreaks: true }),
    captured_at: options.capturedAt,
    page_url: normalizedCompletionGate.page_url,
    response_text: responseText,
    citations,
    contains_images: imageManifest.contains_images,
    image_count: imageManifest.image_count,
    images: imageManifest.images,
    completion_gate: normalizedCompletionGate,
    screenshot_source_path: options.screenshotSourcePath,
    snapshot_source_path: options.snapshotSourcePath,
    capture_notes: normalizeArtifactText(options.notes ?? "", { preserveLineBreaks: true }) || null,
  };

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await fs.writeFile(options.outputPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  const result = {
    generatedAt: new Date().toISOString(),
    outputPath: options.outputPath,
    queryId: options.queryId,
    completionCompletedAt: normalizedCompletionGate.completed_at,
    citationsCount: citations.length,
    imageCount: imageManifest.image_count,
    responseLength: responseText.length,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Wrote staging capture: ${options.outputPath}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
