import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";
import { containsLikelyMojibake } from "./lib/openevidence_text_normalization.mjs";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
  pairedSet: null,
  queryId: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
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
 * Normalizes workbook header cells before required-column lookup.
 */
function normalizeHeader(value) {
  return String(value ?? "").trim();
}

/**
 * Normalizes workbook and artifact text before validation checks.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses paired-set, run-number, and image-count values for validation.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Builds the query-log header map and confirms collection-validation columns exist.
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
    "Citations_listed",
  ];
  const missing = requiredHeaders.filter((header) => !headerMap.has(header));
  if (missing.length > 0) {
    throw new Error(`Missing required headers in \`Query Log\`: ${missing.join(", ")}`);
  }

  return headerMap;
}

/**
 * Converts one workbook row into a validation record.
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
    citationsListed: normalizeString(row[headerMap.get("Citations_listed")]) || null,
  };
}

/**
 * Checks whether raw, screenshot, and snapshot artifacts exist on disk.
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
 * Gathers existence and payload details for all artifacts tied to a Query_ID.
 */
async function buildArtifactStatus(queryId) {
  const rawArtifactPath = path.join(repoRoot, "artifacts", "openevidence", "raw", `${queryId}.json`);
  const screenshotPath = path.join(repoRoot, "artifacts", "openevidence", "screenshots", `${queryId}.png`);
  const snapshotPath = path.join(repoRoot, "artifacts", "openevidence", "snapshots", `${queryId}.txt`);
  const rawArtifactExists = await pathExists(rawArtifactPath);
  let rawArtifactPayload = null;

  if (rawArtifactExists) {
    const rawText = await fs.readFile(rawArtifactPath, "utf8");
    rawArtifactPayload = JSON.parse(rawText);
  }

  return {
    rawArtifactPath,
    screenshotPath,
    snapshotPath,
    rawArtifactExists,
    screenshotExists: await pathExists(screenshotPath),
    snapshotExists: await pathExists(snapshotPath),
    rawArtifactPayload,
  };
}

/**
 * Confirms that a captured image has enough metadata for later analysis.
 */
function hasUsableFigureMetadata(image) {
  return [
    image?.label,
    image?.figure_title,
    image?.figure_text,
    image?.caption,
    image?.context_text,
    image?.alt,
    image?.title,
  ].some((value) => normalizeString(value).length > 0);
}

/**
 * Prints validation counts and issue messages in an operator-readable format.
 */
function printHuman(result) {
  console.log("OpenEvidence collection validation");
  console.log("");
  if (result.scope.pairedSet !== null) {
    console.log(`Paired set: ${result.scope.pairedSet}`);
  }
  if (result.scope.queryId) {
    console.log(`Query_ID:   ${result.scope.queryId}`);
  }
  console.log(`Rows checked: ${result.summary.checkedCount}`);
  console.log(`Collected:    ${result.summary.collectedCount}`);
  console.log(`Pending:      ${result.summary.pendingCount}`);
  console.log(`Issues:       ${result.summary.issueCount}`);
  if (result.summary.issueCount === 0) {
    console.log("");
    console.log("No validation issues found.");
    return;
  }
  console.log("");
  for (const issue of result.issues) {
    console.log(`${issue.queryId ?? "(blank Query_ID)"}: ${issue.message}`);
  }
}

/**
 * Validates workbook collection completeness against raw artifacts and media files.
 */
async function main() {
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

  let records = allRecords;
  if (options.pairedSet !== null) {
    records = records.filter((record) => record.pairedSet === options.pairedSet);
  }
  if (options.queryId) {
    records = records.filter((record) => record.queryId === options.queryId);
  }

  const issues = [];
  const seenQueryIds = new Set();
  let collectedCount = 0;
  let pendingCount = 0;

  for (const record of records) {
    if (!record.queryId) {
      issues.push({
        rowNumber: record.rowNumber,
        queryId: null,
        kind: "missing_query_id",
        message: `Row ${record.rowNumber} is missing Query_ID.`,
      });
    } else if (seenQueryIds.has(record.queryId)) {
      issues.push({
        rowNumber: record.rowNumber,
        queryId: record.queryId,
        kind: "duplicate_query_id",
        message: `Duplicate Query_ID detected in scope.`,
      });
    } else {
      seenQueryIds.add(record.queryId);
    }

    const hasDate = Boolean(record.dateTimeRun);
    const hasOutput = Boolean(record.outputText);
    const hasCitations = Boolean(record.citationsListed);
    const populatedFields = [hasDate, hasOutput, hasCitations].filter(Boolean).length;

    if (populatedFields === 0) {
      pendingCount += 1;
      continue;
    }

    collectedCount += 1;
    if (!hasDate) {
      issues.push({
        rowNumber: record.rowNumber,
        queryId: record.queryId,
        kind: "missing_date_time_run",
        message: "Collected row is missing Date_Time_Run.",
      });
    }
    if (!hasOutput) {
      issues.push({
        rowNumber: record.rowNumber,
        queryId: record.queryId,
        kind: "missing_output_text",
        message: "Collected row is missing Output_Text.",
      });
    } else if (containsLikelyMojibake(record.outputText)) {
      issues.push({
        rowNumber: record.rowNumber,
        queryId: record.queryId,
        kind: "workbook_mojibake_output_text",
        message: "Workbook Output_Text appears to contain mojibake or damaged Unicode text.",
      });
    }
    if (!hasCitations) {
      issues.push({
        rowNumber: record.rowNumber,
        queryId: record.queryId,
        kind: "missing_citations_listed",
        message: "Collected row is missing Citations_listed.",
      });
    }

    if (record.queryId) {
      const artifactStatus = await buildArtifactStatus(record.queryId);
      if (!artifactStatus.rawArtifactExists) {
        issues.push({
          rowNumber: record.rowNumber,
          queryId: record.queryId,
          kind: "missing_raw_artifact",
          message: `Raw artifact is missing: ${artifactStatus.rawArtifactPath}`,
        });
      }
      if (!artifactStatus.screenshotExists) {
        issues.push({
          rowNumber: record.rowNumber,
          queryId: record.queryId,
          kind: "missing_screenshot",
          message: `Screenshot is missing: ${artifactStatus.screenshotPath}`,
        });
      }
      if (!artifactStatus.snapshotExists) {
        issues.push({
          rowNumber: record.rowNumber,
          queryId: record.queryId,
          kind: "missing_snapshot",
          message: `Snapshot is missing: ${artifactStatus.snapshotPath}`,
        });
      }
      const rawArtifact = artifactStatus.rawArtifactPayload;
      if (rawArtifact && !rawArtifact.completion_gate) {
        issues.push({
          rowNumber: record.rowNumber,
          queryId: record.queryId,
          kind: "missing_completion_gate",
          message: "Raw artifact is missing completion_gate evidence.",
        });
      }
      if (rawArtifact) {
        if (containsLikelyMojibake(rawArtifact.response_text)) {
          issues.push({
            rowNumber: record.rowNumber,
            queryId: record.queryId,
            kind: "raw_mojibake_response_text",
            message: "Raw artifact response_text appears to contain mojibake or damaged Unicode text.",
          });
        }
        const hasImageState =
          typeof rawArtifact.contains_images === "boolean" &&
          Object.prototype.hasOwnProperty.call(rawArtifact, "image_count") &&
          Array.isArray(rawArtifact.images);
        if (!hasImageState) {
          issues.push({
            rowNumber: record.rowNumber,
            queryId: record.queryId,
            kind: "missing_image_state",
            message: "Raw artifact is missing explicit image-state fields.",
          });
        }

        const imageManifestPath = normalizeString(rawArtifact.image_manifest_path);
        const imageDirectory = normalizeString(rawArtifact.image_directory);
        const images = Array.isArray(rawArtifact.images) ? rawArtifact.images : [];
        const imageCount = normalizeInteger(rawArtifact.image_count);
        const containsImages = rawArtifact.contains_images === true;

        if (!imageManifestPath || !(await pathExists(imageManifestPath))) {
          issues.push({
            rowNumber: record.rowNumber,
            queryId: record.queryId,
            kind: "missing_image_manifest",
            message: `Image manifest is missing: ${imageManifestPath || "(blank path)"}`,
          });
        }
        if (!imageDirectory || !(await pathExists(imageDirectory))) {
          issues.push({
            rowNumber: record.rowNumber,
            queryId: record.queryId,
            kind: "missing_image_directory",
            message: `Image directory is missing: ${imageDirectory || "(blank path)"}`,
          });
        }
        if (!Number.isInteger(imageCount) || imageCount !== images.length) {
          issues.push({
            rowNumber: record.rowNumber,
            queryId: record.queryId,
            kind: "invalid_image_count",
            message: "Raw artifact image_count does not match the number of image entries.",
          });
        }

        if (containsImages) {
          for (const image of images) {
            const artifactPath = normalizeString(image?.artifact_path);
            if (!artifactPath || !(await pathExists(artifactPath))) {
              issues.push({
                rowNumber: record.rowNumber,
                queryId: record.queryId,
                kind: "missing_image_artifact",
                message: `Image artifact is missing: ${artifactPath || "(blank path)"}`,
              });
            }
            if (!hasUsableFigureMetadata(image)) {
              issues.push({
                rowNumber: record.rowNumber,
                queryId: record.queryId,
                kind: "missing_figure_metadata",
                message: `Image ${image?.ordinal ?? "?"} is missing usable figure text metadata.`,
              });
            }
            if (!normalizeString(image?.figure_text) || !normalizeString(image?.image_role)) {
              issues.push({
                rowNumber: record.rowNumber,
                queryId: record.queryId,
                kind: "missing_enriched_figure_metadata",
                message: `Image ${image?.ordinal ?? "?"} is missing enriched figure_text or image_role fields.`,
              });
            }
            if (
              [
                image?.label,
                image?.figure_title,
                image?.figure_text,
                image?.caption,
                image?.context_text,
                image?.credit_text,
              ].some((value) => containsLikelyMojibake(value))
            ) {
              issues.push({
                rowNumber: record.rowNumber,
                queryId: record.queryId,
                kind: "mojibake_figure_metadata",
                message: `Image ${image?.ordinal ?? "?"} contains mojibake or damaged Unicode in figure metadata.`,
              });
            }
          }
        }

        for (const citation of Array.isArray(rawArtifact.citations) ? rawArtifact.citations : []) {
          if (
            containsLikelyMojibake(citation?.title) ||
            containsLikelyMojibake(citation?.label) ||
            containsLikelyMojibake(citation?.note)
          ) {
            issues.push({
              rowNumber: record.rowNumber,
              queryId: record.queryId,
              kind: "mojibake_citation_text",
              message: "Raw artifact citation text appears to contain mojibake or damaged Unicode text.",
            });
            break;
          }
        }
      }
    }
  }

  const result = {
    generatedAt: new Date().toISOString(),
    workbookPath: options.workbookPath,
    scope: {
      pairedSet: options.pairedSet,
      queryId: options.queryId,
    },
    summary: {
      checkedCount: records.length,
      collectedCount,
      pendingCount,
      issueCount: issues.length,
    },
    issues,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHuman(result);
  }

  if (issues.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
