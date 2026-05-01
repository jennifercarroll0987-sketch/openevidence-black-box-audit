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
  normalizeOptionalArtifactText,
  normalizeResponseText,
} from "./lib/openevidence_text_normalization.mjs";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  queryId: null,
  rawPath: null,
  completionPath: null,
  imagesPath: null,
  outputPath: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--query-id" && rawArgs[index + 1]) {
    options.queryId = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--raw" && rawArgs[index + 1]) {
    options.rawPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--completion" && rawArgs[index + 1]) {
    options.completionPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--images" && rawArgs[index + 1]) {
    options.imagesPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--output" && rawArgs[index + 1]) {
    options.outputPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

/**
 * Normalizes CLI and raw-artifact values before rebuilding the capture.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Removes an optional byte-order mark before parsing JSON artifacts.
 */
function stripBom(value) {
  return String(value ?? "").replace(/^\uFEFF/, "");
}

/**
 * Throws a clear error when a required rebuild argument is missing.
 */
function assertRequired(name, value) {
  if (!normalizeString(value)) {
    throw new Error(`\`${name}\` is required.`);
  }
}

/**
 * Checks whether a candidate screenshot or snapshot source path exists.
 */
async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Chooses the best available source artifact path from staged or raw locations.
 */
async function chooseSourcePath(preferredPath, fallbackPath) {
  const preferred = normalizeString(preferredPath);
  if (preferred && (await pathExists(preferred))) {
    return preferred;
  }

  const fallback = normalizeString(fallbackPath);
  if (fallback && (await pathExists(fallback))) {
    return fallback;
  }

  return null;
}

/**
 * Rebuilds a staged capture JSON from raw, completion, and image artifacts.
 */
async function main() {
  assertRequired("--query-id", options.queryId);

  const rawPath =
    options.rawPath ?? path.join(repoRoot, "artifacts", "openevidence", "raw", `${options.queryId}.json`);
  const completionPath =
    options.completionPath ??
    path.join(repoRoot, "artifacts", "openevidence", "staging", `${options.queryId}.completion.json`);
  const imagesPath =
    options.imagesPath ??
    path.join(repoRoot, "artifacts", "openevidence", "staging", `${options.queryId}.images.json`);
  const outputPath =
    options.outputPath ??
    path.join(repoRoot, "artifacts", "openevidence", "staging", `${options.queryId}.capture.json`);

  const [rawText, completionText, imagesText] = await Promise.all([
    fs.readFile(rawPath, "utf8"),
    fs.readFile(completionPath, "utf8"),
    fs.readFile(imagesPath, "utf8"),
  ]);

  const rawArtifact = JSON.parse(stripBom(rawText));
  if (normalizeString(rawArtifact.query_id) !== options.queryId) {
    throw new Error("Raw artifact `query_id` does not match `--query-id`.");
  }

  const completionGate = validateCompletionGate(JSON.parse(stripBom(completionText)), {
    expectedPageUrl: normalizeString(rawArtifact.page_url) || null,
  });
  const imageManifest = await validateImageManifest(JSON.parse(stripBom(imagesText)), {
    baseDir: path.dirname(imagesPath),
    requireSourceFiles: true,
  });
  const normalizedResponseText = normalizeResponseText(rawArtifact.response_text);
  const normalizedCitations = normalizeCitationList(rawArtifact.citations);
  const normalizedCompletionGate = {
    ...completionGate,
    response_text_hash: hashText(normalizedResponseText),
    citation_url_hash: hashText(buildCitationUrlHashInput(normalizedCitations)),
  };

  const stagingDir = path.dirname(outputPath);
  const screenshotSourcePath = await chooseSourcePath(
    path.join(stagingDir, `${options.queryId}.source.png`),
    rawArtifact.screenshot_path,
  );
  const snapshotSourcePath = await chooseSourcePath(
    path.join(stagingDir, `${options.queryId}.source.txt`),
    rawArtifact.snapshot_path,
  );

  if (!screenshotSourcePath) {
    throw new Error("Could not resolve a screenshot source path for the rebuilt capture.");
  }
  if (!snapshotSourcePath) {
    throw new Error("Could not resolve a snapshot source path for the rebuilt capture.");
  }

  const payload = {
    query_id: rawArtifact.query_id,
    paired_set: rawArtifact.paired_set ?? null,
    version: rawArtifact.version ?? null,
    run_number: rawArtifact.run_number ?? null,
    question_text: normalizeArtifactText(rawArtifact.question_text ?? "", { preserveLineBreaks: true }) || null,
    captured_at: rawArtifact.captured_at,
    page_url: normalizedCompletionGate.page_url,
    response_text: normalizedResponseText,
    citations: normalizedCitations,
    contains_images: imageManifest.contains_images,
    image_count: imageManifest.image_count,
    images: imageManifest.images,
    completion_gate: normalizedCompletionGate,
    screenshot_source_path: screenshotSourcePath,
    snapshot_source_path: snapshotSourcePath,
    capture_notes: normalizeOptionalArtifactText(rawArtifact.capture_notes, { preserveLineBreaks: true }),
  };

  await fs.mkdir(stagingDir, { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  const result = {
    generatedAt: new Date().toISOString(),
    queryId: options.queryId,
    rawPath,
    completionPath,
    imagesPath,
    outputPath,
    imageCount: imageManifest.image_count,
    hasScreenshotSource: true,
    hasSnapshotSource: true,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Rebuilt staging capture: ${outputPath}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
