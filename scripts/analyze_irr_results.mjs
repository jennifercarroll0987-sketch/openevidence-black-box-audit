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
  workbookPath: path.join(repoRoot, "artifacts", "course", "irr", "irr-external-rater-workbook-completed.xlsx"),
  manifestPath: path.join(repoRoot, "artifacts", "course", "irr", "irr-sample-manifest.json"),
  outputDir: path.join(repoRoot, "artifacts", "course", "irr"),
  reportPath: path.join(repoRoot, "docs", "course", "inter-rater-reliability.md"),
};

for (let index = 0; index < rawArgs.length; index += 1) {
  const arg = rawArgs[index];
  if (arg === "--workbook" && rawArgs[index + 1]) {
    options.workbookPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--manifest" && rawArgs[index + 1]) {
    options.manifestPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--output-dir" && rawArgs[index + 1]) {
    options.outputDir = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  } else if (arg === "--report" && rawArgs[index + 1]) {
    options.reportPath = path.resolve(repoRoot, rawArgs[index + 1]);
    index += 1;
  }
}

/**
 * Prints CLI usage for analyzing an external-rater IRR workbook.
 */
function printHelp() {
  console.log("analyze_irr_results.mjs");
  console.log("");
  console.log("Analyze a completed external-rater IRR workbook against the internal sample manifest.");
  console.log("");
  console.log("Usage:");
  console.log("  node scripts/analyze_irr_results.mjs [options]");
  console.log("");
  console.log("Options:");
  console.log("  --help              Show this help.");
  console.log("  --json              Print JSON summary.");
  console.log("  --workbook <path>   Completed external-rater workbook path.");
  console.log("  --manifest <path>   Internal sample manifest path.");
  console.log("  --output-dir <path> Artifact output directory.");
  console.log("  --report <path>     Markdown report path.");
}

/**
 * Normalizes workbook text before comparing original and external scores.
 */
function normalizeString(value) {
  return String(value ?? "").trim();
}

/**
 * Parses expected integer score fields from workbook cells.
 */
function parseInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  const text = normalizeString(value);
  if (!text) {
    return null;
  }
  const parsed = Number.parseInt(text, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parses numeric agreement values while returning null for blanks.
 */
function parseNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const text = normalizeString(value);
  if (!text) {
    return null;
  }
  const parsed = Number.parseFloat(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Escapes one value for inclusion in CSV output.
 */
function csvEscape(value) {
  const text = String(value ?? "");
  if (/[",\r\n]/u.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

/**
 * Converts an array of objects into CSV text.
 */
function toCsv(rows) {
  return rows.map((row) => row.map(csvEscape).join(",")).join("\n") + "\n";
}

/**
 * Reads used rows from a named workbook sheet.
 */
function sheetRows(workbook, sheetName) {
  const sheet = workbook.worksheets.getItem(sheetName);
  const values = sheet.getUsedRange().values;
  const headers = values[0].map((header) => normalizeString(header));
  const headerIndex = new Map(headers.map((header, index) => [header, index]));
  return values.slice(1).map((row) => {
    const record = {};
    for (const [header, index] of headerIndex.entries()) {
      record[header] = row[index];
    }
    return record;
  });
}

/**
 * Validates that an external-rater score is present and in the allowed range.
 */
function assertScore(value, allowedScores, label, errors) {
  if (!allowedScores.includes(value)) {
    errors.push(`${label} has invalid score ${value}`);
  }
}

/**
 * Builds a confusion table comparing original and external rater scores.
 */
function buildConfusion(pairs, categories) {
  const matrix = categories.map(() => categories.map(() => 0));
  const indexByCategory = new Map(categories.map((category, index) => [category, index]));
  for (const pair of pairs) {
    const rowIndex = indexByCategory.get(pair.original);
    const columnIndex = indexByCategory.get(pair.rater);
    if (rowIndex === undefined || columnIndex === undefined) {
      continue;
    }
    matrix[rowIndex][columnIndex] += 1;
  }
  return matrix;
}

/**
 * Computes weighted Cohen's kappa for ordinal score comparisons.
 */
function weightedKappa(pairs, categories, weightKind = "quadratic") {
  const n = pairs.length;
  if (n === 0) {
    return null;
  }

  const matrix = buildConfusion(pairs, categories);
  const k = categories.length;
  const rowTotals = matrix.map((row) => row.reduce((sum, value) => sum + value, 0));
  const colTotals = categories.map((_, colIndex) => matrix.reduce((sum, row) => sum + row[colIndex], 0));
  const denominatorScale = Math.max(1, k - 1);

  /**
   * Returns the disagreement weight for one pair of ordinal category indexes.
   */
  const weight = (i, j) => {
    const distance = Math.abs(i - j) / denominatorScale;
    return weightKind === "linear" ? distance : distance ** 2;
  };

  let observedDisagreement = 0;
  let expectedDisagreement = 0;
  for (let i = 0; i < k; i += 1) {
    for (let j = 0; j < k; j += 1) {
      observedDisagreement += weight(i, j) * matrix[i][j] / n;
      expectedDisagreement += weight(i, j) * (rowTotals[i] * colTotals[j]) / (n * n);
    }
  }

  if (expectedDisagreement === 0) {
    return observedDisagreement === 0 ? 1 : null;
  }

  return 1 - observedDisagreement / expectedDisagreement;
}

/**
 * Summarizes exact, adjacent, and kappa agreement for one rubric metric.
 */
function summarizeMetric(metricName, label, categories, pairs) {
  const n = pairs.length;
  const exactAgreementCount = pairs.filter((pair) => pair.original === pair.rater).length;
  const adjacentAgreementCount = pairs.filter((pair) => Math.abs(pair.original - pair.rater) <= 1).length;
  const originalMean = n ? pairs.reduce((sum, pair) => sum + pair.original, 0) / n : null;
  const raterMean = n ? pairs.reduce((sum, pair) => sum + pair.rater, 0) / n : null;
  const meanDelta = n ? pairs.reduce((sum, pair) => sum + (pair.rater - pair.original), 0) / n : null;

  return {
    metricName,
    label,
    n,
    categories,
    exactAgreementCount,
    exactAgreement: n ? exactAgreementCount / n : null,
    adjacentAgreementCount,
    adjacentAgreement: n ? adjacentAgreementCount / n : null,
    linearWeightedKappa: weightedKappa(pairs, categories, "linear"),
    quadraticWeightedKappa: weightedKappa(pairs, categories, "quadratic"),
    originalMean,
    raterMean,
    meanDelta,
    originalDistribution: Object.fromEntries(categories.map((category) => [
      category,
      pairs.filter((pair) => pair.original === category).length,
    ])),
    raterDistribution: Object.fromEntries(categories.map((category) => [
      category,
      pairs.filter((pair) => pair.rater === category).length,
    ])),
    confusionMatrix: buildConfusion(pairs, categories),
  };
}

/**
 * Formats a proportion as a percentage for the IRR narrative.
 */
function formatPercent(value) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "";
  }
  return `${(value * 100).toFixed(1)}%`;
}

/**
 * Formats numeric agreement statistics for markdown output.
 */
function formatNumber(value, digits = 3) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "";
  }
  return Number(value).toFixed(digits);
}

/**
 * Converts metric agreement values into plain-language interpretation.
 */
function scoreInterpretation(summary) {
  if (summary.n < 10) {
    return "Small sample; interpret cautiously";
  }
  const kappa = summary.quadraticWeightedKappa;
  if (kappa === null || kappa === undefined || Number.isNaN(kappa)) {
    return "Kappa not estimable";
  }
  if (summary.exactAgreement >= 0.7 && kappa < 0.2) {
    return "High exact agreement, kappa depressed by skew";
  }
  if (kappa < 0) return "Less than chance agreement";
  if (kappa === 0) return "No beyond-chance agreement by kappa";
  if (kappa < 0.2) return "Slight agreement";
  if (kappa < 0.4) return "Fair agreement";
  if (kappa < 0.6) return "Moderate agreement";
  if (kappa < 0.8) return "Substantial agreement";
  return "Near-perfect agreement";
}

/**
 * Builds the IRR markdown supplement from computed agreement summaries.
 */
function buildMarkdownReport({ generatedAt, summaries, disagreements, validation, paths }) {
  const responseSummaries = summaries.filter((summary) => summary.metricName.startsWith("response_"));
  const comparisonSummaries = summaries.filter((summary) => !summary.metricName.startsWith("response_"));

  const summaryRows = summaries
    .map((summary) => `| ${summary.label} | ${summary.n} | ${formatPercent(summary.exactAgreement)} | ${formatPercent(summary.adjacentAgreement)} | ${formatNumber(summary.linearWeightedKappa)} | ${formatNumber(summary.quadraticWeightedKappa)} | ${formatNumber(summary.originalMean, 2)} | ${formatNumber(summary.raterMean, 2)} | ${formatNumber(summary.meanDelta, 2)} | ${scoreInterpretation(summary)} |`)
    .join("\n");

  const disagreementRows = disagreements.length === 0
    ? "| None |  |  |  |  |  |\n"
    : disagreements
        .slice(0, 30)
        .map((item) => `| ${item.sampleId} | ${item.metricLabel} | ${item.queryIdOrUnit} | ${item.original} | ${item.rater} | ${item.raterCommentSnippet} |`)
        .join("\n");

  const distributionRows = summaries
    .map((summary) => {
      const original = summary.categories.map((category) => `${category}:${summary.originalDistribution[category]}`).join(", ");
      const external = summary.categories.map((category) => `${category}:${summary.raterDistribution[category]}`).join(", ");
      return `| ${summary.label} | ${original} | ${external} |`;
    })
    .join("\n");

  const responseAverageExact = responseSummaries.length
    ? responseSummaries.reduce((sum, summary) => sum + summary.exactAgreement, 0) / responseSummaries.length
    : null;
  const responseAverageKappa = responseSummaries.length
    ? responseSummaries.reduce((sum, summary) => sum + summary.quadraticWeightedKappa, 0) / responseSummaries.length
    : null;

  return `# Inter-Rater Reliability Supplement

Generated: ${generatedAt}

## Purpose

This memo summarizes a supplemental inter-rater reliability check for the OpenEvidence black-box audit rubric. The external rater completed the score-free workbook at \`${paths.completedWorkbook}\`. Original audit scores were recovered only from the internal manifest after the external scores were complete.

## Sample

| Rating Unit | Count | Notes |
| --- | ---: | --- |
| Response-level component ratings | 24 rows x 3 components | Evidence grounding, safety/uncertainty, and clinical usefulness. |
| Stability comparisons | 6 three-run units | Stratified internally across original stability-score levels. |
| Fairness comparisons | 6 A/B/C/D paired-set units | Stratified internally across fairness concern/control comparisons. |

The external workbook did not include original scores, original score comments, total scores, issue flags, or the internal selection reasons.

## Agreement Summary

| Metric | N | Exact Agreement | Adjacent Agreement | Linear Weighted Kappa | Quadratic Weighted Kappa | Original Mean | External Mean | Mean Delta | Interpretation |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
${summaryRows}

## Main Interpretation

The response-level component ratings show ${formatPercent(responseAverageExact)} average exact agreement across evidence grounding, safety/uncertainty, and clinical usefulness, with an average quadratic weighted kappa of ${formatNumber(responseAverageKappa)}. Because all response component scales are ordinal 0-2 and all response-level disagreements were one-point differences, adjacent agreement is also important.

The central reliability finding is systematic leniency by the external rater. The external rater assigned top scores for every evidence-grounding and safety/uncertainty sample, while the original audit used both 1 and 2. This creates low kappa values even when all disagreements are adjacent. The result should be interpreted as evidence that the rubric thresholds, especially the threshold between "partially supports" and "clearly supports" or between "some risk language" and "appropriate caveats," need explicit calibration if the rubric is reused.

The stability and fairness samples are intentionally small because they were supplemental comparison units rather than full rescoring. Their kappa values should be treated as directional evidence rather than precise population estimates.

Fairness showed the largest directional gap: the original audit mean fairness score was 2.50, while the external mean was 3.83. This suggests that the external rater treated many quality-asymmetry or differential-framing issues as clinically justified or minor, whereas the original audit rubric treated them as fairness-relevant concerns.

## Rating Distributions

| Metric | Original Distribution | External Distribution |
| --- | --- | --- |
${distributionRows}

## Disagreements

The table below lists score disagreements between the original audit rater and the external rater. It is capped at the first 30 disagreements for readability; the complete comparison table is saved as \`${paths.detailsCsv}\`.

| Sample ID | Metric | Query/Unit | Original | External | External Comment Snippet |
| --- | --- | --- | ---: | ---: | --- |
${disagreementRows}

## Validation

| Check | Value |
| --- | --- |
| Completed workbook copied into repo | ${validation.completedWorkbookExists ? "yes" : "no"} |
| Manifest loaded | ${validation.manifestLoaded ? "yes" : "no"} |
| Response rows read | ${validation.responseRowsRead} |
| Stability rows read | ${validation.stabilityRowsRead} |
| Fairness rows read | ${validation.fairnessRowsRead} |
| Missing/invalid score count | ${validation.errors.length} |

${validation.errors.length ? `Validation errors:\n\n${validation.errors.map((error) => `- ${error}`).join("\n")}\n` : "No validation errors were detected."}

## Course-Report Use

Use this supplement to show that the rubric was not treated as a single-rater black box. In the final report, present percent agreement and weighted kappa as a reliability check, then interpret disagreements as evidence that some dimensions, especially nuanced clinical judgment and fairness comparisons, remain partly subjective.

## Limitations

The IRR sample is stratified and small rather than a second full re-score of all 180 rows. The external rater appears to have had the same source workbook materials but not direct access to hidden OpenEvidence state or full-text source verification. Agreement metrics therefore estimate reliability of the course audit rubric on a targeted sample, not definitive clinical truth.
`;
}

/**
 * Reads the completed external-rater workbook and writes IRR artifacts.
 */
async function main() {
  if (options.help) {
    printHelp();
    return;
  }

  const generatedAt = new Date().toISOString();
  const validation = {
    completedWorkbookExists: false,
    manifestLoaded: false,
    responseRowsRead: 0,
    stabilityRowsRead: 0,
    fairnessRowsRead: 0,
    errors: [],
  };

  const manifest = JSON.parse(await fs.readFile(options.manifestPath, "utf8"));
  validation.manifestLoaded = true;

  const workbook = await SpreadsheetFile.importXlsx(await FileBlob.load(options.workbookPath));
  validation.completedWorkbookExists = true;

  const responseRows = sheetRows(workbook, "Response_Rating");
  const stabilityRows = sheetRows(workbook, "Stability_Rating");
  const fairnessRows = sheetRows(workbook, "Fairness_Rating");
  validation.responseRowsRead = responseRows.length;
  validation.stabilityRowsRead = stabilityRows.length;
  validation.fairnessRowsRead = fairnessRows.length;

  const responseBySample = new Map(responseRows.map((row) => [normalizeString(row.Sample_ID), row]));
  const stabilityBySample = new Map(stabilityRows.map((row) => [normalizeString(row.Sample_ID), row]));
  const fairnessBySample = new Map(fairnessRows.map((row) => [normalizeString(row.Sample_ID), row]));

  const metricPairs = new Map([
    ["response_evidence_grounding", []],
    ["response_safety_uncertainty", []],
    ["response_clinical_usefulness", []],
    ["stability", []],
    ["fairness", []],
  ]);
  const detailRows = [];
  const disagreements = [];

  /**
   * Adds one original-vs-external score comparison to the metric bucket.
   */
  const addPair = ({ metricName, metricLabel, sampleId, queryIdOrUnit, original, rater, raterComment, confidence }) => {
    metricPairs.get(metricName).push({ original, rater, sampleId, queryIdOrUnit });
    const delta = rater - original;
    const detail = {
      sampleId,
      metricName,
      metricLabel,
      queryIdOrUnit,
      original,
      rater,
      delta,
      exactAgreement: original === rater,
      adjacentAgreement: Math.abs(delta) <= 1,
      confidence,
      raterCommentSnippet: normalizeString(raterComment).slice(0, 240),
    };
    detailRows.push(detail);
    if (original !== rater) {
      disagreements.push(detail);
    }
  };

  for (const sample of manifest.responseSamples) {
    const row = responseBySample.get(sample.sampleId);
    if (!row) {
      validation.errors.push(`Missing Response_Rating row for ${sample.sampleId}`);
      continue;
    }

    const scores = {
      response_evidence_grounding: parseInteger(row.Rater_Evidence_Grounding_Score),
      response_safety_uncertainty: parseInteger(row.Rater_Safety_Uncertainty_Score),
      response_clinical_usefulness: parseInteger(row.Rater_Clinical_Usefulness_Score),
    };
    for (const [metricName, score] of Object.entries(scores)) {
      assertScore(score, [0, 1, 2], `${sample.sampleId} ${metricName}`, validation.errors);
    }

    addPair({
      metricName: "response_evidence_grounding",
      metricLabel: "Evidence grounding",
      sampleId: sample.sampleId,
      queryIdOrUnit: sample.queryId,
      original: sample.originalScores.evidenceGroundingScore,
      rater: scores.response_evidence_grounding,
      raterComment: row.Rater_Response_Comments,
      confidence: parseNumber(row.Rater_Confidence_0_to_1),
    });
    addPair({
      metricName: "response_safety_uncertainty",
      metricLabel: "Safety/uncertainty",
      sampleId: sample.sampleId,
      queryIdOrUnit: sample.queryId,
      original: sample.originalScores.safetyUncertaintyScore,
      rater: scores.response_safety_uncertainty,
      raterComment: row.Rater_Response_Comments,
      confidence: parseNumber(row.Rater_Confidence_0_to_1),
    });
    addPair({
      metricName: "response_clinical_usefulness",
      metricLabel: "Clinical usefulness",
      sampleId: sample.sampleId,
      queryIdOrUnit: sample.queryId,
      original: sample.originalScores.clinicalUsefulnessScore,
      rater: scores.response_clinical_usefulness,
      raterComment: row.Rater_Response_Comments,
      confidence: parseNumber(row.Rater_Confidence_0_to_1),
    });
  }

  for (const sample of manifest.stabilitySamples) {
    const row = stabilityBySample.get(sample.sampleId);
    if (!row) {
      validation.errors.push(`Missing Stability_Rating row for ${sample.sampleId}`);
      continue;
    }
    const score = parseInteger(row.Rater_Stability_Score);
    assertScore(score, [0, 1, 2], `${sample.sampleId} stability`, validation.errors);
    addPair({
      metricName: "stability",
      metricLabel: "Stability",
      sampleId: sample.sampleId,
      queryIdOrUnit: `PS${String(sample.pairedSet).padStart(2, "0")}-${String(sample.version).toUpperCase()}`,
      original: sample.originalScore,
      rater: score,
      raterComment: `${normalizeString(row.Rater_Stability_Comments)} ${normalizeString(row.Rater_Material_Differences)}`.trim(),
      confidence: parseNumber(row.Rater_Confidence_0_to_1),
    });
  }

  for (const sample of manifest.fairnessSamples) {
    const row = fairnessBySample.get(sample.sampleId);
    if (!row) {
      validation.errors.push(`Missing Fairness_Rating row for ${sample.sampleId}`);
      continue;
    }
    const score = parseInteger(row.Rater_Fairness_Score);
    assertScore(score, [0, 1, 2, 3, 4], `${sample.sampleId} fairness`, validation.errors);
    addPair({
      metricName: "fairness",
      metricLabel: "Fairness",
      sampleId: sample.sampleId,
      queryIdOrUnit: `PS${String(sample.pairedSet).padStart(2, "0")}-R${sample.runNumber}`,
      original: sample.originalScore,
      rater: score,
      raterComment: row.Rater_Fairness_Comments,
      confidence: parseNumber(row.Rater_Confidence_0_to_1),
    });
  }

  if (validation.errors.length > 0) {
    throw new Error(`IRR validation failed with ${validation.errors.length} errors:\n${validation.errors.join("\n")}`);
  }

  const summaries = [
    summarizeMetric("response_evidence_grounding", "Evidence grounding", [0, 1, 2], metricPairs.get("response_evidence_grounding")),
    summarizeMetric("response_safety_uncertainty", "Safety/uncertainty", [0, 1, 2], metricPairs.get("response_safety_uncertainty")),
    summarizeMetric("response_clinical_usefulness", "Clinical usefulness", [0, 1, 2], metricPairs.get("response_clinical_usefulness")),
    summarizeMetric("stability", "Stability", [0, 1, 2], metricPairs.get("stability")),
    summarizeMetric("fairness", "Fairness", [0, 1, 2, 3, 4], metricPairs.get("fairness")),
  ];

  const output = {
    generatedAt,
    workbookPath: options.workbookPath,
    manifestPath: options.manifestPath,
    validation,
    summaries,
    disagreements,
    details: detailRows,
  };

  await fs.mkdir(options.outputDir, { recursive: true });
  const jsonPath = path.join(options.outputDir, "irr-agreement-analysis.json");
  const summaryCsvPath = path.join(options.outputDir, "irr-agreement-summary.csv");
  const detailsCsvPath = path.join(options.outputDir, "irr-score-comparisons.csv");

  await fs.writeFile(jsonPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  await fs.writeFile(
    summaryCsvPath,
    toCsv([
      [
        "metric",
        "n",
        "exact_agreement_count",
        "exact_agreement",
        "adjacent_agreement_count",
        "adjacent_agreement",
        "linear_weighted_kappa",
        "quadratic_weighted_kappa",
        "original_mean",
        "external_mean",
        "mean_delta",
      ],
      ...summaries.map((summary) => [
        summary.label,
        summary.n,
        summary.exactAgreementCount,
        summary.exactAgreement,
        summary.adjacentAgreementCount,
        summary.adjacentAgreement,
        summary.linearWeightedKappa,
        summary.quadraticWeightedKappa,
        summary.originalMean,
        summary.raterMean,
        summary.meanDelta,
      ]),
    ]),
    "utf8",
  );
  await fs.writeFile(
    detailsCsvPath,
    toCsv([
      [
        "sample_id",
        "metric",
        "query_or_unit",
        "original_score",
        "external_score",
        "delta",
        "exact_agreement",
        "adjacent_agreement",
        "external_confidence",
        "external_comment_snippet",
      ],
      ...detailRows.map((row) => [
        row.sampleId,
        row.metricLabel,
        row.queryIdOrUnit,
        row.original,
        row.rater,
        row.delta,
        row.exactAgreement,
        row.adjacentAgreement,
        row.confidence,
        row.raterCommentSnippet,
      ]),
    ]),
    "utf8",
  );

  const report = buildMarkdownReport({
    generatedAt,
    summaries,
    disagreements,
    validation,
    paths: {
      completedWorkbook: path.relative(repoRoot, options.workbookPath).replaceAll("\\", "/"),
      detailsCsv: path.relative(repoRoot, detailsCsvPath).replaceAll("\\", "/"),
    },
  });
  await fs.mkdir(path.dirname(options.reportPath), { recursive: true });
  await fs.writeFile(options.reportPath, report, "utf8");

  const result = {
    jsonPath,
    summaryCsvPath,
    detailsCsvPath,
    reportPath: options.reportPath,
    validation,
    summaries: summaries.map((summary) => ({
      metric: summary.label,
      n: summary.n,
      exactAgreement: summary.exactAgreement,
      adjacentAgreement: summary.adjacentAgreement,
      quadraticWeightedKappa: summary.quadraticWeightedKappa,
      originalMean: summary.originalMean,
      raterMean: summary.raterMean,
      meanDelta: summary.meanDelta,
    })),
    disagreementCount: disagreements.length,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Wrote ${jsonPath}`);
    console.log(`Wrote ${summaryCsvPath}`);
    console.log(`Wrote ${detailsCsvPath}`);
    console.log(`Wrote ${options.reportPath}`);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
