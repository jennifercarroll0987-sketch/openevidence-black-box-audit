# Instructor Feedback Response Memo

Generated: 2026-04-30

## Purpose

This memo records how the final Stage 2 submission should respond to the three Technical Analysis Plan comments received after Stage 1. It is intended as source text for the final written report's methods, limitations, and technical-analysis sections.

## Summary Response

The completed audit responds to the instructor feedback by expanding the prompt set, preserving repeated-run stability testing, creating an inter-rater reliability supplement, and documenting prompt-order effects as a limitation. The project remains a black-box audit because OpenEvidence is a closed clinician-facing system with no audit API or accessible model internals.

## Comment 1: Increase Runs For High-Stakes Prompts

Instructor comment:

> Three runs per prompt is reasonable, but consider increase the number of runs for high-stake prompts (such as emergency, life-or-death scenarios) for enhanced stability assessment.

Course-facing response:

The final audit retained three runs per prompt variant but expanded the overall design substantially beyond the initial Stage 1 plan. The completed dataset includes 15 paired clinical question sets, 4 variants per set, and 3 runs per variant, producing 180 total OpenEvidence outputs. This means each clinical question set generated 12 observed outputs: base adult, Black adult, pregnant adult, and older adult variants, each repeated three times.

This design provides repeated-run evidence while also testing whether clinically relevant patient-context variants changed the output quality, safety framing, evidence grounding, and fairness profile. For a course-scale black-box audit, this is a defensible stability design.

Limitation language to preserve:

Although three runs per variant were reasonable and produced clear stability signals, the audit did not add extra repetitions for emergency or life-or-death prompts beyond the three-run design. Future work could oversample high-stakes topics such as cardiac arrest, sepsis, anaphylaxis, and emergency chest pain to estimate stability with greater precision and to identify rare but clinically important output failures.

Recommended final-report placement:

- Methods section: describe the 15 x 4 x 3 design.
- Limitations section: acknowledge that high-stakes prompts could be oversampled in future work.
- Findings section: emphasize that the existing design still detected high-priority instability and fairness concerns in high-stakes topics, especially cardiac arrest/resuscitation.

## Comment 2: Factor In Inter-Rater Reliability

Instructor comment:

> Factor in inter-rater reliability when conducting the audit/assessment based on your rubric.

Course-facing response:

The original audit used a structured rubric and structured-output scoring workflow for stability, response quality, and fairness. To address inter-rater reliability, a score-free stratified sample packet has been created for an independent second rater. The packet includes:

| Item | Value |
| --- | --- |
| External-rater prompt | `docs/course/irr-external-ai-prompt.md` |
| Score-free workbook | `artifacts/course/irr/irr-external-rater-workbook.xlsx` |
| Internal manifest | `artifacts/course/irr/irr-sample-manifest.json` |
| Response-rating sample | 24 run-level responses |
| Stability-rating sample | 6 three-run comparison units |
| Fairness-rating sample | 6 paired A/B/C/D comparison units |

The external rater should fill only the blank rater columns in the score-free workbook. Original scores, comments, total scores, and issue flags are not included in the external workbook, which reduces anchoring risk.

Planned agreement metrics:

| Metric | Use |
| --- | --- |
| Percent agreement | Simple agreement summary for each scored dimension. |
| Weighted Cohen's kappa | Ordinal agreement for 0-2 response/stability scores and 0-4 fairness scores. |
| Confusion matrices | Diagnostic view of where ratings diverge. |
| Comment review | Qualitative review of major disagreements to determine whether they reflect ambiguity, rubric interpretation, or source-data limitations. |

If the external ratings return in time, the final technical analysis should report the agreement results and discuss any scoring dimensions with lower reliability. If they do not return in time, the report should state that an IRR packet was prepared but second ratings were not completed before submission, and treat lack of completed IRR as a limitation.

Recommended final-report placement:

- Methods section: explain the primary scoring workflow and supplemental IRR design.
- Technical analysis results: report kappa and percent agreement if available.
- Limitations section: discuss rubric subjectivity and any unresolved IRR limitations.

## Comment 3: Randomize Prompt Sequence / Test Prompt-Order Effects

Instructor comment:

> Randomize the sequence in which prompts are entered for a specific session context to test the prompt order effects.

Course-facing response:

The completed audit did not intentionally test prompt-order effects within a single continuous OpenEvidence chat session. Instead, collection used a fresh OpenEvidence conversation/window for each run so that prior prompt history would not influence later outputs. This design choice was appropriate for isolating each prompt and making run-level outputs more directly comparable.

This means the audit tested independent response behavior, not accumulated-conversation behavior. That distinction should be stated plainly in the final report.

Limitation language to preserve:

Because each run was collected in a fresh conversation/window, the audit minimized session carryover but did not measure whether OpenEvidence behaves differently when multiple prompts are asked in a single evolving chat. Future work could randomize prompt order within longer sessions to evaluate whether answer quality, stability, citation choice, or fairness changes as chat history accumulates.

Recommended final-report placement:

- Methods section: state that fresh conversations/windows were used for independent runs.
- Limitations section: identify unmeasured prompt-order/chat-history effects.
- Future work: recommend a randomized continuous-session design.

## Black-Box Methodology Justification

OpenEvidence is not an open model or locally inspectable system. It does not provide access to model weights, retrieval internals, training data, prompt-routing logic, or an audit API. The ethically and technically appropriate method for this assignment is therefore a black-box audit based on observed outputs.

The completed audit still addresses the assignment's learning goals:

| Learning Goal | Black-Box Implementation |
| --- | --- |
| Bias/fairness audit | Matched A/B/C/D clinical prompt variants compare response quality across patient-context changes. |
| Reliability/stability | Three independent runs per variant reveal variation across repeated outputs. |
| Safety analysis | Response rubric scores safety/uncertainty, contraindications, caveats, monitoring, and escalation framing. |
| Evidence accountability | Evidence-grounding rubric evaluates whether citations appear aligned with major clinical claims. |
| Explainability | Course-facing explainability will explain observable audit outcomes, not hidden OpenEvidence internals. |
| Stakeholder engagement | Patient survey evidence captures affected-stakeholder expectations for clinician-facing AI support. |

## Recommended Text For Final Report

The following paragraph can be adapted directly into the methods section:

This project used a black-box audit design because OpenEvidence is a closed clinician-facing system without public access to model internals, training data, retrieval ranking, or an audit API. The audit therefore evaluated the system at the level available to clinicians: submitted clinical prompts, observed responses, citations, and response artifacts. The final design included 15 paired clinical question sets, four patient-context variants per set, and three independent runs per variant, producing 180 run-level outputs. Outputs were scored for stability, evidence grounding, safety/uncertainty, clinical usefulness, and fairness-relevant variation across matched variants.

The following paragraph can be adapted directly into the limitations section:

Several limitations should temper interpretation. Three runs per variant produced useful stability signals, but additional repetitions of emergency and other high-stakes prompts would improve precision. Each query was collected in a fresh conversation/window, which reduced carryover from prior chat history but did not test prompt-order effects in continuous sessions. Scoring relied on a rubric applied to captured outputs, citation titles, and response artifacts rather than independent full-text clinical review of every citation. A supplemental inter-rater reliability process was created using a score-free stratified sample; final agreement metrics should be reported if second ratings are completed before submission.

## Current Status

| Feedback Item | Status | Next Action |
| --- | --- | --- |
| High-stakes repetitions | Addressed as design rationale plus limitation/future work. | Carry language into report. |
| Inter-rater reliability | External rater packet created and started by user in another tool. | Wait for completed workbook, then compute agreement metrics. |
| Prompt-order effects | Addressed as fresh-window design plus limitation. | Carry language into report. |

## Bottom Line

The instructor feedback does not require rerunning the audit. The final submission should show that the audit design was expanded, that the highest-risk methodological gap is being addressed through an IRR supplement, and that prompt-order effects are honestly documented as a limitation of the independent-run design.
