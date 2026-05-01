# Stakeholder Evidence Map

Generated: 2026-04-30

## Purpose

This evidence map connects the completed patient stakeholder survey to claims that can be used in the Stage 2 written report and implementation roadmap. It also records the caveats that must travel with each claim so the final report stays accurate.

## Evidence Map

| Stakeholder claim | Supporting evidence | Report use | Caveat |
| --- | --- | --- | --- |
| Patients can be receptive to clinician use of AI support tools when the provider remains in control. | 12 of 18 respondents were somewhat or very comfortable with provider AI use; 11 of 18 said provider AI tools mostly help patients. | Use to avoid overstating patient opposition to AI; frame recommendations around bounded use rather than avoidance. | Small convenience sample; hypothetical scenario; not OpenEvidence-specific. |
| Human oversight is the central patient expectation. | 15 of 18 said it was very important that the provider, not AI, make the final decision; the top concern was loss of human judgement. | Support recommendations for clinician accountability, non-automation, and verification before clinical application. | Respondents were close-contact/social-network convenience sample. |
| Verification and evidence quality are major trust conditions. | 16 of 18 selected provider review/verification as a trust factor; 15 of 18 selected current medical research/guidelines; 16 of 18 rated verification as moderately or very important. | Link stakeholder expectations to evidence-grounding and safety/uncertainty audit dimensions. | Survey did not test whether respondents could evaluate citation quality themselves. |
| Transparency and disclosure matter to patients. | 15 of 18 said patients should be told when AI tools support provider decision-making; open-ended responses asked providers to explain or disclose AI use. | Support patient communication policies and disclosure norms in the implementation roadmap. | The survey did not define every possible low-risk or background AI use case, so disclosure recommendations should be proportional. |
| Familiarity with healthcare AI may influence comfort. | Familiarity and comfort were positively associated in the pilot sample using Spearman rank correlation, rho = 0.631. | Support patient-facing education, plain-language AI disclosure, and clinician explanation of how the tool is used and verified. | Correlational, small convenience-sample finding; do not infer causation or population effect size. |
| Privacy and organizational governance are trust conditions, even if less frequent than verification. | 13 of 18 selected personal data protection; 10 of 18 selected healthcare organization rules for safe AI use. | Support privacy safeguards, institutional rules, monitoring, and responsible-use policy. | The survey did not ask detailed questions about data flows, vendor access, HIPAA, or security controls. |
| Patient concerns are relational as well as technical. | Open-ended responses emphasized listening, shared decisions, provider presence, disclosure, and avoiding tunnel vision. | Balance the technical audit with ethics-of-care and clinician-patient relationship considerations. | Short open-ended comments allow only descriptive theme coding, not deep qualitative analysis. |
| The stakeholder evidence should be treated as pilot engagement, not representative research. | Recruitment was through close friends/family and the user's personal Facebook page with about 1,000 followers; survey was open about three hours; n=18. | Use in limitations section and methods transparency. | This limitation should be explicit anywhere the survey findings are summarized. |

## Connection To Technical Audit Dimensions

| Survey expectation | Related audit dimension | Why it matters |
| --- | --- | --- |
| Provider verifies AI-supported information | Evidence grounding; citation capture; safety/uncertainty | Verification requires responses that make evidence support visible and do not overstate certainty. |
| Provider remains responsible for final decision | Clinical usefulness; critical issue flags | AI outputs should support clinician judgment, not substitute for it. |
| Patient wants disclosure/explanation | Transparency; reporting; implementation roadmap | Organizations need communication norms for when and how clinicians disclose AI support. |
| Familiarity is associated with comfort | AI literacy; patient communication; implementation roadmap | Plain-language explanation may reduce uncertainty and make oversight expectations clearer. |
| Personal data protection | Governance and regulatory analysis | Even though the audit did not inspect OpenEvidence's data flows, patient trust depends on privacy safeguards. |
| Avoid bias or unfair treatment | Fairness method 1 and method 2 | Matched-prompt fairness analysis directly tests whether patient-context changes produce concerning response differences. |
| Preserve personal interaction | Ethical risk assessment; implementation roadmap | Safe deployment should avoid workflow designs that reduce listening, shared decision-making, or clinician engagement. |

## Recommended Final-Report Claims

The final report can safely make these claims:

- In this pilot stakeholder survey, patient acceptance of clinician-facing AI was conditional rather than absolute.
- Respondents prioritized clinician oversight, verification, disclosure, privacy, and organizational rules.
- Familiarity with healthcare AI was associated with comfort in this pilot sample, supporting education and transparency as implementation priorities.
- The survey findings support governing OpenEvidence as a clinician support tool rather than an autonomous decision-maker.
- Stakeholder priorities align with the audit's technical dimensions: evidence grounding, safety/uncertainty, clinical usefulness, stability, and fairness.

The final report should avoid these claims:

- The survey represents all patients or the general public.
- Patients have direct experience with OpenEvidence.
- Clinicians endorse or reject OpenEvidence based on this survey.
- The survey proves that disclosure is legally required in all situations.

## Implementation Roadmap Inputs

| Recommendation area | Stakeholder rationale | Possible success metric |
| --- | --- | --- |
| Clinician verification workflow | Verification was the most frequent trust factor. | Percentage of AI-supported recommendations documented as reviewed against trusted sources or clinical judgment. |
| Disclosure and communication guidance | 83.3% supported telling patients when AI supports decision-making. | Patient-facing communication policy adopted; clinician training completion rate. |
| Patient education and AI literacy | Familiarity was positively associated with comfort, suggesting that explanation may affect acceptance. | Patient-facing explanation materials created; patient understanding/comfort measured in follow-up surveys. |
| Clinician accountability policy | 83.3% said provider final decision-making was very important. | Policy states AI is advisory and clinician remains responsible; audit logs or attestations for high-risk use. |
| Privacy and data governance | 72.2% selected personal data protection as a trust factor. | Privacy review completed; vendor/data-use documentation available; incidents monitored. |
| Fairness and quality monitoring | Respondents identified bias, misleading information, and loss of judgment as concerns. | Periodic black-box audit repeated; fairness concern rate and critical issue rate tracked over time. |
