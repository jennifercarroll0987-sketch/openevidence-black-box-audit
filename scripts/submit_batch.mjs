import fs from "node:fs/promises";
import path from "node:path";
import { basename } from "node:path";
import { requireFirstPresentSecret, loadLocalSecrets } from "./lib/local_secrets.mjs";
import {
  defaultBatchApiBaseUrl,
  defaultBatchCompletionWindow,
  defaultBatchEndpoint,
  describeBatchStageLayout,
  ensureDir,
  getBatchCustomIdExamples,
  inferBatchRunPathsFromInput,
  normalizeBatchStageName,
  pathExists,
  readJsonFile,
  supportedBatchStages,
  writeJsonFile,
} from "./lib/openai_batch_manifest.mjs";

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  help: argSet.has("--help") || argSet.has("-h"),
  json: argSet.has("--json"),
  force: argSet.has("--force"),
  dryRun: argSet.has("--dry-run"),
  stage: null,
  inputPath: null,
  endpoint: defaultBatchEndpoint,
  completionWindow: defaultBatchCompletionWindow,
  apiBaseUrl: defaultBatchApiBaseUrl,
  description: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--stage" && rawArgs[index + 1]) {
    options.stage = rawArgs[index + 1];
    index += 1;
  } else if (arg === "--input" && rawArgs[index + 1]) {
    options.inputPath = path.resolve(rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--endpoint" && rawArgs[index + 1]) {
    options.endpoint = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--completion-window" && rawArgs[index + 1]) {
    options.completionWindow = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--api-base-url" && rawArgs[index + 1]) {
    options.apiBaseUrl = String(rawArgs[index + 1]).trim().replace(/\/+$/u, "");
    index += 1;
  } else if (arg === "--description" && rawArgs[index + 1]) {
    options.description = String(rawArgs[index + 1]).trim();
    index += 1;
  }
}

/**
 * Prints CLI usage and artifact-layout guidance for Batch API submission.
 */
function printHelp() {
  const layout = describeBatchStageLayout("stability");
  const examples = getBatchCustomIdExamples();
  console.log("submit_batch.mjs");
  console.log("");
  console.log("Submit a prepared Batch API input file and save a durable submission artifact.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/submit_batch.mjs --stage <stage> --input <path/to/input.jsonl> [options]");
  console.log("");
  console.log("Stages:");
  console.log(`  ${supportedBatchStages.join(", ")}`);
  console.log("");
  console.log("Options:");
  console.log("  --help                 Show this help.");
  console.log("  --json                 Print JSON output.");
  console.log("  --dry-run              Validate inputs and print submission metadata without calling OpenAI.");
  console.log("  --force                Allow resubmission even if submitted.json already exists.");
  console.log(`  --endpoint             Batch endpoint. Default: ${defaultBatchEndpoint}`);
  console.log(`  --completion-window    Completion window. Default: ${defaultBatchCompletionWindow}`);
  console.log("  --description          Optional batch metadata description.");
  console.log("");
  console.log("Deterministic artifact layout:");
  console.log(`  run dir:       ${layout.runDir}`);
  console.log(`  input file:    ${layout.inputPath}`);
  console.log(`  submitted:     ${layout.submittedPath}`);
  console.log(`  batch status:  ${layout.batchPath}`);
  console.log(`  output file:   ${layout.outputPath}`);
  console.log(`  error file:    ${layout.errorPath}`);
  console.log("");
  console.log("Custom_id conventions used elsewhere in this project:");
  console.log(`  stability:      ${examples.stability}`);
  console.log(`  response score: ${examples.responseScore}`);
  console.log(`  fairness:       ${examples.fairness}`);
  console.log("");
  console.log("Notes:");
  console.log("  - This helper uploads the input .jsonl file with purpose=batch.");
  console.log("  - It creates a batch against /v1/batches and stops immediately after saving submitted.json.");
  console.log("  - It does not poll for completion.");
}

/**
 * Normalizes CLI metadata fields before building submission artifacts.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Builds the durable local record that links an input file to an OpenAI batch ID.
 */
function buildSubmittedArtifact({
  stage,
  runPaths,
  inputPath,
  inputFile,
  batch,
  endpoint,
  completionWindow,
  description,
}) {
  const nodePath = process.execPath;
  const quotedNode = nodePath.includes(" ") ? `"${nodePath}"` : nodePath;
  return {
    stage,
    stage_dir: runPaths.runDir,
    input_path: inputPath,
    input_file_id: inputFile.id,
    input_file_object: inputFile,
    endpoint,
    completion_window: completionWindow,
    batch_id: batch.id,
    batch_object: batch,
    submitted_at: new Date().toISOString(),
    description: description || null,
    output_path: runPaths.outputPath,
    error_path: runPaths.errorPath,
    batch_status_path: runPaths.batchPath,
    submitted_path: runPaths.submittedPath,
    next_resume_command: `${quotedNode} scripts/download_batch_results.mjs --stage ${stage} --batch-id ${batch.id} --json`,
  };
}

/**
 * Sends a JSON OpenAI API request and returns the parsed response body.
 */
async function openAiJsonRequest({
  method,
  url,
  apiKey,
  body,
}) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const rawText = await response.text();
  const parsed = rawText ? JSON.parse(rawText) : null;
  if (!response.ok) {
    throw new Error(
      `OpenAI request failed (${response.status} ${response.statusText}): ${rawText}`,
    );
  }
  return parsed;
}

/**
 * Uploads a prepared JSONL batch input file to OpenAI with purpose `batch`.
 */
async function uploadBatchInputFile({
  apiBaseUrl,
  apiKey,
  inputPath,
}) {
  const bytes = await fs.readFile(inputPath);
  const form = new FormData();
  form.set("purpose", "batch");
  form.set(
    "file",
    new Blob([bytes], { type: "application/jsonl" }),
    basename(inputPath),
  );

  const response = await fetch(`${apiBaseUrl}/files`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  const rawText = await response.text();
  const parsed = rawText ? JSON.parse(rawText) : null;
  if (!response.ok) {
    throw new Error(
      `OpenAI file upload failed (${response.status} ${response.statusText}): ${rawText}`,
    );
  }
  return parsed;
}

/**
 * Validates a batch input, submits it once, and saves `submitted.json`.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }

  if (!options.stage) {
    throw new Error("`--stage` is required.");
  }
  if (!options.inputPath) {
    throw new Error("`--input` is required.");
  }
  const stage = normalizeBatchStageName(options.stage);
  if (options.endpoint !== defaultBatchEndpoint) {
    throw new Error(
      `This project currently supports batch submissions only for \`${defaultBatchEndpoint}\`.`,
    );
  }
  if (options.completionWindow !== defaultBatchCompletionWindow) {
    throw new Error(
      `This project currently supports only completion_window=${defaultBatchCompletionWindow}.`,
    );
  }
  if (!(await pathExists(options.inputPath))) {
    throw new Error(`Input file not found: ${options.inputPath}`);
  }
  if (path.extname(options.inputPath).toLowerCase() !== ".jsonl") {
    throw new Error("Batch input files must use the `.jsonl` extension.");
  }

  const runPaths = inferBatchRunPathsFromInput({
    stage,
    inputPath: options.inputPath,
  });
  await ensureDir(runPaths.runDir);

  if (await pathExists(runPaths.submittedPath)) {
    if (!options.force) {
      const existing = await readJsonFile(runPaths.submittedPath);
      throw new Error(
        `Submission artifact already exists for this stage run (${existing.batch_id ?? "unknown batch"}). Use --force to resubmit intentionally.`,
      );
    }
  }

  const result = {
    stage,
    dryRun: options.dryRun,
    endpoint: options.endpoint,
    completionWindow: options.completionWindow,
    inputPath: options.inputPath,
    runDir: runPaths.runDir,
    submittedPath: runPaths.submittedPath,
    outputPath: runPaths.outputPath,
    errorPath: runPaths.errorPath,
    insideStageRoot: runPaths.insideStageRoot,
    usesExpectedInputName: runPaths.usesExpectedInputName,
  };

  if (options.dryRun) {
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log("Batch submission dry run");
      console.log("");
      console.log(`Stage:        ${stage}`);
      console.log(`Input:        ${options.inputPath}`);
      console.log(`Run dir:      ${runPaths.runDir}`);
      console.log(`Submitted:    ${runPaths.submittedPath}`);
      console.log(`Output:       ${runPaths.outputPath}`);
      console.log(`Error:        ${runPaths.errorPath}`);
    }
    return;
  }

  const secrets = await loadLocalSecrets();
  const { key: matchedKey, value: apiKey } = requireFirstPresentSecret(secrets.values, [
    "OPENAI_API_KEY",
    "OPENAI_KEY",
  ]);

  const inputFile = await uploadBatchInputFile({
    apiBaseUrl: options.apiBaseUrl,
    apiKey,
    inputPath: options.inputPath,
  });
  const batch = await openAiJsonRequest({
    method: "POST",
    url: `${options.apiBaseUrl}/batches`,
    apiKey,
    body: {
      input_file_id: inputFile.id,
      endpoint: options.endpoint,
      completion_window: options.completionWindow,
      metadata: {
        stage,
        description: options.description || `${stage} batch`,
      },
    },
  });

  const submitted = buildSubmittedArtifact({
    stage,
    runPaths,
    inputPath: options.inputPath,
    inputFile,
    batch,
    endpoint: options.endpoint,
    completionWindow: options.completionWindow,
    description: options.description,
  });

  await writeJsonFile(runPaths.submittedPath, submitted);
  await writeJsonFile(runPaths.batchPath, batch);

  const output = {
    ...result,
    batchId: batch.id,
    inputFileId: inputFile.id,
    keySource: matchedKey,
  };

  if (options.json) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log("Batch submitted");
    console.log("");
    console.log(`Stage:         ${stage}`);
    console.log(`Batch ID:      ${batch.id}`);
    console.log(`Input file ID: ${inputFile.id}`);
    console.log(`Key source:    ${matchedKey}`);
    console.log(`Submitted:     ${runPaths.submittedPath}`);
    console.log(`Next step:     ${submitted.next_resume_command}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
