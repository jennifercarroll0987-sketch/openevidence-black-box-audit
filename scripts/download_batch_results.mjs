import fs from "node:fs/promises";
import { requireFirstPresentSecret, loadLocalSecrets } from "./lib/local_secrets.mjs";
import {
  defaultBatchApiBaseUrl,
  describeBatchStageLayout,
  findSubmittedArtifactByBatchId,
  normalizeBatchStageName,
  supportedBatchStages,
  writeJsonFile,
} from "./lib/openai_batch_manifest.mjs";

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  help: argSet.has("--help") || argSet.has("-h"),
  json: argSet.has("--json"),
  stage: null,
  batchId: null,
  apiBaseUrl: defaultBatchApiBaseUrl,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--stage" && rawArgs[index + 1]) {
    options.stage = rawArgs[index + 1];
    index += 1;
  } else if (arg === "--batch-id" && rawArgs[index + 1]) {
    options.batchId = rawArgs[index + 1];
    index += 1;
  } else if (arg === "--api-base-url" && rawArgs[index + 1]) {
    options.apiBaseUrl = String(rawArgs[index + 1]).trim().replace(/\/+$/u, "");
    index += 1;
  }
}

/**
 * Prints CLI usage for retrieving a submitted Batch API job.
 */
function printHelp() {
  const layout = describeBatchStageLayout("stability");
  console.log("download_batch_results.mjs");
  console.log("");
  console.log("Retrieve a submitted batch exactly once, save the latest batch object, and download any output/error files.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/download_batch_results.mjs --stage <stage> --batch-id <batch_id> [options]");
  console.log("");
  console.log("Stages:");
  console.log(`  ${supportedBatchStages.join(", ")}`);
  console.log("");
  console.log("Options:");
  console.log("  --help                 Show this help.");
  console.log("  --json                 Print JSON output.");
  console.log("  --api-base-url         Override the OpenAI API base URL.");
  console.log("");
  console.log("How stage resolution works:");
  console.log("  - The script searches artifacts/openai/batch/<stage>/*/submitted.json for the matching batch_id.");
  console.log("  - Exactly one match is required.");
  console.log("");
  console.log("Deterministic artifact layout:");
  console.log(`  submitted:     ${layout.submittedPath}`);
  console.log(`  batch status:  ${layout.batchPath}`);
  console.log(`  output file:   ${layout.outputPath}`);
  console.log(`  error file:    ${layout.errorPath}`);
  console.log("");
  console.log("Notes:");
  console.log("  - This helper does not poll.");
  console.log("  - It retrieves the current batch object, saves it, and downloads output_file_id/error_file_id if present.");
}

/**
 * Sends a JSON OpenAI API request for batch status retrieval.
 */
async function openAiJsonRequest({
  method,
  url,
  apiKey,
}) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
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
 * Downloads a Batch API output or error file as text.
 */
async function downloadFileText({
  apiBaseUrl,
  apiKey,
  fileId,
}) {
  const response = await fetch(`${apiBaseUrl}/files/${fileId}/content`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });
  const rawText = await response.text();
  if (!response.ok) {
    throw new Error(
      `OpenAI file download failed (${response.status} ${response.statusText}): ${rawText}`,
    );
  }
  return rawText;
}

/**
 * Retrieves one batch status and downloads available output/error files.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }

  if (!options.stage) {
    throw new Error("`--stage` is required.");
  }
  if (!options.batchId) {
    throw new Error("`--batch-id` is required.");
  }

  const stage = normalizeBatchStageName(options.stage);
  const matches = await findSubmittedArtifactByBatchId({
    stage,
    batchId: options.batchId,
  });

  if (matches.length === 0) {
    throw new Error(
      `No submitted.json artifact was found for stage \`${stage}\` and batch \`${options.batchId}\`.`,
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `Found ${matches.length} submitted artifacts for stage \`${stage}\` and batch \`${options.batchId}\`; refusing to guess.`,
    );
  }

  const artifact = matches[0];
  const runPaths = {
    runDir: artifact.runDir,
    submittedPath: artifact.submittedPath,
    batchPath: artifact.payload.batch_status_path,
    outputPath: artifact.payload.output_path,
    errorPath: artifact.payload.error_path,
  };

  const secrets = await loadLocalSecrets();
  const { key: matchedKey, value: apiKey } = requireFirstPresentSecret(secrets.values, [
    "OPENAI_API_KEY",
    "OPENAI_KEY",
  ]);

  const batch = await openAiJsonRequest({
    method: "GET",
    url: `${options.apiBaseUrl}/batches/${options.batchId}`,
    apiKey,
  });

  await writeJsonFile(runPaths.batchPath, batch);

  let outputDownloaded = false;
  let errorDownloaded = false;

  if (batch.output_file_id) {
    const outputText = await downloadFileText({
      apiBaseUrl: options.apiBaseUrl,
      apiKey,
      fileId: batch.output_file_id,
    });
    await fs.writeFile(runPaths.outputPath, outputText, "utf8");
    outputDownloaded = true;
  }

  if (batch.error_file_id) {
    const errorText = await downloadFileText({
      apiBaseUrl: options.apiBaseUrl,
      apiKey,
      fileId: batch.error_file_id,
    });
    await fs.writeFile(runPaths.errorPath, errorText, "utf8");
    errorDownloaded = true;
  }

  const result = {
    stage,
    batchId: batch.id,
    batchStatus: batch.status,
    keySource: matchedKey,
    runDir: runPaths.runDir,
    batchPath: runPaths.batchPath,
    outputDownloaded,
    errorDownloaded,
    outputPath: runPaths.outputPath,
    errorPath: runPaths.errorPath,
    outputFileId: batch.output_file_id ?? null,
    errorFileId: batch.error_file_id ?? null,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Batch download snapshot");
    console.log("");
    console.log(`Stage:            ${stage}`);
    console.log(`Batch ID:         ${batch.id}`);
    console.log(`Status:           ${batch.status}`);
    console.log(`Key source:       ${matchedKey}`);
    console.log(`Batch metadata:   ${runPaths.batchPath}`);
    console.log(`Output downloaded ${outputDownloaded ? "yes" : "no"}`);
    console.log(`Error downloaded  ${errorDownloaded ? "yes" : "no"}`);
  }

  if (!outputDownloaded && !errorDownloaded) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
