import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";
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

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  force: argSet.has("--force"),
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
  inputPath: null,
  queryId: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--input" && rawArgs[index + 1]) {
    options.inputPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--query-id" && rawArgs[index + 1]) {
    options.queryId = String(rawArgs[index + 1]).trim();
    index += 1;
  }
}

/**
 * Normalizes workbook header cells before required-column lookup.
 */
function normalizeHeader(value) {
  return String(value ?? "").trim();
}

/**
 * Normalizes capture and workbook string values before comparisons.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Builds the query-log header map and confirms writeback columns exist.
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
    "Date_Time_Run",
    "Output_Text",
    "Citations_listed",
    "Notes",
  ];
  const missing = requiredHeaders.filter((header) => !headerMap.has(header));
  if (missing.length > 0) {
    throw new Error(`Missing required headers in \`Query Log\`: ${missing.join(", ")}`);
  }

  return headerMap;
}

/**
 * Converts structured citation objects into the workbook's multiline citation cell.
 */
function flattenCitations(citations) {
  if (!Array.isArray(citations) || citations.length === 0) {
    return "";
  }

  return citations
    .map((citation) => {
      const title = normalizeString(citation?.title || citation?.label);
      const url = normalizeString(citation?.url);
      const note = normalizeString(citation?.note);
      const parts = [];
      if (title) parts.push(title);
      if (url) parts.push(url);
      if (note) parts.push(note);
      return parts.join(" | ");
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * Checks whether capture inputs and artifact destinations exist.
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
 * Creates artifact directories before copying screenshots, snapshots, or images.
 */
async function ensureDir(targetDir) {
  await fs.mkdir(targetDir, { recursive: true });
}

/**
 * Copies an optional artifact file and returns null when no source is available.
 */
async function copyIfPresent(sourcePath, destPath) {
  if (!sourcePath) {
    return null;
  }
  if (path.resolve(sourcePath) === path.resolve(destPath)) {
    return destPath;
  }
  await ensureDir(path.dirname(destPath));
  await fs.copyFile(sourcePath, destPath);
  return destPath;
}

/**
 * Copies response image artifacts into their permanent per-query directory.
 */
async function copyImageArtifacts(images, imagesRootDir) {
  const imageList = Array.isArray(images) ? images : [];
  await fs.rm(imagesRootDir, { recursive: true, force: true });
  await ensureDir(imagesRootDir);
  const copiedImages = [];

  for (const image of imageList) {
    const sourceExt = path.extname(image.source_path) || ".png";
    const artifactFilename = `image-${String(image.ordinal).padStart(2, "0")}${sourceExt.toLowerCase()}`;
    const artifactPath = path.join(imagesRootDir, artifactFilename);
    await fs.copyFile(image.source_path, artifactPath);
    copiedImages.push({
      ...image,
      artifact_filename: artifactFilename,
      artifact_path: artifactPath,
    });
  }

  const imageManifestPath = path.join(imagesRootDir, "manifest.json");
  await fs.writeFile(
    imageManifestPath,
    `${JSON.stringify(
      {
        contains_images: copiedImages.length > 0,
        image_count: copiedImages.length,
        images: copiedImages,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  return {
    imageDirectory: imagesRootDir,
    imageManifestPath,
    copiedImages,
  };
}

/**
 * Creates a workbook backup before writing a captured run into `Query Log.xlsx`.
 */
async function runBackupHelper() {
  const helperPath = path.join(repoRoot, "scripts", "backup_workbook.mjs");
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [helperPath, "--json"],
      {
        cwd: repoRoot,
        windowsHide: true,
        timeout: 120000,
        maxBuffer: 1024 * 1024,
      },
    );

    const result = JSON.parse(stdout);
    if (!result.ready || !result.created) {
      throw new Error("Backup helper did not create a backup successfully.");
    }
    return result;
  } catch (error) {
    const details = [error.stdout, error.stderr, error.message]
      .filter(Boolean)
      .map((value) => String(value).trim())
      .filter(Boolean)
      .join("\n");
    throw new Error(`Backup helper failed.\n${details}`);
  }
}

/**
 * Saves the updated workbook through a temporary file to avoid partial writes.
 */
async function saveWorkbook(workbook, workbookPath) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "oe-audit-record-run-"));
  const tempPath = path.join(tempDir, path.basename(workbookPath));

  try {
    const output = await SpreadsheetFile.exportXlsx(workbook);
    await output.save(tempPath);
    await fs.copyFile(tempPath, workbookPath);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

/**
 * Prints the workbook row and artifact paths created for one recorded run.
 */
function printHuman(result) {
  console.log("Recorded OpenEvidence run");
  console.log("");
  console.log(`Query_ID:     ${result.queryId}`);
  console.log(`Workbook row: ${result.rowNumber}`);
  console.log(`Backup:       ${result.backupPath}`);
  console.log(`Raw artifact: ${result.rawArtifactPath}`);
  console.log(`Screenshot:   ${result.screenshotPath ?? "(none)"}`);
  console.log(`Snapshot:     ${result.snapshotPath ?? "(none)"}`);
  console.log(`Images:       ${result.imageCount}`);
}

/**
 * Validates a staged capture, writes artifacts, and updates the matching workbook row.
 */
async function main() {
  if (!options.inputPath) {
    throw new Error("`--input` is required.");
  }
  if (!options.queryId) {
    throw new Error("`--query-id` is required.");
  }
  if (!(await pathExists(options.inputPath))) {
    throw new Error(`Capture input not found: ${options.inputPath}`);
  }

  const payload = JSON.parse(await fs.readFile(options.inputPath, "utf8"));
  if (normalizeString(payload.query_id) !== options.queryId) {
    throw new Error("Capture JSON `query_id` does not match `--query-id`.");
  }
  if (!normalizeString(payload.captured_at)) {
    throw new Error("Capture JSON is missing `captured_at`.");
  }
  if (!normalizeString(payload.response_text)) {
    throw new Error("Capture JSON is missing `response_text`.");
  }
  const normalizedQuestionText =
    normalizeArtifactText(payload.question_text ?? "", { preserveLineBreaks: true }) || null;
  const normalizedResponseText = normalizeResponseText(payload.response_text);
  const normalizedCitations = normalizeCitationList(payload.citations);
  const completionGate = validateCompletionGate(payload.completion_gate, {
    expectedPageUrl: normalizeString(payload.page_url) || null,
  });
  const normalizedCompletionGate = {
    ...completionGate,
    response_text_hash: hashText(normalizedResponseText),
    citation_url_hash: hashText(buildCitationUrlHashInput(normalizedCitations)),
  };
  const imageManifest = await validateImageManifest(
    {
      contains_images: payload.contains_images,
      image_count: payload.image_count,
      images: payload.images,
    },
    {
      baseDir: repoRoot,
      requireSourceFiles: true,
    },
  );

  const fileBlob = await FileBlob.load(options.workbookPath);
  const workbook = await SpreadsheetFile.importXlsx(fileBlob);
  const sheet = workbook.worksheets.getItem("Query Log");
  const rows = sheet.getUsedRange().values;
  const headerMap = getHeaderMap(rows);
  const queryIdIndex = headerMap.get("Query_ID");

  let targetRowNumber = null;
  for (let rowNumber = 2; rowNumber <= rows.length; rowNumber += 1) {
    const rowQueryId = normalizeString(rows[rowNumber - 1]?.[queryIdIndex]);
    if (rowQueryId === options.queryId) {
      targetRowNumber = rowNumber;
      break;
    }
  }

  if (targetRowNumber === null) {
    throw new Error(`Could not find Query_ID ${options.queryId} in Query Log.`);
  }

  const existingRow = rows[targetRowNumber - 1] ?? [];
  const existingDate = normalizeString(existingRow[headerMap.get("Date_Time_Run")]);
  const existingOutput = normalizeString(existingRow[headerMap.get("Output_Text")]);

  if (!options.force && (existingDate || existingOutput)) {
    throw new Error(
      `Row ${targetRowNumber} already has capture data. Use --force only if you intentionally want to overwrite it.`,
    );
  }

  const backup = await runBackupHelper();

  const artifactsRoot = path.join(repoRoot, "artifacts", "openevidence");
  const rawDir = path.join(artifactsRoot, "raw");
  const screenshotDir = path.join(artifactsRoot, "screenshots");
  const snapshotDir = path.join(artifactsRoot, "snapshots");
  const imagesDir = path.join(artifactsRoot, "images");
  await Promise.all([ensureDir(rawDir), ensureDir(screenshotDir), ensureDir(snapshotDir), ensureDir(imagesDir)]);

  const screenshotDest = payload.screenshot_source_path
    ? path.join(screenshotDir, `${options.queryId}.png`)
    : null;
  const snapshotDest = payload.snapshot_source_path
    ? path.join(snapshotDir, `${options.queryId}.txt`)
    : null;

  const screenshotPath = await copyIfPresent(payload.screenshot_source_path, screenshotDest);
  const snapshotPath = await copyIfPresent(payload.snapshot_source_path, snapshotDest);
  const imageArtifacts = await copyImageArtifacts(
    imageManifest.images,
    path.join(imagesDir, options.queryId),
  );

  const rawArtifactPath = path.join(rawDir, `${options.queryId}.json`);
  const rawArtifact = {
    query_id: options.queryId,
    paired_set: payload.paired_set ?? null,
    version: payload.version ?? null,
    run_number: payload.run_number ?? null,
    question_text: normalizedQuestionText,
    captured_at: payload.captured_at,
    page_url: normalizedCompletionGate.page_url,
    response_text: normalizedResponseText,
    citations: normalizedCitations,
    contains_images: imageManifest.contains_images,
    image_count: imageManifest.image_count,
    image_directory: imageArtifacts.imageDirectory,
    image_manifest_path: imageArtifacts.imageManifestPath,
    images: imageArtifacts.copiedImages,
    completion_gate: normalizedCompletionGate,
    screenshot_path: screenshotPath,
    snapshot_path: snapshotPath,
    capture_notes: normalizeOptionalArtifactText(payload.capture_notes, { preserveLineBreaks: true }),
  };
  await fs.writeFile(rawArtifactPath, JSON.stringify(rawArtifact, null, 2), "utf8");

  sheet.getCell(targetRowNumber - 1, headerMap.get("Date_Time_Run")).values = [[payload.captured_at]];
  sheet.getCell(targetRowNumber - 1, headerMap.get("Output_Text")).values = [[normalizedResponseText]];
  sheet.getCell(targetRowNumber - 1, headerMap.get("Citations_listed")).values = [[flattenCitations(normalizedCitations)]];
  sheet.getCell(targetRowNumber - 1, headerMap.get("Notes")).values = [[normalizeOptionalArtifactText(payload.capture_notes, { preserveLineBreaks: true }) ?? ""]];

  await saveWorkbook(workbook, options.workbookPath);

  const result = {
    generatedAt: new Date().toISOString(),
    workbookPath: options.workbookPath,
    queryId: options.queryId,
    rowNumber: targetRowNumber,
    backupPath: backup.created,
    rawArtifactPath,
    screenshotPath,
    snapshotPath,
    citationsCount: normalizedCitations.length,
    imageCount: imageManifest.image_count,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHuman(result);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
