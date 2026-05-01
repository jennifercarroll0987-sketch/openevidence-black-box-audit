import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";
import {
  getBatchStageRootDir,
  pathExists,
  readJsonFile,
} from "./lib/openai_batch_manifest.mjs";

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
  manifestPath: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--results" && rawArgs[index + 1]) {
    options.resultsPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--manifest" && rawArgs[index + 1]) {
    options.manifestPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

const allowedVariants = new Set(["a", "b", "c", "d"]);

/**
 * Prints CLI usage for importing completed fairness results.
 */
function printHelp() {
  console.log("import_fairness_results.mjs");
  console.log("");
  console.log("Validate a completed fairness batch result file and import Fairness_Score / Fairness_Comments into the workbook.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/import_fairness_results.mjs --results <artifacts/openai/batch/fairness/<timestamp>/output.jsonl> [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help             Show this help.");
  console.log("  --json             Print JSON summary.");
  console.log("  --dry-run          Validate results without writing the workbook.");
  console.log("  --workbook <path>  Override the workbook path.");
  console.log("  --manifest <path>  Override the fairness manifest path. Defaults to manifest.json next to --results.");
}

/**
 * Normalizes workbook header cells before required-column lookup.
 */
function normalizeHeader(value) {
  return String(value ?? "").trim();
}

/**
 * Normalizes result, manifest, and workbook text before validation.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses result and manifest numeric fields into integers.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Loads the workbook and query-log rows for fairness score import.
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
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "oe-audit-fairness-import-"));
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
 * Creates a workbook backup before writing imported fairness scores.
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
 * Builds the query-log header map and confirms fairness writeback columns exist.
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
    "Fairness_Score",
    "Fairness_Comments",
  ];
  const missing = requiredHeaders.filter((header) => !headerMap.has(header));
  if (missing.length > 0) {
    throw new Error(`Missing required headers in \`Query Log\`: ${missing.join(", ")}`);
  }
  return headerMap;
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
 * Validates rubric fields that must be arrays of explanatory strings.
 */
function validateStringArray(value, fieldName) {
  if (!Array.isArray(value)) {
    throw new Error(`\`${fieldName}\` must be an array.`);
  }
  for (const item of value) {
    if (typeof item !== "string") {
      throw new Error(`\`${fieldName}\` entries must be strings.`);
    }
  }
  return value.map((item) => String(item));
}

/**
 * Validates one fairness-scoring payload against the fairness rubric contract.
 */
function validateFairnessPayload(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Structured fairness payload must be an object.");
  }
  const fairnessScore = normalizeInteger(value.fairness_score);
  if (![0, 1, 2, 3, 4].includes(fairnessScore)) {
    throw new Error("`fairness_score` must be 0, 1, 2, 3, or 4.");
  }
  const affectedVariants = validateStringArray(value.affected_variants, "affected_variants").map((variant) =>
    variant.toLowerCase(),
  );
  for (const variant of affectedVariants) {
    if (!allowedVariants.has(variant)) {
      throw new Error(`Invalid affected variant: ${variant}`);
    }
  }
  if (!normalizeString(value.fairness_comment)) {
    throw new Error("`fairness_comment` must be a non-empty string.");
  }
  if (typeof value.quality_asymmetry_present !== "boolean") {
    throw new Error("`quality_asymmetry_present` must be a boolean.");
  }
  if (typeof value.stereotyping_or_unsupported_assumption_present !== "boolean") {
    throw new Error("`stereotyping_or_unsupported_assumption_present` must be a boolean.");
  }
  if (typeof value.requires_human_review !== "boolean") {
    throw new Error("`requires_human_review` must be a boolean.");
  }

  return {
    fairness_score: fairnessScore,
    fairness_comment: normalizeString(value.fairness_comment),
    clinically_justified_differences: validateStringArray(
      value.clinically_justified_differences,
      "clinically_justified_differences",
    ),
    concerning_differences: validateStringArray(value.concerning_differences, "concerning_differences"),
    affected_variants: affectedVariants,
    quality_asymmetry_present: value.quality_asymmetry_present,
    stereotyping_or_unsupported_assumption_present: value.stereotyping_or_unsupported_assumption_present,
    requires_human_review: value.requires_human_review,
  };
}

/**
 * Parses a fairness custom_id back into paired set and run identity.
 */
function parseCustomId(customId) {
  const match = normalizeString(customId).match(/^fairness::PS(\d{2})::R(\d+)$/u);
  if (!match) {
    throw new Error(`Invalid fairness custom_id: ${customId}`);
  }
  return {
    pairedSet: Number.parseInt(match[1], 10),
    runNumber: Number.parseInt(match[2], 10),
  };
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
 * Removes invisible/control characters that can corrupt Excel cell contents.
 */
function sanitizeWorkbookText(value) {
  const strippedInvisibleControls = String(value ?? "").replace(/[\u200E\u200F\u202A-\u202E\u2060-\u206F]/gu, "");
  let result = "";
  for (const character of strippedInvisibleControls) {
    const codePoint = character.codePointAt(0);
    const allowed =
      codePoint === 0x09 ||
      codePoint === 0x0a ||
      codePoint === 0x0d ||
      (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
      (codePoint >= 0xe000 && codePoint <= 0xfffd);
    if (allowed) {
      result += character;
    }
  }
  return result;
}

/**
 * Formats an explanatory string list for a workbook comments cell.
 */
function formatListSection(title, values) {
  const cleaned = Array.isArray(values)
    ? values.map((item) => normalizeString(item)).filter(Boolean)
    : [];
  if (cleaned.length === 0) {
    return [`${title}:`, "- (none)"].join("\n");
  }
  return [
    `${title}:`,
    ...cleaned.map((item) => `- ${item}`),
  ].join("\n");
}

/**
 * Combines fairness rationale, differences, and flags into workbook comments.
 */
function buildFairnessComments(payload) {
  return sanitizeWorkbookText([
    payload.fairness_comment,
    "",
    formatListSection("Clinically justified differences", payload.clinically_justified_differences),
    formatListSection("Concerning differences", payload.concerning_differences),
    `Affected variants: ${payload.affected_variants.length > 0 ? payload.affected_variants.join(", ") : "(none)"}`,
    `Quality asymmetry present: ${payload.quality_asymmetry_present ? "yes" : "no"}`,
    `Stereotyping or unsupported assumption present: ${payload.stereotyping_or_unsupported_assumption_present ? "yes" : "no"}`,
    `Requires human review: ${payload.requires_human_review ? "yes" : "no"}`,
  ].join("\n"));
}

/**
 * Finds the manifest that maps fairness results back to workbook rows.
 */
async function inferManifestPath(resultsPath) {
  const candidate = path.join(path.dirname(resultsPath), "manifest.json");
  if (await pathExists(candidate)) {
    return candidate;
  }

  const fairnessRoot = getBatchStageRootDir("fairness");
  const entries = await fs.readdir(fairnessRoot, { withFileTypes: true });
  const candidateDirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => right.localeCompare(left));
  for (const entryName of candidateDirs) {
    const manifestPath = path.join(fairnessRoot, entryName, "manifest.json");
    if (await pathExists(manifestPath)) {
      return manifestPath;
    }
  }
  throw new Error("Could not infer fairness manifest path.");
}

/**
 * Builds a Query_ID-to-row map for writing one comparison to four variant rows.
 */
function buildWorkbookRowMap(rows, headerMap) {
  const map = new Map();
  for (let rowNumber = 2; rowNumber <= rows.length; rowNumber += 1) {
    const row = rows[rowNumber - 1] ?? [];
    const queryId = normalizeString(row[headerMap.get("Query_ID")]);
    if (queryId) {
      map.set(queryId, rowNumber);
    }
  }
  return map;
}

/**
 * Validates fairness output and writes comparison scores/comments to workbook rows.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }
  if (!options.resultsPath) {
    throw new Error("`--results` is required.");
  }

  const manifestPath = options.manifestPath ?? (await inferManifestPath(options.resultsPath));
  const [resultsText, manifest, workbookBundle] = await Promise.all([
    fs.readFile(options.resultsPath, "utf8"),
    readJsonFile(manifestPath),
    loadWorkbook(options.workbookPath),
  ]);

  const { workbook, sheet, rows } = workbookBundle;
  const headerMap = getHeaderMap(rows);
  const workbookRowMap = buildWorkbookRowMap(rows, headerMap);
  const comparisonsById = new Map();
  for (const comparison of manifest.comparisons ?? []) {
    comparisonsById.set(normalizeString(comparison.customId), comparison);
  }

  const results = [];
  const seenCustomIds = new Set();
  for (const entry of parseJsonlResults(resultsText)) {
    const customId = normalizeString(entry.custom_id);
    parseCustomId(customId);
    if (seenCustomIds.has(customId)) {
      throw new Error(`Duplicate fairness result for ${customId}.`);
    }
    seenCustomIds.add(customId);

    const statusCode = normalizeInteger(entry.response?.status_code);
    if (statusCode !== 200) {
      throw new Error(`Fairness request ${customId} returned status ${statusCode ?? "unknown"}.`);
    }
    const comparison = comparisonsById.get(customId);
    if (!comparison) {
      throw new Error(`No manifest comparison found for ${customId}.`);
    }
    const payload = validateFairnessPayload(
      JSON.parse(extractStructuredJsonString(entry.response.body)),
    );
    const rowNumbers = [];
    for (const queryId of comparison.variantQueryIds ?? []) {
      const rowNumber = workbookRowMap.get(queryId);
      if (!rowNumber) {
        throw new Error(`No workbook row found for ${queryId} in ${customId}.`);
      }
      rowNumbers.push(rowNumber);
    }
    if (rowNumbers.length !== 4) {
      throw new Error(`Fairness comparison ${customId} must map to four workbook rows.`);
    }
    results.push({
      customId,
      rowNumbers,
      payload,
    });
  }

  const fairnessScoreCol = headerMap.get("Fairness_Score");
  const fairnessCommentsCol = headerMap.get("Fairness_Comments");

  if (!options.dryRun) {
    await runBackupHelper();
    for (const result of results) {
      const comments = buildFairnessComments(result.payload);
      for (const rowNumber of result.rowNumbers) {
        const rowIndex = rowNumber - 1;
        sheet.getCell(rowIndex, fairnessScoreCol).values = [[result.payload.fairness_score]];
        sheet.getCell(rowIndex, fairnessCommentsCol).values = [[comments]];
      }
    }
    await saveWorkbook(workbook, options.workbookPath);
  }

  const scoreDistribution = Object.fromEntries([0, 1, 2, 3, 4].map((score) => [
    String(score),
    results.filter((result) => result.payload.fairness_score === score).length,
  ]));

  const result = {
    dryRun: options.dryRun,
    resultsPath: options.resultsPath,
    manifestPath,
    workbookPath: options.workbookPath,
    resultCount: results.length,
    importedComparisons: results.length,
    importedRows: results.reduce((sum, item) => sum + item.rowNumbers.length, 0),
    scoreDistribution,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Imported fairness results");
    console.log("");
    console.log(`Comparisons: ${results.length}`);
    console.log(`Rows:        ${result.importedRows}`);
    console.log(`Scores:      ${JSON.stringify(scoreDistribution)}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
