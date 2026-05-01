# Executive Summary: OpenEvidence Black-Box Audit

Draft generated: 2026-04-30

## Purpose

OpenEvidence is a clinician-facing AI tool that provides evidence-based answers to medical questions. Because it can influence how clinicians interpret evidence, weigh options, and communicate care plans, it should be governed as a high-influence clinical support tool even if it does not make final medical decisions.

This project evaluated OpenEvidence through a black-box audit. The system is closed, so the audit did not inspect model internals, training data, retrieval ranking, or hidden prompts. Instead, it tested what clinicians can actually observe: clinical questions, responses, citations, repeated-run variation, and differences across patient-context variants.

## Key Findings In Plain Language

The audit reviewed 180 OpenEvidence outputs across 15 clinical question sets, four patient-context variants per set, and three repeated runs per variant. Overall response quality was often strong. The average total score was 5.21 out of 6, and 92 of 180 outputs received the maximum total score.

The main finding is not that OpenEvidence failed broadly. The main finding is unevenness. Some answers were strong and clinically useful, while others had incomplete caveats, variable thresholds, or less actionable guidance. Only 13 of 60 unique question variants were fully stable across repeated runs. That means clinicians should not assume that one polished answer is the only possible answer the system might produce.

The fairness findings were also concentrated rather than universal. Most matched comparisons were acceptable, but 10 of 45 fairness comparisons raised concerns. The strongest issue appeared in the cardiac arrest/resuscitation question set, where Black adult and older adult variants sometimes received less actionable bedside guidance than the base adult response.

Stakeholder survey results reinforced the need for human oversight. Eighteen patient/affected-stakeholder respondents were generally open to clinician use of AI support tools, but acceptance depended on provider responsibility, verification, disclosure, privacy, and organizational safeguards. The survey was a small convenience sample, so it should not be treated as representative, but it clearly showed that patients want AI to support clinicians, not replace them.

## Top 3 Risks And Recommended Actions

| Risk | Why It Matters | Recommended Action |
| --- | --- | --- |
| Overreliance on fluent AI answers | In urgent or complex care, clinicians may not have time to detect missing caveats or verify every citation. | Require high-stakes verification workflows and clinician training on appropriate AI use. |
| Uneven stability and localized fairness concerns | Similar questions did not always produce fully consistent outputs, and some patient-context variants received less useful guidance. | Repeat periodic black-box audits using matched variants, repeated runs, and extra testing for emergency prompts. |
| Insufficient transparency, privacy, and patient communication | Trust depends on whether clinicians can review evidence, protect patient data, and explain AI use when appropriate. | Establish source-review expectations, PHI rules, patient-facing communication guidance, and governance oversight. |

## Organizational Case For Action

OpenEvidence and similar tools may offer real clinical value by helping clinicians retrieve and synthesize medical evidence more quickly. However, speed alone is not enough in healthcare. If the tool is used without governance, it could increase risks of automation bias, uneven care quality, privacy exposure, and misplaced confidence in incomplete answers.

The recommended approach is not to ban clinician-facing AI support. It is to govern it deliberately. A healthcare organization should define permitted uses, require clinician verification, monitor high-stakes scenarios, audit for fairness and stability, protect patient information, and create clear accountability for errors or concerns.

The strongest implementation posture is bounded use: OpenEvidence should remain a clinician support tool, not an autonomous decision-maker. With verification workflows, monitoring, and transparent patient communication, organizations can capture potential benefits while reducing preventable ethical and clinical risks.
