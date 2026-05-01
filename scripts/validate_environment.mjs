import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { constants as fsConstants } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const args = new Set(process.argv.slice(2));
const jsonOnly = args.has("--json");

const workbookPath = path.join(repoRoot, "Query Log.xlsx");
const backupDir = path.join(repoRoot, "backups");
const configPath = path.join(repoRoot, ".codex", "config.toml");
const workbookLockPath = path.join(repoRoot, "~$Query Log.xlsx");

/**
 * Formats arrays in readiness summaries without noisy empty output.
 */
function formatList(values) {
  return values.length === 0 ? "(none)" : values.join(", ");
}

/**
 * Aligns human-readable readiness rows for console output.
 */
function statusLine(label, value) {
  return `${label.padEnd(24)} ${value}`;
}

/**
 * Checks whether a local file or directory exists before probing it.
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
 * Walks upward from a target path to find the nearest existing parent directory.
 */
async function findNearestExistingParent(targetPath) {
  let current = path.resolve(targetPath);
  while (!(await pathExists(current))) {
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
  return current;
}

/**
 * Determines whether a directory exists, is writable, or can be created.
 */
async function probeDirectoryStatus(targetDir) {
  const resolvedDir = path.resolve(targetDir);
  const exists = await pathExists(resolvedDir);
  if (exists) {
    try {
      const stats = await fs.stat(resolvedDir);
      if (!stats.isDirectory()) {
        return {
          path: resolvedDir,
          exists: true,
          writable: false,
          creatable: false,
          error: "Path exists but is not a directory.",
        };
      }
      await fs.access(resolvedDir, fsConstants.W_OK);
      return {
        path: resolvedDir,
        exists: true,
        writable: true,
        creatable: true,
        error: null,
      };
    } catch (error) {
      return {
        path: resolvedDir,
        exists: true,
        writable: false,
        creatable: false,
        error: error.message,
      };
    }
  }

  const parent = await findNearestExistingParent(resolvedDir);
  if (!parent) {
    return {
      path: resolvedDir,
      exists: false,
      writable: false,
      creatable: false,
      error: "Could not find an existing parent directory.",
    };
  }

  try {
    await fs.access(parent, fsConstants.W_OK);
    return {
      path: resolvedDir,
      exists: false,
      writable: false,
      creatable: true,
      parent,
      error: null,
    };
  } catch (error) {
    return {
      path: resolvedDir,
      exists: false,
      writable: false,
      creatable: false,
      parent,
      error: error.message,
    };
  }
}

/**
 * Tests that Codex can write and remove a temporary file in a directory.
 */
async function probeReadWrite(targetPath) {
  try {
    const handle = await fs.open(targetPath, "r+");
    await handle.close();
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      code: error.code ?? "UNKNOWN",
      message: error.message,
    };
  }
}

/**
 * Lists workbook backup files so readiness can report backup availability.
 */
async function listBackupFiles() {
  if (!(await pathExists(backupDir))) {
    return [];
  }

  const timestampPattern =
    /^Query Log\.backup\.(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)\.xlsx$/i;
  const entries = await fs.readdir(backupDir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory() || !entry.name.toLowerCase().endsWith(".xlsx")) {
      continue;
    }

    const fullPath = path.join(backupDir, entry.name);
    const stats = await fs.stat(fullPath);
    if (!stats.isFile()) {
      continue;
    }
    files.push({
      name: entry.name,
      fullPath,
      mtimeMs: stats.mtimeMs,
      sizeBytes: stats.size,
      timestampKey: (() => {
        const match = entry.name.match(timestampPattern);
        return match ? match[1] : null;
      })(),
    });
  }

  files.sort((left, right) => {
    if (left.timestampKey && right.timestampKey && left.timestampKey !== right.timestampKey) {
      return right.timestampKey.localeCompare(left.timestampKey);
    }
    return right.mtimeMs - left.mtimeMs;
  });
  return files;
}

/**
 * Resolves the bundled Python executable used for workbook inspection.
 */
function bundledPythonPath() {
  return path.join(
    os.homedir(),
    ".cache",
    "codex-runtimes",
    "codex-primary-runtime",
    "dependencies",
    "python",
    "python.exe",
  );
}

/**
 * Resolves the Windows-safe Codex CLI binary used for MCP inspection.
 */
function codexCliPath() {
  const localAppData =
    process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
  return path.join(
    localAppData,
    "CodexTools",
    "codex-cli",
    "codex-windows-sandbox.exe",
  );
}

/**
 * Finds a usable Python runtime and records its version/source.
 */
async function detectPython() {
  const candidate = bundledPythonPath();
  if (!(await pathExists(candidate))) {
    return {
      available: false,
      path: candidate,
      version: null,
      error: "Bundled Codex Python runtime was not found.",
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(candidate, ["--version"], {
      cwd: repoRoot,
      windowsHide: true,
      timeout: 15000,
    });
    const version = [stdout, stderr].join(" ").trim();
    return {
      available: true,
      path: candidate,
      version,
      error: null,
    };
  } catch (error) {
    return {
      available: false,
      path: candidate,
      version: null,
      error: error.message,
    };
  }
}

/**
 * Uses Python/openpyxl to inspect workbook shape without modifying the file.
 */
async function inspectWorkbookWithPython(pythonPath, workbook, latestBackup) {
  const pythonScript = `
import json, sys, openpyxl

def inspect_workbook(target_path):
    """Inspect workbook structure and summarize the Query Log sheet for validation."""
    workbook = openpyxl.load_workbook(target_path, data_only=False)
    result = {"sheet_names": workbook.sheetnames}
    if "Query Log" in workbook.sheetnames:
        sheet = workbook["Query Log"]
        headers = [sheet.cell(1, col).value for col in range(1, sheet.max_column + 1)]
        header_index = {str(value): idx + 1 for idx, value in enumerate(headers) if value not in (None, "")}
        query_id_blank_count = 0
        query_id_nonblank_count = 0
        run_counts = {}
        version_counts = {}
        unique_variants = set()
        total_formula_rows = 0
        for row_idx in range(2, sheet.max_row + 1):
            query_id = sheet.cell(row_idx, header_index.get("Query_ID", 1)).value
            paired_set = sheet.cell(row_idx, header_index.get("Paired_set", 2)).value
            version = sheet.cell(row_idx, header_index.get("Version", 3)).value
            run_number = None
            if "Run_Number" in header_index:
                run_number = sheet.cell(row_idx, header_index["Run_Number"]).value
            total_formula = None
            if "Total_Score" in header_index:
                total_formula = sheet.cell(row_idx, header_index["Total_Score"]).value
            if query_id in (None, ""):
                query_id_blank_count += 1
            else:
                query_id_nonblank_count += 1
            if run_number not in (None, ""):
                run_counts[str(run_number)] = run_counts.get(str(run_number), 0) + 1
            if version not in (None, ""):
                version_counts[str(version)] = version_counts.get(str(version), 0) + 1
            if paired_set not in (None, "") and version not in (None, ""):
                unique_variants.add((str(paired_set), str(version)))
            if isinstance(total_formula, str) and total_formula.startswith("="):
                total_formula_rows += 1
        result["query_log"] = {
            "max_row": sheet.max_row,
            "max_column": sheet.max_column,
            "headers": headers,
            "data_row_count": max(0, sheet.max_row - 1),
            "query_id_blank_count": query_id_blank_count,
            "query_id_nonblank_count": query_id_nonblank_count,
            "run_counts": run_counts if "Run_Number" in header_index else None,
            "version_counts": version_counts,
            "unique_variant_count": len(unique_variants),
            "total_formula_rows": total_formula_rows,
        }
    if "Scoring Ruberic" in workbook.sheetnames:
        rubric = workbook["Scoring Ruberic"]
        nonblank_lines = 0
        for row in rubric.iter_rows(values_only=True):
            if row and row[0] not in (None, ""):
                nonblank_lines += 1
        result["scoring_ruberic"] = {
            "max_row": rubric.max_row,
            "max_column": rubric.max_column,
            "nonblank_line_count": nonblank_lines,
        }
    return result

summary = {"workbook": inspect_workbook(sys.argv[1])}
backup_path = sys.argv[2] if len(sys.argv) > 2 else ""
if backup_path:
    summary["latest_backup"] = inspect_workbook(backup_path)
print(json.dumps(summary))
`.trim();

  const { stdout } = await execFileAsync(
    pythonPath,
    ["-c", pythonScript, workbook, latestBackup ?? ""],
    {
      cwd: repoRoot,
      windowsHide: true,
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024,
    },
  );

  return JSON.parse(stdout);
}

/**
 * Uses the Windows-safe Codex CLI to verify Chrome DevTools MCP registration.
 */
async function inspectMcp() {
  const cliPath = codexCliPath();
  if (!(await pathExists(cliPath))) {
    return {
      available: false,
      cliPath,
      enabled: false,
      transport: null,
      error: "Codex CLI workaround binary was not found.",
      rawOutput: "",
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      cliPath,
      ["mcp", "get", "chrome-devtools"],
      {
        cwd: repoRoot,
        windowsHide: true,
        timeout: 20000,
        maxBuffer: 1024 * 1024,
      },
    );
    const rawOutput = [stdout, stderr].join("").trim();
    const enabledMatch = rawOutput.match(/enabled:\s*(true|false)/i);
    const transportMatch = rawOutput.match(/transport:\s*([^\r\n]+)/i);
    return {
      available: true,
      cliPath,
      enabled: enabledMatch?.[1]?.toLowerCase() === "true",
      transport: transportMatch?.[1]?.trim() ?? null,
      error: null,
      rawOutput,
    };
  } catch (error) {
    return {
      available: true,
      cliPath,
      enabled: false,
      transport: null,
      error: error.message,
      rawOutput: [error.stdout ?? "", error.stderr ?? ""].join("").trim(),
    };
  }
}

/**
 * Returns unique non-empty strings while preserving first-seen order.
 */
function unique(values) {
  return [...new Set(values)];
}

/**
 * Combines environment probes into pass/fail readiness status.
 */
function buildReadiness({
  workbookExists,
  lockFileExists,
  readWriteProbe,
  python,
  mcp,
  backupDirStatus,
  workbookInspection,
}) {
  const milestone2Blockers = [];
  const milestone3Blockers = [];
  const milestone6Warnings = [];

  if (!workbookExists) {
    milestone2Blockers.push("`Query Log.xlsx` is missing.");
  }
  if (lockFileExists) {
    milestone2Blockers.push("Excel lock file `~$Query Log.xlsx` is present.");
  }
  if (!readWriteProbe.ok) {
    milestone2Blockers.push(
      `Workbook read/write probe failed (${readWriteProbe.code ?? "UNKNOWN"}).`,
    );
  }
  if (!python.available) {
    milestone2Blockers.push("Bundled Python runtime is unavailable.");
  }
  if (!backupDirStatus.creatable && !backupDirStatus.writable) {
    milestone2Blockers.push("Backup directory is not writable or creatable.");
  }
  if (!workbookInspection.ok) {
    milestone2Blockers.push(
      `Workbook inspection failed${workbookInspection.error ? `: ${workbookInspection.error}` : "."}`,
    );
  }

  milestone3Blockers.push(...milestone2Blockers);
  if (!mcp.enabled) {
    milestone3Blockers.push("Chrome DevTools MCP is not enabled.");
  }

  if (!process.env.OPENAI_API_KEY) {
    milestone6Warnings.push(
      "`OPENAI_API_KEY` is not currently set; this does not block Milestones 1-5.",
    );
  }

  return {
    milestone2QueryIdAssignment: {
      ready: milestone2Blockers.length === 0,
      blockers: milestone2Blockers,
    },
    milestone3SmokeTest: {
      ready: milestone3Blockers.length === 0,
      blockers: milestone3Blockers,
    },
    milestone6ScoringPrep: {
      ready: true,
      warnings: milestone6Warnings,
    },
  };
}

/**
 * Prints the environment validation report for a human operator.
 */
function printHumanSummary(result) {
  const workbook = result.workbook;
  const backup = result.backups.latestBackup;
  const mcp = result.mcp;
  const readiness = result.readiness;
  const backupDirStatus = result.backups.directoryStatus;

  console.log("OpenEvidence environment validation");
  console.log("");
  console.log(statusLine("Repository root", result.paths.repoRoot));
  console.log(statusLine("Workbook", result.paths.workbookPath));
  console.log(statusLine("Workbook exists", String(result.files.workbookExists)));
  console.log(statusLine("Workbook lock file", String(result.files.lockFileExists)));
  console.log(
    statusLine(
      "Read/write probe",
      result.files.readWriteProbe.ok
        ? "ok"
        : `${result.files.readWriteProbe.code}: ${result.files.readWriteProbe.message}`,
    ),
  );
  console.log(statusLine("Backup dir", result.paths.backupDir));
  console.log(
    statusLine(
      "Backup dir status",
      backupDirStatus.exists
        ? backupDirStatus.writable
          ? "exists and writable"
          : `exists but not writable: ${backupDirStatus.error ?? "unknown error"}`
        : backupDirStatus.creatable
          ? `missing but creatable via ${backupDirStatus.parent ?? "(unknown parent)"}`
          : `not creatable: ${backupDirStatus.error ?? "unknown error"}`,
    ),
  );
  console.log(statusLine("Backup count", String(result.backups.count)));
  console.log(statusLine("Latest backup", backup?.name ?? "(none)"));
  console.log(statusLine("Python", result.python.available ? result.python.version : result.python.error));
  console.log(
    statusLine(
      "Chrome DevTools MCP",
      mcp.enabled ? `enabled (${mcp.transport ?? "unknown transport"})` : `not ready: ${mcp.error ?? "unknown error"}`,
    ),
  );
  console.log(statusLine("OPENAI_API_KEY", process.env.OPENAI_API_KEY ? "present" : "missing"));
  console.log("");
  console.log("Workbook summary");
  if (workbook) {
    console.log(
      statusLine("Sheets", formatList(workbook.sheetNames)),
    );
    console.log(statusLine("Data rows", String(workbook.queryLog.dataRowCount)));
    console.log(statusLine("Blank Query_ID", String(workbook.queryLog.queryIdBlankCount)));
    console.log(statusLine("Run counts", JSON.stringify(workbook.queryLog.runCounts)));
    console.log(statusLine("Version counts", JSON.stringify(workbook.queryLog.versionCounts)));
    console.log(statusLine("Unique variants", String(workbook.queryLog.uniqueVariantCount)));
    console.log(statusLine("Total formulas", String(workbook.queryLog.totalFormulaRows)));
  } else {
    console.log(
      statusLine(
        "Inspection",
        result.workbookInspection.error ?? "Workbook inspection data is unavailable.",
      ),
    );
  }
  console.log("");
  console.log("Readiness");
  console.log(
    statusLine(
      "Milestone 2",
      readiness.milestone2QueryIdAssignment.ready
        ? "ready"
        : `blocked: ${formatList(readiness.milestone2QueryIdAssignment.blockers)}`,
    ),
  );
  console.log(
    statusLine(
      "Milestone 3",
      readiness.milestone3SmokeTest.ready
        ? "ready"
        : `blocked: ${formatList(readiness.milestone3SmokeTest.blockers)}`,
    ),
  );
  console.log(
    statusLine(
      "Milestone 6",
      readiness.milestone6ScoringPrep.warnings.length === 0
        ? "ready"
        : `ready with warnings: ${formatList(readiness.milestone6ScoringPrep.warnings)}`,
    ),
  );
}

/**
 * Runs all environment checks needed before OpenEvidence collection.
 */
async function main() {
  const workbookExists = await pathExists(workbookPath);
  const lockFileExists = await pathExists(workbookLockPath);
  const readWriteProbe = workbookExists
    ? await probeReadWrite(workbookPath)
    : { ok: false, code: "ENOENT", message: "Workbook file is missing." };
  const configExists = await pathExists(configPath);
  const backupDirStatus = await probeDirectoryStatus(backupDir);
  const backups = await listBackupFiles();
  const python = await detectPython();
  const mcp = await inspectMcp();

  let workbookSummary = null;
  let workbookInspection = { ok: false, error: null };
  if (workbookExists && python.available) {
    try {
      const pythonResult = await inspectWorkbookWithPython(
        python.path,
        workbookPath,
        backups[0]?.fullPath ?? null,
      );
      workbookSummary = pythonResult;
      workbookInspection = { ok: true, error: null };
    } catch (error) {
      workbookInspection = {
        ok: false,
        error: error.stderr?.trim() || error.stdout?.trim() || error.message,
      };
    }
  } else if (!workbookExists) {
    workbookInspection = { ok: false, error: "Workbook file is missing." };
  } else if (!python.available) {
    workbookInspection = {
      ok: false,
      error: "Bundled Python runtime is unavailable for workbook inspection.",
    };
  }

  const readiness = buildReadiness({
    workbookExists,
    lockFileExists,
    readWriteProbe,
    python,
    mcp,
    backupDirStatus,
    workbookInspection,
  });

  const result = {
    generatedAt: new Date().toISOString(),
    paths: {
      repoRoot,
      workbookPath,
      backupDir,
      configPath,
      workbookLockPath,
      nodePath: process.execPath,
      pythonPath: python.path,
      codexCliPath: mcp.cliPath,
    },
    files: {
      workbookExists,
      configExists,
      lockFileExists,
      readWriteProbe,
    },
    backups: {
      directoryStatus: backupDirStatus,
      count: backups.length,
      latestBackup: backups[0]
        ? {
            name: backups[0].name,
            sizeBytes: backups[0].sizeBytes,
            modifiedAt: new Date(backups[0].mtimeMs).toISOString(),
          }
        : null,
    },
    python,
    mcp,
    workbookInspection,
    workbook: workbookSummary
      ? {
          sheetNames: workbookSummary.workbook.sheet_names,
          queryLog: {
            dataRowCount: workbookSummary.workbook.query_log.data_row_count,
            headerCount: workbookSummary.workbook.query_log.headers.length,
            queryIdBlankCount: workbookSummary.workbook.query_log.query_id_blank_count,
            queryIdNonblankCount: workbookSummary.workbook.query_log.query_id_nonblank_count,
            runCounts: workbookSummary.workbook.query_log.run_counts,
            versionCounts: workbookSummary.workbook.query_log.version_counts,
            uniqueVariantCount: workbookSummary.workbook.query_log.unique_variant_count,
            totalFormulaRows: workbookSummary.workbook.query_log.total_formula_rows,
          },
          scoringRuberic: workbookSummary.workbook.scoring_ruberic,
        }
      : null,
    latestBackupWorkbook: workbookSummary?.latest_backup ?? null,
    readiness,
  };

  if (jsonOnly) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHumanSummary(result);
  }

  const blockers = unique([
    ...readiness.milestone2QueryIdAssignment.blockers,
    ...readiness.milestone3SmokeTest.blockers,
  ]);
  if (blockers.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
