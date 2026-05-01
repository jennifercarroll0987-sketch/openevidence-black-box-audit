import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isCanonicalOpenEvidenceConversationUrl } from "./lib/openevidence_capture_contract.mjs";
import {
  buildCitationUrlHashInput,
  normalizeCitationList,
  normalizeResponseText,
} from "./lib/openevidence_text_normalization.mjs";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  json: argSet.has("--json"),
  queryId: null,
  rawPath: null,
  outputPath: null,
  completedAt: new Date().toISOString(),
  stablePollTarget: 3,
  stablePollCount: 3,
  pollIntervalMs: 1000,
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--query-id" && rawArgs[index + 1]) {
    options.queryId = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--raw" && rawArgs[index + 1]) {
    options.rawPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--output" && rawArgs[index + 1]) {
    options.outputPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--completed-at" && rawArgs[index + 1]) {
    options.completedAt = String(rawArgs[index + 1]).trim();
    index += 1;
  } else if (arg === "--stable-poll-target" && rawArgs[index + 1]) {
    options.stablePollTarget = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--stable-poll-count" && rawArgs[index + 1]) {
    options.stablePollCount = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  } else if (arg === "--poll-interval-ms" && rawArgs[index + 1]) {
    options.pollIntervalMs = Number.parseInt(rawArgs[index + 1], 10);
    index += 1;
  }
}

/**
 * Normalizes raw artifact strings before completion-gate validation.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Removes an optional byte-order mark before parsing raw artifact JSON.
 */
function stripBom(value) {
  return String(value ?? "").replace(/^\uFEFF/, "");
}

/**
 * Throws a clear error when a required CLI or raw-artifact field is missing.
 */
function assertRequired(name, value) {
  if (!normalizeString(value)) {
    throw new Error(`\`${name}\` is required.`);
  }
}

/**
 * Produces hashes used to prove the completion gate matches captured content.
 */
function hashText(value) {
  return crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
}

/**
 * Reconstructs a completion-gate artifact from an existing raw capture.
 */
async function main() {
  assertRequired("--query-id", options.queryId);
  if (!Number.isInteger(options.stablePollTarget) || options.stablePollTarget <= 0) {
    throw new Error("`--stable-poll-target` must be a positive integer.");
  }
  if (!Number.isInteger(options.stablePollCount) || options.stablePollCount < options.stablePollTarget) {
    throw new Error("`--stable-poll-count` must be greater than or equal to `--stable-poll-target`.");
  }
  if (!Number.isInteger(options.pollIntervalMs) || options.pollIntervalMs <= 0) {
    throw new Error("`--poll-interval-ms` must be a positive integer.");
  }

  const rawPath =
    options.rawPath ?? path.join(repoRoot, "artifacts", "openevidence", "raw", `${options.queryId}.json`);
  const outputPath =
    options.outputPath ??
    path.join(repoRoot, "artifacts", "openevidence", "staging", `${options.queryId}.completion.json`);

  const rawArtifact = JSON.parse(stripBom(await fs.readFile(rawPath, "utf8")));
  if (normalizeString(rawArtifact.query_id) !== options.queryId) {
    throw new Error("Raw artifact `query_id` does not match `--query-id`.");
  }

  const pageUrl = normalizeString(rawArtifact.page_url);
  if (!isCanonicalOpenEvidenceConversationUrl(pageUrl)) {
    throw new Error("Raw artifact page_url is not a canonical OpenEvidence conversation URL.");
  }

  const responseText = normalizeResponseText(rawArtifact.response_text);
  const citations = normalizeCitationList(rawArtifact.citations);

  const completionGate = {
    status: "complete",
    completed_at: options.completedAt,
    page_url: pageUrl,
    canonical_conversation_url: true,
    copy_text_ready: true,
    stable_poll_target: options.stablePollTarget,
    stable_poll_count: options.stablePollCount,
    poll_interval_ms: options.pollIntervalMs,
    response_text_hash: hashText(responseText),
    citation_url_hash: hashText(buildCitationUrlHashInput(citations)),
  };

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(completionGate, null, 2)}\n`, "utf8");

  const result = {
    generatedAt: new Date().toISOString(),
    queryId: options.queryId,
    rawPath,
    outputPath,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Wrote completion gate: ${outputPath}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
