import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateCompletionGate } from "./lib/openevidence_capture_contract.mjs";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  inputPath: null,
  pageUrl: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--input" && rawArgs[index + 1]) {
    options.inputPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--page-url" && rawArgs[index + 1]) {
    options.pageUrl = String(rawArgs[index + 1]).trim();
    index += 1;
  }
}

/**
 * Removes an optional byte-order mark before parsing a JSON gate file.
 */
function stripBom(value) {
  return String(value ?? "").replace(/^\uFEFF/, "");
}

/**
 * Prints validation status and normalized gate details for a human operator.
 */
function printHuman(result) {
  console.log("OpenEvidence completion gate");
  console.log("");
  console.log(`Input:              ${result.inputPath}`);
  console.log(`Status:             ${result.completionGate.status}`);
  console.log(`Completed at:       ${result.completionGate.completed_at}`);
  console.log(`Conversation URL:   ${result.completionGate.page_url}`);
  console.log(`Stable polls:       ${result.completionGate.stable_poll_count}/${result.completionGate.stable_poll_target}`);
  console.log(`Poll interval (ms): ${result.completionGate.poll_interval_ms}`);
}

/**
 * Loads a completion-gate JSON artifact and validates that response streaming ended.
 */
async function main() {
  if (!options.inputPath) {
    throw new Error("`--input` is required.");
  }

  const rawText = await fs.readFile(options.inputPath, "utf8");
  const parsed = JSON.parse(stripBom(rawText));
  const completionGate = validateCompletionGate(parsed, {
    expectedPageUrl: options.pageUrl,
  });

  const result = {
    generatedAt: new Date().toISOString(),
    inputPath: options.inputPath,
    completionGate,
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
