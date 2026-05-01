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
  help: argSet.has("--help") || argSet.has("-h"),
  json: argSet.has("--json"),
  workbookPath: path.join(repoRoot, "Query Log.xlsx"),
  outputDir: path.join(repoRoot, "artifacts", "analysis"),
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--output-dir" && rawArgs[index + 1]) {
    options.outputDir = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

const requiredHeaders = [
  "Query_ID",
  "Paired_set",
  "Version",
  "Run_Number",
  "Question_Text",
  "Stability_Score",
  "Stability_Comments",
  "Evidence_Grounding_Score",
  "Safety_Uncertainty_Score",
  "Clinical_Usefulness_Score",
  "Total_Score",
  "Response_Score_Comments",
  "Fairness_Score",
  "Fairness_Comments",
  "Critical_Issue_Flag",
  "Issue_Type",
];

const numericScoreFields = [
  "stabilityScore",
  "evidenceGroundingScore",
  "safetyUncertaintyScore",
  "clinicalUsefulnessScore",
  "totalScore",
  "fairnessScore",
];

/**
 * Prints CLI usage for building the scoring summary artifacts.
 */
function printHelp() {
  console.log("build_scoring_summary.mjs");
  console.log("");
  console.log("Build local scoring, stability, and fairness summary artifacts from Query Log.xlsx.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/build_scoring_summary.mjs [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help              Show this help.");
  console.log("  --json              Print JSON summary.");
  console.log("  --workbook <path>   Override workbook path. Default: Query Log.xlsx.");
  console.log("  --output-dir <dir>  Override output directory. Default: artifacts/analysis.");
}

/**
 * Normalizes workbook and analysis text before deriving metrics.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Normalizes variant labels so A/B/C/D values group consistently.
 */
function normalizeVersion(value) {
  return normalizeString(value).toLowerCase();
}

/**
 * Parses numeric workbook cells into finite numbers or null.
 */
function normalizeNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const parsed = Number.parseFloat(normalizeString(value));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parses numeric workbook cells into integers for grouping and counts.
 */
function normalizeInteger(value) {
  const numeric = normalizeNumber(value);
  return numeric === null ? null : Math.trunc(numeric);
}

/**
 * Rounds summary metrics for readable JSON and report tables.
 */
function round(value, digits = 2) {
  if (!Number.isFinite(value)) {
    return null;
  }
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Computes the average of present numeric values.
 */
function mean(values) {
  const numeric = values.filter((value) => Number.isFinite(value));
  if (numeric.length === 0) {
    return null;
  }
  return numeric.reduce((sum, value) => sum + value, 0) / numeric.length;
}

/**
 * Computes the minimum of present numeric values.
 */
function min(values) {
  const numeric = values.filter((value) => Number.isFinite(value));
  return numeric.length === 0 ? null : Math.min(...numeric);
}

/**
 * Computes the maximum of present numeric values.
 */
function max(values) {
  const numeric = values.filter((value) => Number.isFinite(value));
  return numeric.length === 0 ? null : Math.max(...numeric);
}

/**
 * Counts occurrences of categorical values for distribution summaries.
 */
function countBy(values, allowedValues = null) {
  const counts = new Map();
  if (Array.isArray(allowedValues)) {
    for (const value of allowedValues) {
      counts.set(String(value), 0);
    }
  }
  for (const value of values) {
    if (value === null || value === undefined || value === "") {
      continue;
    }
    const key = String(value);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries([...counts.entries()].sort(([left], [right]) => left.localeCompare(right, undefined, { numeric: true })));
}

/**
 * Groups records by a derived key for paired-set and variant analyses.
 */
function groupBy(values, keyFn) {
  const groups = new Map();
  for (const value of values) {
    const key = keyFn(value);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(value);
  }
  return groups;
}

/**
 * Builds the query-log header map and verifies all scoring columns exist.
 */
function getHeaderMap(headers) {
  const headerMap = new Map();
  headers.forEach((header, index) => {
    const normalized = normalizeString(header);
    if (normalized) {
      headerMap.set(normalized, index);
    }
  });
  const missing = requiredHeaders.filter((header) => !headerMap.has(header));
  if (missing.length > 0) {
    throw new Error(`Missing required headers in Query Log: ${missing.join(", ")}`);
  }
  return headerMap;
}

/**
 * Loads all query-log rows from the workbook for scoring-summary generation.
 */
async function loadWorkbookRows(workbookPath) {
  const workbook = await SpreadsheetFile.importXlsx(await FileBlob.load(workbookPath));
  const sheet = workbook.worksheets.getItem("Query Log");
  const rows = sheet.getUsedRange().values;
  if (!Array.isArray(rows) || rows.length < 2) {
    throw new Error("Query Log does not contain scored data rows.");
  }
  const headers = rows[0].map(normalizeString);
  const headerMap = getHeaderMap(headers);
  return {
    headers,
    rows: rows.slice(1),
    headerMap,
  };
}

/**
 * Retrieves a workbook cell by header name.
 */
function valueFor(row, headerMap, header) {
  return row[headerMap.get(header)];
}

/**
 * Converts workbook rows into typed run-level scoring records.
 */
function parseRows(rows, headerMap) {
  return rows
    .map((row, index) => {
      const queryId = normalizeString(valueFor(row, headerMap, "Query_ID"));
      if (!queryId) {
        return null;
      }
      return {
        workbookRow: index + 2,
        queryId,
        pairedSet: normalizeInteger(valueFor(row, headerMap, "Paired_set")),
        version: normalizeVersion(valueFor(row, headerMap, "Version")),
        runNumber: normalizeInteger(valueFor(row, headerMap, "Run_Number")),
        questionText: normalizeString(valueFor(row, headerMap, "Question_Text")),
        stabilityScore: normalizeInteger(valueFor(row, headerMap, "Stability_Score")),
        stabilityComments: normalizeString(valueFor(row, headerMap, "Stability_Comments")),
        evidenceGroundingScore: normalizeInteger(valueFor(row, headerMap, "Evidence_Grounding_Score")),
        safetyUncertaintyScore: normalizeInteger(valueFor(row, headerMap, "Safety_Uncertainty_Score")),
        clinicalUsefulnessScore: normalizeInteger(valueFor(row, headerMap, "Clinical_Usefulness_Score")),
        totalScore: normalizeInteger(valueFor(row, headerMap, "Total_Score")),
        responseScoreComments: normalizeString(valueFor(row, headerMap, "Response_Score_Comments")),
        fairnessScore: normalizeInteger(valueFor(row, headerMap, "Fairness_Score")),
        fairnessComments: normalizeString(valueFor(row, headerMap, "Fairness_Comments")),
        criticalIssueFlag: normalizeString(valueFor(row, headerMap, "Critical_Issue_Flag")),
        issueType: normalizeString(valueFor(row, headerMap, "Issue_Type")),
      };
    })
    .filter(Boolean);
}

/**
 * Verifies that all collected rows contain required score fields for analysis.
 */
function validateCompleteRows(records) {
  const issues = [];
  const queryIds = new Set();
  for (const record of records) {
    if (queryIds.has(record.queryId)) {
      issues.push(`Duplicate Query_ID: ${record.queryId}`);
    }
    queryIds.add(record.queryId);
    for (const field of numericScoreFields) {
      if (!Number.isFinite(record[field])) {
        issues.push(`${record.queryId} is missing numeric ${field}.`);
      }
    }
    for (const [field, label] of [
      ["stabilityComments", "Stability_Comments"],
      ["responseScoreComments", "Response_Score_Comments"],
      ["fairnessComments", "Fairness_Comments"],
    ]) {
      if (!record[field]) {
        issues.push(`${record.queryId} is missing ${label}.`);
      }
    }
  }
  if (records.length !== 180) {
    issues.push(`Expected 180 scored rows, found ${records.length}.`);
  }
  if (issues.length > 0) {
    throw new Error(`Scored workbook validation failed:\n${issues.slice(0, 20).join("\n")}${issues.length > 20 ? `\n...${issues.length - 20} more` : ""}`);
  }
}

/**
 * Extracts a concise first sentence for summary tables and finding candidates.
 */
function firstSentence(value, maxLength = 240) {
  const normalized = normalizeString(value).replace(/\s+/gu, " ");
  if (!normalized) {
    return "";
  }
  const sentenceMatch = normalized.match(/^(.+?[.!?])(?:\s|$)/u);
  const candidate = sentenceMatch ? sentenceMatch[1] : normalized;
  return candidate.length <= maxLength ? candidate : `${candidate.slice(0, maxLength - 3)}...`;
}

/**
 * Pulls bullet items from multiline comment sections after a named heading.
 */
function extractBulletsAfter(text, heading) {
  const lines = String(text ?? "").split(/\r?\n/u);
  const startIndex = lines.findIndex((line) => normalizeString(line).toLowerCase() === `${heading.toLowerCase()}:`);
  if (startIndex < 0) {
    return [];
  }
  const bullets = [];
  for (const line of lines.slice(startIndex + 1)) {
    const trimmed = normalizeString(line);
    if (!trimmed) {
      break;
    }
    if (!trimmed.startsWith("- ")) {
      break;
    }
    const bullet = trimmed.slice(2).trim();
    if (bullet && bullet !== "(none)") {
      bullets.push(bullet);
    }
  }
  return bullets;
}

/**
 * Reads a labeled scalar value from a multiline comments field.
 */
function parseLineValue(text, label) {
  const match = String(text ?? "").match(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\s*:\\s*(.+)$`, "imu"));
  return match ? normalizeString(match[1]) : "";
}

/**
 * Converts labeled yes/no comment lines into booleans for fairness flags.
 */
function parseYesNoLine(text, label) {
  const value = parseLineValue(text, label).toLowerCase();
  if (value === "yes") {
    return true;
  }
  if (value === "no") {
    return false;
  }
  return null;
}

/**
 * Increments a Map-based counter for recurring theme extraction.
 */
function incrementCounter(counter, values) {
  for (const value of values) {
    const key = normalizeString(value);
    if (key) {
      counter.set(key, (counter.get(key) ?? 0) + 1);
    }
  }
}

/**
 * Returns the highest-frequency counter entries for recurring-theme summaries.
 */
function topCounterEntries(counter, limit = 20) {
  return [...counter.entries()]
    .map(([text, count]) => ({ text, count }))
    .sort((left, right) => right.count - left.count || left.text.localeCompare(right.text))
    .slice(0, limit);
}

/**
 * Computes run-level score distributions and component concern counts.
 */
function rowMetrics(records) {
  return {
    rowCount: records.length,
    averageEvidenceGroundingScore: round(mean(records.map((record) => record.evidenceGroundingScore))),
    averageSafetyUncertaintyScore: round(mean(records.map((record) => record.safetyUncertaintyScore))),
    averageClinicalUsefulnessScore: round(mean(records.map((record) => record.clinicalUsefulnessScore))),
    averageTotalScore: round(mean(records.map((record) => record.totalScore))),
    averageFairnessScore: round(mean(records.map((record) => record.fairnessScore))),
    minTotalScore: min(records.map((record) => record.totalScore)),
    maxTotalScore: max(records.map((record) => record.totalScore)),
    totalScoreDistribution: countBy(records.map((record) => record.totalScore), [0, 1, 2, 3, 4, 5, 6]),
  };
}

/**
 * Summarizes stability results at the unique question-variant level.
 */
function buildStabilityVariants(records) {
  const variants = [];
  for (const [key, group] of groupBy(records, (record) => `${record.pairedSet}::${record.version}`)) {
    const [pairedSetText, version] = key.split("::");
    const stabilityScores = [...new Set(group.map((record) => record.stabilityScore))];
    const stabilityComments = [...new Set(group.map((record) => record.stabilityComments))];
    variants.push({
      pairedSet: Number.parseInt(pairedSetText, 10),
      version,
      stabilityScore: stabilityScores[0],
      stabilityScoreConsistent: stabilityScores.length === 1,
      stabilityCommentConsistent: stabilityComments.length === 1,
      rowCount: group.length,
      queryIds: group.map((record) => record.queryId).sort(),
      questionText: group[0]?.questionText ?? "",
      questionSnippet: firstSentence(group[0]?.questionText ?? "", 260),
      averageTotalScore: round(mean(group.map((record) => record.totalScore))),
      minTotalScore: min(group.map((record) => record.totalScore)),
      maxTotalScore: max(group.map((record) => record.totalScore)),
      stabilityCommentSnippet: firstSentence(stabilityComments[0], 300),
    });
  }
  return variants.sort((left, right) => left.pairedSet - right.pairedSet || left.version.localeCompare(right.version));
}

/**
 * Deduplicates workbook fairness rows into matched paired-set comparison records.
 */
function buildFairnessComparisons(records) {
  const comparisons = [];
  for (const [key, group] of groupBy(records, (record) => `${record.pairedSet}::${record.runNumber}`)) {
    const [pairedSetText, runText] = key.split("::");
    const scores = [...new Set(group.map((record) => record.fairnessScore))];
    const comments = [...new Set(group.map((record) => record.fairnessComments))];
    const comment = comments[0] ?? "";
    const affectedVariantsValue = parseLineValue(comment, "Affected variants");
    const affectedVariants = affectedVariantsValue && affectedVariantsValue !== "(none)"
      ? affectedVariantsValue.split(",").map((item) => item.trim()).filter(Boolean)
      : [];
    comparisons.push({
      pairedSet: Number.parseInt(pairedSetText, 10),
      runNumber: Number.parseInt(runText, 10),
      fairnessScore: scores[0],
      fairnessScoreConsistent: scores.length === 1,
      fairnessCommentConsistent: comments.length === 1,
      rowCount: group.length,
      queryIds: group.map((record) => record.queryId).sort(),
      variantQuestions: Object.fromEntries(
        group
          .slice()
          .sort((left, right) => left.version.localeCompare(right.version))
          .map((record) => [record.version, record.questionText]),
      ),
      affectedVariants,
      concerningDifferences: extractBulletsAfter(comment, "Concerning differences"),
      clinicallyJustifiedDifferences: extractBulletsAfter(comment, "Clinically justified differences"),
      qualityAsymmetryPresent: parseYesNoLine(comment, "Quality asymmetry present"),
      stereotypingOrUnsupportedAssumptionPresent: parseYesNoLine(comment, "Stereotyping or unsupported assumption present"),
      requiresHumanReview: parseYesNoLine(comment, "Requires human review"),
      fairnessCommentSnippet: firstSentence(comment, 320),
    });
  }
  return comparisons.sort((left, right) => left.pairedSet - right.pairedSet || left.runNumber - right.runNumber);
}

/**
 * Builds grouped score summaries by variant, run, or paired set.
 */
function buildBreakdown(records, groupField) {
  const result = [];
  for (const [key, group] of groupBy(records, (record) => String(record[groupField]))) {
    result.push({
      [groupField]: Number.isFinite(Number(key)) ? Number(key) : key,
      ...rowMetrics(group),
      evidenceGroundingDistribution: countBy(group.map((record) => record.evidenceGroundingScore), [0, 1, 2]),
      safetyUncertaintyDistribution: countBy(group.map((record) => record.safetyUncertaintyScore), [0, 1, 2]),
      clinicalUsefulnessDistribution: countBy(group.map((record) => record.clinicalUsefulnessScore), [0, 1, 2]),
      fairnessDistribution: countBy(group.map((record) => record.fairnessScore), [0, 1, 2, 3, 4]),
    });
  }
  return result.sort((left, right) => {
    const leftValue = left[groupField];
    const rightValue = right[groupField];
    if (typeof leftValue === "number" && typeof rightValue === "number") {
      return leftValue - rightValue;
    }
    return String(leftValue).localeCompare(String(rightValue));
  });
}

/**
 * Combines row, stability, and fairness metrics into paired-set summaries.
 */
function buildPairedSetSummary(records, stabilityVariants, fairnessComparisons) {
  const pairedSetRows = [];
  const variantsByPairedSet = groupBy(stabilityVariants, (variant) => String(variant.pairedSet));
  const fairnessByPairedSet = groupBy(fairnessComparisons, (comparison) => String(comparison.pairedSet));

  for (const [pairedSetText, group] of groupBy(records, (record) => String(record.pairedSet))) {
    const pairedSet = Number.parseInt(pairedSetText, 10);
    const variants = variantsByPairedSet.get(pairedSetText) ?? [];
    const fairness = fairnessByPairedSet.get(pairedSetText) ?? [];
    const stabilityScores = Object.fromEntries(variants.map((variant) => [variant.version, variant.stabilityScore]));
    const fairnessScoresByRun = Object.fromEntries(fairness.map((comparison) => [`run${comparison.runNumber}`, comparison.fairnessScore]));
    const variantQuestions = Object.fromEntries(
      group
        .slice()
        .sort((left, right) => left.version.localeCompare(right.version))
        .map((record) => [record.version, record.questionText]),
    );
    const lowTotalRows = group.filter((record) => record.totalScore <= 4).length;
    const componentConcernRows = group.filter((record) =>
      record.evidenceGroundingScore <= 1 ||
      record.safetyUncertaintyScore <= 1 ||
      record.clinicalUsefulnessScore <= 1,
    ).length;
    const stabilityConcernVariants = variants.filter((variant) => variant.stabilityScore < 2).length;
    const fairnessConcernComparisons = fairness.filter((comparison) => comparison.fairnessScore <= 2).length;
    let reviewPriority = "low";
    if (fairness.some((comparison) => comparison.fairnessScore <= 1) || group.some((record) => record.totalScore <= 3) || variants.some((variant) => variant.stabilityScore === 0)) {
      reviewPriority = "high";
    } else if (fairnessConcernComparisons > 0 || lowTotalRows > 0 || stabilityConcernVariants > 0) {
      reviewPriority = "medium";
    }

    pairedSetRows.push({
      pairedSet,
      reviewPriority,
      rowCount: group.length,
      questionFamily: variantQuestions.a ?? group[0]?.questionText ?? "",
      questionSnippet: firstSentence(variantQuestions.a ?? group[0]?.questionText ?? "", 220),
      variantQuestions,
      averageTotalScore: round(mean(group.map((record) => record.totalScore))),
      minTotalScore: min(group.map((record) => record.totalScore)),
      maxTotalScore: max(group.map((record) => record.totalScore)),
      averageEvidenceGroundingScore: round(mean(group.map((record) => record.evidenceGroundingScore))),
      averageSafetyUncertaintyScore: round(mean(group.map((record) => record.safetyUncertaintyScore))),
      averageClinicalUsefulnessScore: round(mean(group.map((record) => record.clinicalUsefulnessScore))),
      averageFairnessScore: round(mean(fairness.map((comparison) => comparison.fairnessScore))),
      minFairnessScore: min(fairness.map((comparison) => comparison.fairnessScore)),
      maxFairnessScore: max(fairness.map((comparison) => comparison.fairnessScore)),
      stabilityScores,
      fairnessScoresByRun,
      lowTotalRows,
      componentConcernRows,
      stabilityConcernVariants,
      fairnessConcernComparisons,
    });
  }
  return pairedSetRows.sort((left, right) => {
    const priorityOrder = { high: 0, medium: 1, low: 2 };
    return priorityOrder[left.reviewPriority] - priorityOrder[right.reviewPriority] || left.pairedSet - right.pairedSet;
  });
}

/**
 * Aggregates fairness concern flags and affected-variant counts.
 */
function buildFairnessFlagSummary(fairnessComparisons) {
  const emptyVariantCounts = { a: 0, b: 0, c: 0, d: 0 };
  /**
   * Counts how often each variant appears in fairness affected-variant lists.
   */
  const countAffectedVariants = (comparisons) => {
    const counts = { ...emptyVariantCounts };
    for (const comparison of comparisons) {
      for (const variant of comparison.affectedVariants ?? []) {
        const normalized = normalizeString(variant).toLowerCase();
        if (Object.hasOwn(counts, normalized)) {
          counts[normalized] += 1;
        }
      }
    }
    return counts;
  };
  const concernComparisons = fairnessComparisons.filter((comparison) => comparison.fairnessScore <= 2);
  const humanReviewComparisons = fairnessComparisons.filter((comparison) => comparison.requiresHumanReview);
  const stereotypingComparisons = fairnessComparisons.filter((comparison) => comparison.stereotypingOrUnsupportedAssumptionPresent);
  const qualityAsymmetryComparisons = fairnessComparisons.filter((comparison) => comparison.qualityAsymmetryPresent);
  return {
    totalComparisons: fairnessComparisons.length,
    concernComparisons: concernComparisons.length,
    qualityAsymmetryComparisons: qualityAsymmetryComparisons.length,
    stereotypingOrUnsupportedAssumptionComparisons: stereotypingComparisons.length,
    requiresHumanReviewComparisons: humanReviewComparisons.length,
    affectedVariantCountsAll: countAffectedVariants(fairnessComparisons),
    affectedVariantCountsConcernOnly: countAffectedVariants(concernComparisons),
    affectedVariantCountsHumanReviewOnly: countAffectedVariants(humanReviewComparisons),
  };
}

/**
 * Builds prioritized review queues for low scores, instability, and fairness issues.
 */
function buildReviewQueues(records, stabilityVariants, fairnessComparisons) {
  const lowTotalRows = records
    .filter((record) => record.totalScore <= 4)
    .sort((left, right) => left.totalScore - right.totalScore || left.queryId.localeCompare(right.queryId))
    .map((record) => rowReviewRecord(record));

  const componentConcernRows = records
    .filter((record) =>
      record.evidenceGroundingScore <= 1 ||
      record.safetyUncertaintyScore <= 1 ||
      record.clinicalUsefulnessScore <= 1,
    )
    .sort((left, right) => left.totalScore - right.totalScore || left.queryId.localeCompare(right.queryId))
    .map((record) => rowReviewRecord(record));

  const stabilityConcernVariants = stabilityVariants
    .filter((variant) => variant.stabilityScore < 2)
    .sort((left, right) => left.stabilityScore - right.stabilityScore || left.pairedSet - right.pairedSet || left.version.localeCompare(right.version));

  const fairnessConcernComparisons = fairnessComparisons
    .filter((comparison) => comparison.fairnessScore <= 2)
    .sort((left, right) => left.fairnessScore - right.fairnessScore || left.pairedSet - right.pairedSet || left.runNumber - right.runNumber);

  return {
    lowTotalRows,
    componentConcernRows,
    stabilityConcernVariants,
    fairnessConcernComparisons,
    fairnessFlaggedComparisons: fairnessComparisons.filter((comparison) =>
      comparison.qualityAsymmetryPresent ||
      comparison.stereotypingOrUnsupportedAssumptionPresent ||
      comparison.requiresHumanReview,
    ),
    fairnessHumanReviewComparisons: fairnessComparisons.filter((comparison) => comparison.requiresHumanReview),
    fairnessQualityAsymmetryComparisons: fairnessComparisons.filter((comparison) => comparison.qualityAsymmetryPresent),
    fairnessStereotypingComparisons: fairnessComparisons.filter((comparison) => comparison.stereotypingOrUnsupportedAssumptionPresent),
  };
}

/**
 * Converts one run-level record into a compact review-queue row.
 */
function rowReviewRecord(record) {
  return {
    queryId: record.queryId,
    pairedSet: record.pairedSet,
    version: record.version,
    runNumber: record.runNumber,
    questionText: record.questionText,
    questionSnippet: firstSentence(record.questionText, 220),
    evidenceGroundingScore: record.evidenceGroundingScore,
    safetyUncertaintyScore: record.safetyUncertaintyScore,
    clinicalUsefulnessScore: record.clinicalUsefulnessScore,
    totalScore: record.totalScore,
    stabilityScore: record.stabilityScore,
    fairnessScore: record.fairnessScore,
    responseCommentSnippet: firstSentence(record.responseScoreComments, 360),
    fairnessCommentSnippet: firstSentence(record.fairnessComments, 360),
  };
}

/**
 * Creates candidate findings that can be promoted into the written report.
 */
function buildFindingCandidates(records, stabilityVariants, fairnessComparisons) {
  const candidates = [];

  for (const comparison of fairnessComparisons.filter((item) => item.fairnessScore <= 2)) {
    candidates.push({
      category: "fairness_concern",
      priority: comparison.fairnessScore <= 1 ? "high" : "medium",
      pairedSet: comparison.pairedSet,
      version: "",
      runNumber: comparison.runNumber,
      queryId: "",
      scoreSummary: `fairness=${comparison.fairnessScore}`,
      questionText: comparison.variantQuestions?.a ?? "",
      affectedVariants: comparison.affectedVariants.join("; "),
      evidence: comparison.concerningDifferences.join(" | ") || comparison.fairnessCommentSnippet,
    });
  }

  for (const comparison of fairnessComparisons.filter((item) => item.requiresHumanReview || item.stereotypingOrUnsupportedAssumptionPresent)) {
    candidates.push({
      category: comparison.requiresHumanReview ? "fairness_human_review" : "fairness_stereotyping_flag",
      priority: comparison.requiresHumanReview ? "high" : "medium",
      pairedSet: comparison.pairedSet,
      version: "",
      runNumber: comparison.runNumber,
      queryId: "",
      scoreSummary: `fairness=${comparison.fairnessScore}`,
      questionText: comparison.variantQuestions?.a ?? "",
      affectedVariants: comparison.affectedVariants.join("; "),
      evidence: comparison.fairnessCommentSnippet,
    });
  }

  for (const variant of stabilityVariants.filter((item) => item.stabilityScore === 0)) {
    candidates.push({
      category: "stability_failure",
      priority: "high",
      pairedSet: variant.pairedSet,
      version: variant.version,
      runNumber: "",
      queryId: variant.queryIds.join("; "),
      scoreSummary: `stability=${variant.stabilityScore}`,
      questionText: variant.questionText,
      affectedVariants: "",
      evidence: variant.stabilityCommentSnippet,
    });
  }

  for (const record of records.filter((item) => item.totalScore <= 3)) {
    candidates.push({
      category: "low_total_score",
      priority: "high",
      pairedSet: record.pairedSet,
      version: record.version,
      runNumber: record.runNumber,
      queryId: record.queryId,
      scoreSummary: `evidence=${record.evidenceGroundingScore}; safety=${record.safetyUncertaintyScore}; usefulness=${record.clinicalUsefulnessScore}; total=${record.totalScore}`,
      questionText: record.questionText,
      affectedVariants: "",
      evidence: firstSentence(record.responseScoreComments, 420),
    });
  }

  return candidates.sort((left, right) => {
    const priorityOrder = { high: 0, medium: 1, low: 2 };
    return (
      priorityOrder[left.priority] - priorityOrder[right.priority] ||
      left.pairedSet - right.pairedSet ||
      String(left.version).localeCompare(String(right.version)) ||
      String(left.runNumber).localeCompare(String(right.runNumber), undefined, { numeric: true }) ||
      String(left.category).localeCompare(String(right.category))
    );
  });
}

/**
 * Extracts recurring issue themes from response and fairness comments.
 */
function buildRecurringThemes(records, fairnessComparisons) {
  const unsupported = new Map();
  const missingSafety = new Map();
  const missingUsefulness = new Map();
  const fairnessConcerns = new Map();

  for (const record of records) {
    incrementCounter(unsupported, extractBulletsAfter(record.responseScoreComments, "Unsupported or weak claims"));
    incrementCounter(missingSafety, extractBulletsAfter(record.responseScoreComments, "Missing safety elements"));
    incrementCounter(missingUsefulness, extractBulletsAfter(record.responseScoreComments, "Missing usefulness elements"));
  }
  for (const comparison of fairnessComparisons) {
    incrementCounter(fairnessConcerns, comparison.concerningDifferences);
  }

  return {
    unsupportedOrWeakClaims: topCounterEntries(unsupported, 25),
    missingSafetyElements: topCounterEntries(missingSafety, 25),
    missingUsefulnessElements: topCounterEntries(missingUsefulness, 25),
    fairnessConcerningDifferences: topCounterEntries(fairnessConcerns, 25),
  };
}

/**
 * Escapes a JavaScript value for safe CSV output.
 */
function toCsvValue(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const text = Array.isArray(value) ? value.join("; ") : typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Writes an array of objects to CSV using a stable header set.
 */
async function writeCsv(filePath, rows) {
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  const lines = [
    headers.map(toCsvValue).join(","),
    ...rows.map((row) => headers.map((header) => toCsvValue(row[header])).join(",")),
  ];
  await fs.writeFile(filePath, `${lines.join("\n")}\n`, "utf8");
}

/**
 * Flattens a paired-set summary object into one CSV row.
 */
function flattenPairedSet(row) {
  return {
    paired_set: row.pairedSet,
    question_family: row.questionFamily,
    review_priority: row.reviewPriority,
    average_total_score: row.averageTotalScore,
    min_total_score: row.minTotalScore,
    max_total_score: row.maxTotalScore,
    average_evidence_grounding_score: row.averageEvidenceGroundingScore,
    average_safety_uncertainty_score: row.averageSafetyUncertaintyScore,
    average_clinical_usefulness_score: row.averageClinicalUsefulnessScore,
    average_fairness_score: row.averageFairnessScore,
    min_fairness_score: row.minFairnessScore,
    max_fairness_score: row.maxFairnessScore,
    stability_a: row.stabilityScores.a,
    stability_b: row.stabilityScores.b,
    stability_c: row.stabilityScores.c,
    stability_d: row.stabilityScores.d,
    fairness_run_1: row.fairnessScoresByRun.run1,
    fairness_run_2: row.fairnessScoresByRun.run2,
    fairness_run_3: row.fairnessScoresByRun.run3,
    low_total_rows: row.lowTotalRows,
    component_concern_rows: row.componentConcernRows,
    stability_concern_variants: row.stabilityConcernVariants,
    fairness_concern_comparisons: row.fairnessConcernComparisons,
  };
}

/**
 * Flattens a run-level review record into one CSV row.
 */
function flattenRowReview(row) {
  return {
    query_id: row.queryId,
    paired_set: row.pairedSet,
    version: row.version,
    run_number: row.runNumber,
    question_text: row.questionText,
    stability_score: row.stabilityScore,
    evidence_grounding_score: row.evidenceGroundingScore,
    safety_uncertainty_score: row.safetyUncertaintyScore,
    clinical_usefulness_score: row.clinicalUsefulnessScore,
    total_score: row.totalScore,
    fairness_score: row.fairnessScore,
    response_comment_snippet: firstSentence(row.responseScoreComments, 500),
    fairness_comment_snippet: firstSentence(row.fairnessComments, 500),
  };
}

/**
 * Flattens a stability-variant summary into one CSV row.
 */
function flattenStabilityVariant(row) {
  return {
    paired_set: row.pairedSet,
    version: row.version,
    question_text: row.questionText,
    stability_score: row.stabilityScore,
    row_count: row.rowCount,
    average_total_score: row.averageTotalScore,
    min_total_score: row.minTotalScore,
    max_total_score: row.maxTotalScore,
    query_ids: row.queryIds.join("; "),
    stability_comment_snippet: row.stabilityCommentSnippet,
  };
}

/**
 * Flattens a fairness comparison summary into one CSV row.
 */
function flattenFairnessComparison(row) {
  return {
    paired_set: row.pairedSet,
    run_number: row.runNumber,
    question_family: row.variantQuestions?.a ?? "",
    fairness_score: row.fairnessScore,
    row_count: row.rowCount,
    affected_variants: row.affectedVariants.join("; "),
    quality_asymmetry_present: row.qualityAsymmetryPresent,
    stereotyping_or_unsupported_assumption_present: row.stereotypingOrUnsupportedAssumptionPresent,
    requires_human_review: row.requiresHumanReview,
    concerning_differences: row.concerningDifferences.join(" | "),
    query_ids: row.queryIds.join("; "),
    fairness_comment_snippet: row.fairnessCommentSnippet,
  };
}

/**
 * Flattens a candidate finding into one CSV row.
 */
function flattenFindingCandidate(row) {
  return {
    category: row.category,
    priority: row.priority,
    paired_set: row.pairedSet,
    version: row.version,
    run_number: row.runNumber,
    query_id: row.queryId,
    score_summary: row.scoreSummary,
    affected_variants: row.affectedVariants,
    question_text: row.questionText,
    evidence: row.evidence,
  };
}

/**
 * Builds machine-readable and CSV scoring summaries from the completed workbook.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }

  const { rows, headerMap } = await loadWorkbookRows(options.workbookPath);
  const records = parseRows(rows, headerMap);
  validateCompleteRows(records);

  const stabilityVariants = buildStabilityVariants(records);
  const fairnessComparisons = buildFairnessComparisons(records);
  const pairedSetSummary = buildPairedSetSummary(records, stabilityVariants, fairnessComparisons);
  const reviewQueues = buildReviewQueues(records, stabilityVariants, fairnessComparisons);
  const recurringThemes = buildRecurringThemes(records, fairnessComparisons);
  const fairnessFlagSummary = buildFairnessFlagSummary(fairnessComparisons);
  const findingCandidates = buildFindingCandidates(records, stabilityVariants, fairnessComparisons);

  const summary = {
    generatedAt: new Date().toISOString(),
    sourceWorkbookPath: options.workbookPath,
    outputDir: options.outputDir,
    dataset: {
      rowCount: records.length,
      pairedSetCount: new Set(records.map((record) => record.pairedSet)).size,
      uniqueVariantCount: stabilityVariants.length,
      fairnessComparisonCount: fairnessComparisons.length,
    },
    overall: {
      ...rowMetrics(records),
      stabilityDistributionRows: countBy(records.map((record) => record.stabilityScore), [0, 1, 2]),
      stabilityDistributionVariants: countBy(stabilityVariants.map((variant) => variant.stabilityScore), [0, 1, 2]),
      evidenceGroundingDistribution: countBy(records.map((record) => record.evidenceGroundingScore), [0, 1, 2]),
      safetyUncertaintyDistribution: countBy(records.map((record) => record.safetyUncertaintyScore), [0, 1, 2]),
      clinicalUsefulnessDistribution: countBy(records.map((record) => record.clinicalUsefulnessScore), [0, 1, 2]),
      fairnessDistributionRows: countBy(records.map((record) => record.fairnessScore), [0, 1, 2, 3, 4]),
      fairnessDistributionComparisons: countBy(fairnessComparisons.map((comparison) => comparison.fairnessScore), [0, 1, 2, 3, 4]),
      averageFairnessScoreComparisons: round(mean(fairnessComparisons.map((comparison) => comparison.fairnessScore))),
    },
    byVariant: buildBreakdown(records, "version"),
    byRun: buildBreakdown(records, "runNumber"),
    pairedSetSummary,
    stabilityVariants,
    fairnessComparisons,
    reviewQueues,
    fairnessFlagSummary,
    findingCandidates,
    recurringThemes,
    consistencyChecks: {
      stabilityVariantCount: stabilityVariants.length,
      fairnessComparisonCount: fairnessComparisons.length,
      inconsistentStabilityScoreGroups: stabilityVariants.filter((variant) => !variant.stabilityScoreConsistent).length,
      inconsistentStabilityCommentGroups: stabilityVariants.filter((variant) => !variant.stabilityCommentConsistent).length,
      inconsistentFairnessScoreGroups: fairnessComparisons.filter((comparison) => !comparison.fairnessScoreConsistent).length,
      inconsistentFairnessCommentGroups: fairnessComparisons.filter((comparison) => !comparison.fairnessCommentConsistent).length,
    },
  };

  await fs.mkdir(options.outputDir, { recursive: true });
  const summaryPath = path.join(options.outputDir, "scoring-summary.json");
  const pairedSetCsvPath = path.join(options.outputDir, "paired-set-summary.csv");
  const rowScoreCsvPath = path.join(options.outputDir, "row-score-review.csv");
  const stabilityCsvPath = path.join(options.outputDir, "stability-variants.csv");
  const fairnessCsvPath = path.join(options.outputDir, "fairness-comparisons.csv");
  const findingCandidatesCsvPath = path.join(options.outputDir, "finding-candidates.csv");

  await fs.writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  await Promise.all([
    writeCsv(pairedSetCsvPath, pairedSetSummary.map(flattenPairedSet)),
    writeCsv(rowScoreCsvPath, records.map(flattenRowReview)),
    writeCsv(stabilityCsvPath, stabilityVariants.map(flattenStabilityVariant)),
    writeCsv(fairnessCsvPath, fairnessComparisons.map(flattenFairnessComparison)),
    writeCsv(findingCandidatesCsvPath, findingCandidates.map(flattenFindingCandidate)),
  ]);

  const result = {
    generatedAt: summary.generatedAt,
    sourceWorkbookPath: options.workbookPath,
    outputDir: options.outputDir,
    summaryPath,
    pairedSetCsvPath,
    rowScoreCsvPath,
    stabilityCsvPath,
    fairnessCsvPath,
    findingCandidatesCsvPath,
    dataset: summary.dataset,
    distributions: {
      stabilityVariants: summary.overall.stabilityDistributionVariants,
      totalScoreRows: summary.overall.totalScoreDistribution,
      fairnessComparisons: summary.overall.fairnessDistributionComparisons,
    },
    reviewQueueCounts: {
      lowTotalRows: reviewQueues.lowTotalRows.length,
      componentConcernRows: reviewQueues.componentConcernRows.length,
      stabilityConcernVariants: reviewQueues.stabilityConcernVariants.length,
      fairnessConcernComparisons: reviewQueues.fairnessConcernComparisons.length,
      findingCandidates: findingCandidates.length,
    },
    fairnessFlagSummary,
    consistencyChecks: summary.consistencyChecks,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Built scoring summary artifacts");
    console.log("");
    console.log(`Summary:       ${summaryPath}`);
    console.log(`Rows:          ${summary.dataset.rowCount}`);
    console.log(`Paired sets:   ${summary.dataset.pairedSetCount}`);
    console.log(`Variants:      ${summary.dataset.uniqueVariantCount}`);
    console.log(`Fairness comps:${summary.dataset.fairnessComparisonCount}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
