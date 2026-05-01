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
  write: argSet.has("--write"),
  json: argSet.has("--json"),
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
  sampleSize: 12,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--sample-size" && rawArgs[index + 1]) {
    options.sampleSize = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  }
}

/**
 * Formats arrays in dry-run summaries without printing an empty JSON structure.
 */
function formatList(values) {
  return values.length === 0 ? "(none)" : values.join(", ");
}

/**
 * Aligns human-readable status rows for command-line summaries.
 */
function statusLine(label, value) {
  return `${label.padEnd(26)} ${value}`;
}

/**
 * Checks whether the target workbook exists before attempting to read it.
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
 * Normalizes workbook header cells before required-column lookup.
 */
function normalizeHeader(value) {
  return String(value ?? "").trim();
}

/**
 * Normalizes workbook string cells used to build deterministic query IDs.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses workbook numeric cells into integers for paired set and run fields.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }

  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Builds the deterministic Query_ID from paired set, variant, and run number.
 */
function buildExpectedId(pairedSetValue, versionValue, runValue) {
  const pairedSet = normalizeInteger(pairedSetValue);
  const runNumber = normalizeInteger(runValue);
  const version = normalizeString(versionValue).toUpperCase();

  if (!Number.isInteger(pairedSet) || pairedSet <= 0) {
    throw new Error(`Invalid Paired_set value: ${pairedSetValue}`);
  }
  if (!/^[A-Z]$/.test(version)) {
    throw new Error(`Invalid Version value: ${versionValue}`);
  }
  if (!Number.isInteger(runNumber) || runNumber <= 0) {
    throw new Error(`Invalid Run_Number value: ${runValue}`);
  }

  return `OE-PS${String(pairedSet).padStart(2, "0")}-${version}-R${runNumber}`;
}

/**
 * Builds the header map and confirms the columns needed for ID generation exist.
 */
function getHeaderMap(rows) {
  if (!rows[0]) {
    throw new Error("Workbook is missing the header row on `Query Log`.");
  }

  const headers = rows[0].map(normalizeHeader);
  const headerMap = new Map();
  headers.forEach((header, index) => {
    if (header) {
      headerMap.set(header, index);
    }
  });

  const requiredHeaders = ["Query_ID", "Paired_set", "Version", "Run_Number"];
  const missing = requiredHeaders.filter((header) => !headerMap.has(header));
  if (missing.length > 0) {
    throw new Error(`Missing required headers in \`Query Log\`: ${missing.join(", ")}`);
  }

  return { headers, headerMap };
}

/**
 * Audits workbook rows to identify blank IDs, conflicts, duplicates, and samples.
 */
function analyzeRows(rows, sampleSize) {
  const { headers, headerMap } = getHeaderMap(rows);
  const queryIdIndex = headerMap.get("Query_ID");
  const pairedSetIndex = headerMap.get("Paired_set");
  const versionIndex = headerMap.get("Version");
  const runNumberIndex = headerMap.get("Run_Number");

  const rowDetails = [];
  const expectedIds = new Map();
  const duplicates = [];
  const samples = [];
  const conflicts = [];
  const invalidRows = [];
  let blankCount = 0;
  let alreadyCorrectCount = 0;
  let willWriteCount = 0;

  for (let rowNumber = 2; rowNumber <= rows.length; rowNumber += 1) {
    const row = rows[rowNumber - 1] ?? [];
    const existingQueryId = normalizeString(row[queryIdIndex]);

    let expectedId;
    try {
      expectedId = buildExpectedId(
        row[pairedSetIndex],
        row[versionIndex],
        row[runNumberIndex],
      );
    } catch (error) {
      invalidRows.push({
        rowNumber,
        reason: error.message,
      });
      continue;
    }

    if (expectedIds.has(expectedId)) {
      duplicates.push({
        expectedId,
        firstRow: expectedIds.get(expectedId),
        duplicateRow: rowNumber,
      });
    } else {
      expectedIds.set(expectedId, rowNumber);
    }

    const detail = {
      rowNumber,
      expectedId,
      existingQueryId: existingQueryId || null,
      action: null,
    };

    if (!existingQueryId) {
      blankCount += 1;
      willWriteCount += 1;
      detail.action = "assign";
      if (samples.length < sampleSize) {
        samples.push({
          rowNumber,
          expectedId,
          pairedSet: row[pairedSetIndex],
          version: row[versionIndex],
          runNumber: row[runNumberIndex],
        });
      }
    } else if (existingQueryId === expectedId) {
      alreadyCorrectCount += 1;
      detail.action = "keep";
    } else {
      conflicts.push({
        rowNumber,
        existingQueryId,
        expectedId,
      });
      detail.action = "conflict";
    }

    rowDetails.push(detail);
  }

  return {
    headers,
    rowDetails,
    blankCount,
    alreadyCorrectCount,
    willWriteCount,
    conflicts,
    duplicates,
    invalidRows,
    samples,
    uniqueExpectedCount: expectedIds.size,
  };
}

/**
 * Loads `Query Log.xlsx` and returns the workbook, target sheet, and used rows.
 */
async function loadWorkbook(targetPath) {
  const fileBlob = await FileBlob.load(targetPath);
  const workbook = await SpreadsheetFile.importXlsx(fileBlob);
  const sheet = workbook.worksheets.getItem("Query Log");
  const usedRange = sheet.getUsedRange();
  const rows = usedRange.values;
  return { workbook, sheet, rows };
}

/**
 * Converts row-analysis details into the compact result summary emitted by CLI.
 */
function makeResultSummary(analysis, targetPath) {
  return {
    workbookPath: targetPath,
    dataRowCount: analysis.rowDetails.length,
    blankQueryIdCount: analysis.blankCount,
    alreadyCorrectCount: analysis.alreadyCorrectCount,
    willWriteCount: analysis.willWriteCount,
    uniqueExpectedCount: analysis.uniqueExpectedCount,
    conflictCount: analysis.conflicts.length,
    duplicateExpectedCount: analysis.duplicates.length,
    invalidRowCount: analysis.invalidRows.length,
    samples: analysis.samples,
  };
}

/**
 * Creates a workbook backup before writing deterministic Query_ID values.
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
 * Saves the edited workbook through a temporary file to avoid partial writes.
 */
async function saveWorkbook(workbook, workbookPath) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "oe-audit-query-ids-"));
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
 * Prints the ID-assignment audit in an operator-friendly dry-run/write summary.
 */
function printHumanSummary(result) {
  console.log("Deterministic Query_ID assignment");
  console.log("");
  console.log(statusLine("Workbook", result.workbookPath));
  console.log(statusLine("Mode", result.mode));
  console.log(statusLine("Data rows", String(result.dataRowCount)));
  console.log(statusLine("Blank Query_ID", String(result.blankQueryIdCount)));
  console.log(statusLine("Already correct", String(result.alreadyCorrectCount)));
  console.log(statusLine("Will write", String(result.willWriteCount)));
  console.log(statusLine("Unique expected IDs", String(result.uniqueExpectedCount)));
  console.log(statusLine("Conflicts", String(result.conflictCount)));
  console.log(statusLine("Invalid rows", String(result.invalidRowCount)));
  if (result.backupPath) {
    console.log(statusLine("Backup created", result.backupPath));
  }
  if (result.conflicts.length > 0) {
    console.log("");
    console.log("Conflicts");
    for (const conflict of result.conflicts) {
      console.log(
        `  row ${conflict.rowNumber}: existing=${conflict.existingQueryId} expected=${conflict.expectedId}`,
      );
    }
  }
  if (result.invalidRows.length > 0) {
    console.log("");
    console.log("Invalid rows");
    for (const invalidRow of result.invalidRows) {
      console.log(`  row ${invalidRow.rowNumber}: ${invalidRow.reason}`);
    }
  }
  if (result.samples.length > 0) {
    console.log("");
    console.log("Sample assignments");
    for (const sample of result.samples) {
      console.log(
        `  row ${sample.rowNumber}: PS${String(sample.pairedSet).padStart(2, "0")} ${String(sample.version).toUpperCase()} R${sample.runNumber} -> ${sample.expectedId}`,
      );
    }
  }
}

/**
 * Coordinates workbook validation, optional backup, ID writeback, and verification.
 */
async function main() {
  if (!(await pathExists(options.workbookPath))) {
    throw new Error(`Workbook not found: ${options.workbookPath}`);
  }
  if (!Number.isInteger(options.sampleSize) || options.sampleSize <= 0) {
    throw new Error("`--sample-size` must be a positive integer.");
  }

  const initial = await loadWorkbook(options.workbookPath);
  const analysis = analyzeRows(initial.rows, options.sampleSize);

  const blockers = [];
  if (analysis.invalidRows.length > 0) {
    blockers.push("Workbook contains rows with invalid Paired_set, Version, or Run_Number values.");
  }
  if (analysis.duplicates.length > 0) {
    blockers.push("Deterministic Query_ID generation produced duplicate expected IDs.");
  }
  if (analysis.conflicts.length > 0) {
    blockers.push("Workbook contains nonblank Query_ID values that do not match the deterministic format.");
  }

  const result = {
    generatedAt: new Date().toISOString(),
    mode: options.write ? "write" : "dry-run",
    ...makeResultSummary(analysis, options.workbookPath),
    conflicts: analysis.conflicts,
    duplicates: analysis.duplicates,
    invalidRows: analysis.invalidRows,
    blockers,
    backupPath: null,
    writeCompleted: false,
    postWriteBlankQueryIdCount: null,
  };

  if (options.write) {
    if (blockers.length > 0) {
      throw new Error(`Cannot write Query_ID values: ${blockers.join(" ")}`);
    }

    const backup = await runBackupHelper();
    result.backupPath = backup.created;

    const finalIds = analysis.rowDetails.map((detail) => [detail.expectedId]);
    const queryIdRange = initial.sheet.getRange(`A2:A${analysis.rowDetails.length + 1}`);
    queryIdRange.values = finalIds;

    await saveWorkbook(initial.workbook, options.workbookPath);

    const postWrite = await loadWorkbook(options.workbookPath);
    const postAnalysis = analyzeRows(postWrite.rows, options.sampleSize);
    result.postWriteBlankQueryIdCount = postAnalysis.blankCount;
    result.writeCompleted = postAnalysis.blankCount === 0 && postAnalysis.conflicts.length === 0;
    if (!result.writeCompleted) {
      throw new Error(
        "Post-write verification failed: workbook still has blank or conflicting Query_ID values.",
      );
    }
  }

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHumanSummary(result);
  }

  if (!options.write && blockers.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
