# Submission Checklist

This checklist maps the course assignment requirements to the current OpenEvidence course package. It excludes the recorded presentation because the user instructed Codex to ignore presentation work for this phase.

| Assignment item | Current status | Package file(s) | Notes |
| --- | --- | --- | --- |
| Technical Analysis, 6-8 pages plus code | Ready for user review | `docs/course/technical-analysis-report.md`; `docs/course/technical-analysis-methods.md`; `notebooks/openevidence-technical-analysis.ipynb`; `artifacts/course/figures/`; `artifacts/course/tables/` | Includes two black-box-compatible fairness methods, visualizations, explainability analysis, and IRR supplement. |
| Bias Audit Results using minimum 2 fairness tools | Ready for user review | `docs/course/technical-analysis-report.md`; `artifacts/course/tables/fairness_method1_comparisons.csv`; `artifacts/course/tables/variant_parity_summary.csv`; `artifacts/course/tables/run_parity_summary.csv` | Method 1 is paired-variant fairness comparison; Method 2 is subgroup/parity analysis over scored outcomes. |
| Explainability Analysis | Ready for user review | `docs/course/technical-analysis-report.md`; `artifacts/course/tables/explainability_feature_lifts.csv`; `artifacts/course/tables/surrogate_case_explanations.csv` | Explains observable audit outcomes only; does not overclaim internal OpenEvidence model access. |
| Code Repository, Google Colab, or Kaggle notebook | Local notebook ready; public link still user-dependent | `notebooks/openevidence-technical-analysis.ipynb`; `scripts/build_course_technical_analysis.py`; `docs/course/code-link.md` | Add the final public repository or notebook URL before submission if required. |
| Comprehensive Written Report, 12-15 pages total | Draft ready for user review | `docs/course/written-report.md` | Integrates system description, ethical risk assessment, regulatory landscape, technical findings, stakeholder findings, roadmap, limitations, and references. |
| Revised system description and ethical risk assessment | Ready for user review | `docs/course/written-report.md`; `docs/course/assignment-crosswalk.md` | Frames OpenEvidence as a closed clinician-facing medical evidence synthesis system evaluated through black-box methods. |
| Updated regulatory landscape analysis | Ready for user review | `docs/course/written-report.md` | Uses current official FDA, ONC/ASTP, HHS, NIST, European Commission, Colorado, Singapore, and ASEAN sources. |
| Technical analysis findings and interpretation | Ready for user review | `docs/course/written-report.md`; `docs/course/technical-analysis-report.md` | Summarizes stability, evidence grounding, safety/uncertainty, clinical usefulness, fairness, and IRR results. |
| Stakeholder engagement findings, minimum 3 interviews/surveys | Ready for user review | `docs/course/stakeholder-appendix.md`; `docs/course/stakeholder-instrument.md`; `docs/course/stakeholder-evidence-map.md`; `artifacts/course/stakeholders/` | Uses 18 completed patient survey responses; limitations are explicitly stated. |
| Implementation roadmap | Ready for user review | `docs/course/written-report.md` | Includes priorities, responsible parties, timeline, and success metrics. |
| Executive Summary, 1 page | Ready for user review | `docs/course/executive-summary.md` | Standalone leadership-facing summary with key findings, top three risks, and organizational case. |
| Learning Reflection, 2 pages | Draft ready for user review | `docs/course/learning-reflection.md` | Written as a first-person starter draft; user should review for voice and personal accuracy. |
| Stakeholder engagement materials appendix | Ready for user review | `docs/course/stakeholder-instrument.md`; `docs/course/stakeholder-appendix.md`; `docs/course/stakeholder-evidence-map.md` | Includes survey instrument summary, findings, mapping to recommendations, and sampling limitations. |
| Contribution statement | Not needed unless this was a group project | Add manually if required | If the course requires it for solo projects, a one-sentence statement can be added before submission. |

## Final User Actions

1. Review `docs/course/learning-reflection.md` for personal voice and details.
2. Convert Markdown deliverables to PDF or Word if the course requires uploaded documents rather than repository files.
3. Add the final public code/notebook URL to `docs/course/code-link.md` if needed.
4. Decide whether to include appendices as separate files or as sections in the comprehensive written report.
