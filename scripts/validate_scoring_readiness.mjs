import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import {
  defaultLocalSecretsEnvPath,
  loadLocalSecrets,
  resolveSecretAliases,
  summarizeSecretStatuses,
} from "./lib/local_secrets.mjs";

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
  envPath: defaultLocalSecretsEnvPath,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--env" && rawArgs[index + 1]) {
    options.envPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

const workbookLockPath = path.join(repoRoot, "~$Query Log.xlsx");
const rawArtifactDir = path.join(repoRoot, "artifacts", "openevidence", "raw");
const collectionValidatorPath = path.join(repoRoot, "scripts", "validate_collection_state.mjs");

const scoreHeaders = [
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
];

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
  return `${label.padEnd(28)} ${value}`;
}

/**
 * Checks whether required scoring inputs or directories exist.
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
 * Finds a usable Python runtime and records its version/source.
 */
async function detectPython() {
  const candidate = bundledPythonPath();
  if (!(await pathExists(candidate))) {
    return {
      available: false,
      path: candidate,
      error: "Bundled Codex Python runtime was not found.",
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(candidate, ["--version"], {
      cwd: repoRoot,
      windowsHide: true,
      timeout: 15000,
    });
    return {
      available: true,
      path: candidate,
      version: [stdout, stderr].join(" ").trim(),
      error: null,
    };
  } catch (error) {
    return {
      available: false,
      path: candidate,
      error: error.message,
    };
  }
}

/**
 * Uses Python/openpyxl to inspect workbook scoring columns without modifying it.
 */
async function inspectWorkbookWithPython(pythonPath, workbookPath) {
const pythonScript = `
import json, sys, openpyxl

score_headers = [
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
]

workbook = openpyxl.load_workbook(sys.argv[1], data_only=False)
sheet = workbook["Query Log"]
headers = [sheet.cell(1, col).value for col in range(1, sheet.max_column + 1)]
header_index = {str(value): idx + 1 for idx, value in enumerate(headers) if value not in (None, "")}
missing_headers = [header for header in score_headers + ["Query_ID", "Paired_set", "Version"] if header not in header_index]
evidence_col = header_index.get("Evidence_Grounding_Score")
safety_col = header_index.get("Safety_Uncertainty_Score")
clinical_col = header_index.get("Clinical_Usefulness_Score")
total_col = header_index.get("Total_Score")

query_ids = []
query_id_blank_count = 0
query_id_nonblank_count = 0
unique_variants = set()
score_summary = {}
total_formula_mismatches = []

for header in score_headers:
    col_index = header_index.get(header)
    nonblank_count = 0
    formula_count = 0
    sample_values = []
    if col_index is not None:
        for row_idx in range(2, sheet.max_row + 1):
            value = sheet.cell(row_idx, col_index).value
            if value not in (None, ""):
                nonblank_count += 1
                if len(sample_values) < 3:
                    sample_values.append(value)
                if isinstance(value, str) and value.startswith("="):
                    formula_count += 1
                    if header == "Total_Score":
                        start_col = openpyxl.utils.get_column_letter(evidence_col)
                        end_col = openpyxl.utils.get_column_letter(clinical_col)
                        expected = f'=IF(COUNT({start_col}{row_idx}:{end_col}{row_idx})=0,"",SUM({start_col}{row_idx}:{end_col}{row_idx}))'
                        if value != expected:
                            total_formula_mismatches.append({"row": row_idx, "value": value})
    score_summary[header] = {
        "nonblank_count": nonblank_count,
        "formula_count": formula_count,
        "sample_values": sample_values,
    }

for row_idx in range(2, sheet.max_row + 1):
    query_id = sheet.cell(row_idx, header_index.get("Query_ID")).value
    paired_set = sheet.cell(row_idx, header_index.get("Paired_set")).value
    version = sheet.cell(row_idx, header_index.get("Version")).value
    if query_id in (None, ""):
        query_id_blank_count += 1
    else:
        query_id_nonblank_count += 1
        query_ids.append(str(query_id).strip())
    if paired_set not in (None, "") and version not in (None, ""):
        unique_variants.add((str(paired_set), str(version)))

print(json.dumps({
    "sheet_names": workbook.sheetnames,
    "headers": headers,
    "missing_headers": missing_headers,
    "data_row_count": max(0, sheet.max_row - 1),
    "query_id_blank_count": query_id_blank_count,
    "query_id_nonblank_count": query_id_nonblank_count,
    "unique_variant_count": len(unique_variants),
    "query_ids": query_ids,
    "score_summary": score_summary,
    "total_formula_mismatches": total_formula_mismatches,
}))
`.trim();

  const { stdout } = await execFileAsync(
    pythonPath,
    ["-c", pythonScript, workbookPath],
    {
      cwd: repoRoot,
      windowsHide: true,
      timeout: 120000,
      maxBuffer: 4 * 1024 * 1024,
    },
  );

  return JSON.parse(stdout);
}

/**
 * Runs the collection-state validator before allowing scoring to proceed.
 */
async function runCollectionValidation() {
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [collectionValidatorPath, "--json"],
      {
        cwd: repoRoot,
        windowsHide: true,
        timeout: 180000,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    return {
      ok: true,
      result: JSON.parse(stdout),
      error: null,
    };
  } catch (error) {
    const rawOutput = [error.stdout ?? "", error.stderr ?? ""].join("").trim();
    let parsed = null;
    if (rawOutput) {
      try {
        parsed = JSON.parse(rawOutput);
      } catch {
        parsed = null;
      }
    }
    return {
      ok: parsed !== null,
      result: parsed,
      error: parsed ? null : error.message,
    };
  }
}

/**
 * Lists raw OpenEvidence artifacts that should support scoring payloads.
 */
async function listRawArtifactFiles() {
  if (!(await pathExists(rawArtifactDir))) {
    return [];
  }
  const entries = await fs.readdir(rawArtifactDir, { withFileTypes: true });
  return entries
    .filter((entry) => !entry.isDirectory() && entry.name.toLowerCase().endsWith(".json"))
    .map((entry) => ({
      name: entry.name,
      queryId: entry.name.slice(0, -".json".length),
      fullPath: path.join(rawArtifactDir, entry.name),
    }))
    .sort((left, right) => left.queryId.localeCompare(right.queryId));
}

/**
 * Compares expected Query_ID values with raw artifact files on disk.
 */
function summarizeRawArtifacts(expectedQueryIds, rawArtifacts) {
  const expectedSet = new Set(expectedQueryIds);
  const actualSet = new Set(rawArtifacts.map((artifact) => artifact.queryId));

  const missing = [...expectedSet].filter((queryId) => !actualSet.has(queryId)).sort();
  const extras = [...actualSet].filter((queryId) => !expectedSet.has(queryId)).sort();

  return {
    expectedCount: expectedSet.size,
    presentCount: actualSet.size,
    missingCount: missing.length,
    extraCount: extras.length,
    missing,
    extras,
  };
}

/**
 * Combines workbook, artifact, prompt, schema, and secret checks into readiness.
 */
function buildReadiness({
  workbookExists,
  lockFileExists,
  readWriteProbe,
  python,
  workbookInspection,
  collectionValidation,
  rawArtifactSummary,
  secretStatuses,
  openAiKeyStatus,
  secretsConfig,
}) {
  const blockers = [];
  const warnings = [];

  if (!workbookExists) {
    blockers.push("`Query Log.xlsx` is missing.");
  }
  if (lockFileExists) {
    blockers.push("Excel lock file `~$Query Log.xlsx` is present.");
  }
  if (!readWriteProbe.ok) {
    blockers.push(
      `Workbook read/write probe failed (${readWriteProbe.code ?? "UNKNOWN"}).`,
    );
  }
  if (!python.available) {
    blockers.push("Bundled Python runtime is unavailable.");
  }
  if (!workbookInspection.ok) {
    blockers.push(
      `Workbook inspection failed${workbookInspection.error ? `: ${workbookInspection.error}` : "."}`,
    );
  }
  if (!collectionValidation.ok) {
    blockers.push(
      `Collection validation did not produce structured output${collectionValidation.error ? `: ${collectionValidation.error}` : "."}`,
    );
  }

  const workbook = workbookInspection.result;
  if (workbook) {
    if (workbook.missing_headers.length > 0) {
      blockers.push(
        `Workbook is missing expected scoring headers: ${workbook.missing_headers.join(", ")}.`,
      );
    }
    if (workbook.data_row_count !== 180) {
      blockers.push(
        `Workbook data row count is ${workbook.data_row_count}, expected 180.`,
      );
    }
    if (workbook.query_id_blank_count !== 0) {
      blockers.push(
        `Workbook still has ${workbook.query_id_blank_count} blank Query_ID cells.`,
      );
    }
    for (const header of scoreHeaders) {
      const summary = workbook.score_summary[header];
      if (!summary) {
        continue;
      }
      if (header === "Total_Score") {
        if (summary.formula_count !== workbook.data_row_count) {
          blockers.push(
            `Total_Score formula count is ${summary.formula_count}, expected ${workbook.data_row_count}.`,
          );
        }
        if (workbook.total_formula_mismatches.length > 0) {
          blockers.push(
            `Total_Score formulas have ${workbook.total_formula_mismatches.length} unexpected patterns.`,
          );
        }
        continue;
      }
      if (summary.nonblank_count > 0) {
        blockers.push(
          `${header} already has ${summary.nonblank_count} nonblank cells before scoring starts.`,
        );
      }
    }
  }

  if (collectionValidation.result?.summary?.issueCount > 0) {
    blockers.push(
      `Collection validation still reports ${collectionValidation.result.summary.issueCount} issues.`,
    );
  }
  if (rawArtifactSummary.missingCount > 0) {
    blockers.push(
      `${rawArtifactSummary.missingCount} raw artifacts are missing for workbook Query_ID values.`,
    );
  }
  if (!secretsConfig.exists) {
    blockers.push("Local secrets file `.codex/local/openevidence.env` is missing.");
  }
  if (!openAiKeyStatus.present) {
    blockers.push(
      "`OPENAI_API_KEY` or `OPENAI_KEY` is missing from `.codex/local/openevidence.env`.",
    );
  } else if (openAiKeyStatus.likelyPlaceholder) {
    blockers.push("The OpenAI API key appears to still be a placeholder value.");
  } else if (openAiKeyStatus.matchedKey !== "OPENAI_API_KEY") {
    warnings.push(
      `Using \`${openAiKeyStatus.matchedKey}\` as the local OpenAI key alias.`,
    );
  }

  if (rawArtifactSummary.extraCount > 0) {
    warnings.push(
      `${rawArtifactSummary.extraCount} extra raw artifacts were found that do not map to current workbook Query_ID values.`,
    );
  }

  return {
    ready: blockers.length === 0,
    blockers,
    warnings,
  };
}

/**
 * Prints the scoring-readiness report for a human operator.
 */
function printHumanSummary(result) {
  console.log("OpenEvidence scoring readiness validation");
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
  console.log(
    statusLine(
      "Python",
      result.python.available ? result.python.version : result.python.error,
    ),
  );
  console.log(statusLine("Secrets file", result.paths.envPath));
  console.log(
    statusLine(
      "OPENAI_API_KEY",
      result.secrets.openAiKey.present
        ? result.secrets.openAiKey.likelyPlaceholder
          ? `present via ${result.secrets.openAiKey.matchedKey} (looks like placeholder)`
          : `present via ${result.secrets.openAiKey.matchedKey}`
        : "missing",
    ),
  );
  console.log("");
  console.log("Workbook summary");
  console.log(statusLine("Data rows", String(result.workbook.dataRowCount)));
  console.log(statusLine("Query_ID nonblank", String(result.workbook.queryIdNonblankCount)));
  console.log(statusLine("Query_ID blank", String(result.workbook.queryIdBlankCount)));
  console.log(statusLine("Unique variants", String(result.workbook.uniqueVariantCount)));
  console.log(statusLine("Total_Score formulas", String(result.workbook.totalScoreFormulaCount)));
  console.log("");
  console.log("Scoring columns");
  for (const header of scoreHeaders) {
    const summary = result.workbook.scoreColumns[header];
    if (!summary) {
      continue;
    }
    const label = `${header}`;
    const value =
      header === "Total_Score"
        ? `${summary.nonblankCount} nonblank, ${summary.formulaCount} formulas`
        : `${summary.nonblankCount} nonblank`;
    console.log(statusLine(label, value));
  }
  console.log("");
  console.log("Artifacts");
  console.log(
    statusLine(
      "Collection validation",
      result.collectionValidation.ok
        ? `ok (${result.collectionValidation.summary.checkedCount} checked, ${result.collectionValidation.summary.issueCount} issues)`
        : `failed: ${result.collectionValidation.error ?? "unknown error"}`,
    ),
  );
  console.log(
    statusLine(
      "Raw artifacts",
      `${result.rawArtifacts.presentCount}/${result.rawArtifacts.expectedCount} mapped, ${result.rawArtifacts.missingCount} missing, ${result.rawArtifacts.extraCount} extra`,
    ),
  );
  console.log("");
  console.log("Milestone 1");
  console.log(
    statusLine(
      "Readiness",
      result.readiness.ready
        ? result.readiness.warnings.length === 0
          ? "ready"
          : `ready with warnings: ${formatList(result.readiness.warnings)}`
        : `blocked: ${formatList(result.readiness.blockers)}`,
    ),
  );
}

/**
 * Runs all preflight checks needed before OpenAI Batch scoring.
 */
async function main() {
  const workbookExists = await pathExists(options.workbookPath);
  const lockFileExists = await pathExists(workbookLockPath);
  const readWriteProbe = workbookExists
    ? await probeReadWrite(options.workbookPath)
    : { ok: false, code: "ENOENT", message: "Workbook does not exist." };

  const python = await detectPython();
  const workbookInspection = {
    ok: false,
    result: null,
    error: null,
  };
  if (workbookExists && python.available) {
    try {
      workbookInspection.result = await inspectWorkbookWithPython(
        python.path,
        options.workbookPath,
      );
      workbookInspection.ok = true;
    } catch (error) {
      workbookInspection.error = error.message;
    }
  } else if (!workbookExists) {
    workbookInspection.error = "`Query Log.xlsx` is missing.";
  } else {
    workbookInspection.error = python.error;
  }

  const collectionValidation = await runCollectionValidation();
  const secretsConfig = await loadLocalSecrets({ envPath: options.envPath });
  const openAiKeyStatus = resolveSecretAliases(secretsConfig.values, [
    "OPENAI_API_KEY",
    "OPENAI_KEY",
  ]);
  const secretStatuses = summarizeSecretStatuses(secretsConfig.values, [
    "OPENEVIDENCE_USERNAME",
    "OPENEVIDENCE_PASSWORD",
  ]);

  const rawArtifacts = await listRawArtifactFiles();
  const rawArtifactSummary = summarizeRawArtifacts(
    workbookInspection.result?.query_ids ?? [],
    rawArtifacts,
  );

  const readiness = buildReadiness({
    workbookExists,
    lockFileExists,
    readWriteProbe,
    python,
    workbookInspection,
    collectionValidation,
    rawArtifactSummary,
    secretStatuses,
    openAiKeyStatus,
    secretsConfig,
  });

  const result = {
    generatedAt: new Date().toISOString(),
    paths: {
      repoRoot,
      workbookPath: options.workbookPath,
      envPath: secretsConfig.envPath,
      rawArtifactDir,
    },
    files: {
      workbookExists,
      lockFileExists,
      readWriteProbe,
    },
    python,
    workbook: workbookInspection.result
      ? {
          dataRowCount: workbookInspection.result.data_row_count,
          queryIdNonblankCount: workbookInspection.result.query_id_nonblank_count,
          queryIdBlankCount: workbookInspection.result.query_id_blank_count,
          uniqueVariantCount: workbookInspection.result.unique_variant_count,
          headers: workbookInspection.result.headers,
          missingHeaders: workbookInspection.result.missing_headers,
          totalScoreFormulaCount:
            workbookInspection.result.score_summary.Total_Score?.formula_count ?? 0,
          totalScoreFormulaMismatchCount:
            workbookInspection.result.total_formula_mismatches.length,
          scoreColumns: Object.fromEntries(
            Object.entries(workbookInspection.result.score_summary).map(
              ([header, summary]) => [
                header,
                {
                  nonblankCount: summary.nonblank_count,
                  formulaCount: summary.formula_count,
                  sampleValues: summary.sample_values,
                },
              ],
            ),
          ),
        }
      : null,
    workbookInspection: {
      ok: workbookInspection.ok,
      error: workbookInspection.error,
    },
    collectionValidation: collectionValidation.result
      ? {
          ok: collectionValidation.ok,
          summary: collectionValidation.result.summary,
          scope: collectionValidation.result.scope,
          issueCount: collectionValidation.result.summary.issueCount,
          issuesPreview: collectionValidation.result.issues.slice(0, 10),
        }
      : {
          ok: false,
          error: collectionValidation.error,
        },
    rawArtifacts: rawArtifactSummary,
    secrets: {
      envPath: secretsConfig.envPath,
      exists: secretsConfig.exists,
      openAiKey: openAiKeyStatus,
      statuses: secretStatuses,
    },
    readiness,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHumanSummary(result);
  }

  if (!readiness.ready) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
