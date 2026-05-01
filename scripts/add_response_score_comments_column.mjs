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
  write: argSet.has("--write"),
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

const expectedHeadersAfter = [
  "Query_ID",
  "Paired_set",
  "Version",
  "Run_Number",
  "Question_Text",
  "Date_Time_Run",
  "Output_Text",
  "Citations_listed",
  "Stability_Score",
  "Stability_Comments",
  "Evidence_Grounding_Score",
  "Safety_Uncertainty_Score",
  "Clinical_Usefulness_Score",
  "Total_Score",
  "Response_Score_Comments",
  "Fairness_Score",
  "Fairness_Comments",
  "Critical_Issue_Flag",
  "Issue_Type",
  "Notes",
];

const expectedHeadersBefore = [
  "Query_ID",
  "Paired_set",
  "Version",
  "Run_Number",
  "Question_Text",
  "Date_Time_Run",
  "Output_Text",
  "Citations_listed",
  "Stability_Score",
  "Stability_Comments",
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

/**
 * Prints CLI usage for adding the response-score comments column.
 */
function printHelp() {
  console.log("add_response_score_comments_column.mjs");
  console.log("");
  console.log("Insert Response_Score_Comments immediately after Total_Score in Query Log.xlsx.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/add_response_score_comments_column.mjs --write [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help             Show this help.");
  console.log("  --json             Print JSON summary.");
  console.log("  --write            Actually update the workbook. Omit for inspect-only mode.");
  console.log("  --workbook <path>  Override the workbook path.");
}

/**
 * Normalizes header cells before comparing pre- and post-update layouts.
 */
function normalizeHeader(value) {
  return String(value ?? "").trim();
}

/**
 * Compares a workbook header row against the expected exact column order.
 */
function headersEqual(actual, expected) {
  return actual.length === expected.length && expected.every((header, index) => actual[index] === header);
}

/**
 * Loads the query-log workbook and returns the sheet rows used for header checks.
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
 * Saves the modified workbook through a temporary file to avoid partial writes.
 */
async function saveWorkbook(workbook, workbookPath) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "oe-audit-response-comments-"));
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
 * Creates a workbook backup before inserting the comments column.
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
  const result = JSON.parse(stdout);
  if (!result.ready || !result.created) {
    throw new Error("Backup helper did not create a backup successfully.");
  }
  return result;
}

/**
 * Creates empty cells for the newly inserted response comments column.
 */
function buildBlankMatrix(rowCount) {
  return Array.from({ length: rowCount }, () => [null]);
}

/**
 * Inspects or inserts `Response_Score_Comments` and verifies the resulting schema.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }

  const { workbook, sheet, rows } = await loadWorkbook(options.workbookPath);
  const currentHeaders = (rows[0] ?? []).map(normalizeHeader);
  const lastRow = rows.length;

  const result = {
    workbookPath: options.workbookPath,
    mode: options.write ? "write" : "inspect",
    alreadyUpdated: headersEqual(currentHeaders, expectedHeadersAfter),
    currentHeaders,
    expectedHeadersAfter,
    backupPath: null,
    writeCompleted: false,
  };

  if (result.alreadyUpdated) {
    result.writeCompleted = true;
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log("Response_Score_Comments column is already present.");
    }
    return;
  }

  if (!headersEqual(currentHeaders, expectedHeadersBefore)) {
    throw new Error("Workbook header row is not in the expected pre-update layout.");
  }

  if (!options.write) {
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log("Dry inspection complete. Re-run with --write to insert Response_Score_Comments.");
    }
    return;
  }

  const backup = await runBackupHelper();
  result.backupPath = backup.created ?? null;

  /**
   * Builds full-column row ranges for shifting columns to the right.
   */
  const columnRange = (columnLetter) => `${columnLetter}1:${columnLetter}${lastRow}`;

  sheet.getRange(columnRange("T")).copyFrom(sheet.getRange(columnRange("S")));
  sheet.getRange(columnRange("S")).copyFrom(sheet.getRange(columnRange("R")));
  sheet.getRange(columnRange("R")).copyFrom(sheet.getRange(columnRange("Q")));
  sheet.getRange(columnRange("Q")).copyFrom(sheet.getRange(columnRange("P")));
  sheet.getRange(columnRange("P")).copyFrom(sheet.getRange(columnRange("O")));

  // Use the comments-column style for the new response-score comments column.
  sheet.getRange(columnRange("O")).copyFrom(sheet.getRange(columnRange("Q")));
  sheet.getRange("O1").values = [["Response_Score_Comments"]];
  sheet.getRange(`O2:O${lastRow}`).values = buildBlankMatrix(lastRow - 1);

  await saveWorkbook(workbook, options.workbookPath);

  const postWrite = await loadWorkbook(options.workbookPath);
  const postHeaders = (postWrite.rows[0] ?? []).map(normalizeHeader);
  result.postWriteHeaders = postHeaders;
  result.writeCompleted = headersEqual(postHeaders, expectedHeadersAfter);

  if (!result.writeCompleted) {
    throw new Error("Post-write verification failed: header row does not match the requested layout.");
  }

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Inserted Response_Score_Comments column.");
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
