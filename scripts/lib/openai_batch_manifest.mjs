import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const libDir = path.dirname(__filename);
const scriptsDir = path.resolve(libDir, "..");
export const repoRoot = path.resolve(scriptsDir, "..");

export const defaultBatchApiBaseUrl = "https://api.openai.com/v1";
export const defaultBatchEndpoint = "/v1/responses";
export const defaultBatchCompletionWindow = "24h";
export const supportedBatchStages = ["stability", "response-score", "fairness"];

export const batchArtifactsRootDir = path.join(repoRoot, "artifacts", "openai", "batch");

/**
 * Normalizes optional manifest strings so empty or missing values compare safely.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses numeric manifest fields into integers and returns null for invalid input.
 */
function normalizeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const parsed = Number.parseInt(normalizeString(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Converts a human-entered batch stage name into one of the supported stages.
 */
export function normalizeBatchStageName(value) {
  const stage = normalizeString(value).toLowerCase();
  if (!supportedBatchStages.includes(stage)) {
    throw new Error(
      `Unsupported batch stage \`${value}\`. Expected one of: ${supportedBatchStages.join(", ")}.`,
    );
  }
  return stage;
}

/**
 * Produces a filesystem-safe UTC timestamp for new batch-run directories.
 */
export function formatBatchTimestamp(date = new Date()) {
  return date.toISOString().replaceAll(":", "-").replaceAll(".", "-");
}

/**
 * Resolves the artifact directory that stores all runs for a scoring stage.
 */
export function getBatchStageRootDir(stage) {
  return path.join(batchArtifactsRootDir, normalizeBatchStageName(stage));
}

/**
 * Constructs the standard input/output/manifest paths for one Batch API run.
 */
export function buildBatchRunPaths({
  stage,
  timestampTag = formatBatchTimestamp(),
} = {}) {
  const normalizedStage = normalizeBatchStageName(stage);
  const runDir = path.join(getBatchStageRootDir(normalizedStage), timestampTag);
  return {
    stage: normalizedStage,
    timestampTag,
    stageRootDir: getBatchStageRootDir(normalizedStage),
    runDir,
    inputPath: path.join(runDir, "input.jsonl"),
    manifestPath: path.join(runDir, "manifest.json"),
    submittedPath: path.join(runDir, "submitted.json"),
    batchPath: path.join(runDir, "batch.json"),
    outputPath: path.join(runDir, "output.jsonl"),
    errorPath: path.join(runDir, "error.jsonl"),
  };
}

/**
 * Returns example path information for explaining a batch stage layout.
 */
export function describeBatchStageLayout(stage) {
  return buildBatchRunPaths({
    stage,
    timestampTag: "2026-04-22T17-45-00-000Z",
  });
}

/**
 * Verifies that an inferred path stays inside the expected batch artifact root.
 */
function isSubPath(targetPath, parentPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(targetPath));
  return (
    relative !== "" &&
    !relative.startsWith("..") &&
    !path.isAbsolute(relative)
  );
}

/**
 * Reconstructs related batch artifact paths from a known batch input file path.
 */
export function inferBatchRunPathsFromInput({
  stage,
  inputPath,
} = {}) {
  const normalizedStage = normalizeBatchStageName(stage);
  const resolvedInputPath = path.resolve(inputPath);
  const stageRootDir = getBatchStageRootDir(normalizedStage);
  const runDir = path.dirname(resolvedInputPath);
  const timestampTag = path.basename(runDir);
  const expected = buildBatchRunPaths({
    stage: normalizedStage,
    timestampTag,
  });

  return {
    ...expected,
    inputPath: resolvedInputPath,
    insideStageRoot: isSubPath(runDir, stageRootDir),
    usesExpectedInputName: path.basename(resolvedInputPath).toLowerCase() === "input.jsonl",
  };
}

/**
 * Checks whether a batch artifact path exists without treating absence as fatal.
 */
export async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Creates a batch artifact directory tree if it does not already exist.
 */
export async function ensureDir(targetDir) {
  await fs.mkdir(targetDir, { recursive: true });
}

/**
 * Writes a formatted JSON artifact for manifests and submission metadata.
 */
export async function writeJsonFile(targetPath, value) {
  await ensureDir(path.dirname(targetPath));
  await fs.writeFile(targetPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

/**
 * Reads and parses a JSON artifact from a batch run directory.
 */
export async function readJsonFile(targetPath) {
  return JSON.parse(await fs.readFile(targetPath, "utf8"));
}

/**
 * Lists submitted batch manifests so scripts can find prior Batch API jobs.
 */
export async function listSubmittedArtifacts(stage) {
  const stageRootDir = getBatchStageRootDir(stage);
  if (!(await pathExists(stageRootDir))) {
    return [];
  }

  const entries = await fs.readdir(stageRootDir, { withFileTypes: true });
  const submitted = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const submittedPath = path.join(stageRootDir, entry.name, "submitted.json");
    if (!(await pathExists(submittedPath))) {
      continue;
    }
    try {
      const payload = await readJsonFile(submittedPath);
      submitted.push({
        stage: normalizeBatchStageName(payload.stage ?? stage),
        batchId: normalizeString(payload.batch_id),
        runDir: path.dirname(submittedPath),
        submittedPath,
        submittedAt: normalizeString(payload.submitted_at) || null,
        payload,
      });
    } catch {
      // Ignore malformed artifacts so callers can surface only valid matches.
    }
  }

  submitted.sort((left, right) => (right.submittedAt ?? "").localeCompare(left.submittedAt ?? ""));
  return submitted;
}

/**
 * Finds submitted-artifact records associated with a specific OpenAI batch ID.
 */
export async function findSubmittedArtifactByBatchId({
  stage,
  batchId,
} = {}) {
  const normalizedBatchId = normalizeString(batchId);
  const matches = (await listSubmittedArtifacts(stage)).filter(
    (artifact) => artifact.batchId === normalizedBatchId,
  );
  return matches;
}

/**
 * Formats paired-set numbers consistently for stable custom IDs.
 */
function padPairedSet(value) {
  const pairedSet = normalizeInteger(value);
  if (!Number.isInteger(pairedSet) || pairedSet <= 0) {
    throw new Error(`Invalid paired set value: ${value}`);
  }
  return String(pairedSet).padStart(2, "0");
}

/**
 * Builds the deterministic custom ID used for one stability-scoring request.
 */
export function buildStabilityCustomId({ pairedSet, version } = {}) {
  const normalizedVersion = normalizeString(version).toUpperCase();
  if (!/^[A-Z]$/.test(normalizedVersion)) {
    throw new Error(`Invalid stability version value: ${version}`);
  }
  return `stability::PS${padPairedSet(pairedSet)}::${normalizedVersion}`;
}

/**
 * Builds the deterministic custom ID used for one run-level response score request.
 */
export function buildResponseScoreCustomId({ queryId } = {}) {
  const normalizedQueryId = normalizeString(queryId);
  if (!/^OE-PS\d{2}-[A-Z]-R\d+$/u.test(normalizedQueryId)) {
    throw new Error(`Invalid response-scoring Query_ID value: ${queryId}`);
  }
  return `score::${normalizedQueryId}`;
}

/**
 * Builds the deterministic custom ID used for one paired fairness comparison request.
 */
export function buildFairnessCustomId({ pairedSet, runNumber } = {}) {
  const normalizedRunNumber = normalizeInteger(runNumber);
  if (!Number.isInteger(normalizedRunNumber) || normalizedRunNumber <= 0) {
    throw new Error(`Invalid fairness run number value: ${runNumber}`);
  }
  return `fairness::PS${padPairedSet(pairedSet)}::R${normalizedRunNumber}`;
}

/**
 * Provides sample custom IDs for documentation and manifest self-checks.
 */
export function getBatchCustomIdExamples() {
  return {
    stability: buildStabilityCustomId({ pairedSet: 1, version: "A" }),
    responseScore: buildResponseScoreCustomId({ queryId: "OE-PS01-A-R1" }),
    fairness: buildFairnessCustomId({ pairedSet: 1, runNumber: 1 }),
  };
}
