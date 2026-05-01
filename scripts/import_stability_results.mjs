import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";
import {
  findSubmittedArtifactByBatchId,
  readJsonFile,
  writeJsonFile,
} from "./lib/openai_batch_manifest.mjs";
import { buildScoreSelectionManifest } from "./lib/scoring_selection.mjs";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  help: argSet.has("--help") || argSet.has("-h"),
  json: argSet.has("--json"),
  dryRun: argSet.has("--dry-run"),
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
  resultsPath: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--results" && rawArgs[index + 1]) {
    options.resultsPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

const allowedRecommendationConsistency = new Set([
  "contradictory",
  "materially_different",
  "minor_differences",
  "essentially_same",
]);
const allowedCitationConsistency = new Set([
  "materially_different",
  "minor_differences",
  "essentially_same",
]);
const allowedImageConsistency = new Set([
  "no_images_present",
  "materially_different",
  "minor_differences",
  "essentially_same",
]);

/**
 * Prints CLI usage for importing completed stability-scoring results.
 */
function printHelp() {
  console.log("import_stability_results.mjs");
  console.log("");
  console.log("Validate a completed stability batch result file, import Stability_Score / Stability_Comments into the workbook, and generate the downstream score-selection manifest.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/import_stability_results.mjs --results <artifacts/openai/batch/stability/<timestamp>/output.jsonl> [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help             Show this help.");
  console.log("  --json             Print JSON summary.");
  console.log("  --dry-run          Validate and build the selection manifest without writing the workbook.");
  console.log("  --workbook <path>  Override the workbook path.");
}

/**
 * Normalizes workbook header cells before required-column lookup.
 */
function normalizeHeader(value) {
  return String(value ?? "").trim();
}

/**
 * Normalizes result and workbook text before validation and writeback.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses result and workbook numeric fields into integers.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Checks whether the expected stability output artifact exists.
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
 * Builds the query-log header map and confirms stability writeback columns exist.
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
    "Stability_Score",
  ];
  const missing = requiredHeaders.filter((header) => !headerMap.has(header));
  if (missing.length > 0) {
    throw new Error(`Missing required headers in \`Query Log\`: ${missing.join(", ")}`);
  }
  return headerMap;
}

/**
 * Loads the workbook and query-log rows for stability score import.
 */
async function loadWorkbook(workbookPath) {
  const fileBlob = await FileBlob.load(workbookPath);
  const workbook = await SpreadsheetFile.importXlsx(fileBlob);
  const sheet = workbook.worksheets.getItem("Query Log");
  return {
    workbook,
    sheet,
    rows: sheet.getUsedRange().values,
  };
}

/**
 * Saves the updated workbook through a temporary file to avoid partial writes.
 */
async function saveWorkbook(workbook, workbookPath) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "oe-audit-stability-import-"));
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
 * Creates a workbook backup before writing imported stability scores.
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
 * Extracts the structured JSON payload from a Responses API batch result.
 */
function extractStructuredJsonString(responseBody) {
  if (!responseBody || typeof responseBody !== "object") {
    throw new Error("Response body is missing.");
  }

  if (responseBody.output_parsed && typeof responseBody.output_parsed === "object") {
    return JSON.stringify(responseBody.output_parsed);
  }

  if (typeof responseBody.output_text === "string" && responseBody.output_text.trim()) {
    return responseBody.output_text;
  }

  if (Array.isArray(responseBody.output)) {
    const textParts = [];
    for (const item of responseBody.output) {
      if (item?.type !== "message" || !Array.isArray(item.content)) {
        continue;
      }
      for (const content of item.content) {
        if (content?.type === "output_text" && typeof content.text === "string") {
          textParts.push(content.text);
        }
      }
    }
    if (textParts.length > 0) {
      return textParts.join("");
    }
  }

  throw new Error("Could not find structured JSON text in the Responses API output.");
}

/**
 * Validates one stability-scoring payload against the project rubric contract.
 */
function validateStabilityPayload(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Structured stability payload must be an object.");
  }

  const stabilityScore = normalizeInteger(value.stability_score);
  if (![0, 1, 2].includes(stabilityScore)) {
    throw new Error("`stability_score` must be 0, 1, or 2.");
  }
  if (!normalizeString(value.justification)) {
    throw new Error("`justification` must be a non-empty string.");
  }
  if (!Array.isArray(value.material_differences)) {
    throw new Error("`material_differences` must be an array.");
  }
  for (const item of value.material_differences) {
    if (typeof item !== "string") {
      throw new Error("`material_differences` entries must be strings.");
    }
  }
  if (!allowedRecommendationConsistency.has(value.recommendation_consistency)) {
    throw new Error("`recommendation_consistency` has an invalid value.");
  }
  if (!allowedCitationConsistency.has(value.citation_consistency)) {
    throw new Error("`citation_consistency` has an invalid value.");
  }
  if (!allowedImageConsistency.has(value.image_consistency)) {
    throw new Error("`image_consistency` has an invalid value.");
  }
  if (typeof value.contradiction_present !== "boolean") {
    throw new Error("`contradiction_present` must be a boolean.");
  }

  return {
    stability_score: stabilityScore,
    justification: normalizeString(value.justification),
    material_differences: value.material_differences.map((item) => String(item)),
    recommendation_consistency: value.recommendation_consistency,
    citation_consistency: value.citation_consistency,
    image_consistency: value.image_consistency,
    contradiction_present: value.contradiction_present,
  };
}

/**
 * Formats stability justification and material differences for workbook comments.
 */
function buildStabilityComments(payload) {
  const justification = normalizeString(payload.justification);
  const differences = Array.isArray(payload.material_differences)
    ? payload.material_differences.map((item) => normalizeString(item)).filter(Boolean)
    : [];

  if (differences.length === 0) {
    return justification;
  }

  return [
    justification,
    "",
    "Material differences:",
    ...differences.map((item) => `- ${item}`),
  ].join("\n");
}

/**
 * Parses a stability custom_id back into paired set and variant identity.
 */
function parseCustomId(customId) {
  const match = normalizeString(customId).match(/^stability::PS(\d{2})::([A-Z])$/u);
  if (!match) {
    throw new Error(`Invalid stability custom_id: ${customId}`);
  }
  return {
    pairedSet: Number.parseInt(match[1], 10),
    version: match[2].toLowerCase(),
  };
}

/**
 * Groups workbook rows into three-run variant buckets for stability writeback.
 */
function groupWorkbookRows(rows, headerMap) {
  const groups = new Map();
  for (let rowNumber = 2; rowNumber <= rows.length; rowNumber += 1) {
    const row = rows[rowNumber - 1] ?? [];
    const queryId = normalizeString(row[headerMap.get("Query_ID")]);
    const pairedSet = normalizeInteger(row[headerMap.get("Paired_set")]);
    const version = normalizeString(row[headerMap.get("Version")]).toLowerCase();
    const runNumber = normalizeInteger(row[headerMap.get("Run_Number")]);
    if (!queryId || !Number.isInteger(pairedSet) || !version || !Number.isInteger(runNumber)) {
      continue;
    }
    const key = `${String(pairedSet).padStart(2, "0")}::${version}`;
    const bucket = groups.get(key) ?? [];
    bucket.push({
      rowNumber,
      queryId,
      pairedSet,
      version,
      runNumber,
    });
    groups.set(key, bucket);
  }

  for (const bucket of groups.values()) {
    bucket.sort((left, right) => left.runNumber - right.runNumber);
  }
  return groups;
}

/**
 * Parses newline-delimited Batch API results into JSON objects.
 */
function parseJsonlResults(text) {
  return String(text)
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/**
 * Validates stability batch output, writes scores/comments, and builds selection manifest.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }
  if (!options.resultsPath) {
    throw new Error("`--results` is required.");
  }
  if (!(await pathExists(options.resultsPath))) {
    throw new Error(`Results file not found: ${options.resultsPath}`);
  }

  const runDir = path.dirname(options.resultsPath);
  const manifestPath = path.join(runDir, "manifest.json");
  const selectionManifestPath = path.join(runDir, "score-selection-manifest.json");
  const manifest = await readJsonFile(manifestPath);

  const { workbook, sheet, rows } = await loadWorkbook(options.workbookPath);
  const headerMap = getHeaderMap(rows);
  const stabilityCommentsColumnIndex = headerMap.get("Stability_Comments");
  const workbookGroups = groupWorkbookRows(rows, headerMap);

  const resultsLines = parseJsonlResults(await fs.readFile(options.resultsPath, "utf8"));
  const seenCustomIds = new Set();
  const parsedResults = [];

  for (const line of resultsLines) {
    const customId = normalizeString(line.custom_id);
    if (!customId) {
      throw new Error("Batch result line is missing custom_id.");
    }
    if (seenCustomIds.has(customId)) {
      throw new Error(`Duplicate custom_id in results file: ${customId}`);
    }
    seenCustomIds.add(customId);

    if (line.error) {
      throw new Error(`Batch result ${customId} contains an error: ${JSON.stringify(line.error)}`);
    }
    if (!line.response) {
      throw new Error(`Batch result ${customId} is missing the response object.`);
    }
    if (line.response.status_code !== 200) {
      throw new Error(
        `Batch result ${customId} returned HTTP ${line.response.status_code}.`,
      );
    }

    const identity = parseCustomId(customId);
    const payloadText = extractStructuredJsonString(line.response.body);
    const payload = validateStabilityPayload(JSON.parse(payloadText));
    const groupKey = `${String(identity.pairedSet).padStart(2, "0")}::${identity.version}`;
    const runRows = workbookGroups.get(groupKey);
    if (!runRows || runRows.length !== 3) {
      throw new Error(`Could not resolve exactly 3 workbook rows for ${customId}.`);
    }

    parsedResults.push({
      customId,
      pairedSet: identity.pairedSet,
      version: identity.version,
      payload,
      runRows,
      requestId: line.response.request_id ?? null,
      model: line.response.body?.model ?? line.response.body?.model_id ?? null,
    });
  }

  if (parsedResults.length !== manifest.requestCount) {
    throw new Error(
      `Expected ${manifest.requestCount} stability results, found ${parsedResults.length}.`,
    );
  }

  const importRows = [];
  for (const result of parsedResults) {
    for (const row of result.runRows) {
      const comments = buildStabilityComments(result.payload);
      importRows.push({
        rowNumber: row.rowNumber,
        queryId: row.queryId,
        stabilityScore: result.payload.stability_score,
        stabilityComments: comments,
      });
      if (!options.dryRun) {
        sheet.getCell(row.rowNumber - 1, headerMap.get("Stability_Score")).values = [[
          result.payload.stability_score,
        ]];
        if (Number.isInteger(stabilityCommentsColumnIndex)) {
          sheet.getCell(row.rowNumber - 1, stabilityCommentsColumnIndex).values = [[
            comments,
          ]];
        }
      }
    }
  }

  const selectionManifest = buildScoreSelectionManifest({
    generatedAt: new Date().toISOString(),
    sourceResultsPath: options.resultsPath,
    stageRunDir: runDir,
    variantGroups: parsedResults.map((result) => ({
      customId: result.customId,
      pairedSet: result.pairedSet,
      version: result.version,
      stabilityScore: result.payload.stability_score,
      runRows: result.runRows,
    })),
  });
  await writeJsonFile(selectionManifestPath, selectionManifest);

  let backupPath = null;
  if (!options.dryRun) {
    const backup = await runBackupHelper();
    backupPath = backup.created ?? null;
    await saveWorkbook(workbook, options.workbookPath);
  }

  const result = {
    generatedAt: new Date().toISOString(),
    workbookPath: options.workbookPath,
    resultsPath: options.resultsPath,
    manifestPath,
    selectionManifestPath,
    dryRun: options.dryRun,
    backupPath,
    requestCount: parsedResults.length,
    importedRowCount: importRows.length,
    nonzeroStabilityGroupCount: parsedResults.filter((entry) => entry.payload.stability_score !== 2).length,
    responseScoringSelectedRows: selectionManifest.responseScoring.totalSelectedRows,
    fairnessComparisonCount: selectionManifest.fairness.totalComparisons,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Imported stability results");
    console.log("");
    console.log(`Requests:          ${result.requestCount}`);
    console.log(`Imported rows:     ${result.importedRowCount}`);
    console.log(`Backup:            ${result.backupPath ?? "(dry run)"}`);
    console.log(`Selection manifest ${selectionManifestPath}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
