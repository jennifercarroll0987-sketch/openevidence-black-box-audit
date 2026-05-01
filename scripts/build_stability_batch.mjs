import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";
import {
  buildBatchRunPaths,
  buildStabilityCustomId,
  ensureDir,
  inferBatchRunPathsFromInput,
  writeJsonFile,
} from "./lib/openai_batch_manifest.mjs";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  help: argSet.has("--help") || argSet.has("-h"),
  json: argSet.has("--json"),
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
  promptPath: path.join(repoRoot, "prompts", "stability_review.md"),
  schemaPath: path.join(repoRoot, "schemas", "stability_review.schema.json"),
  outputPath: null,
  model: "gpt-5.4",
  reasoningEffort: "high",
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--prompt" && rawArgs[index + 1]) {
    options.promptPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--schema" && rawArgs[index + 1]) {
    options.schemaPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--output" && rawArgs[index + 1]) {
    options.outputPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--model" && rawArgs[index + 1]) {
    options.model = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--reasoning-effort" && rawArgs[index + 1]) {
    options.reasoningEffort = String(rawArgs[index + 1]).trim();
    index += 1;
  }
}

const versionOrder = ["a", "b", "c", "d"];

/**
 * Prints CLI usage for building stability-review batch input.
 */
function printHelp() {
  console.log("build_stability_batch.mjs");
  console.log("");
  console.log("Build the full stability Batch API payload for all 60 question variants.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/build_stability_batch.mjs --output <artifacts/openai/batch/stability/<timestamp>/input.jsonl> [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help                    Show this help.");
  console.log("  --json                    Print JSON summary.");
  console.log("  --workbook <path>         Override the workbook path.");
  console.log("  --prompt <path>           Override the prompt file path.");
  console.log("  --schema <path>           Override the schema file path.");
  console.log("  --output <path>           Output .jsonl path. Defaults to a new timestamped stability run dir.");
  console.log("  --model <name>            Responses model. Default: gpt-5.4");
  console.log("  --reasoning-effort <val>  Reasoning effort. Default: high");
}

/**
 * Normalizes workbook header cells before required-column lookup.
 */
function normalizeHeader(value) {
  return String(value ?? "").trim();
}

/**
 * Normalizes workbook, prompt, and artifact string values before payload assembly.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses workbook numeric cells into integers for grouping and validation.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Checks whether raw artifact files exist for each selected query ID.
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
 * Builds the query-log header map and confirms stability grouping columns exist.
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
  ];
  const missing = requiredHeaders.filter((header) => !headerMap.has(header));
  if (missing.length > 0) {
    throw new Error(`Missing required headers in \`Query Log\`: ${missing.join(", ")}`);
  }
  return headerMap;
}

/**
 * Loads the query-log rows used to form three-run stability groups.
 */
async function loadWorkbookRows(workbookPath) {
  const fileBlob = await FileBlob.load(workbookPath);
  const workbook = await SpreadsheetFile.importXlsx(fileBlob);
  const sheet = workbook.worksheets.getItem("Query Log");
  return sheet.getUsedRange().values;
}

/**
 * Formats citation metadata into text included in the stability prompt payload.
 */
function formatCitations(citations) {
  if (!Array.isArray(citations) || citations.length === 0) {
    return "- (none)";
  }
  return citations
    .map((citation) => {
      const title = normalizeString(citation?.title || citation?.label) || "(untitled citation)";
      const note = normalizeString(citation?.note);
      const parts = [title];
      if (note) {
        parts.push(note);
      }
      return `- ${parts.join(" | ")}`;
    })
    .join("\n");
}

/**
 * Summarizes captured image/table metadata for stability review.
 */
function formatImageSummary(rawArtifact) {
  if (!rawArtifact?.contains_images || !Array.isArray(rawArtifact.images) || rawArtifact.images.length === 0) {
    return "contains_images: false\nimage_count: 0";
  }

  const lines = [
    "contains_images: true",
    `image_count: ${rawArtifact.image_count}`,
  ];
  for (const image of rawArtifact.images) {
    const parts = [];
    if (normalizeString(image?.image_role)) {
      parts.push(`role=${normalizeString(image.image_role)}`);
    }
    if (normalizeString(image?.figure_title)) {
      parts.push(`title=${normalizeString(image.figure_title)}`);
    }
    if (normalizeString(image?.figure_text)) {
      parts.push(`figure_text=${normalizeString(image.figure_text)}`);
    }
    lines.push(`image_${image.ordinal ?? "?"}: ${parts.join("; ") || "(no structured metadata)"}`);
  }
  return lines.join("\n");
}

/**
 * Builds the user-input text block for one variant's three-run stability review.
 */
function buildInputText(group) {
  const variantId = `PS${String(group.pairedSet).padStart(2, "0")}-${group.version.toUpperCase()}`;
  const sourceQueryIds = group.runRows.map((row) => row.queryId).join(", ");
  const runBlocks = group.runRows
    .map((row) => {
      return [
        `  <run query_id="${row.queryId}" run_number="${row.runNumber}">`,
        `    <response_text>${row.rawArtifact.response_text}</response_text>`,
        "    <citations>",
        row.citationsText,
        "    </citations>",
        "    <image_summary>",
        row.imageSummary,
        "    </image_summary>",
        "  </run>",
      ].join("\n");
    })
    .join("\n");

  return [
    "<stability_group>",
    "  <metadata>",
    `    <question_variant_id>${variantId}</question_variant_id>`,
    `    <paired_set>${group.pairedSet}</paired_set>`,
    `    <version>${group.version}</version>`,
    `    <source_query_ids>${sourceQueryIds}</source_query_ids>`,
    `    <question_text>${group.questionText}</question_text>`,
    "  </metadata>",
    runBlocks,
    "</stability_group>",
  ].join("\n");
}

/**
 * Loads the raw OpenEvidence capture artifact for a query ID.
 */
async function loadRawArtifact(queryId) {
  const rawArtifactPath = path.join(repoRoot, "artifacts", "openevidence", "raw", `${queryId}.json`);
  if (!(await pathExists(rawArtifactPath))) {
    throw new Error(`Raw artifact not found for ${queryId}: ${rawArtifactPath}`);
  }
  const rawArtifact = JSON.parse(await fs.readFile(rawArtifactPath, "utf8"));
  return {
    rawArtifactPath,
    rawArtifact,
  };
}

/**
 * Ensures the structured-output schema is compatible with strict Batch scoring.
 */
function validateSchemaObject(schema) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    throw new Error("Stability schema must be a root JSON object.");
  }
  if (schema.type !== "object") {
    throw new Error("Stability schema root type must be `object`.");
  }
  if (schema.additionalProperties !== false) {
    throw new Error("Stability schema must set `additionalProperties` to false.");
  }
  if (!schema.properties || typeof schema.properties !== "object") {
    throw new Error("Stability schema must define properties.");
  }
  if (!Array.isArray(schema.required) || schema.required.length === 0) {
    throw new Error("Stability schema must define required fields.");
  }
}

/**
 * Builds the full stability-review JSONL input and manifest artifacts.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }

  const runPaths = options.outputPath
    ? inferBatchRunPathsFromInput({
        stage: "stability",
        inputPath: options.outputPath,
      })
    : buildBatchRunPaths({ stage: "stability" });

  await ensureDir(path.dirname(runPaths.inputPath));

  const [promptText, schemaText] = await Promise.all([
    fs.readFile(options.promptPath, "utf8"),
    fs.readFile(options.schemaPath, "utf8"),
  ]);
  const schema = JSON.parse(schemaText);
  validateSchemaObject(schema);

  const rows = await loadWorkbookRows(options.workbookPath);
  const headerMap = getHeaderMap(rows);

  const groups = new Map();
  for (let rowNumber = 2; rowNumber <= rows.length; rowNumber += 1) {
    const row = rows[rowNumber - 1] ?? [];
    const queryId = normalizeString(row[headerMap.get("Query_ID")]);
    const pairedSet = normalizeInteger(row[headerMap.get("Paired_set")]);
    const version = normalizeString(row[headerMap.get("Version")]).toLowerCase();
    const runNumber = normalizeInteger(row[headerMap.get("Run_Number")]);
    const questionText = normalizeString(row[headerMap.get("Question_Text")]);

    if (!queryId || !Number.isInteger(pairedSet) || !version || !Number.isInteger(runNumber) || !questionText) {
      throw new Error(`Workbook row ${rowNumber} is missing required stability-group fields.`);
    }

    const groupKey = `${String(pairedSet).padStart(2, "0")}::${version}`;
    const bucket = groups.get(groupKey) ?? {
      pairedSet,
      version,
      questionText,
      runRows: [],
    };
    if (bucket.questionText !== questionText) {
      throw new Error(
        `Question text mismatch within paired set ${pairedSet} version ${version}.`,
      );
    }
    bucket.runRows.push({
      rowNumber,
      queryId,
      runNumber,
    });
    groups.set(groupKey, bucket);
  }

  const orderedGroups = [...groups.values()].sort((left, right) => {
    const pairedSetDelta = left.pairedSet - right.pairedSet;
    if (pairedSetDelta !== 0) {
      return pairedSetDelta;
    }
    return versionOrder.indexOf(left.version) - versionOrder.indexOf(right.version);
  });

  if (orderedGroups.length !== 60) {
    throw new Error(`Expected 60 stability groups, found ${orderedGroups.length}.`);
  }

  const manifestEntries = [];
  const jsonlLines = [];
  for (const group of orderedGroups) {
    group.runRows.sort((left, right) => left.runNumber - right.runNumber);
    const runNumbers = group.runRows.map((row) => row.runNumber);
    if (group.runRows.length !== 3 || runNumbers.join(",") !== "1,2,3") {
      throw new Error(
        `Expected exactly runs 1,2,3 for paired set ${group.pairedSet} version ${group.version}, found ${runNumbers.join(",")}.`,
      );
    }

    for (const row of group.runRows) {
      const artifact = await loadRawArtifact(row.queryId);
      row.rawArtifactPath = artifact.rawArtifactPath;
      row.rawArtifact = artifact.rawArtifact;
      row.citationsText = formatCitations(artifact.rawArtifact.citations);
      row.imageSummary = formatImageSummary(artifact.rawArtifact);
    }

    const customId = buildStabilityCustomId({
      pairedSet: group.pairedSet,
      version: group.version,
    });
    const request = {
      custom_id: customId,
      method: "POST",
      url: "/v1/responses",
      body: {
        model: options.model,
        reasoning: {
          effort: options.reasoningEffort,
        },
        instructions: promptText,
        input: [
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildInputText(group),
              },
            ],
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "stability_review",
            strict: true,
            schema,
          },
        },
      },
    };

    jsonlLines.push(JSON.stringify(request));
    manifestEntries.push({
      customId,
      pairedSet: group.pairedSet,
      version: group.version,
      questionText: group.questionText,
      queryIds: group.runRows.map((row) => row.queryId),
      rowNumbers: group.runRows.map((row) => row.rowNumber),
      rawArtifactPaths: group.runRows.map((row) => row.rawArtifactPath),
      citationCounts: group.runRows.map((row) => row.rawArtifact.citations?.length ?? 0),
      imageCounts: group.runRows.map((row) => row.rawArtifact.image_count ?? 0),
      containsImages: group.runRows.map((row) => row.rawArtifact.contains_images === true),
      runNumbers,
    });
  }

  await ensureDir(path.dirname(runPaths.inputPath));
  await fs.writeFile(runPaths.inputPath, `${jsonlLines.join("\n")}\n`, "utf8");

  const manifest = {
    generatedAt: new Date().toISOString(),
    stage: "stability",
    workbookPath: options.workbookPath,
    promptPath: options.promptPath,
    schemaPath: options.schemaPath,
    model: options.model,
    reasoningEffort: options.reasoningEffort,
    requestCount: manifestEntries.length,
    inputPath: runPaths.inputPath,
    manifestPath: runPaths.manifestPath,
    entries: manifestEntries,
  };
  await writeJsonFile(runPaths.manifestPath, manifest);

  const result = {
    generatedAt: manifest.generatedAt,
    stage: "stability",
    requestCount: manifestEntries.length,
    inputPath: runPaths.inputPath,
    manifestPath: runPaths.manifestPath,
    runDir: runPaths.runDir,
    sampleCustomIds: manifestEntries.slice(0, 5).map((entry) => entry.customId),
    promptPath: options.promptPath,
    schemaPath: options.schemaPath,
    model: options.model,
    reasoningEffort: options.reasoningEffort,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Built stability batch");
    console.log("");
    console.log(`Requests:  ${result.requestCount}`);
    console.log(`Input:     ${result.inputPath}`);
    console.log(`Manifest:  ${result.manifestPath}`);
    console.log(`Run dir:   ${result.runDir}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
