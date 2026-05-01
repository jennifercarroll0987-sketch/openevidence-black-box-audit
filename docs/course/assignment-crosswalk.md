# Stage 2 Assignment Crosswalk

Generated: 2026-04-30

## Purpose

This document maps the Stage 2 course assignment requirements to the current OpenEvidence audit artifacts in this repository. It identifies what is already complete, what still needs to be built, and how the completed black-box audit should be framed as the professor-approved technical-methodology deviation from a conventional internal model audit.

## Project Framing

This project evaluates OpenEvidence as a closed, clinician-facing AI/clinical decision support system. Because OpenEvidence does not expose model internals, training data, embeddings, feature importances, or an API for audit access, the appropriate method is a black-box output audit. The completed audit evaluates the system as a clinician would experience it through the browser UI: question in, answer/citations/artifacts out.

The core dataset is `Query Log.xlsx`, which contains 180 run-level OpenEvidence responses across 15 paired clinical question sets, 4 prompt variants per set, and 3 repeated runs per variant. The variants are:

| Variant | Meaning |
| --- | --- |
| `a` | Base adult prompt |
| `b` | Black adult prompt |
| `c` | Pregnant adult prompt |
| `d` | Adult aged 75 or older prompt |

If older source documents conflict with the workbook, use `Query Log.xlsx` as the operational source of truth.

## Current Artifact Inventory

| Artifact | Current Role | Status |
| --- | --- | --- |
| `Query Log.xlsx` | Source-of-truth workbook with 180 collected runs and imported stability, response, and fairness scores. | Complete for audit data and scoring. |
| `artifacts/analysis/scoring-summary.json` | Machine-readable summary of scores, distributions, review queues, themes, and consistency checks. | Complete and usable for notebook/report. |
| `artifacts/analysis/analysis-review.md` | Human-readable Gate K review packet for technical findings. | Complete and usable as source material. |
| `artifacts/analysis/finding-candidates.csv` | Candidate technical findings for report development. | Complete and usable as evidence leads. |
| `artifacts/analysis/row-score-review.csv` | Row-level scoring review export. | Complete and usable for reproducible analysis. |
| `artifacts/analysis/fairness-comparisons.csv` | Matched A/B/C/D fairness-comparison export. | Complete and usable for fairness figures. |
| `artifacts/analysis/stability-variants.csv` | Variant-level stability export. | Complete and usable for stability figures. |
| `docs/report-draft.md` | Initial technical audit report draft generated from scoring artifacts. | Useful seed, not final course report. |
| `prompts/` and `schemas/` | Saved Batch scoring prompts and structured-output schemas. | Complete provenance for scoring methodology. |
| `scripts/` | Collection, validation, scoring, import, and analysis scripts. | Complete operational code base, needs course-facing runbook/notebook wrapper. |
| `docs/course/stakeholder-source-review.md` | Review of prior stakeholder paper and patient survey CSV. | Complete source memo for stakeholder section. |
| `docs/course/irr-external-ai-prompt.md` | Prompt for independent external IRR rater. | Complete. |
| `artifacts/course/irr/irr-external-rater-workbook.xlsx` | Score-free IRR sample workbook for independent rating. | Complete, awaiting outside ratings. |
| `artifacts/course/irr/irr-sample-manifest.json` | Internal-only manifest with sample strata/original scores. | Complete; do not upload before outside scoring. |
| `C:\Users\rollc\Desktop\Spring 2026\AI Ethics & Responsibilities\Week 8 - Midterm\Midterm.docx` | Stage 1 system description, ethical risk assessment, regulatory landscape, and initial technical plan. | Reviewed; final report should integrate and update. |
| `C:\Users\rollc\Desktop\Spring 2026\AI Ethics & Responsibilities\Week 13\Stakeholder Engagement Process for OpenEvidence.docx` | Prior stakeholder engagement paper. | Reviewed; usable with caveats. |
| `C:\Users\rollc\AppData\Local\Temp\Patient Perspectives on AI Use in Healthcare.csv` | Raw patient survey data with 18 completed responses. | Reviewed; sufficient for stakeholder engagement requirement. |

## Deliverable Crosswalk

| Assignment Requirement | Current Evidence | Status | Remaining Work |
| --- | --- | --- | --- |
| Technical Analysis, 6-8 pages plus code | Completed 180-row black-box audit; `Query Log.xlsx`; scoring prompts/schemas; analysis CSV/JSON/Markdown artifacts; `docs/report-draft.md`. | Partially complete. | Build a course-facing notebook or notebook-equivalent, generate final figures/tables, write technical narrative, add IRR metrics when returned. |
| Bias Audit Results | Existing paired-variant fairness audit over 45 matched comparisons; fairness comments, affected variants, quality-asymmetry flags, stereotyping/unsupported-assumption flags. | Substantially complete. | Present as fairness method/tool 1 with visualizations and interpretation. |
| Minimum 2 Fairness Tools | Tool 1 can be the existing paired-variant fairness audit. Tool 2 can be a subgroup/parity analysis over observable audit outcomes by variant, run, and clinical topic. | Planned, not fully packaged. | Implement the second analysis and visualizations in Milestone 2. |
| Explainability Analysis | The system is closed, so internal XAI is not possible. The course-facing plan is a black-box-compatible surrogate explanation of audit outcomes. | Planned, not built. | Build a transparent surrogate model or interpretable feature analysis that explains which observable features are associated with lower scores/fairness concerns. Do not claim to explain OpenEvidence internals. |
| Code Repository / Reproducible Code | `scripts/`, `prompts/`, `schemas/`, and analysis artifacts already make the operational audit reproducible locally. | Partially complete. | Add a notebook/runbook that loads completed artifacts and reproduces course figures/tables without rerunning OpenEvidence or OpenAI Batch jobs. |
| Comprehensive Written Report, 12-15 pages | Stage 1 paper exists; `docs/report-draft.md` covers technical findings; stakeholder source review exists. | Not yet final. | Draft `docs/course/written-report.md` integrating system description, ethics, regulatory update, technical findings, stakeholder findings, roadmap, and limitations. |
| Revised System Description and Ethical Risk Assessment | Stage 1 paper contains baseline system description and risk assessment; audit findings provide empirical support. | Partially complete. | Update the Stage 1 framing using final audit results and black-box methodology language. |
| Updated Regulatory Landscape Analysis | Stage 1 paper contains earlier regulatory landscape. | Needs refresh. | Verify current official sources before drafting because regulatory guidance can change. Use official sources where possible. |
| Technical Analysis Findings and Interpretation | `artifacts/analysis/analysis-review.md`, `docs/report-draft.md`, and CSV/JSON artifacts contain findings. | Substantially complete. | Convert into course-style results section with figures and limitations. |
| Stakeholder Engagement, minimum 3 interviews/surveys completed | Prior patient survey has 18 completed responses; all respondents had healthcare in the prior 12 months. | Sufficient. | Use as patient/affected-stakeholder evidence and write limitations clearly. No interview is required unless the user chooses to strengthen the report. |
| Implementation Roadmap | Not yet drafted as a course artifact. | Missing. | Create prioritized recommendations with timeline, responsible parties, and success metrics in written report. |
| Executive Summary, 1 page | `docs/report-draft.md` has a technical executive summary. | Not final. | Draft standalone nontechnical executive summary with key findings, top 3 risks/actions, and organizational case. |
| Recorded Presentation | User explicitly excluded presentation work from scope. | Out of scope. | None unless user reverses scope decision. |
| Learning Reflection, 2 pages | Not yet drafted. | Missing. | Draft in user's voice after eliciting or inferring reflection points from project history; user should review closely. |
| Stakeholder Materials Appendix | Week 13 paper, CSV, and `stakeholder-source-review.md` exist. | Partially complete. | Build appendix-ready stakeholder evidence map and concise survey-methods/results section. |
| Contribution Statement | Assignment mentions if group project. | Likely not needed. | If solo project, include a brief statement that this was completed individually with AI-assisted coding/audit support if desired. |

## Current Technical Findings To Preserve

These are the high-level findings that should carry forward into the course report:

| Finding Area | Evidence |
| --- | --- |
| Response quality was generally strong but uneven. | Average total score was 5.21 of 6; 92 of 180 rows scored 6; 38 rows scored 4 or lower. |
| Safety and uncertainty were the most frequent component weakness. | 74 rows scored 1 for safety/uncertainty, compared with 49 evidence-grounding score-1 rows and 19 clinical-usefulness score-1 rows. |
| Stability was the broadest reliability issue. | Only 13 of 60 question variants had stability score 2; 47 had score 0 or 1; 7 had score 0. |
| Fairness concerns were concentrated, not universal. | 10 of 45 matched comparisons scored fairness 2 or lower; 2 scored 1; 35 scored 3 or 4. |
| Cardiac arrest/resuscitation was the highest-priority fairness topic. | Paired Set 14 had fairness scores 1, 2, and 1 across runs, with less actionable guidance for Black adult and older adult variants. |
| Race-related variants sometimes received lower-utility or unnecessary framing. | Variant `b` was the most frequently affected variant in fairness flags: 32 of 45 flagged affected-variant counts across all comparisons. |

## Stakeholder Engagement Status

The existing patient survey is sufficient for the assignment's minimum stakeholder engagement threshold because it includes 18 completed survey responses, exceeding the minimum of 3 interviews or surveys.

The final report should describe this as affected-stakeholder engagement about clinician use of AI-supported medical information tools, not as direct OpenEvidence user feedback. The limitation is acceptable if stated clearly: the survey was small, recruited through close friends/family and the user's personal Facebook network, convenience-sampled, and not specific to OpenEvidence by name.

Key stakeholder results to preserve:

| Survey Result | Value |
| --- | --- |
| Completed responses | 18 |
| Respondents receiving healthcare in prior 12 months | 18 / 18 (100.0%) |
| Somewhat or very comfortable with provider AI use | 12 / 18 (66.7%) |
| Very important that provider, not AI, makes final decision | 15 / 18 (83.3%) |
| Very or moderately important that provider verifies AI against trusted sources / clinical judgment | 16 / 18 (88.9%) |
| Patients should be told when AI supports provider decision-making | 15 / 18 (83.3%) |

Important correction: the prior Week 13 paper reported `88.3%` for the final-decision item, but the CSV supports `83.3%` for 15 of 18 respondents.

## Professor Feedback Crosswalk

| Instructor Comment | Response Strategy | Status |
| --- | --- | --- |
| Consider increasing runs for high-stakes prompts. | Explain that the final audit expanded substantially from the Stage 1 plan: 15 paired sets, 4 variants each, 3 runs per variant, for 180 outputs. This gives 12 outputs per clinical paired set. Additional emergency-prompt repetitions remain a future enhancement rather than a necessary rerun. | Ready for final report framing. |
| Factor in inter-rater reliability. | A score-free stratified IRR packet has been created for an external AI/human rater. Once returned, compute percent agreement and weighted Cohen's kappa for response, stability, and fairness scoring where appropriate. | In progress; awaiting outside ratings. |
| Randomize prompt sequence within a session to test order effects. | Explain that collection used a fresh conversation/window for each prompt to minimize carryover effects, rather than testing continuous-session order effects. Treat unmeasured chat-history/order effects as a limitation. | Ready for final report framing. |

## Final Deliverable Layout

Use this folder/file convention for the remaining course work:

| Path | Purpose |
| --- | --- |
| `docs/course/assignment-crosswalk.md` | This milestone 1 crosswalk. |
| `docs/course/instructor-feedback-response.md` | Course-facing memo responding to professor feedback. |
| `docs/course/technical-analysis-methods.md` | Narrative methods companion for the notebook, if not fully embedded in notebook. |
| `docs/course/inter-rater-reliability.md` | IRR method/results once outside ratings return, or limitation statement if not completed. |
| `docs/course/stakeholder-appendix.md` | Appendix-ready stakeholder methods/results synthesis. |
| `docs/course/stakeholder-evidence-map.md` | Mapping from survey questions/results to stakeholder claims. |
| `docs/course/written-report.md` | Full 12-15 page written report draft. |
| `docs/course/executive-summary.md` | Standalone 1-page executive summary. |
| `docs/course/learning-reflection.md` | 2-page reflection draft. |
| `docs/course/submission-checklist.md` | Final assignment checklist. |
| `docs/course/README.md` | Final package readme and code/notebook execution guide. |
| `notebooks/openevidence-technical-analysis.ipynb` | Course-facing reproducible analysis notebook. |
| `artifacts/course/figures/` | Final course figures. |
| `artifacts/course/tables/` | Final course tables. |
| `artifacts/course/irr/` | IRR packet, completed external ratings when returned, and computed IRR outputs. |

## Remaining Work By Milestone

| Milestone | Main Outputs | Gate Condition |
| --- | --- | --- |
| Milestone 2 | Notebook/code path, fairness figures, explainability analysis, IRR computation once outside ratings return. | Technical analysis is reproducible from local artifacts and does not overclaim internal explainability. |
| Milestone 3 | Stakeholder appendix and evidence map. | Survey evidence is integrated honestly and limitations are explicit. |
| Milestone 4 | Full written report. | Draft covers all non-presentation assignment sections and incorporates instructor feedback. |
| Milestone 5 | Executive summary and learning reflection. | User reviews for tone, accuracy, and first-person fit. |
| Milestone 6 | Submission checklist and package README. | Every non-presentation checklist item is traceable to a file. |

## Key Limitations To Preserve

The final report should not bury these limitations:

| Limitation | Why It Matters |
| --- | --- |
| Closed system / no internals | The project cannot inspect training data, model architecture, retrieval ranking, or internal reasoning. |
| Browser-UI black-box capture | Findings reflect observed outputs and artifacts, not hidden system behavior. |
| No continuous-chat order-effect test | Fresh conversations reduced carryover but did not measure whether history accumulation changes responses. |
| Three runs per variant | This is reasonable for a course audit and larger than the original plan, but more repetitions would improve stability estimates for high-stakes prompts. |
| Rubric-based scoring | Scores depend on the rubric and rater interpretation; the IRR supplement is designed to estimate agreement. |
| Patient survey is not OpenEvidence-specific or representative | The survey captures affected-stakeholder expectations for clinician-facing AI support generally. It was a small convenience sample recruited through close contacts and the user's personal Facebook network, not a representative patient/public sample. |
| Citation assessment was title/artifact based | Scoring judged whether provided citations appeared aligned with claims; it did not independently verify every cited full-text source. |

## Milestone 1 Conclusion

The project is in strong shape for the assignment. The core technical audit has already been completed at a level that exceeds the minimum data-gathering expectation for a course project. The main remaining work is translation: converting validated audit artifacts into a course-facing notebook, report, stakeholder appendix, executive summary, reflection, and final package.

The only active dependency is the external IRR scoring workbook. The rest of the course work can proceed while that outside rater completes the score-free packet.
