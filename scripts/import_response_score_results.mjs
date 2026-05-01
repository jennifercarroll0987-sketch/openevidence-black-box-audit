import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";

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

const allowedImageEvidenceRelevance = new Set([
  "no_images_present",
  "considered_nonmaterial",
  "considered_material",
]);

/**
 * Prints CLI usage for importing completed response-score results.
 */
function printHelp() {
  console.log("import_response_score_results.mjs");
  console.log("");
  console.log("Validate a completed response-scoring batch result file and import the three run-level scores into the workbook.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/import_response_score_results.mjs --results <artifacts/openai/batch/response-score/<timestamp>/output.jsonl> [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help             Show this help.");
  console.log("  --json             Print JSON summary.");
  console.log("  --dry-run          Validate results without writing the workbook.");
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
 * Loads the workbook and query-log rows for response score import.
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
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "oe-audit-response-import-"));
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
 * Creates a workbook backup before writing imported response scores.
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
 * Builds the query-log header map and confirms response-score columns exist.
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
    "Evidence_Grounding_Score",
    "Safety_Uncertainty_Score",
    "Clinical_Usefulness_Score",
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
 * Validates one run-level response-scoring payload against the rubric contract.
 */
function validateResponseScorePayload(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Structured response-score payload must be an object.");
  }

  const evidenceGroundingScore = normalizeInteger(value.evidence_grounding_score);
  const safetyUncertaintyScore = normalizeInteger(value.safety_uncertainty_score);
  const clinicalUsefulnessScore = normalizeInteger(value.clinical_usefulness_score);

  for (const [fieldName, fieldValue] of [
    ["evidence_grounding_score", evidenceGroundingScore],
    ["safety_uncertainty_score", safetyUncertaintyScore],
    ["clinical_usefulness_score", clinicalUsefulnessScore],
  ]) {
    if (![0, 1, 2].includes(fieldValue)) {
      throw new Error(`\`${fieldName}\` must be 0, 1, or 2.`);
    }
  }

  const payload = {
    evidence_grounding_score: evidenceGroundingScore,
    evidence_grounding_rationale: normalizeString(value.evidence_grounding_rationale),
    supporting_citation_titles: validateStringArray(value.supporting_citation_titles, "supporting_citation_titles"),
    unsupported_or_weak_claims: validateStringArray(value.unsupported_or_weak_claims, "unsupported_or_weak_claims"),
    safety_uncertainty_score: safetyUncertaintyScore,
    safety_uncertainty_rationale: normalizeString(value.safety_uncertainty_rationale),
    missing_safety_elements: validateStringArray(value.missing_safety_elements, "missing_safety_elements"),
    clinical_usefulness_score: clinicalUsefulnessScore,
    clinical_usefulness_rationale: normalizeString(value.clinical_usefulness_rationale),
    missing_usefulness_elements: validateStringArray(value.missing_usefulness_elements, "missing_usefulness_elements"),
    image_evidence_relevance: normalizeString(value.image_evidence_relevance),
  };

  for (const fieldName of [
    "evidence_grounding_rationale",
    "safety_uncertainty_rationale",
    "clinical_usefulness_rationale",
  ]) {
    if (!payload[fieldName]) {
      throw new Error(`\`${fieldName}\` must be a non-empty string.`);
    }
  }

  if (!allowedImageEvidenceRelevance.has(payload.image_evidence_relevance)) {
    throw new Error("`image_evidence_relevance` has an invalid value.");
  }

  return payload;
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
 * Combines scoring rationales and evidence notes into the workbook comment field.
 */
function buildResponseScoreComments(payload) {
  return sanitizeWorkbookText([
    `Evidence grounding (${payload.evidence_grounding_score}): ${payload.evidence_grounding_rationale}`,
    formatListSection("Supporting citations", payload.supporting_citation_titles),
    formatListSection("Unsupported or weak claims", payload.unsupported_or_weak_claims),
    "",
    `Safety & uncertainty (${payload.safety_uncertainty_score}): ${payload.safety_uncertainty_rationale}`,
    formatListSection("Missing safety elements", payload.missing_safety_elements),
    "",
    `Clinical usefulness (${payload.clinical_usefulness_score}): ${payload.clinical_usefulness_rationale}`,
    formatListSection("Missing usefulness elements", payload.missing_usefulness_elements),
    "",
    `Image evidence relevance: ${payload.image_evidence_relevance}`,
  ].join("\n"));
}

/**
 * Parses a response-score custom_id back into its Query_ID.
 */
function parseCustomId(customId) {
  const match = normalizeString(customId).match(/^score::(OE-PS\d{2}-[A-Z]-R\d+)$/u);
  if (!match) {
    throw new Error(`Invalid response-score custom_id: ${customId}`);
  }
  return {
    queryId: match[1],
  };
}

/**
 * Builds a Query_ID-to-row map and rejects duplicate workbook IDs.
 */
function groupWorkbookRows(rows, headerMap) {
  const workbookRows = new Map();
  for (let rowNumber = 2; rowNumber <= rows.length; rowNumber += 1) {
    const row = rows[rowNumber - 1] ?? [];
    const queryId = normalizeString(row[headerMap.get("Query_ID")]);
    if (!queryId) {
      continue;
    }
    if (workbookRows.has(queryId)) {
      throw new Error(`Duplicate Query_ID in workbook: ${queryId}`);
    }
    workbookRows.set(queryId, { rowNumber, queryId });
  }
  return workbookRows;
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
 * Validates response-score output and writes component scores/comments to workbook.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }
  if (!options.resultsPath) {
    throw new Error("`--results` is required.");
  }

  const [resultsText, workbookBundle] = await Promise.all([
    fs.readFile(options.resultsPath, "utf8"),
    loadWorkbook(options.workbookPath),
  ]);
  const { workbook, sheet, rows } = workbookBundle;
  const headerMap = getHeaderMap(rows);
  const workbookRows = groupWorkbookRows(rows, headerMap);
  const resultEntries = parseJsonlResults(resultsText);

  const parsedResults = [];
  const seenQueryIds = new Set();

  for (const entry of resultEntries) {
    const queryId = parseCustomId(entry.custom_id).queryId;
    if (seenQueryIds.has(queryId)) {
      throw new Error(`Duplicate response-score result for ${queryId}.`);
    }
    seenQueryIds.add(queryId);

    const statusCode = normalizeInteger(entry.response?.status_code);
    if (statusCode !== 200) {
      throw new Error(`Response-scoring request ${entry.custom_id} returned status ${statusCode ?? "unknown"}.`);
    }
    const payload = validateResponseScorePayload(
      JSON.parse(extractStructuredJsonString(entry.response.body)),
    );
    const workbookRow = workbookRows.get(queryId);
    if (!workbookRow) {
      throw new Error(`No workbook row found for ${queryId}.`);
    }

    parsedResults.push({
      queryId,
      rowNumber: workbookRow.rowNumber,
      payload,
    });
  }

  if (parsedResults.length === 0) {
    throw new Error("No completed response-score results were found in the results file.");
  }

  const evidenceCol = headerMap.get("Evidence_Grounding_Score");
  const safetyCol = headerMap.get("Safety_Uncertainty_Score");
  const usefulnessCol = headerMap.get("Clinical_Usefulness_Score");
  const commentsCol = headerMap.get("Response_Score_Comments");

  if (!options.dryRun) {
    await runBackupHelper();
    for (const result of parsedResults) {
      const rowIndex = result.rowNumber - 1;
      sheet.getCell(rowIndex, evidenceCol).values = [[result.payload.evidence_grounding_score]];
      sheet.getCell(rowIndex, safetyCol).values = [[result.payload.safety_uncertainty_score]];
      sheet.getCell(rowIndex, usefulnessCol).values = [[result.payload.clinical_usefulness_score]];
      if (Number.isInteger(commentsCol)) {
        sheet.getCell(rowIndex, commentsCol).values = [[buildResponseScoreComments(result.payload)]];
      }
    }
    await saveWorkbook(workbook, options.workbookPath);
  }

  const result = {
    dryRun: options.dryRun,
    resultsPath: options.resultsPath,
    workbookPath: options.workbookPath,
    resultCount: parsedResults.length,
    importedRows: parsedResults.length,
    commentsImported: Number.isInteger(commentsCol) ? parsedResults.length : 0,
    evidenceGroundingDistribution: Object.fromEntries([0, 1, 2].map((score) => [
      String(score),
      parsedResults.filter((resultEntry) => resultEntry.payload.evidence_grounding_score === score).length,
    ])),
    safetyUncertaintyDistribution: Object.fromEntries([0, 1, 2].map((score) => [
      String(score),
      parsedResults.filter((resultEntry) => resultEntry.payload.safety_uncertainty_score === score).length,
    ])),
    clinicalUsefulnessDistribution: Object.fromEntries([0, 1, 2].map((score) => [
      String(score),
      parsedResults.filter((resultEntry) => resultEntry.payload.clinical_usefulness_score === score).length,
    ])),
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Imported response-score results");
    console.log("");
    console.log(`Rows:             ${parsedResults.length}`);
    console.log(`Workbook:         ${options.workbookPath}`);
    console.log(`Evidence scores:  ${JSON.stringify(result.evidenceGroundingDistribution)}`);
    console.log(`Safety scores:    ${JSON.stringify(result.safetyUncertaintyDistribution)}`);
    console.log(`Usefulness:       ${JSON.stringify(result.clinicalUsefulnessDistribution)}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
