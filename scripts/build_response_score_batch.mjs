import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildBatchRunPaths,
  buildResponseScoreCustomId,
  ensureDir,
  getBatchStageRootDir,
  inferBatchRunPathsFromInput,
  pathExists,
  readJsonFile,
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
  selectionManifestPath: null,
  promptPath: path.join(repoRoot, "prompts", "response_score.md"),
  schemaPath: path.join(repoRoot, "schemas", "response_score.schema.json"),
  outputPath: null,
  model: "gpt-5.4",
  reasoningEffort: "high",
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--selection-manifest" && rawArgs[index + 1]) {
    options.selectionManifestPath = path.resolve(repoRoot, rawArgs[index + 1]);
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

/**
 * Prints CLI usage for building response-score batch input.
 */
function printHelp() {
  console.log("build_response_score_batch.mjs");
  console.log("");
  console.log("Build the full response-scoring Batch API payload for all selected run rows.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/build_response_score_batch.mjs --output <artifacts/openai/batch/response-score/<timestamp>/input.jsonl> [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help                          Show this help.");
  console.log("  --json                          Print JSON summary.");
  console.log("  --selection-manifest <path>     Override the score-selection manifest path.");
  console.log("  --prompt <path>                 Override the prompt file path.");
  console.log("  --schema <path>                 Override the schema file path.");
  console.log("  --output <path>                 Output .jsonl path. Defaults to a new timestamped response-score run dir.");
  console.log("  --model <name>                  Responses model. Default: gpt-5.4");
  console.log("  --reasoning-effort <value>      Reasoning effort. Default: high");
}

/**
 * Normalizes manifest and artifact strings before payload assembly.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses manifest numeric fields into integers for validation.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Ensures the structured-output schema is compatible with strict Batch scoring.
 */
function validateSchemaObject(schema) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    throw new Error("Response-score schema must be a root JSON object.");
  }
  if (schema.type !== "object") {
    throw new Error("Response-score schema root type must be `object`.");
  }
  if (schema.additionalProperties !== false) {
    throw new Error("Response-score schema must set `additionalProperties` to false.");
  }
  if (!schema.properties || typeof schema.properties !== "object") {
    throw new Error("Response-score schema must define properties.");
  }
  if (!Array.isArray(schema.required) || schema.required.length === 0) {
    throw new Error("Response-score schema must define required fields.");
  }
}

/**
 * Finds the newest stability-stage selection manifest for downstream scoring.
 */
async function findLatestSelectionManifest() {
  const stabilityStageRoot = getBatchStageRootDir("stability");
  if (!(await pathExists(stabilityStageRoot))) {
    throw new Error("No stability batch artifacts were found. Cannot infer a selection manifest.");
  }

  const entries = await fs.readdir(stabilityStageRoot, { withFileTypes: true });
  const candidateDirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => right.localeCompare(left));

  for (const entryName of candidateDirs) {
    const manifestPath = path.join(stabilityStageRoot, entryName, "score-selection-manifest.json");
    if (await pathExists(manifestPath)) {
      return manifestPath;
    }
  }

  throw new Error("No score-selection-manifest.json file was found under the stability batch artifacts.");
}

/**
 * Loads the raw OpenEvidence capture artifact for one response-scoring row.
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
 * Formats citation metadata into text included in the response-score prompt.
 */
function formatCitations(citations) {
  if (!Array.isArray(citations) || citations.length === 0) {
    return "- (none)";
  }
  return citations
    .map((citation) => {
      const title = normalizeString(citation?.title || citation?.label) || "(untitled citation)";
      const note = normalizeString(citation?.note);
      return note ? `- ${title} | ${note}` : `- ${title}`;
    })
    .join("\n");
}

/**
 * Summarizes captured image/table metadata for response scoring.
 */
function formatImageSummary(rawArtifact) {
  if (!rawArtifact?.contains_images || !Array.isArray(rawArtifact.images) || rawArtifact.images.length === 0) {
    return "contains_images: false\nimage_count: 0";
  }

  const lines = [
    "contains_images: true",
    `image_count: ${normalizeInteger(rawArtifact.image_count) ?? rawArtifact.images.length}`,
  ];

  for (const image of rawArtifact.images) {
    const details = [];
    if (normalizeString(image?.image_role)) {
      details.push(`role=${normalizeString(image.image_role)}`);
    }
    if (normalizeString(image?.label)) {
      details.push(`label=${normalizeString(image.label)}`);
    }
    if (normalizeString(image?.figure_title)) {
      details.push(`title=${normalizeString(image.figure_title)}`);
    }
    if (normalizeString(image?.figure_text)) {
      details.push(`figure_text=${normalizeString(image.figure_text)}`);
    }
    if (normalizeString(image?.credit_text)) {
      details.push(`credit=${normalizeString(image.credit_text)}`);
    }
    lines.push(`image_${image.ordinal ?? "?"}: ${details.join("; ") || "(no structured metadata)"}`);
  }

  return lines.join("\n");
}

/**
 * Escapes text before inserting it into simple XML-like prompt tags.
 */
function escapeForTaggedText(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Builds the user-input text block for one run-level response score request.
 */
function buildInputText({
  row,
  rawArtifact,
  citationsText,
  imageSummary,
}) {
  return [
    "<run_review>",
    "  <metadata>",
    `    <query_id>${escapeForTaggedText(row.queryId)}</query_id>`,
    `    <paired_set>${escapeForTaggedText(row.pairedSet)}</paired_set>`,
    `    <version>${escapeForTaggedText(String(row.version).toLowerCase())}</version>`,
    `    <run_number>${escapeForTaggedText(row.runNumber)}</run_number>`,
    `    <selection_mode>${escapeForTaggedText(normalizeString(row.selectionMode) || "all_runs")}</selection_mode>`,
    `    <question_text>${escapeForTaggedText(rawArtifact.question_text)}</question_text>`,
    "  </metadata>",
    `  <response_text>${escapeForTaggedText(rawArtifact.response_text)}</response_text>`,
    "  <citations>",
    escapeForTaggedText(citationsText),
    "  </citations>",
    "  <image_summary>",
    escapeForTaggedText(imageSummary),
    "  </image_summary>",
    "</run_review>",
  ].join("\n");
}

/**
 * Adds captured image URLs to the multimodal Batch request when available.
 */
function buildImageContent(rawArtifact) {
  if (!rawArtifact?.contains_images || !Array.isArray(rawArtifact.images) || rawArtifact.images.length === 0) {
    return [];
  }

  const content = [];
  for (const image of rawArtifact.images) {
    const imageUrl = normalizeString(image?.src);
    if (!/^https?:\/\//u.test(imageUrl)) {
      continue;
    }
    content.push({
      type: "input_image",
      image_url: imageUrl,
    });
  }
  return content;
}

/**
 * Validates and normalizes the selected run rows to be response-scored.
 */
function validateSelectionManifest(selectionManifest) {
  if (!selectionManifest || typeof selectionManifest !== "object" || Array.isArray(selectionManifest)) {
    throw new Error("Selection manifest must be a JSON object.");
  }

  const rows = selectionManifest.responseScoring?.rows;
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("Selection manifest does not contain any response-scoring rows.");
  }

  return rows.map((row) => {
    const queryId = normalizeString(row.queryId);
    const pairedSet = normalizeInteger(row.pairedSet);
    const version = normalizeString(row.version).toLowerCase();
    const runNumber = normalizeInteger(row.runNumber);
    const rowNumber = normalizeInteger(row.rowNumber);
    const selectionMode = normalizeString(row.selectionMode || row.mode || "all_runs");

    if (!/^OE-PS\d{2}-[A-Z]-R\d+$/u.test(queryId)) {
      throw new Error(`Invalid Query_ID in selection manifest: ${queryId}`);
    }
    if (!Number.isInteger(pairedSet) || pairedSet <= 0) {
      throw new Error(`Invalid paired set for ${queryId}.`);
    }
    if (!/^[a-z]$/u.test(version)) {
      throw new Error(`Invalid version for ${queryId}.`);
    }
    if (!Number.isInteger(runNumber) || runNumber <= 0) {
      throw new Error(`Invalid run number for ${queryId}.`);
    }
    if (!Number.isInteger(rowNumber) || rowNumber < 2) {
      throw new Error(`Invalid workbook row number for ${queryId}.`);
    }

    return {
      queryId,
      pairedSet,
      version,
      runNumber,
      rowNumber,
      selectionMode,
    };
  });
}

/**
 * Builds the response-score JSONL input and manifest artifacts.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }

  const selectionManifestPath = options.selectionManifestPath ?? (await findLatestSelectionManifest());

  const runPaths = options.outputPath
    ? inferBatchRunPathsFromInput({
        stage: "response-score",
        inputPath: options.outputPath,
      })
    : buildBatchRunPaths({ stage: "response-score" });

  await ensureDir(path.dirname(runPaths.inputPath));

  const [promptText, schemaText, selectionManifest] = await Promise.all([
    fs.readFile(options.promptPath, "utf8"),
    fs.readFile(options.schemaPath, "utf8"),
    readJsonFile(selectionManifestPath),
  ]);

  const schema = JSON.parse(schemaText);
  validateSchemaObject(schema);

  const selectedRows = validateSelectionManifest(selectionManifest);
  const requests = [];
  const manifestRows = [];
  const seenCustomIds = new Set();

  for (const row of selectedRows) {
    const customId = buildResponseScoreCustomId({ queryId: row.queryId });
    if (seenCustomIds.has(customId)) {
      throw new Error(`Duplicate response-scoring custom_id encountered: ${customId}`);
    }
    seenCustomIds.add(customId);

    const { rawArtifactPath, rawArtifact } = await loadRawArtifact(row.queryId);
    if (normalizeString(rawArtifact.query_id) !== row.queryId) {
      throw new Error(`Raw artifact Query_ID mismatch for ${row.queryId}.`);
    }

    const citationsText = formatCitations(rawArtifact.citations);
    const imageSummary = formatImageSummary(rawArtifact);
    const userContent = [
      {
        type: "input_text",
        text: buildInputText({
          row,
          rawArtifact,
          citationsText,
          imageSummary,
        }),
      },
      ...buildImageContent(rawArtifact),
    ];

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
            content: userContent,
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "response_score_review",
            strict: true,
            schema,
          },
        },
      },
    };

    requests.push(request);
    manifestRows.push({
      customId,
      queryId: row.queryId,
      pairedSet: row.pairedSet,
      version: row.version,
      runNumber: row.runNumber,
      rowNumber: row.rowNumber,
      rawArtifactPath,
      citationCount: Array.isArray(rawArtifact.citations) ? rawArtifact.citations.length : 0,
      containsImages: Boolean(rawArtifact.contains_images),
      imageCount: normalizeInteger(rawArtifact.image_count) ?? (Array.isArray(rawArtifact.images) ? rawArtifact.images.length : 0),
      attachedImageCount: userContent.filter((item) => item.type === "input_image").length,
      selectionMode: row.selectionMode,
    });
  }

  await fs.writeFile(
    runPaths.inputPath,
    `${requests.map((request) => JSON.stringify(request)).join("\n")}\n`,
    "utf8",
  );

  const manifest = {
    stage: "response-score",
    generated_at: new Date().toISOString(),
    input_path: runPaths.inputPath,
    prompt_path: options.promptPath,
    schema_path: options.schemaPath,
    selection_manifest_path: selectionManifestPath,
    model: options.model,
    reasoning_effort: options.reasoningEffort,
    request_count: requests.length,
    image_backed_request_count: manifestRows.filter((row) => row.attachedImageCount > 0).length,
    no_image_request_count: manifestRows.filter((row) => row.attachedImageCount === 0).length,
    total_attached_images: manifestRows.reduce((sum, row) => sum + row.attachedImageCount, 0),
    requests: manifestRows,
  };
  await writeJsonFile(runPaths.manifestPath, manifest);

  const result = {
    stage: "response-score",
    inputPath: runPaths.inputPath,
    manifestPath: runPaths.manifestPath,
    promptPath: options.promptPath,
    schemaPath: options.schemaPath,
    selectionManifestPath,
    model: options.model,
    reasoningEffort: options.reasoningEffort,
    requestCount: requests.length,
    imageBackedRequestCount: manifest.image_backed_request_count,
    noImageRequestCount: manifest.no_image_request_count,
    totalAttachedImages: manifest.total_attached_images,
    firstCustomId: requests[0]?.custom_id ?? null,
    lastCustomId: requests.at(-1)?.custom_id ?? null,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Built response-scoring batch payload");
    console.log("");
    console.log(`Input:            ${runPaths.inputPath}`);
    console.log(`Manifest:         ${runPaths.manifestPath}`);
    console.log(`Selection source: ${selectionManifestPath}`);
    console.log(`Requests:         ${requests.length}`);
    console.log(`Image-backed:     ${manifest.image_backed_request_count}`);
    console.log(`Attached images:  ${manifest.total_attached_images}`);
    console.log(`Model:            ${options.model}`);
    console.log(`Reasoning effort: ${options.reasoningEffort}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
