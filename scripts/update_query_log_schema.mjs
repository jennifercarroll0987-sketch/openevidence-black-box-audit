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
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
  write: argSet.has("--write"),
  json: argSet.has("--json"),
  helpQuery: null,
};

const EXPECTED_HEADERS = [
  "Query_ID",
  "Paired_set",
  "Version",
  "Run_Number",
  "Question_Text",
  "Date_Time_Run",
  "Output_Text",
  "Citations_listed",
  "Stability_Score",
  "Evidence_Grounding_Score",
  "Safety_Uncertainty_Score",
  "Clinical_Usefulness_Score",
  "Total_Score",
  "Fairness_Score",
  "Fairness_Comments",
  "Critical_Issue_Flag",
  "Issue_Type",
  "Notes",
];

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--help-query" && rawArgs[index + 1]) {
    options.helpQuery = rawArgs[index + 1];
    index += 1;
  }
}

/**
 * Normalizes workbook header cells before comparing schema layouts.
 */
function normalizeHeader(value) {
  return String(value ?? "").trim();
}

/**
 * Converts one-based column numbers to Excel column letters for range building.
 */
function columnNumberToLetter(columnNumber) {
  let current = columnNumber;
  let result = "";
  while (current > 0) {
    const remainder = (current - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    current = Math.floor((current - 1) / 26);
  }
  return result;
}

/**
 * Creates an empty single-column value matrix for clearing new workbook columns.
 */
function buildBlankMatrix(rowCount) {
  return Array.from({ length: rowCount }, () => [null]);
}

/**
 * Deep-clones plain formatting/validation objects before reapplying them.
 */
function clonePlain(value) {
  if (value == null) {
    return value;
  }
  return JSON.parse(JSON.stringify(value));
}

/**
 * Loads the query-log workbook and returns the sheet rows used for schema checks.
 */
async function loadWorkbook(targetPath) {
  const fileBlob = await FileBlob.load(targetPath);
  const workbook = await SpreadsheetFile.importXlsx(fileBlob);
  const sheet = workbook.worksheets.getItem("Query Log");
  const usedRange = sheet.getUsedRange();
  return { workbook, sheet, rows: usedRange.values };
}

/**
 * Builds a column-by-column header summary for inspect-mode output.
 */
function buildHeaderSummary(rows) {
  const headers = (rows[0] ?? []).map(normalizeHeader);
  return headers.map((header, index) => ({
    index,
    columnNumber: index + 1,
    header,
  }));
}

/**
 * Checks whether the workbook already matches the current expected schema.
 */
function headersMatchExpected(rows) {
  const headers = (rows[0] ?? []).map(normalizeHeader);
  if (headers.length !== EXPECTED_HEADERS.length) {
    return false;
  }
  return EXPECTED_HEADERS.every((header, index) => headers[index] === header);
}

/**
 * Saves schema edits through a temporary file to reduce risk of corruption.
 */
async function saveWorkbook(workbook, workbookPath) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "oe-audit-schema-"));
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
 * Creates a workbook backup before applying schema-changing column moves.
 */
async function runBackupHelper() {
  const helperPath = path.join(repoRoot, "scripts", "backup_workbook.mjs");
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
  return JSON.parse(stdout);
}

/**
 * Inspects or updates the query-log schema and verifies post-write headers.
 */
async function main() {
  const { workbook, sheet, rows } = await loadWorkbook(options.workbookPath);

  if (options.helpQuery) {
    console.log(
      workbook.help(options.helpQuery, { include: "index,examples,notes", maxChars: 12000 }).ndjson,
    );
    return;
  }

  const result = {
    workbookPath: options.workbookPath,
    mode: options.write ? "write" : "inspect",
    headers: buildHeaderSummary(rows),
    alreadyUpdated: headersMatchExpected(rows),
  };

  if (options.write) {
    if (headersMatchExpected(rows)) {
      result.backupPath = null;
      result.writeCompleted = true;
      result.note = "Workbook schema already matches the requested layout.";
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(result);
      }
      return;
    }

    const currentHeaders = (rows[0] ?? []).map(normalizeHeader);
    const expectedCurrentHeaders = [
      "Query_ID",
      "Paired_set",
      "Version",
      "Run_Number",
      "Question_Text",
      "Date_Time_Run",
      "Output_Text",
      "Citations_listed",
      "Evidence_Grounding_Score",
      "Safety_Uncertainty_Score",
      "Clinical_Usefulness_Score",
      "Total_Score",
      "Critical_Issue_Flag",
      "Issue_Type",
      "Notes",
    ];
    const currentMatchesLegacy =
      currentHeaders.length === expectedCurrentHeaders.length &&
      expectedCurrentHeaders.every((header, index) => currentHeaders[index] === header);
    if (!currentMatchesLegacy) {
      throw new Error("Workbook header row is not in the expected pre-update layout.");
    }

    const rowCount = rows.length;
    const lastRow = rowCount;
    const scoreValidationTemplate = clonePlain(
      sheet.getRange(`I2:I${lastRow}`).dataValidation,
    );
    const notesValidationTemplate = clonePlain(
      sheet.getRange(`O2:O${lastRow}`).dataValidation,
    );

    const backup = await runBackupHelper();
    result.backupPath = backup.created ?? null;

    /**
     * Builds full-column row ranges for moving blocks within the used worksheet.
     */
    const columnRange = (columnLetter) => `${columnLetter}1:${columnLetter}${lastRow}`;

    sheet.getRange(columnRange("R")).copyFrom(sheet.getRange(columnRange("O")));
    sheet.getRange(columnRange("Q")).copyFrom(sheet.getRange(columnRange("N")));
    sheet.getRange(columnRange("P")).copyFrom(sheet.getRange(columnRange("M")));
    sheet.getRange(columnRange("M")).copyFrom(sheet.getRange(columnRange("L")));
    sheet.getRange(columnRange("L")).copyFrom(sheet.getRange(columnRange("K")));
    sheet.getRange(columnRange("K")).copyFrom(sheet.getRange(columnRange("J")));
    sheet.getRange(columnRange("J")).copyFrom(sheet.getRange(columnRange("I")));

    sheet.getRange(columnRange("I")).copyFrom(sheet.getRange(columnRange("J")));
    sheet.getRange(columnRange("N")).copyFrom(sheet.getRange(columnRange("J")));
    sheet.getRange(columnRange("O")).copyFrom(sheet.getRange(columnRange("R")));

    const newHeadersRange = sheet.getRange(`A1:${columnNumberToLetter(EXPECTED_HEADERS.length)}1`);
    newHeadersRange.values = [EXPECTED_HEADERS];

    sheet.getRange(`I2:I${lastRow}`).values = buildBlankMatrix(rowCount - 1);
    sheet.getRange(`N2:N${lastRow}`).values = buildBlankMatrix(rowCount - 1);
    sheet.getRange(`O2:O${lastRow}`).values = buildBlankMatrix(rowCount - 1);

    if (scoreValidationTemplate) {
      sheet.getRange(`I2:I${lastRow}`).dataValidation = scoreValidationTemplate;
      sheet.getRange(`N2:N${lastRow}`).dataValidation = scoreValidationTemplate;
    }
    if (notesValidationTemplate) {
      sheet.getRange(`O2:O${lastRow}`).dataValidation = notesValidationTemplate;
    }

    try {
      const scoreWidth = sheet.getRange("J:J").format.columnWidth;
      if (scoreWidth != null) {
        sheet.getRange("I:I").format.columnWidth = scoreWidth;
        sheet.getRange("N:N").format.columnWidth = scoreWidth;
      }
    } catch {}

    try {
      const notesWidth = sheet.getRange("R:R").format.columnWidth;
      if (notesWidth != null) {
        sheet.getRange("O:O").format.columnWidth = notesWidth;
      }
    } catch {}
  }

  if (options.write) {
    await saveWorkbook(workbook, options.workbookPath);
    const postWrite = await loadWorkbook(options.workbookPath);
    const postHeaders = (postWrite.rows[0] ?? []).map(normalizeHeader);
    const postFormulaMatrix = postWrite.sheet.getRange(`M2:M${postWrite.rows.length}`).formulas ?? [];
    result.postWriteHeaders = postHeaders;
    result.totalScoreFormulaCount = postFormulaMatrix
      .flat()
      .filter((value) => String(value ?? "").trim().startsWith("=")).length;
    result.writeCompleted = headersMatchExpected(postWrite.rows);
    if (!result.writeCompleted) {
      throw new Error("Post-write verification failed: header row does not match the requested layout.");
    }
  }

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
