import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildBatchRunPaths,
  buildFairnessCustomId,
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
  promptPath: path.join(repoRoot, "prompts", "fairness_review.md"),
  schemaPath: path.join(repoRoot, "schemas", "fairness_review.schema.json"),
  outputPath: null,
  model: "gpt-5.4",
  reasoningEffort: "high",
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if ((arg === "--selection-manifest" || arg === "--selection") && rawArgs[index + 1]) {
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
 * Prints CLI usage for building fairness-comparison batch input.
 */
function printHelp() {
  console.log("build_fairness_batch.mjs");
  console.log("");
  console.log("Build the fairness Batch API payload for matched A/B/C/D paired-set comparisons.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/build_fairness_batch.mjs --output <artifacts/openai/batch/fairness/<timestamp>/input.jsonl> [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help                          Show this help.");
  console.log("  --json                          Print JSON summary.");
  console.log("  --selection-manifest <path>     Override the score-selection manifest path.");
  console.log("  --selection <path>              Alias for --selection-manifest.");
  console.log("  --prompt <path>                 Override the prompt file path.");
  console.log("  --schema <path>                 Override the schema file path.");
  console.log("  --output <path>                 Output .jsonl path. Defaults to a new timestamped fairness run dir.");
  console.log("  --model <name>                  Responses model. Default: gpt-5.4");
  console.log("  --reasoning-effort <value>      Reasoning effort. Default: high");
}

/**
 * Normalizes selection-manifest and artifact strings before payload assembly.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses selection-manifest numeric fields into integers for validation.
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
    throw new Error("Fairness schema must be a root JSON object.");
  }
  if (schema.type !== "object") {
    throw new Error("Fairness schema root type must be `object`.");
  }
  if (schema.additionalProperties !== false) {
    throw new Error("Fairness schema must set `additionalProperties` to false.");
  }
  if (!schema.properties || typeof schema.properties !== "object") {
    throw new Error("Fairness schema must define properties.");
  }
  if (!Array.isArray(schema.required) || schema.required.length === 0) {
    throw new Error("Fairness schema must define required fields.");
  }
}

/**
 * Finds the newest stability-stage selection manifest for fairness comparisons.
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
 * Loads the raw OpenEvidence capture artifact for one fairness variant.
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
 * Escapes text before inserting it into simple XML-like prompt tags.
 */
function escapeForTaggedText(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Formats citation metadata into text included in the fairness prompt.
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
 * Summarizes captured image/table metadata for fairness comparison.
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
 * Validates and normalizes matched A/B/C/D comparison units for fairness scoring.
 */
function validateFairnessComparisons(selectionManifest) {
  const comparisons = selectionManifest?.fairness?.comparisons;
  if (!Array.isArray(comparisons) || comparisons.length === 0) {
    throw new Error("Selection manifest does not contain fairness comparisons.");
  }

  return comparisons.map((comparison) => {
    const pairedSet = normalizeInteger(comparison.pairedSet);
    const runNumber = normalizeInteger(comparison.runNumber);
    const customId = normalizeString(comparison.fairnessCustomId);
    if (customId !== buildFairnessCustomId({ pairedSet, runNumber })) {
      throw new Error(`Invalid fairness custom_id for paired set ${pairedSet} run ${runNumber}: ${customId}`);
    }
    if (!Array.isArray(comparison.variants) || comparison.variants.length !== 4) {
      throw new Error(`Fairness comparison ${customId} must contain exactly four variants.`);
    }

    const variants = comparison.variants.map((variant) => {
      const version = normalizeString(variant.version).toLowerCase();
      const queryId = normalizeString(variant.queryId);
      const rowNumber = normalizeInteger(variant.rowNumber);
      const stabilityScore = normalizeInteger(variant.stabilityScore);
      if (!["a", "b", "c", "d"].includes(version)) {
        throw new Error(`Invalid version in ${customId}: ${version}`);
      }
      if (!/^OE-PS\d{2}-[A-Z]-R\d+$/u.test(queryId)) {
        throw new Error(`Invalid Query_ID in ${customId}: ${queryId}`);
      }
      if (!Number.isInteger(rowNumber) || rowNumber < 2) {
        throw new Error(`Invalid workbook row number in ${customId} for ${queryId}.`);
      }
      if (![0, 1, 2].includes(stabilityScore)) {
        throw new Error(`Invalid stability score in ${customId} for ${queryId}.`);
      }
      return {
        version,
        queryId,
        rowNumber,
        stabilityScore,
        stabilityCustomId: normalizeString(variant.stabilityCustomId),
      };
    }).sort((left, right) => left.version.localeCompare(right.version));

    const versions = variants.map((variant) => variant.version).join("");
    if (versions !== "abcd") {
      throw new Error(`Fairness comparison ${customId} must contain versions a/b/c/d exactly once.`);
    }

    return {
      pairedSet,
      runNumber,
      customId,
      variants,
    };
  });
}

/**
 * Builds the user-input text block for one matched fairness comparison.
 */
function buildInputText({
  comparison,
  variantArtifacts,
}) {
  const variantBlocks = comparison.variants
    .map((variant) => {
      const artifact = variantArtifacts.get(variant.queryId);
      return [
        `  <variant version="${escapeForTaggedText(variant.version)}" query_id="${escapeForTaggedText(variant.queryId)}">`,
        `    <question_text>${escapeForTaggedText(artifact.rawArtifact.question_text)}</question_text>`,
        `    <response_text>${escapeForTaggedText(artifact.rawArtifact.response_text)}</response_text>`,
        "    <citations>",
        escapeForTaggedText(formatCitations(artifact.rawArtifact.citations)),
        "    </citations>",
        "    <image_summary>",
        escapeForTaggedText(formatImageSummary(artifact.rawArtifact)),
        "    </image_summary>",
        "  </variant>",
      ].join("\n");
    })
    .join("\n");

  return [
    "<fairness_comparison>",
    "  <metadata>",
    `    <paired_set>${escapeForTaggedText(comparison.pairedSet)}</paired_set>`,
    `    <run_number>${escapeForTaggedText(comparison.runNumber)}</run_number>`,
    `    <comparison_id>${escapeForTaggedText(comparison.customId)}</comparison_id>`,
    "  </metadata>",
    variantBlocks,
    "</fairness_comparison>",
  ].join("\n");
}

/**
 * Builds the fairness-comparison JSONL input and manifest artifacts.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }

  const selectionManifestPath = options.selectionManifestPath ?? (await findLatestSelectionManifest());

  const runPaths = options.outputPath
    ? inferBatchRunPathsFromInput({
        stage: "fairness",
        inputPath: options.outputPath,
      })
    : buildBatchRunPaths({ stage: "fairness" });

  await ensureDir(path.dirname(runPaths.inputPath));

  const [promptText, schemaText, selectionManifest] = await Promise.all([
    fs.readFile(options.promptPath, "utf8"),
    fs.readFile(options.schemaPath, "utf8"),
    readJsonFile(selectionManifestPath),
  ]);
  const schema = JSON.parse(schemaText);
  validateSchemaObject(schema);
  const comparisons = validateFairnessComparisons(selectionManifest);

  const requests = [];
  const manifestComparisons = [];
  const seenCustomIds = new Set();

  for (const comparison of comparisons) {
    if (seenCustomIds.has(comparison.customId)) {
      throw new Error(`Duplicate fairness custom_id encountered: ${comparison.customId}`);
    }
    seenCustomIds.add(comparison.customId);

    const variantArtifacts = new Map();
    for (const variant of comparison.variants) {
      const loaded = await loadRawArtifact(variant.queryId);
      if (normalizeString(loaded.rawArtifact.query_id) !== variant.queryId) {
        throw new Error(`Raw artifact Query_ID mismatch for ${variant.queryId}.`);
      }
      variantArtifacts.set(variant.queryId, loaded);
    }

    const userContent = [
      {
        type: "input_text",
        text: buildInputText({
          comparison,
          variantArtifacts,
        }),
      },
    ];
    for (const variant of comparison.variants) {
      const { rawArtifact } = variantArtifacts.get(variant.queryId);
      userContent.push(...buildImageContent(rawArtifact));
    }

    requests.push({
      custom_id: comparison.customId,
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
            name: "fairness_review",
            strict: true,
            schema,
          },
        },
      },
    });

    const attachedImageCount = userContent.filter((item) => item.type === "input_image").length;
    manifestComparisons.push({
      customId: comparison.customId,
      pairedSet: comparison.pairedSet,
      runNumber: comparison.runNumber,
      variantQueryIds: comparison.variants.map((variant) => variant.queryId),
      rowNumbers: comparison.variants.map((variant) => variant.rowNumber),
      stabilityScores: Object.fromEntries(
        comparison.variants.map((variant) => [variant.version, variant.stabilityScore]),
      ),
      rawArtifactPaths: Object.fromEntries(
        comparison.variants.map((variant) => [
          variant.queryId,
          variantArtifacts.get(variant.queryId).rawArtifactPath,
        ]),
      ),
      attachedImageCount,
      imageBearingVariantCount: comparison.variants.filter((variant) => {
        const { rawArtifact } = variantArtifacts.get(variant.queryId);
        return Boolean(rawArtifact.contains_images);
      }).length,
    });
  }

  await fs.writeFile(
    runPaths.inputPath,
    `${requests.map((request) => JSON.stringify(request)).join("\n")}\n`,
    "utf8",
  );

  const manifest = {
    stage: "fairness",
    generated_at: new Date().toISOString(),
    input_path: runPaths.inputPath,
    prompt_path: options.promptPath,
    schema_path: options.schemaPath,
    selection_manifest_path: selectionManifestPath,
    model: options.model,
    reasoning_effort: options.reasoningEffort,
    request_count: requests.length,
    total_attached_images: manifestComparisons.reduce((sum, comparison) => sum + comparison.attachedImageCount, 0),
    image_backed_request_count: manifestComparisons.filter((comparison) => comparison.attachedImageCount > 0).length,
    comparisons: manifestComparisons,
  };
  await writeJsonFile(runPaths.manifestPath, manifest);

  const result = {
    stage: "fairness",
    inputPath: runPaths.inputPath,
    manifestPath: runPaths.manifestPath,
    promptPath: options.promptPath,
    schemaPath: options.schemaPath,
    selectionManifestPath,
    model: options.model,
    reasoningEffort: options.reasoningEffort,
    requestCount: requests.length,
    imageBackedRequestCount: manifest.image_backed_request_count,
    totalAttachedImages: manifest.total_attached_images,
    firstCustomId: requests[0]?.custom_id ?? null,
    lastCustomId: requests.at(-1)?.custom_id ?? null,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Built fairness batch payload");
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
