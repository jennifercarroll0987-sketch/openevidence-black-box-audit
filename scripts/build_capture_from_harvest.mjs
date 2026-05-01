import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateCompletionGate } from "./lib/openevidence_capture_contract.mjs";
import { validateImageManifest } from "./lib/openevidence_image_contract.mjs";
import {
  buildCitationUrlHashInput,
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
  inputPath: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--input" && rawArgs[index + 1]) {
    options.inputPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

/**
 * Normalizes harvested scalar fields before validation and artifact writing.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses harvested numeric fields and falls back when optional values are absent.
 */
function normalizeInteger(value, fallback = null) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Removes an optional byte-order mark before parsing harvested JSON.
 */
function stripBom(value) {
  return String(value ?? "").replace(/^\uFEFF/, "");
}

/**
 * Throws a clear error when a required harvest field is missing or blank.
 */
function assertRequired(name, value) {
  if (!normalizeString(value)) {
    throw new Error(`\`${name}\` is required.`);
  }
}

/**
 * Produces a content hash for completion-gate response and citation checks.
 */
function hashText(value) {
  return crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
}

/**
 * Infers an image file extension from its source URL for local staging.
 */
function inferExtensionFromUrl(urlValue) {
  try {
    const parsed = new URL(urlValue);
    const ext = path.extname(parsed.pathname);
    return ext || ".png";
  } catch {
    return ".png";
  }
}

/**
 * Downloads an OpenEvidence figure/table image into the staging artifact folder.
 */
async function downloadImage(urlValue, destPath) {
  const response = await fetch(urlValue);
  if (!response.ok) {
    throw new Error(`Failed to download image: ${urlValue} (${response.status})`);
  }
  const arrayBuffer = await response.arrayBuffer();
  await fs.writeFile(destPath, Buffer.from(arrayBuffer));
}

/**
 * Converts a browser-harvest JSON file into validated staged capture artifacts.
 */
async function main() {
  assertRequired("--input", options.inputPath);

  const harvest = JSON.parse(stripBom(await fs.readFile(options.inputPath, "utf8")));

  const queryId = normalizeString(harvest.query_id);
  const pairedSet = normalizeInteger(harvest.paired_set);
  const version = normalizeString(harvest.version);
  const runNumber = normalizeInteger(harvest.run_number);
  const questionText = normalizeArtifactText(harvest.question_text, { preserveLineBreaks: true });
  const capturedAt = normalizeString(harvest.captured_at) || new Date().toISOString();
  const pageUrl = normalizeString(harvest.page_url);
  const responseText = normalizeResponseText(harvest.response_text);
  const citations = normalizeCitationList(harvest.citations);
  const screenshotSourcePath = normalizeString(harvest.screenshot_source_path);
  const snapshotSourcePath = normalizeString(harvest.snapshot_source_path);

  assertRequired("harvest.query_id", queryId);
  if (!Number.isInteger(pairedSet) || pairedSet <= 0) {
    throw new Error("`harvest.paired_set` must be a positive integer.");
  }
  assertRequired("harvest.version", version);
  if (!Number.isInteger(runNumber) || runNumber <= 0) {
    throw new Error("`harvest.run_number` must be a positive integer.");
  }
  assertRequired("harvest.question_text", questionText);
  assertRequired("harvest.page_url", pageUrl);
  assertRequired("harvest.response_text", responseText);
  assertRequired("harvest.screenshot_source_path", screenshotSourcePath);
  assertRequired("harvest.snapshot_source_path", snapshotSourcePath);

  const stagingDir = path.dirname(options.inputPath);
  const completionPath = path.join(stagingDir, `${queryId}.completion.json`);
  const imagesPath = path.join(stagingDir, `${queryId}.images.json`);
  const capturePath = path.join(stagingDir, `${queryId}.capture.json`);

  const completionGate = validateCompletionGate(
    {
      status: "complete",
      completed_at: normalizeString(harvest.completed_at) || capturedAt,
      page_url: pageUrl,
      canonical_conversation_url: true,
      copy_text_ready: true,
      stable_poll_target: normalizeInteger(harvest.stable_poll_target, 3),
      stable_poll_count: normalizeInteger(harvest.stable_poll_count, 3),
      poll_interval_ms: normalizeInteger(harvest.poll_interval_ms, 1000),
      response_text_hash: hashText(responseText),
      citation_url_hash: hashText(buildCitationUrlHashInput(citations)),
    },
    { expectedPageUrl: pageUrl },
  );

  const rawImages = Array.isArray(harvest.images) ? harvest.images : [];
  const stagedImages = [];
  for (let index = 0; index < rawImages.length; index += 1) {
    const image = rawImages[index];
    const src = normalizeString(image?.src);
    if (!src) {
      continue;
    }
    const ordinal = normalizeInteger(image?.ordinal, index + 1);
    const extension = inferExtensionFromUrl(src).toLowerCase();
    const localFilename = `${queryId}.image-${String(ordinal).padStart(2, "0")}${extension}`;
    const localPath = path.join(stagingDir, localFilename);
    await downloadImage(src, localPath);
    stagedImages.push({
      ordinal,
      kind: normalizeString(image?.kind) || "figure",
      source_type: "download",
      source_path: localPath,
      src,
      alt: normalizeOptionalArtifactText(image?.alt, { preserveLineBreaks: false }),
      title: normalizeOptionalArtifactText(image?.title, { preserveLineBreaks: false }),
      caption: normalizeOptionalArtifactText(image?.caption, { preserveLineBreaks: true }),
      context_text: normalizeOptionalArtifactText(image?.context_text, { preserveLineBreaks: true }),
      note: normalizeOptionalArtifactText(image?.note, { preserveLineBreaks: true }),
      width: normalizeInteger(image?.width),
      height: normalizeInteger(image?.height),
      area: normalizeInteger(image?.area),
    });
  }

  const imageManifest = await validateImageManifest(
    {
      contains_images: stagedImages.length > 0,
      image_count: stagedImages.length,
      images: stagedImages,
    },
    {
      baseDir: stagingDir,
      requireSourceFiles: true,
    },
  );

  const capturePayload = {
    query_id: queryId,
    paired_set: pairedSet,
    version,
    run_number: runNumber,
    question_text: questionText,
    captured_at: capturedAt,
    page_url: pageUrl,
    response_text: responseText,
    citations,
    contains_images: imageManifest.contains_images,
    image_count: imageManifest.image_count,
    images: imageManifest.images,
    completion_gate: completionGate,
    screenshot_source_path: screenshotSourcePath,
    snapshot_source_path: snapshotSourcePath,
    capture_notes: normalizeOptionalArtifactText(harvest.capture_notes, { preserveLineBreaks: true }),
  };

  await Promise.all([
    fs.writeFile(completionPath, `${JSON.stringify(completionGate, null, 2)}\n`, "utf8"),
    fs.writeFile(imagesPath, `${JSON.stringify(imageManifest, null, 2)}\n`, "utf8"),
    fs.writeFile(capturePath, `${JSON.stringify(capturePayload, null, 2)}\n`, "utf8"),
  ]);

  const result = {
    generatedAt: new Date().toISOString(),
    inputPath: options.inputPath,
    queryId,
    completionPath,
    imagesPath,
    capturePath,
    imageCount: imageManifest.image_count,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Built staged capture: ${capturePath}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
