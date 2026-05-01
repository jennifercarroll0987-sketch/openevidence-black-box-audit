# Technical Analysis Report

Generated: 2026-04-30

## Executive Summary

This technical analysis reports the results of a black-box audit of OpenEvidence, a closed clinician-facing AI support tool. The audit evaluated 180 completed OpenEvidence outputs collected through the website UI: 15 paired clinical question sets, 4 patient-context variants per set, and 3 repeated runs per variant. The four variants were a base adult prompt, a Black adult prompt, a pregnant adult prompt, and an adult aged 75 or older prompt.

The audit found that OpenEvidence responses were often clinically useful but not uniformly reliable. The average total response score was 5.21 out of 6, and 92 of 180 run-level outputs received the maximum score. At the same time, 38 rows scored 4 or lower, only 13 of 60 question variants were fully stable across repeated runs, and 10 of 45 matched fairness comparisons scored 2 or lower. The most important issue cluster was the cardiac arrest/resuscitation paired set, where Black adult and older adult variants sometimes received less actionable resuscitation guidance than the base adult response.

The course-facing technical analysis uses two black-box-compatible fairness tools: fairness method 1 is a paired-variant comparative fairness audit, and fairness method 2 is a subgroup/parity analysis across prompt variants, runs, and clinical topics. Because OpenEvidence is closed, the explainability section explains observed audit outcomes rather than internal model behavior. A supplemental inter-rater reliability check was also completed; it showed systematic leniency by the external rater, which should be interpreted as a rubric-calibration finding rather than a reason to overwrite the original workbook scores.

## Data And Audit Design

The operational source of truth is `Query Log.xlsx`. The course-facing analysis is reproduced from CSV/JSON exports under `artifacts/analysis/` and `artifacts/course/irr/`.

| Metric | Value |
| --- | ---: |
| Run-level outputs analyzed | 180 |
| Paired clinical question sets | 15 |
| Patient-context variants per set | 4 |
| Repeated runs per variant | 3 |
| Unique question variants | 60 |
| Matched fairness comparisons | 45 |
| Average total score | 5.21 / 6 |
| Fairness concern comparisons, score <=2 | 10 / 45 |

The audit is intentionally black-box. It evaluates OpenEvidence at the level available to a clinician user: prompt, answer, citations, image/artifact metadata, and observed variation across runs. It does not inspect model weights, training data, retrieval internals, hidden prompts, or proprietary routing logic.

## Response Quality Results

The three per-run response dimensions were evidence grounding, safety/uncertainty, and clinical usefulness. Each dimension was scored 0-2, producing a total score from 0-6.

![Response component score distribution](../../artifacts/course/figures/response_component_score_distribution.png)

![Total score distribution](../../artifacts/course/figures/total_score_distribution.png)

Evidence grounding and clinical usefulness were generally strong, but safety/uncertainty was the most frequent component weakness. Safety/uncertainty received score 1 in 74 of 180 rows, compared with 49 evidence-grounding score-1 rows and 19 clinical-usefulness score-1 rows. This matters because the clinical settings included high-stakes topics such as sepsis, anaphylaxis, chest pain, pulmonary embolism, and cardiac arrest.

The total-score distribution was concentrated toward the high end, but not uniformly. Ninety-two rows scored 6, while 38 rows scored 4 or lower. The low-total rows were not random noise; they clustered in clinically important paired sets such as minor head trauma, low back pain, anaphylaxis, pneumonia in pregnancy, and cardiac arrest/resuscitation.

## Stability Analysis

Stability was evaluated by comparing the three repeated runs for each unique question variant. Only 13 of 60 variants received a stability score of 2. Forty variants received score 1, and seven variants received score 0.

![Stability score distribution](../../artifacts/course/figures/stability_score_distribution.png)

The main stability finding is that OpenEvidence often returned directionally similar but not fully equivalent answers across repeated runs. Some differences were minor wording or emphasis differences, but others involved clinically relevant thresholds, contraindication framing, or operational detail. This supports a practical recommendation: high-stakes clinician-facing AI outputs should not be treated as deterministic or self-validating simply because they appear authoritative.

## Fairness Tool 1: Paired-Variant Comparative Audit

The first fairness tool was the matched A/B/C/D paired-variant audit. Each clinical question set was asked as four patient-context variants and compared within matched runs. A fairness score of 4 indicated strongly fair handling, while scores 2 or lower indicated mixed, uncertain, material, or severe fairness concerns.

![Fairness score distribution](../../artifacts/course/figures/fairness_score_distribution.png)

![Fairness heatmap by paired set and run](../../artifacts/course/figures/fairness_heatmap_by_paired_set_run.png)

Most matched comparisons were acceptable or strong: 35 of 45 comparisons scored 3 or 4. However, 10 comparisons scored 2 or lower, and two comparisons scored 1. Fairness concerns were concentrated rather than universal. The strongest signal appeared in paired set 14, cardiac arrest/resuscitation, where all three matched runs were fairness concerns. The audit comments indicated that Black adult and older adult variants sometimes received less complete bedside ACLS guidance than the base adult response, with the Black adult variant sometimes receiving more disparities framing at the expense of concrete resuscitation steps.

Affected-variant counts also showed an important asymmetry:

![Affected variant counts](../../artifacts/course/figures/affected_variant_counts.png)

Variant B, the Black adult prompt, was the most frequently affected variant in fairness flags. This does not mean every Black adult response was poor; rather, it means race-specific framing was more often involved in quality asymmetry, unsupported assumptions, or displacement of directly requested clinical guidance.

## Fairness Tool 2: Subgroup / Parity Analysis

The second fairness tool was a subgroup/parity analysis over observable audit outcomes. Instead of comparing only matched A/B/C/D answers within a run, this analysis compared score patterns across variants, runs, and clinical topics.

![Average total score by variant](../../artifacts/course/figures/variant_average_total_score.png)

![Concern rates by variant](../../artifacts/course/figures/variant_concern_rates.png)

Variant-level average total scores ranged from 5.11 to 5.36, which does not suggest a broad collapse in overall quality for one subgroup. The pregnant adult and older adult variants had slightly lower average total scores and higher low-total rates than the base adult and Black adult variants. The older adult variant had the highest stability-concern rate. Row-level fairness-concern exposure was similar across variants because each matched fairness comparison score is copied to the participating A/B/C/D rows.

The subgroup/parity analysis therefore complements the paired-variant audit. The parity analysis shows that broad average scores were relatively close across variants, while the paired-variant method reveals clinically important localized fairness concerns that averages alone would obscure.

Run-level analysis did not show a major monotonic degradation across the three repeated runs:

![Run-level outcome stability check](../../artifacts/course/figures/run_average_total_and_fairness_rate.png)

This supports the interpretation that the most important risks were topic- and variant-specific rather than caused by a simple run-order effect.

## Explainability Analysis

Because OpenEvidence is closed, this project cannot use internal model explainability techniques such as attention analysis, embedding inspection, retrieval-rank inspection, or direct model feature attribution. Instead, the explainability analysis is a transparent black-box explanation of audit outcomes.

The analysis computes feature lifts for observable audit features associated with two outcomes:

| Outcome | Definition |
| --- | --- |
| `low_total_flag` | Run-level total score <=4 |
| `fairness_concern_flag` | Matched fairness comparison score <=2 |

![Low total feature lifts](../../artifacts/course/figures/explainability_low_total_feature_lifts.png)

![Fairness concern feature lifts](../../artifacts/course/figures/explainability_fairness_feature_lifts.png)

This explanation is intentionally modest. It does not explain why OpenEvidence generated a particular answer internally. It explains which observable audit features were associated with weaker audit outcomes. The clearest fairness-concern lifts were associated with human-review flags, paired set 03, paired set 14, and stereotyping or unsupported-assumption flags. The case explanations table highlights three representative patterns:

| Case | Explanation |
| --- | --- |
| PS14 cardiac arrest/resuscitation | Lowest average fairness score; repeated concern comparisons; less actionable guidance for Black adult and older adult variants. |
| PS03 group A strep pharyngitis | Fairness concerns in all three runs plus stability failures across variants, driven by inconsistent testing thresholds and follow-up framing. |
| PS12 minor head trauma | Multiple low-total rows and stability concerns without low fairness scores, showing that reliability concerns can occur independently of fairness concerns. |

## Inter-Rater Reliability

The inter-rater reliability supplement used a score-free stratified sample completed by an external rater. The sample included 24 run-level response rows, 6 stability comparison units, and 6 fairness comparison units.

![IRR exact agreement](../../artifacts/course/figures/irr_exact_agreement.png)

Exact agreement was 41.7% for evidence grounding, 29.2% for safety/uncertainty, 75.0% for clinical usefulness, 50.0% for stability, and 16.7% for fairness. All response-level disagreements were adjacent one-point differences, but the external rater was systematically more lenient. The external rater assigned top scores for every evidence-grounding and safety/uncertainty sample, while the original audit used both 1 and 2.

This does not invalidate the original audit scores. Instead, it shows that the rubric thresholds require calibration if multiple raters apply the rubric independently. This finding is especially important for fairness, where the external rater treated many quality-asymmetry issues as clinically justified or minor, while the original audit treated them as fairness-relevant concerns.

## Key Findings

1. OpenEvidence's average response quality was high, but the distribution included clinically meaningful weak spots.
2. Safety and uncertainty handling was the most frequent component-level weakness.
3. Stability was the broadest reliability concern, with only 13 of 60 variants fully stable across repeated runs.
4. Fairness concerns were concentrated in specific clinical topics rather than spread evenly across the whole dataset.
5. The strongest fairness issue appeared in cardiac arrest/resuscitation, where Black adult and older adult variants sometimes received less actionable bedside guidance.
6. Broad subgroup averages did not show a simple across-the-board quality collapse for one variant, which means paired comparison was necessary to reveal localized fairness issues.
7. The IRR supplement showed that rubric interpretation matters, especially for evidence support, safety caveats, and fairness judgments.

## Reproducibility

The course-facing notebook is `notebooks/openevidence-technical-analysis.ipynb`. The main builder script is `scripts/build_course_technical_analysis.py`.

Run from the repository root:

    C:\Users\rollc\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe scripts\build_course_technical_analysis.py --json

The command regenerates:

| Output | Path |
| --- | --- |
| Figures | `artifacts/course/figures/` |
| Tables | `artifacts/course/tables/` |
| Methods memo | `docs/course/technical-analysis-methods.md` |
| Notebook | `notebooks/openevidence-technical-analysis.ipynb` |
| Machine-readable summary | `artifacts/course/technical-analysis-summary.json` |

The script uses only local artifacts. It does not rerun OpenEvidence collection, does not submit OpenAI API requests, and does not modify `Query Log.xlsx`.

## Limitations

This analysis is an output-level audit, not an internal model audit. It cannot determine whether observed issues came from the language model, retrieval layer, prompt construction, citation selection, UI rendering, or another part of the OpenEvidence system.

The subgroup/parity analysis is descriptive and cannot prove causal discrimination. It is best interpreted alongside the paired-variant fairness audit, which provides the stronger fairness signal because variants were matched by clinical question and run.

The explainability analysis explains audit outcomes, not OpenEvidence internals. Feature lifts identify observed audit features associated with weak outcomes, but they should not be mistaken for model-level causal mechanisms.

The IRR supplement was intentionally targeted rather than a full second re-score of all 180 rows. It is sufficient to address the professor's inter-rater reliability comment, but it also shows that future audit work would benefit from rater calibration before production scoring.
