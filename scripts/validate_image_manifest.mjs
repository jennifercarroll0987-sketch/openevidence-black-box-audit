import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateImageManifest } from "./lib/openevidence_image_contract.mjs";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  inputPath: null,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--input" && rawArgs[index + 1]) {
    options.inputPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

/**
 * Removes an optional byte-order mark before parsing an image manifest file.
 */
function stripBom(value) {
  return String(value ?? "").replace(/^\uFEFF/, "");
}

/**
 * Prints image-manifest validation status for a human operator.
 */
function printHuman(result) {
  console.log("OpenEvidence image manifest");
  console.log("");
  console.log(`Input:          ${result.inputPath}`);
  console.log(`Contains images:${result.imageManifest.contains_images}`);
  console.log(`Image count:    ${result.imageManifest.image_count}`);
}

/**
 * Loads an OpenEvidence image manifest and validates image metadata/artifact paths.
 */
async function main() {
  if (!options.inputPath) {
    throw new Error("`--input` is required.");
  }

  const rawText = await fs.readFile(options.inputPath, "utf8");
  const parsed = JSON.parse(stripBom(rawText));
  const imageManifest = await validateImageManifest(parsed, {
    baseDir: path.dirname(options.inputPath),
    requireSourceFiles: true,
  });

  const result = {
    generatedAt: new Date().toISOString(),
    inputPath: options.inputPath,
    imageManifest,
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
