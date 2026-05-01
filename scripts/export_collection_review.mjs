import fs from "node:fs/promises";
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
  outputDir: path.join(repoRoot, "artifacts", "openevidence", "review"),
  pairedSet: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--output-dir" && rawArgs[index + 1]) {
    options.outputDir = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--paired-set" && rawArgs[index + 1]) {
    options.pairedSet = Number.parseInt(rawArgs[index + 1], 10);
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
 * Normalizes workbook and artifact text before review export.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses paired-set and run-number fields for sorting and filtering.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Builds the query-log header map and confirms review-export columns exist.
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
 * Converts one query-log row into the review record structure.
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
 * Loads the raw artifact for a query when enriching collection review exports.
 */
async function loadRawArtifact(queryId) {
  const rawArtifactPath = path.join(repoRoot, "artifacts", "openevidence", "raw", `${queryId}.json`);
  let rawText;
  try {
    rawText = await fs.readFile(rawArtifactPath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") {
      return null;
    }
    throw error;
  }
  return {
    rawArtifactPath,
    payload: JSON.parse(rawText),
  };
}

/**
 * Produces short response/citation snippets for readable review markdown.
 */
function excerpt(text, maxLength = 280) {
  const clean = normalizeString(text).replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) {
    return clean;
  }
  return `${clean.slice(0, maxLength - 3)}...`;
}

/**
 * Builds a paired-set collection review document from workbook and artifact data.
 */
function buildMarkdown(records) {
  const pairedSet = records[0]?.pairedSet ?? "unknown";
  const lines = [
    `# OpenEvidence Pilot Review: Paired Set ${String(pairedSet).padStart(2, "0")}`,
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
  ];

  for (const record of records) {
    lines.push(`## ${record.queryId}`);
    lines.push("");
    lines.push(`- Version: ${String(record.version).toUpperCase()}`);
    lines.push(`- Run: ${record.runNumber}`);
    lines.push(`- Workbook row: ${record.rowNumber}`);
    lines.push(`- Captured at: ${record.dateTimeRun || "(pending)"}`);
    lines.push(`- Question: ${record.questionText}`);
    lines.push(`- Citations captured: ${record.citationsCount}`);
    lines.push(`- Images captured: ${record.imageCount}`);
    lines.push(`- Raw artifact: ${record.rawArtifactPath}`);
    lines.push(`- Screenshot: ${record.screenshotPath}`);
    lines.push(`- Snapshot: ${record.snapshotPath}`);
    if (record.imageDirectory) {
      lines.push(`- Image directory: ${record.imageDirectory}`);
    }
    lines.push("");
    if (Array.isArray(record.images) && record.images.length > 0) {
      lines.push("Image details:");
      for (const image of record.images.slice(0, 3)) {
        const summary =
          excerpt(image.figure_title || image.figure_text || image.caption || image.context_text || "(no figure text)") ||
          "(no figure text)";
        lines.push(`- ${image.kind} ${image.label ? `(${image.label})` : ""}: ${summary}`);
      }
      lines.push("");
    }
    lines.push("Answer excerpt:");
    lines.push("");
    lines.push(`> ${excerpt(record.outputText || "(pending)")}`);
    lines.push("");
    if (record.citations.length > 0) {
      lines.push("Top citations:");
      for (const citation of record.citations.slice(0, 3)) {
        lines.push(`- ${citation.title} (${citation.url})`);
      }
      lines.push("");
    }
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Prints the paths created by the paired-set collection review export.
 */
function printHuman(result) {
  console.log("OpenEvidence pilot review export");
  console.log("");
  console.log(`Paired set:   ${result.pairedSet}`);
  console.log(`Rows exported:${String(result.records.length).padStart(3, " ")}`);
  console.log(`JSON:         ${result.jsonPath}`);
  console.log(`Markdown:     ${result.markdownPath}`);
}

/**
 * Exports JSON and Markdown review packets for one collected paired set.
 */
async function main() {
  if (!Number.isInteger(options.pairedSet) || options.pairedSet <= 0) {
    throw new Error("`--paired-set` is required and must be a positive integer.");
  }

  const fileBlob = await FileBlob.load(options.workbookPath);
  const workbook = await SpreadsheetFile.importXlsx(fileBlob);
  const sheet = workbook.worksheets.getItem("Query Log");
  const rows = sheet.getUsedRange().values;
  const headerMap = getHeaderMap(rows);

  const records = [];
  for (let rowNumber = 2; rowNumber <= rows.length; rowNumber += 1) {
    const record = rowToRecord(rowNumber, rows[rowNumber - 1] ?? [], headerMap);
    if (record.pairedSet === options.pairedSet) {
      records.push(record);
    }
  }

  records.sort((left, right) => {
    if (left.version !== right.version) {
      return String(left.version).localeCompare(String(right.version));
    }
    return (left.runNumber ?? 0) - (right.runNumber ?? 0);
  });

  const enrichedRecords = [];
  for (const record of records) {
    const artifact = record.queryId ? await loadRawArtifact(record.queryId) : null;
    enrichedRecords.push({
      ...record,
      rawArtifactPath: artifact?.rawArtifactPath ?? null,
      screenshotPath: record.queryId
        ? path.join(repoRoot, "artifacts", "openevidence", "screenshots", `${record.queryId}.png`)
        : null,
      snapshotPath: record.queryId
        ? path.join(repoRoot, "artifacts", "openevidence", "snapshots", `${record.queryId}.txt`)
        : null,
      citations: artifact?.payload?.citations ?? [],
      citationsCount: Array.isArray(artifact?.payload?.citations)
        ? artifact.payload.citations.length
        : 0,
      imageCount: normalizeInteger(artifact?.payload?.image_count) ?? 0,
      imageDirectory: artifact?.payload?.image_directory ?? null,
      images: Array.isArray(artifact?.payload?.images) ? artifact.payload.images : [],
    });
  }

  await fs.mkdir(options.outputDir, { recursive: true });
  const stem = `paired-set-${String(options.pairedSet).padStart(2, "0")}`;
  const jsonPath = path.join(options.outputDir, `${stem}.json`);
  const markdownPath = path.join(options.outputDir, `${stem}.md`);

  const payload = {
    generatedAt: new Date().toISOString(),
    pairedSet: options.pairedSet,
    records: enrichedRecords,
  };

  await fs.writeFile(jsonPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  await fs.writeFile(markdownPath, buildMarkdown(enrichedRecords), "utf8");

  const result = {
    generatedAt: payload.generatedAt,
    pairedSet: options.pairedSet,
    jsonPath,
    markdownPath,
    records: enrichedRecords,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHuman(result);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
