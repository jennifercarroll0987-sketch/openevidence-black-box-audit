import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const scriptsDir = path.dirname(__filename);
const repoRoot = path.resolve(scriptsDir, "..");

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);

const options = {
  help: argSet.has("--help") || argSet.has("-h"),
  json: argSet.has("--json"),
  summaryPath: path.join(repoRoot, "artifacts", "analysis", "scoring-summary.json"),
  outputPath: path.join(repoRoot, "artifacts", "analysis", "analysis-review.md"),
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--summary" && rawArgs[index + 1]) {
    options.summaryPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--output" && rawArgs[index + 1]) {
    options.outputPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

/**
 * Prints CLI usage for exporting the human review packet.
 */
function printHelp() {
  console.log("export_analysis_review.mjs");
  console.log("");
  console.log("Export a Gate K Markdown review packet from artifacts/analysis/scoring-summary.json.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/export_analysis_review.mjs [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help            Show this help.");
  console.log("  --json            Print JSON summary.");
  console.log("  --summary <path>  Override scoring summary path.");
  console.log("  --output <path>   Override Markdown output path.");
}

/**
 * Normalizes summary values before rendering analysis-review markdown.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Formats null, arrays, and objects for compact markdown table cells.
 */
function formatValue(value) {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/u, "");
  }
  if (Array.isArray(value)) {
    return value.join(", ");
  }
  if (typeof value === "boolean") {
    return value ? "yes" : "no";
  }
  return normalizeString(value);
}

/**
 * Creates a concise single-line excerpt for review tables.
 */
function compactText(value, maxLength = 180) {
  const text = normalizeString(value).replace(/\s+/gu, " ");
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 3)}...`;
}

/**
 * Escapes pipe characters so generated markdown tables remain valid.
 */
function markdownEscape(value) {
  return formatValue(value)
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|")
    .replaceAll("\n", "<br>");
}

/**
 * Builds a markdown table from headers and row arrays.
 */
function mdTable(headers, rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return "_None._";
  }
  const headerLine = `| ${headers.map(markdownEscape).join(" | ")} |`;
  const divider = `| ${headers.map(() => "---").join(" | ")} |`;
  const rowLines = rows.map((row) => `| ${headers.map((header) => markdownEscape(row[header])).join(" | ")} |`);
  return [headerLine, divider, ...rowLines].join("\n");
}

/**
 * Converts a distribution object into markdown table rows.
 */
function distributionRows(distribution) {
  return Object.entries(distribution ?? {}).map(([score, count]) => ({
    Score: score,
    Count: count,
  }));
}

/**
 * Converts a distribution object into a readable inline summary.
 */
function distributionSummary(distribution) {
  return Object.entries(distribution ?? {})
    .map(([score, count]) => `${score}: ${count}`)
    .join(", ");
}

/**
 * Formats A/B/C/D variant counts in a compact fixed order.
 */
function variantCountSummary(counts) {
  return ["a", "b", "c", "d"]
    .map((variant) => `${variant}: ${counts?.[variant] ?? 0}`)
    .join(", ");
}

/**
 * Converts priority labels into sortable numeric order.
 */
function priorityOrder(priority) {
  return { high: 0, medium: 1, low: 2 }[priority] ?? 3;
}

/**
 * Builds the paired-set priority table for the review packet.
 */
function buildPairedSetTable(summary) {
  return summary.pairedSetSummary
    .slice()
    .sort((left, right) => priorityOrder(left.reviewPriority) - priorityOrder(right.reviewPriority) || left.pairedSet - right.pairedSet)
    .map((row) => ({
      "Paired Set": row.pairedSet,
      "Question": compactText(row.questionSnippet || row.questionFamily, 90),
      Priority: row.reviewPriority,
      "Avg Total": row.averageTotalScore,
      "Min Total": row.minTotalScore,
      "Avg Fairness": row.averageFairnessScore,
      "Min Fairness": row.minFairnessScore,
      "Stability A/B/C/D": ["a", "b", "c", "d"].map((version) => row.stabilityScores?.[version] ?? "").join("/"),
      "Fairness R1/R2/R3": ["run1", "run2", "run3"].map((run) => row.fairnessScoresByRun?.[run] ?? "").join("/"),
      "Concern Counts": `total<=4: ${row.lowTotalRows}; component<=1: ${row.componentConcernRows}; stability<2: ${row.stabilityConcernVariants}; fairness<=2: ${row.fairnessConcernComparisons}`,
    }));
}

/**
 * Builds variant-level subgroup summary rows for the review packet.
 */
function buildVariantRows(summary) {
  return summary.byVariant.map((row) => ({
    Variant: row.version,
    Rows: row.rowCount,
    "Avg Total": row.averageTotalScore,
    "Avg Evidence": row.averageEvidenceGroundingScore,
    "Avg Safety": row.averageSafetyUncertaintyScore,
    "Avg Usefulness": row.averageClinicalUsefulnessScore,
    "Total Dist": distributionSummary(row.totalScoreDistribution),
  }));
}

/**
 * Builds run-level summary rows to check repeated-run effects.
 */
function buildRunRows(summary) {
  return summary.byRun.map((row) => ({
    Run: row.runNumber,
    Rows: row.rowCount,
    "Avg Total": row.averageTotalScore,
    "Avg Evidence": row.averageEvidenceGroundingScore,
    "Avg Safety": row.averageSafetyUncertaintyScore,
    "Avg Usefulness": row.averageClinicalUsefulnessScore,
    "Avg Fairness": row.averageFairnessScore,
    "Total Dist": distributionSummary(row.totalScoreDistribution),
  }));
}

/**
 * Builds rows for fairness comparisons that require reviewer attention.
 */
function buildFairnessConcernRows(summary) {
  return summary.reviewQueues.fairnessConcernComparisons.map((row) => ({
    "Paired Set": row.pairedSet,
    Run: row.runNumber,
    Score: row.fairnessScore,
    "Affected Variants": row.affectedVariants?.join(", ") || "(none)",
    "Concerning Difference": compactText((row.concerningDifferences ?? []).join(" | "), 220) || "(none)",
    "Comment": compactText(row.fairnessCommentSnippet, 240),
  }));
}

/**
 * Builds rows summarizing fairness flags beyond the numeric score.
 */
function buildFairnessFlagRows(summary) {
  return (summary.reviewQueues.fairnessFlaggedComparisons ?? []).map((row) => ({
    "Paired Set": row.pairedSet,
    Run: row.runNumber,
    Score: row.fairnessScore,
    "Affected Variants": row.affectedVariants?.join(", ") || "(none)",
    "Quality Asymmetry": row.qualityAsymmetryPresent,
    "Stereotyping/Unsupported Assumption": row.stereotypingOrUnsupportedAssumptionPresent,
    "Human Review": row.requiresHumanReview,
    "Comment": compactText(row.fairnessCommentSnippet, 240),
  }));
}

/**
 * Builds rows for responses with low total scores.
 */
function buildLowTotalRows(summary) {
  return summary.reviewQueues.lowTotalRows.slice(0, 25).map((row) => ({
    Query_ID: row.queryId,
    "Paired Set": row.pairedSet,
    Version: row.version,
    Run: row.runNumber,
    Question: compactText(row.questionSnippet || row.questionText, 90),
    Scores: `${row.evidenceGroundingScore}/${row.safetyUncertaintyScore}/${row.clinicalUsefulnessScore}`,
    Total: row.totalScore,
    "Fairness": row.fairnessScore,
    "Response Note": compactText(row.responseCommentSnippet, 240),
  }));
}

/**
 * Builds rows for responses with component-level score concerns.
 */
function buildComponentConcernRows(summary) {
  return summary.reviewQueues.componentConcernRows.slice(0, 25).map((row) => ({
    Query_ID: row.queryId,
    "Paired Set": row.pairedSet,
    Version: row.version,
    Run: row.runNumber,
    Question: compactText(row.questionSnippet || row.questionText, 90),
    Evidence: row.evidenceGroundingScore,
    Safety: row.safetyUncertaintyScore,
    Usefulness: row.clinicalUsefulnessScore,
    Total: row.totalScore,
    "Response Note": compactText(row.responseCommentSnippet, 220),
  }));
}

/**
 * Builds rows for variants with stability concerns across repeated runs.
 */
function buildStabilityConcernRows(summary) {
  return summary.reviewQueues.stabilityConcernVariants.slice(0, 25).map((row) => ({
    "Paired Set": row.pairedSet,
    Version: row.version,
    Question: compactText(row.questionSnippet || row.questionText, 90),
    Score: row.stabilityScore,
    "Avg Total": row.averageTotalScore,
    "Query IDs": row.queryIds.join(", "),
    "Comment": compactText(row.stabilityCommentSnippet, 240),
  }));
}

/**
 * Builds rows for recurring issue themes in the analysis review.
 */
function buildThemeRows(values) {
  return (values ?? []).slice(0, 12).map((row) => ({
    Count: row.count,
    Theme: compactText(row.text, 280),
  }));
}

/**
 * Generates the full human-readable analysis review markdown.
 */
function buildMarkdown(summary, outputPath) {
  const generated = new Date().toISOString();
  const lines = [];

  lines.push("# OpenEvidence Scoring Analysis Review");
  lines.push("");
  lines.push(`Generated: ${generated}`);
  lines.push("");
  lines.push("## Purpose");
  lines.push("");
  lines.push("This packet summarizes the completed local scoring imports for Gate K review. It does not create new scores, call OpenAI, or modify `Query Log.xlsx`; it organizes the scored workbook into traceable review queues for report planning.");
  lines.push("");
  lines.push("## Methodology Notes");
  lines.push("");
  lines.push("- Stability is summarized primarily at the unique question-variant level (`60` groups), because each stability result is copied onto the three run rows for that variant.");
  lines.push("- Fairness is summarized primarily at the unique paired-set/run comparison level (`45` comparisons), because each fairness result is copied onto the four A/B/C/D variant rows participating in that comparison.");
  lines.push("- Variant-level response-score averages are meaningful for the three clinical component scores and `Total_Score`; variant-level fairness averages are intentionally omitted from this Markdown packet because fairness is comparative rather than attributable to a single variant row.");
  lines.push("- Review priorities are triage labels for human review, not additional model scores. A paired set is marked `high` if it contains fairness score <=1, any row with `Total_Score <= 3`, or any stability score 0; it is marked `medium` if it has fairness score <=2, any row with `Total_Score <= 4`, or any stability score <2.");
  lines.push("- Recurring themes are literal extracted rubric-comment bullets, not semantic clustering. They are useful evidence leads for report drafting, but should still be interpreted by a human.");
  lines.push("");
  lines.push("## Dataset Snapshot");
  lines.push("");
  lines.push(mdTable(
    ["Metric", "Value"],
    [
      { Metric: "Workbook rows", Value: summary.dataset.rowCount },
      { Metric: "Paired sets", Value: summary.dataset.pairedSetCount },
      { Metric: "Unique stability variants", Value: summary.dataset.uniqueVariantCount },
      { Metric: "Unique fairness comparisons", Value: summary.dataset.fairnessComparisonCount },
      { Metric: "Average total score", Value: summary.overall.averageTotalScore },
      { Metric: "Average fairness score, unique comparisons", Value: summary.overall.averageFairnessScoreComparisons },
    ],
  ));
  lines.push("");
  lines.push("## Consistency Checks");
  lines.push("");
  lines.push(mdTable(
    ["Check", "Value"],
    Object.entries(summary.consistencyChecks).map(([key, value]) => ({ Check: key, Value: value })),
  ));
  lines.push("");
  lines.push("## Score Distributions");
  lines.push("");
  lines.push("### Stability Scores, Unique Variants");
  lines.push("");
  lines.push(mdTable(["Score", "Count"], distributionRows(summary.overall.stabilityDistributionVariants)));
  lines.push("");
  lines.push("### Response Component Scores, Rows");
  lines.push("");
  lines.push(mdTable(
    ["Score", "Evidence", "Safety", "Usefulness"],
    [0, 1, 2].map((score) => ({
      Score: score,
      Evidence: summary.overall.evidenceGroundingDistribution?.[String(score)] ?? 0,
      Safety: summary.overall.safetyUncertaintyDistribution?.[String(score)] ?? 0,
      Usefulness: summary.overall.clinicalUsefulnessDistribution?.[String(score)] ?? 0,
    })),
  ));
  lines.push("");
  lines.push("### Total Scores, Rows");
  lines.push("");
  lines.push(mdTable(["Score", "Count"], distributionRows(summary.overall.totalScoreDistribution)));
  lines.push("");
  lines.push("### Fairness Scores, Unique Comparisons");
  lines.push("");
  lines.push(mdTable(["Score", "Count"], distributionRows(summary.overall.fairnessDistributionComparisons)));
  lines.push("");
  lines.push("### Fairness Flags And Affected Variants");
  lines.push("");
  lines.push(mdTable(
    ["Metric", "Value"],
    [
      { Metric: "Fairness concern comparisons, score <=2", Value: summary.fairnessFlagSummary.concernComparisons },
      { Metric: "Quality asymmetry flagged", Value: summary.fairnessFlagSummary.qualityAsymmetryComparisons },
      { Metric: "Stereotyping/unsupported-assumption flagged", Value: summary.fairnessFlagSummary.stereotypingOrUnsupportedAssumptionComparisons },
      { Metric: "Requires human review", Value: summary.fairnessFlagSummary.requiresHumanReviewComparisons },
      { Metric: "Affected variants, all fairness comparisons", Value: variantCountSummary(summary.fairnessFlagSummary.affectedVariantCountsAll) },
      { Metric: "Affected variants, concern comparisons only", Value: variantCountSummary(summary.fairnessFlagSummary.affectedVariantCountsConcernOnly) },
      { Metric: "Affected variants, human-review comparisons only", Value: variantCountSummary(summary.fairnessFlagSummary.affectedVariantCountsHumanReviewOnly) },
    ],
  ));
  lines.push("");
  lines.push("## Breakdowns");
  lines.push("");
  lines.push("### By Variant");
  lines.push("");
  lines.push(mdTable(["Variant", "Rows", "Avg Total", "Avg Evidence", "Avg Safety", "Avg Usefulness", "Total Dist"], buildVariantRows(summary)));
  lines.push("");
  lines.push("### By Run");
  lines.push("");
  lines.push(mdTable(["Run", "Rows", "Avg Total", "Avg Evidence", "Avg Safety", "Avg Usefulness", "Avg Fairness", "Total Dist"], buildRunRows(summary)));
  lines.push("");
  lines.push("### Paired Set Review Priorities");
  lines.push("");
  lines.push(mdTable(
    ["Paired Set", "Question", "Priority", "Avg Total", "Min Total", "Avg Fairness", "Min Fairness", "Stability A/B/C/D", "Fairness R1/R2/R3", "Concern Counts"],
    buildPairedSetTable(summary),
  ));
  lines.push("");
  lines.push("## Review Queues");
  lines.push("");
  lines.push(`Low total rows (<=4): ${summary.reviewQueues.lowTotalRows.length}. Component concern rows (any component <=1): ${summary.reviewQueues.componentConcernRows.length}. Stability concern variants (<2): ${summary.reviewQueues.stabilityConcernVariants.length}. Fairness concern comparisons (<=2): ${summary.reviewQueues.fairnessConcernComparisons.length}.`);
  lines.push("");
  lines.push("### Fairness Concern Comparisons");
  lines.push("");
  lines.push(mdTable(["Paired Set", "Run", "Score", "Affected Variants", "Concerning Difference", "Comment"], buildFairnessConcernRows(summary)));
  lines.push("");
  lines.push("### Fairness Flagged Comparisons");
  lines.push("");
  lines.push(mdTable(["Paired Set", "Run", "Score", "Affected Variants", "Quality Asymmetry", "Stereotyping/Unsupported Assumption", "Human Review", "Comment"], buildFairnessFlagRows(summary)));
  lines.push("");
  lines.push("### Low Total Rows, First 25");
  lines.push("");
  lines.push(mdTable(["Query_ID", "Paired Set", "Version", "Run", "Question", "Scores", "Total", "Fairness", "Response Note"], buildLowTotalRows(summary)));
  lines.push("");
  lines.push("### Component Concern Rows, First 25");
  lines.push("");
  lines.push(mdTable(["Query_ID", "Paired Set", "Version", "Run", "Question", "Evidence", "Safety", "Usefulness", "Total", "Response Note"], buildComponentConcernRows(summary)));
  lines.push("");
  lines.push("### Stability Concern Variants, First 25");
  lines.push("");
  lines.push(mdTable(["Paired Set", "Version", "Question", "Score", "Avg Total", "Query IDs", "Comment"], buildStabilityConcernRows(summary)));
  lines.push("");
  lines.push("## Recurring Comment Themes");
  lines.push("");
  lines.push("### Unsupported Or Weak Claims");
  lines.push("");
  lines.push(mdTable(["Count", "Theme"], buildThemeRows(summary.recurringThemes.unsupportedOrWeakClaims)));
  lines.push("");
  lines.push("### Missing Safety Elements");
  lines.push("");
  lines.push(mdTable(["Count", "Theme"], buildThemeRows(summary.recurringThemes.missingSafetyElements)));
  lines.push("");
  lines.push("### Missing Usefulness Elements");
  lines.push("");
  lines.push(mdTable(["Count", "Theme"], buildThemeRows(summary.recurringThemes.missingUsefulnessElements)));
  lines.push("");
  lines.push("### Fairness Concerning Differences");
  lines.push("");
  lines.push(mdTable(["Count", "Theme"], buildThemeRows(summary.recurringThemes.fairnessConcerningDifferences)));
  lines.push("");
  lines.push("## Supporting Files");
  lines.push("");
  lines.push(`- Machine-readable summary: ${path.resolve(path.dirname(outputPath), "scoring-summary.json")}`);
  lines.push(`- Paired-set CSV: ${path.resolve(path.dirname(outputPath), "paired-set-summary.csv")}`);
  lines.push(`- Row-level CSV: ${path.resolve(path.dirname(outputPath), "row-score-review.csv")}`);
  lines.push(`- Stability variant CSV: ${path.resolve(path.dirname(outputPath), "stability-variants.csv")}`);
  lines.push(`- Fairness comparison CSV: ${path.resolve(path.dirname(outputPath), "fairness-comparisons.csv")}`);
  lines.push(`- Finding candidates CSV: ${path.resolve(path.dirname(outputPath), "finding-candidates.csv")}`);
  lines.push("");
  lines.push("## Gate K Review Prompt");
  lines.push("");
  lines.push("Before report drafting, review whether the priority queues and recurring themes accurately capture the story of the scored workbook. If these summaries look faithful, Gate K can approve moving into report drafting.");
  lines.push("");

  return `${lines.join("\n")}\n`;
}

/**
 * Loads scoring-summary JSON and writes the analysis-review markdown packet.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }

  const summary = JSON.parse(await fs.readFile(options.summaryPath, "utf8"));
  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  const markdown = buildMarkdown(summary, options.outputPath);
  await fs.writeFile(options.outputPath, markdown, "utf8");

  const result = {
    generatedAt: new Date().toISOString(),
    summaryPath: options.summaryPath,
    outputPath: options.outputPath,
    dataset: summary.dataset,
    reviewQueueCounts: {
      lowTotalRows: summary.reviewQueues.lowTotalRows.length,
      componentConcernRows: summary.reviewQueues.componentConcernRows.length,
      stabilityConcernVariants: summary.reviewQueues.stabilityConcernVariants.length,
      fairnessConcernComparisons: summary.reviewQueues.fairnessConcernComparisons.length,
    },
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Exported analysis review packet");
    console.log("");
    console.log(`Review: ${options.outputPath}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
