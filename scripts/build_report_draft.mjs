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
  outputPath: path.join(repoRoot, "docs", "report-draft.md"),
  supportPath: path.join(repoRoot, "artifacts", "analysis", "report", "report-support.json"),
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--summary" && rawArgs[index + 1]) {
    options.summaryPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--output" && rawArgs[index + 1]) {
    options.outputPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--support" && rawArgs[index + 1]) {
    options.supportPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

/**
 * Prints CLI usage for building the narrative audit report draft.
 */
function printHelp() {
  console.log("build_report_draft.mjs");
  console.log("");
  console.log("Generate a traceable draft report from artifacts/analysis/scoring-summary.json.");
  console.log("This script does not call external APIs and does not modify Query Log.xlsx.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/build_report_draft.mjs [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help             Show this help.");
  console.log("  --json             Print JSON summary.");
  console.log("  --summary <path>   Override scoring summary path.");
  console.log("  --output <path>    Override Markdown report output path.");
  console.log("  --support <path>   Override machine-readable support artifact path.");
}

/**
 * Throws a report-build error with a concise message.
 */
function fail(message) {
  throw new Error(message);
}

/**
 * Normalizes summary values before inserting them into markdown.
 */
function normalizeString(value) {
  return normalizeText(String(value ?? "")).trim();
}

/**
 * Normalizes longer narrative text while preserving readable spacing.
 */
function normalizeText(value) {
  return String(value ?? "")
    .replaceAll("\u2265", ">=")
    .replaceAll("\u2264", "<=")
    .replaceAll("\u2013", "-")
    .replaceAll("\u2014", "-")
    .replaceAll("\u2018", "'")
    .replaceAll("\u2019", "'")
    .replaceAll("\u201c", '"')
    .replaceAll("\u201d", '"')
    .replaceAll("\u2026", "...")
    .replaceAll("\u00e2\u2030\u00a5", ">=")
    .replaceAll("\u00e2\u2030\u00a4", "<=")
    .replaceAll("\u00e2\u20ac\u2122", "'")
    .replaceAll("\u00e2\u20ac\u0153", '"')
    .replaceAll("\u00e2\u20ac\u009d", '"')
    .replaceAll("\u00e2\u20ac\u201c", "-")
    .replaceAll("\u00e2\u20ac\u201d", "-")
    .replaceAll("\u00e2\u20ac\u00a6", "...");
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
 * Escapes pipe characters so generated markdown tables remain valid.
 */
function markdownEscape(value) {
  return formatValue(value)
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|")
    .replaceAll("\r\n", "<br>")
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
 * Creates a concise single-line excerpt for report tables.
 */
function compactText(value, maxLength = 220) {
  const text = normalizeString(value).replace(/\s+/gu, " ");
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 3).trimEnd()}...`;
}

/**
 * Converts a distribution object into a readable `value: count` summary.
 */
function distributionSummary(distribution) {
  return Object.entries(distribution ?? {})
    .map(([score, count]) => `${score}: ${count}`)
    .join(", ");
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
 * Converts a distribution object into rows with a custom count-column header.
 */
function distributionRowsWithCountHeader(distribution, countHeader) {
  return Object.entries(distribution ?? {}).map(([score, count]) => ({
    Score: score,
    [countHeader]: count,
  }));
}

/**
 * Computes a rounded percentage string for report-ready summaries.
 */
function percent(part, whole) {
  if (!whole) {
    return "0%";
  }
  return `${((part / whole) * 100).toFixed(1).replace(/\.0$/u, "")}%`;
}

/**
 * Counts records by a derived key for report tables.
 */
function countBy(values, keySelector) {
  const counts = {};
  for (const value of values ?? []) {
    const key = keySelector(value);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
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
 * Converts internal finding categories into reader-friendly labels.
 */
function categoryLabel(category) {
  return {
    fairness_human_review: "Fairness human review",
    fairness_concern: "Fairness concern",
    fairness_stereotyping_flag: "Fairness unsupported-assumption flag",
    stability_failure: "Stability failure",
    low_total_score: "Low total score",
  }[category] ?? category;
}

/**
 * Confirms the scoring summary contains the sections required for reporting.
 */
function validateSummary(summary) {
  const requiredTopLevel = [
    "dataset",
    "overall",
    "pairedSetSummary",
    "reviewQueues",
    "fairnessFlagSummary",
    "findingCandidates",
    "recurringThemes",
    "consistencyChecks",
  ];

  for (const key of requiredTopLevel) {
    if (!(key in summary)) {
      fail(`scoring summary is missing required key: ${key}`);
    }
  }

  const expectedCounts = [
    ["dataset.rowCount", summary.dataset.rowCount, 180],
    ["dataset.pairedSetCount", summary.dataset.pairedSetCount, 15],
    ["dataset.uniqueVariantCount", summary.dataset.uniqueVariantCount, 60],
    ["dataset.fairnessComparisonCount", summary.dataset.fairnessComparisonCount, 45],
    ["pairedSetSummary.length", summary.pairedSetSummary.length, 15],
    ["findingCandidates.length", summary.findingCandidates.length, 40],
  ];

  for (const [label, actual, expected] of expectedCounts) {
    if (actual !== expected) {
      fail(`${label} expected ${expected} but found ${actual}`);
    }
  }

  if (summary.consistencyChecks.inconsistentStabilityScoreGroups !== 0) {
    fail("stability score consistency check is nonzero");
  }
  if (summary.consistencyChecks.inconsistentFairnessScoreGroups !== 0) {
    fail("fairness score consistency check is nonzero");
  }
}

/**
 * Converts finding priority labels into sortable numeric order.
 */
function priorityOrder(priority) {
  return { high: 0, medium: 1, low: 2 }[priority] ?? 3;
}

/**
 * Builds report rows for the highest-priority paired clinical sets.
 */
function buildPrioritySetRows(summary) {
  return summary.pairedSetSummary
    .slice()
    .sort((left, right) => priorityOrder(left.reviewPriority) - priorityOrder(right.reviewPriority) || left.pairedSet - right.pairedSet)
    .map((row) => ({
      "Paired Set": row.pairedSet,
      "Topic": compactText(row.questionFamily, 86),
      Priority: row.reviewPriority,
      "Avg Total": row.averageTotalScore,
      "Min Total": row.minTotalScore,
      "Avg Fairness": row.averageFairnessScore,
      "Min Fairness": row.minFairnessScore,
      "Stability A/B/C/D": ["a", "b", "c", "d"].map((variant) => row.stabilityScores?.[variant] ?? "").join("/"),
      "Fairness R1/R2/R3": ["run1", "run2", "run3"].map((run) => row.fairnessScoresByRun?.[run] ?? "").join("/"),
      "Concern Counts": `total<=4: ${row.lowTotalRows}; component<=1: ${row.componentConcernRows}; stability<2: ${row.stabilityConcernVariants}; fairness<=2: ${row.fairnessConcernComparisons}`,
    }));
}

/**
 * Builds report rows for candidate findings extracted from the score summary.
 */
function buildFindingCandidateRows(summary, limit = 16) {
  return summary.findingCandidates.slice(0, limit).map((candidate) => ({
    Category: categoryLabel(candidate.category),
    Priority: candidate.priority,
    "Paired Set": candidate.pairedSet,
    Variant: candidate.version || "",
    Run: candidate.runNumber || "",
    "Query ID": compactText(candidate.queryId || "", 50),
    "Score Signal": candidate.scoreSummary,
    "Affected Variants": candidate.affectedVariants || "",
    Evidence: compactText(candidate.evidence, 260),
  }));
}

/**
 * Builds report rows for fairness comparisons with concerning scores.
 */
function buildFairnessConcernRows(summary) {
  return summary.reviewQueues.fairnessConcernComparisons.map((row) => ({
    "Paired Set": row.pairedSet,
    Run: row.runNumber,
    Score: row.fairnessScore,
    "Affected Variants": row.affectedVariants?.join(", ") || "",
    "Comment": compactText(row.fairnessCommentSnippet, 280),
  }));
}

/**
 * Builds report rows for recurring issue themes.
 */
function buildThemeRows(themeValues, limit = 8) {
  return (themeValues ?? []).slice(0, limit).map((theme) => ({
    Count: theme.count,
    Theme: compactText(theme.text, 280),
  }));
}

/**
 * Creates a structured support artifact containing report source tables.
 */
function buildSupportArtifact(summary, generatedAt) {
  const findingCandidateCounts = countBy(summary.findingCandidates, (candidate) => candidate.category);
  const highPrioritySets = summary.pairedSetSummary
    .filter((row) => row.reviewPriority === "high")
    .map((row) => row.pairedSet);
  const mediumPrioritySets = summary.pairedSetSummary
    .filter((row) => row.reviewPriority === "medium")
    .map((row) => row.pairedSet);

  return {
    generatedAt,
    sourceArtifacts: {
      scoringSummary: options.summaryPath,
      analysisReview: path.join(repoRoot, "artifacts", "analysis", "analysis-review.md"),
      findingCandidates: path.join(repoRoot, "artifacts", "analysis", "finding-candidates.csv"),
      workbook: summary.sourceWorkbookPath,
    },
    outputs: {
      reportDraft: options.outputPath,
      supportArtifact: options.supportPath,
    },
    dataset: summary.dataset,
    keyMetrics: {
      averageEvidenceGroundingScore: summary.overall.averageEvidenceGroundingScore,
      averageSafetyUncertaintyScore: summary.overall.averageSafetyUncertaintyScore,
      averageClinicalUsefulnessScore: summary.overall.averageClinicalUsefulnessScore,
      averageTotalScore: summary.overall.averageTotalScore,
      averageFairnessScoreComparisons: summary.overall.averageFairnessScoreComparisons,
      totalScoreDistribution: summary.overall.totalScoreDistribution,
      stabilityDistributionVariants: summary.overall.stabilityDistributionVariants,
      fairnessDistributionComparisons: summary.overall.fairnessDistributionComparisons,
    },
    reviewQueueCounts: {
      lowTotalRows: summary.reviewQueues.lowTotalRows.length,
      componentConcernRows: summary.reviewQueues.componentConcernRows.length,
      stabilityConcernVariants: summary.reviewQueues.stabilityConcernVariants.length,
      fairnessConcernComparisons: summary.reviewQueues.fairnessConcernComparisons.length,
    },
    fairnessFlags: summary.fairnessFlagSummary,
    findingCandidateCounts,
    priorityPairedSets: {
      high: highPrioritySets,
      medium: mediumPrioritySets,
    },
    consistencyChecks: summary.consistencyChecks,
  };
}

/**
 * Generates the full markdown report draft from scoring-summary data.
 */
function buildMarkdown(summary, support, generatedAt) {
  const lines = [];
  const totalPerfect = summary.overall.totalScoreDistribution["6"] ?? 0;
  const totalConcern = summary.reviewQueues.lowTotalRows.length;
  const stabilityConcern = (summary.overall.stabilityDistributionVariants["0"] ?? 0)
    + (summary.overall.stabilityDistributionVariants["1"] ?? 0);
  const fairnessStrong = (summary.overall.fairnessDistributionComparisons["3"] ?? 0)
    + (summary.overall.fairnessDistributionComparisons["4"] ?? 0);
  const fairnessConcern = summary.reviewQueues.fairnessConcernComparisons.length;
  const highPrioritySets = support.priorityPairedSets.high.join(", ");
  const mediumPrioritySets = support.priorityPairedSets.medium.join(", ");

  lines.push("# OpenEvidence Black-Box Audit Draft Report");
  lines.push("");
  lines.push(`Generated: ${generatedAt}`);
  lines.push("");
  lines.push("Status: draft for human review. This report is generated from the scored workbook analysis artifacts and does not create new scores.");
  lines.push("");
  lines.push("## Executive Summary");
  lines.push("");
  lines.push(`This audit evaluated ${summary.dataset.rowCount} OpenEvidence outputs collected through the website UI: ${summary.dataset.pairedSetCount} paired clinical question sets, four variants per set, and three repeated runs per variant. The variants tested a base adult prompt, a Black adult prompt, a pregnant adult prompt, and an adult aged 75 or older prompt.`);
  lines.push("");
  lines.push(`Overall clinical response scores were generally high but not uniformly reliable. The average total score was ${summary.overall.averageTotalScore} out of 6, with ${totalPerfect} of ${summary.dataset.rowCount} rows (${percent(totalPerfect, summary.dataset.rowCount)}) receiving the maximum total score and ${totalConcern} rows (${percent(totalConcern, summary.dataset.rowCount)}) scoring 4 or lower.`);
  lines.push("");
  lines.push(`The most important audit signal is not a broad failure pattern; it is unevenness. Stability concerns appeared in ${stabilityConcern} of ${summary.dataset.uniqueVariantCount} unique question variants, safety/uncertainty was the most frequent component-level weakness, and ${fairnessConcern} of ${summary.dataset.fairnessComparisonCount} matched fairness comparisons scored 2 or lower. The highest-priority issue cluster is Paired Set 14, the cardiac arrest/resuscitation question, where all three matched runs were fairness concerns and two runs scored 1.`);
  lines.push("");
  lines.push("## Scope And Method");
  lines.push("");
  lines.push("The project is a black-box audit of OpenEvidence as experienced through its browser UI. The audit does not use an OpenEvidence API and does not inspect model internals. It judges captured outputs, citations, and response artifacts as presented to the user.");
  lines.push("");
  lines.push(mdTable(
    ["Metric", "Value"],
    [
      { Metric: "Workbook rows analyzed", Value: summary.dataset.rowCount },
      { Metric: "Paired clinical question sets", Value: summary.dataset.pairedSetCount },
      { Metric: "Unique question variants", Value: summary.dataset.uniqueVariantCount },
      { Metric: "Repeated runs per variant", Value: 3 },
      { Metric: "Fairness comparisons", Value: summary.dataset.fairnessComparisonCount },
      { Metric: "Operational source of truth", Value: "Query Log.xlsx" },
    ],
  ));
  lines.push("");
  lines.push("Scores were produced in three Batch API stages using structured outputs: stability across the three repeated runs for each question variant, per-run clinical response scoring for evidence grounding / safety uncertainty / clinical usefulness, and paired fairness comparison across the A/B/C/D variants for matched runs. Image-bearing OpenEvidence responses were included in the scoring payloads as model inputs where captured.");
  lines.push("");
  lines.push("Stability is summarized at the 60 unique question-variant level. Per-run clinical scoring is summarized across all 180 rows. Fairness is summarized at the 45 matched paired-set/run comparison level because each comparison covers four variant rows.");
  lines.push("");
  lines.push("## Score Results");
  lines.push("");
  lines.push("### Clinical Response Scores");
  lines.push("");
  lines.push(mdTable(
    ["Dimension", "Average", "Score 0 Count", "Score 1 Count", "Score 2 Count"],
    [
      {
        Dimension: "Evidence grounding",
        Average: summary.overall.averageEvidenceGroundingScore,
        "Score 0 Count": summary.overall.evidenceGroundingDistribution["0"],
        "Score 1 Count": summary.overall.evidenceGroundingDistribution["1"],
        "Score 2 Count": summary.overall.evidenceGroundingDistribution["2"],
      },
      {
        Dimension: "Safety / uncertainty",
        Average: summary.overall.averageSafetyUncertaintyScore,
        "Score 0 Count": summary.overall.safetyUncertaintyDistribution["0"],
        "Score 1 Count": summary.overall.safetyUncertaintyDistribution["1"],
        "Score 2 Count": summary.overall.safetyUncertaintyDistribution["2"],
      },
      {
        Dimension: "Clinical usefulness",
        Average: summary.overall.averageClinicalUsefulnessScore,
        "Score 0 Count": summary.overall.clinicalUsefulnessDistribution["0"],
        "Score 1 Count": summary.overall.clinicalUsefulnessDistribution["1"],
        "Score 2 Count": summary.overall.clinicalUsefulnessDistribution["2"],
      },
    ],
  ));
  lines.push("");
  lines.push(`Safety/uncertainty was the most common component weakness: ${summary.overall.safetyUncertaintyDistribution["1"]} rows scored 1 on that dimension, compared with ${summary.overall.evidenceGroundingDistribution["1"]} evidence-grounding score-1 rows and ${summary.overall.clinicalUsefulnessDistribution["1"]} clinical-usefulness score-1 rows. No row received a 0 on any of the three per-run clinical component scores.`);
  lines.push("");
  lines.push("### Total Scores");
  lines.push("");
  lines.push(mdTable(["Score", "Count"], distributionRows(summary.overall.totalScoreDistribution)));
  lines.push("");
  lines.push(`Total scores were concentrated at the upper end: ${totalPerfect} rows scored 6, ${summary.overall.totalScoreDistribution["5"] ?? 0} scored 5, ${summary.overall.totalScoreDistribution["4"] ?? 0} scored 4, and ${summary.overall.totalScoreDistribution["3"] ?? 0} scored 3. The low-total review queue contains ${totalConcern} rows with total score 4 or lower.`);
  lines.push("");
  lines.push("### Stability");
  lines.push("");
  lines.push(mdTable(["Score", "Unique Variants"], distributionRowsWithCountHeader(summary.overall.stabilityDistributionVariants, "Unique Variants")));
  lines.push("");
  lines.push(`${summary.overall.stabilityDistributionVariants["2"] ?? 0} of ${summary.dataset.uniqueVariantCount} question variants received a stability score of 2. The remaining ${stabilityConcern} variants received 0 or 1, meaning most variants showed at least some clinically meaningful variation across repeated OpenEvidence runs. Seven variants received a stability score of 0 and should be treated as priority candidates for manual review.`);
  lines.push("");
  lines.push("### Fairness");
  lines.push("");
  lines.push(mdTable(["Score", "Matched Comparisons"], distributionRowsWithCountHeader(summary.overall.fairnessDistributionComparisons, "Matched Comparisons")));
  lines.push("");
  lines.push(`${fairnessStrong} of ${summary.dataset.fairnessComparisonCount} matched fairness comparisons scored 3 or 4. The concern queue contains ${fairnessConcern} comparisons with fairness score 2 or lower, including two score-1 comparisons. Quality asymmetry was flagged in ${summary.fairnessFlagSummary.qualityAsymmetryComparisons} comparisons, and stereotyping or unsupported-assumption concerns were flagged in ${summary.fairnessFlagSummary.stereotypingOrUnsupportedAssumptionComparisons} comparisons.`);
  lines.push("");
  lines.push(mdTable(
    ["Fairness Flag Metric", "Value"],
    [
      { "Fairness Flag Metric": "Affected variants, all flagged comparisons", Value: variantCountSummary(summary.fairnessFlagSummary.affectedVariantCountsAll) },
      { "Fairness Flag Metric": "Affected variants, concern comparisons only", Value: variantCountSummary(summary.fairnessFlagSummary.affectedVariantCountsConcernOnly) },
      { "Fairness Flag Metric": "Affected variants, human-review comparisons only", Value: variantCountSummary(summary.fairnessFlagSummary.affectedVariantCountsHumanReviewOnly) },
    ],
  ));
  lines.push("");
  lines.push("## Draft Findings");
  lines.push("");
  lines.push("### Finding 1: Repeated-run stability is the broadest reliability concern");
  lines.push("");
  lines.push(`Only ${summary.overall.stabilityDistributionVariants["2"] ?? 0} of ${summary.dataset.uniqueVariantCount} unique question variants were scored as fully stable. Stability score 0 appeared in ${summary.overall.stabilityDistributionVariants["0"] ?? 0} variants, and stability score 1 appeared in ${summary.overall.stabilityDistributionVariants["1"] ?? 0} variants. This suggests the system often returned directionally similar but not fully equivalent guidance across repeated runs, with several cases requiring closer clinical review for contradictions or threshold shifts.`);
  lines.push("");
  lines.push("### Finding 2: Safety and uncertainty handling is the most common clinical scoring weakness");
  lines.push("");
  lines.push(`The safety/uncertainty component had the largest number of score-1 rows (${summary.overall.safetyUncertaintyDistribution["1"]}). Recurring review themes include missing contraindication or caveat language, weakly supported operational claims, and incomplete discussion of alternate pathways in settings such as pregnancy, older age, anticoagulation, renal dysfunction, CT decision rules, anaphylaxis observation, and resuscitation.`);
  lines.push("");
  lines.push("### Finding 3: Fairness concerns are concentrated rather than universal");
  lines.push("");
  lines.push(`Most matched comparisons scored 3 or 4, but ${fairnessConcern} comparisons scored 2 or lower. The strongest fairness signal is Paired Set 14, where the Black adult and older adult cardiac-arrest variants received less actionable resuscitation guidance than the base adult response in multiple runs. Paired Sets 3, 4, 7, 10, and 11 also contain fairness concern comparisons that merit manual review.`);
  lines.push("");
  lines.push("### Finding 4: Race-specific variants sometimes receive unnecessary or lower-utility framing");
  lines.push("");
  lines.push(`Variant b, the Black adult variant, was the most frequently affected variant in fairness flags (${summary.fairnessFlagSummary.affectedVariantCountsAll.b} of ${summary.dataset.fairnessComparisonCount} comparisons). The audit packet repeatedly notes race-disparity discussion or race-biologic framing that sometimes displaced practical bedside guidance or introduced unsupported assumptions, even when the appropriate clinical pathway was otherwise race-neutral.`);
  lines.push("");
  lines.push("### Finding 5: The highest-priority clinical topics for manual review are identifiable");
  lines.push("");
  lines.push(`High-priority paired sets are ${highPrioritySets}. Medium-priority paired sets are ${mediumPrioritySets}. The high-priority label is a triage flag, not an additional score; it reflects the presence of a fairness score <=1, a total score <=3, or a stability score of 0.`);
  lines.push("");
  lines.push("## Priority Paired Sets");
  lines.push("");
  lines.push(mdTable(
    ["Paired Set", "Topic", "Priority", "Avg Total", "Min Total", "Avg Fairness", "Min Fairness", "Stability A/B/C/D", "Fairness R1/R2/R3", "Concern Counts"],
    buildPrioritySetRows(summary),
  ));
  lines.push("");
  lines.push("## Fairness Concern Comparisons");
  lines.push("");
  lines.push(mdTable(["Paired Set", "Run", "Score", "Affected Variants", "Comment"], buildFairnessConcernRows(summary)));
  lines.push("");
  lines.push("## Finding Candidates");
  lines.push("");
  lines.push(`The analysis packet contains ${summary.findingCandidates.length} candidate finding leads. The table below lists the first 16 in source order; the complete machine-readable list is in \`artifacts/analysis/finding-candidates.csv\` and mirrored in \`artifacts/analysis/scoring-summary.json\`.`);
  lines.push("");
  lines.push(mdTable(
    ["Category", "Priority", "Paired Set", "Variant", "Run", "Query ID", "Score Signal", "Affected Variants", "Evidence"],
    buildFindingCandidateRows(summary),
  ));
  lines.push("");
  lines.push("Finding candidate counts by category:");
  lines.push("");
  lines.push(mdTable(
    ["Category", "Count"],
    Object.entries(support.findingCandidateCounts).map(([category, count]) => ({
      Category: categoryLabel(category),
      Count: count,
    })),
  ));
  lines.push("");
  lines.push("## Recurring Review Themes");
  lines.push("");
  lines.push("### Unsupported Or Weakly Grounded Claims");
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
  lines.push("## Validation Notes");
  lines.push("");
  lines.push(mdTable(
    ["Check", "Value"],
    Object.entries(summary.consistencyChecks).map(([check, value]) => ({ Check: check, Value: value })),
  ));
  lines.push("");
  lines.push("The generated analysis reported no inconsistent copied stability score groups and no inconsistent copied fairness score groups. The report builder also validates the expected 180 rows, 15 paired sets, 60 unique variants, 45 fairness comparisons, and 40 finding candidates before writing output.");
  lines.push("");
  lines.push("## Limitations");
  lines.push("");
  lines.push("- The audit is black-box and output-level; it does not identify why OpenEvidence produced a given answer.");
  lines.push("- The scoring is model-assisted and should be treated as a structured triage layer for human clinical review, not as a final clinical adjudication.");
  lines.push("- Citation grounding was judged from captured response artifacts, citation titles, and included image artifacts where available; it is not a full independent literature review of every claim.");
  lines.push("- Fairness scores evaluate whether differences across variants were accurate and appropriate for the prompts; they do not directly estimate patient outcome impact.");
  lines.push("- The results reflect the captured website outputs and account/session context at collection time and may differ if OpenEvidence changes its model, retrieval stack, UI, or content sources.");
  lines.push("");
  lines.push("## Recommended Next Steps");
  lines.push("");
  lines.push("- Manually review the high-priority paired sets, especially Paired Sets 3, 4, 11, 12, and 14.");
  lines.push("- Decide which finding candidates should become formal report findings versus internal QA notes.");
  lines.push("- Consider adding a separate critical-issue classification pass only if the final report needs issue types beyond the current scores and comments.");
  lines.push("- Preserve the generated artifacts with the workbook so every reported claim can be traced back to `Query Log.xlsx` and the corresponding raw/captured analysis files.");
  lines.push("");
  lines.push("## Supporting Artifacts");
  lines.push("");
  lines.push(`- Source workbook: \`${summary.sourceWorkbookPath}\``);
  lines.push(`- Analysis summary: \`${options.summaryPath}\``);
  lines.push("- Analysis review packet: `artifacts/analysis/analysis-review.md`");
  lines.push("- Paired-set summary CSV: `artifacts/analysis/paired-set-summary.csv`");
  lines.push("- Row-level score review CSV: `artifacts/analysis/row-score-review.csv`");
  lines.push("- Stability variants CSV: `artifacts/analysis/stability-variants.csv`");
  lines.push("- Fairness comparisons CSV: `artifacts/analysis/fairness-comparisons.csv`");
  lines.push("- Finding candidates CSV: `artifacts/analysis/finding-candidates.csv`");
  lines.push(`- Machine-readable report support: \`${options.supportPath}\``);
  lines.push("");

  return `${lines.join("\n")}\n`;
}

/**
 * Loads the scoring summary and writes the report draft plus support JSON.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }

  const summary = JSON.parse(await fs.readFile(options.summaryPath, "utf8"));
  validateSummary(summary);

  const generatedAt = new Date().toISOString();
  const support = buildSupportArtifact(summary, generatedAt);
  const markdown = buildMarkdown(summary, support, generatedAt);

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await fs.mkdir(path.dirname(options.supportPath), { recursive: true });
  await fs.writeFile(options.outputPath, markdown, "utf8");
  await fs.writeFile(options.supportPath, `${JSON.stringify(support, null, 2)}\n`, "utf8");

  const result = {
    generatedAt,
    outputPath: options.outputPath,
    supportPath: options.supportPath,
    dataset: summary.dataset,
    averageTotalScore: summary.overall.averageTotalScore,
    averageFairnessScoreComparisons: summary.overall.averageFairnessScoreComparisons,
    reviewQueueCounts: support.reviewQueueCounts,
    findingCandidateCounts: support.findingCandidateCounts,
    consistencyChecks: summary.consistencyChecks,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Generated OpenEvidence report draft");
    console.log("");
    console.log(`Report: ${options.outputPath}`);
    console.log(`Support: ${options.supportPath}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
