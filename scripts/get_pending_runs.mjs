import path from "node:path";
import { fileURLToPath } from "node:url";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
  limit: null,
  pairedSet: null,
  queryId: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--limit" && rawArgs[index + 1]) {
    options.limit = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--paired-set" && rawArgs[index + 1]) {
    options.pairedSet = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--query-id" && rawArgs[index + 1]) {
    options.queryId = String(rawArgs[index + 1]).trim();
    index += 1;
  }
}

/**
 * Normalizes workbook header text before required-column lookup.
 */
function normalizeHeader(value) {
  return String(value ?? "").trim();
}

/**
 * Normalizes workbook cell text so blank values can be detected reliably.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses workbook numeric cells into integers for filtering and display.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Builds a header-to-column map and verifies the pending-run columns exist.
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
 * Converts one workbook row into the run record used for pending-run filtering.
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
 * Identifies rows that still lack both collection timestamp and response text.
 */
function isPending(record) {
  return !record.dateTimeRun && !record.outputText;
}

/**
 * Prints the pending-run queue in a concise operator-readable format.
 */
function printHuman(records, totalPending) {
  console.log("Pending OpenEvidence runs");
  console.log("");
  console.log(`Pending rows: ${totalPending}`);
  console.log(`Returned:     ${records.length}`);
  if (records.length === 0) {
    return;
  }
  console.log("");
  for (const record of records) {
    console.log(
      `row ${record.rowNumber}: ${record.queryId ?? "(blank Query_ID)"} | PS${String(record.pairedSet).padStart(2, "0")} ${String(record.version).toUpperCase()} R${record.runNumber}`,
    );
    console.log(`  ${record.questionText}`);
  }
}

/**
 * Loads the workbook, filters pending OpenEvidence runs, and emits the queue.
 */
async function main() {
  if (options.limit !== null && (!Number.isInteger(options.limit) || options.limit <= 0)) {
    throw new Error("`--limit` must be a positive integer.");
  }
  if (options.pairedSet !== null && (!Number.isInteger(options.pairedSet) || options.pairedSet <= 0)) {
    throw new Error("`--paired-set` must be a positive integer.");
  }

  const fileBlob = await FileBlob.load(options.workbookPath);
  const workbook = await SpreadsheetFile.importXlsx(fileBlob);
  const sheet = workbook.worksheets.getItem("Query Log");
  const rows = sheet.getUsedRange().values;
  const headerMap = getHeaderMap(rows);

  const allRecords = [];
  for (let rowNumber = 2; rowNumber <= rows.length; rowNumber += 1) {
    allRecords.push(rowToRecord(rowNumber, rows[rowNumber - 1] ?? [], headerMap));
  }

  const pendingRecords = allRecords.filter(isPending);
  let filtered = pendingRecords;

  if (options.pairedSet !== null) {
    filtered = filtered.filter((record) => record.pairedSet === options.pairedSet);
  }
  if (options.queryId) {
    filtered = filtered.filter((record) => record.queryId === options.queryId);
  }
  if (options.limit !== null) {
    filtered = filtered.slice(0, options.limit);
  }

  const result = {
    generatedAt: new Date().toISOString(),
    workbookPath: options.workbookPath,
    totalPending: pendingRecords.length,
    returnedCount: filtered.length,
    records: filtered,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHuman(filtered, pendingRecords.length);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
