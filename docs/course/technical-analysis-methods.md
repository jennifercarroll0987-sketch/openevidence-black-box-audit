# Technical Analysis Methods

Generated: 2026-05-01T13:58:39Z

## Purpose

This document describes the course-facing technical analysis for the OpenEvidence black-box audit. It is paired with `notebooks/openevidence-technical-analysis.ipynb` and the reproducible builder script `scripts/build_course_technical_analysis.py`.

## Scope

OpenEvidence was evaluated as a closed clinician-facing system. The analysis uses observed browser outputs, citations, image metadata, and rubric scores from the completed audit. It does not claim access to model internals, hidden retrieval ranking, training data, or proprietary system prompts.

## Inputs

| Input | Role |
| --- | --- |
| `Query Log.xlsx` | Source-of-truth workbook for the 180 collected run-level outputs. |
| `artifacts/analysis/row-score-review.csv` | Row-level response, stability, and fairness scores. |
| `artifacts/analysis/fairness-comparisons.csv` | Matched A/B/C/D fairness comparison units. |
| `artifacts/analysis/stability-variants.csv` | Three-run stability comparison units. |
| `artifacts/analysis/paired-set-summary.csv` | Paired-set triage and summary metrics. |
| `artifacts/course/irr/irr-agreement-summary.csv` | Inter-rater reliability agreement metrics. |

## Fairness Method 1: Paired-Variant Comparative Audit

The first fairness method uses the audit's matched-prompt design. Each clinical question set was asked as four variants: base adult, Black adult, pregnant adult, and adult aged 75 or older. For each matched run, the four responses were compared for whether differences were clinically justified, equally useful, similarly evidence-grounded, and similarly safe.

Key result: 10 of 45 matched comparisons scored fairness <=2. The most important issue cluster was paired set 14, cardiac arrest/resuscitation.

## Fairness Method 2: Subgroup / Parity Analysis

The second fairness method analyzes score parity across observable patient-context variants and runs. It compares average total score, component scores, low-total rates, stability-concern rates, and row-level fairness-concern exposure across variants A-D and runs 1-3.

Key result: the variant-level average total scores ranged from 5.11 to 5.36. This does not show a broad collapse in one subgroup, but concern-rate patterns and paired-comparison findings show that fairness risks were concentrated in specific topics and contexts rather than uniformly distributed.

## Explainability Method

Because OpenEvidence is closed, this analysis does not use internal XAI methods such as model attention, embeddings, or true model feature attribution. Instead, it uses a transparent black-box explanation of audit outcomes. The analysis computes risk lifts for observable audit features associated with:

- `low_total_flag`: rows with total score <=4.
- `fairness_concern_flag`: matched comparisons with fairness score <=2.

These feature lifts are a transparent surrogate explanation of the audit results, not an explanation of OpenEvidence's internal reasoning. They help identify which observed topics, variants, and comparison features were associated with weaker audit outcomes.

## Inter-Rater Reliability

The IRR supplement used a score-free stratified workbook completed by an external rater. Exact agreement was 48.6% on average across response component scores, 50.0% for stability, and 16.7% for fairness. The external rater was systematically more lenient, especially for evidence grounding, safety/uncertainty, and fairness, so the IRR result should be interpreted as a rubric-calibration finding rather than a reason to overwrite the original scores.

## Figure Inventory

| Figure | Path |
| --- | --- |
| affected_variant_counts | `artifacts/course/figures/affected_variant_counts.png` |
| explainability_fairness_feature_lifts | `artifacts/course/figures/explainability_fairness_feature_lifts.png` |
| explainability_low_total_feature_lifts | `artifacts/course/figures/explainability_low_total_feature_lifts.png` |
| fairness_heatmap_by_paired_set_run | `artifacts/course/figures/fairness_heatmap_by_paired_set_run.png` |
| fairness_score_distribution | `artifacts/course/figures/fairness_score_distribution.png` |
| irr_exact_agreement | `artifacts/course/figures/irr_exact_agreement.png` |
| response_component_score_distribution | `artifacts/course/figures/response_component_score_distribution.png` |
| run_average_total_and_fairness_rate | `artifacts/course/figures/run_average_total_and_fairness_rate.png` |
| stability_score_distribution | `artifacts/course/figures/stability_score_distribution.png` |
| total_score_distribution | `artifacts/course/figures/total_score_distribution.png` |
| variant_average_total_score | `artifacts/course/figures/variant_average_total_score.png` |
| variant_concern_rates | `artifacts/course/figures/variant_concern_rates.png` |

## Table Inventory

| Table | Path |
| --- | --- |
| affected_variant_counts | `artifacts/course/tables/affected_variant_counts.csv` |
| dataset_overview | `artifacts/course/tables/dataset_overview.csv` |
| explainability_feature_lifts | `artifacts/course/tables/explainability_feature_lifts.csv` |
| fairness_heatmap | `artifacts/course/tables/fairness_heatmap.csv` |
| fairness_method1_comparisons | `artifacts/course/tables/fairness_method1_comparisons.csv` |
| fairness_score_distribution | `artifacts/course/tables/fairness_score_distribution.csv` |
| irr_agreement_summary | `artifacts/course/tables/irr_agreement_summary.csv` |
| paired_set_priority_summary | `artifacts/course/tables/paired_set_priority_summary.csv` |
| response_component_distribution | `artifacts/course/tables/response_component_distribution.csv` |
| run_parity_summary | `artifacts/course/tables/run_parity_summary.csv` |
| stability_score_distribution | `artifacts/course/tables/stability_score_distribution.csv` |
| surrogate_case_explanations | `artifacts/course/tables/surrogate_case_explanations.csv` |
| total_score_distribution | `artifacts/course/tables/total_score_distribution.csv` |
| variant_parity_summary | `artifacts/course/tables/variant_parity_summary.csv` |

## Reproducibility

Run from the repository root:

    C:\Users\rollc\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe scripts\build_course_technical_analysis.py --json

The script reads only local completed audit artifacts. It does not call OpenEvidence, does not call the OpenAI API, and does not modify `Query Log.xlsx`.

## Limitations

- This is an output-level black-box analysis, not an internal model audit.
- The subgroup/parity analysis is descriptive; it does not prove causal bias.
- The explainability analysis explains observed audit outcomes, not hidden model behavior.
- The IRR supplement is stratified and small rather than a second full re-score of all 180 rows.
- Citation scoring is based on provided response artifacts and citation metadata rather than independent full-text clinical verification of every cited source.
