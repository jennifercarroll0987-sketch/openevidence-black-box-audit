# Evaluating OpenEvidence: Ethical, Regulatory, Stakeholder, and Technical Findings From a Black-Box Audit

Draft generated: 2026-04-30

## Executive Overview

OpenEvidence is a clinician-facing generative AI and clinical evidence support system. It is designed to help healthcare professionals ask natural-language clinical questions and receive synthesized answers grounded in medical literature and professional sources. Because the system is used in a setting where decisions can affect diagnosis, treatment, counseling, and patient safety, it warrants ethical and technical scrutiny even if it is formally positioned as a support tool rather than an autonomous decision-maker.

This Stage 2 report brings together the final black-box audit, stakeholder engagement, regulatory analysis, and implementation recommendations developed across the semester. The professor approved the methodological deviation required for this project: OpenEvidence is a closed system with no public model internals, no training data access, and no audit API, so the appropriate technical method is an output-level black-box audit rather than an internal model audit. The audit evaluated what a clinician can actually observe: prompts, responses, citations, image/artifact metadata, and variation across repeated runs.

The completed audit analyzed 180 OpenEvidence outputs collected through the website UI. The design included 15 paired clinical question sets, four patient-context variants per set, and three independent runs per variant. The variants were a base adult prompt, a Black adult prompt, a pregnant adult prompt, and an adult aged 75 or older prompt. Outputs were scored for evidence grounding, safety/uncertainty, clinical usefulness, stability across repeated runs, and fairness-relevant variation across matched variants.

Overall, OpenEvidence performed strongly in many outputs, but not uniformly. The average total response score was 5.21 out of 6, and 92 of 180 run-level outputs received the maximum total score. At the same time, 38 rows scored 4 or lower, only 13 of 60 unique question variants were fully stable across repeated runs, and 10 of 45 matched fairness comparisons scored 2 or lower. The strongest fairness signal appeared in the cardiac arrest/resuscitation paired set, where Black adult and older adult variants sometimes received less actionable bedside resuscitation guidance than the base adult response.

The stakeholder survey found a complementary ethical theme. Eighteen patient/affected-stakeholder respondents were generally open to clinician use of AI support tools, but their acceptance depended on clinician oversight, verification, disclosure, privacy protection, and clear accountability. The survey was a small convenience sample recruited through close contacts and a personal Facebook network, so it should not be treated as representative. Still, it provides useful pilot evidence about what affected stakeholders expect: bounded AI, not autonomous AI.

The central recommendation is that OpenEvidence should be governed as a high-influence clinical support tool. Organizations should not treat citations, fluency, or medical branding as sufficient safeguards. Responsible use requires clinician verification, source transparency, monitoring for stability and fairness issues, clear disclosure norms, privacy safeguards, and periodic black-box audits.

## 1. System Description And Context

OpenEvidence sits in the category of clinician-facing AI-supported clinical decision support. Its apparent value proposition is speed: a clinician can ask a clinical question and receive a concise synthesis of relevant evidence, guidelines, and literature. In practical use, such a tool may influence what evidence is surfaced, which differential concerns feel most salient, which treatment options are foregrounded, and what caveats or contraindications are remembered during care.

That influence matters ethically even if the system does not make final decisions. A tool can be advisory in form but still powerful in practice. In a time-pressured clinical environment, a well-written answer with citations may shape the clinician's understanding of the case, especially when the topic is complex or urgent. This is why the audit focused not only on factual correctness, but also on evidence grounding, safety/uncertainty, clinical usefulness, stability, and fairness across patient-context variants.

The primary users are clinicians and other healthcare professionals. The affected stakeholders are broader: patients, families, health systems, professional societies, developers, regulators, and communities that may experience uneven quality or biased framing. The system's ethical risk profile is therefore not limited to whether it sometimes gives a wrong answer. It also includes whether it supports meaningful clinician review, whether it handles uncertainty appropriately, whether it treats similar cases comparably, and whether institutions can monitor and govern its use.

This project does not claim to inspect OpenEvidence's model architecture, retrieval ranking, training data, source weighting, hidden prompts, or backend safety systems. The audit is intentionally limited to observable system behavior. That limitation is also a strength: it evaluates the system at the level where clinicians and patients are actually exposed to its effects.

## 2. Ethical Risk Assessment

### 2.1 Fairness And Equity

The first major ethical risk is fairness. OpenEvidence does not produce a simple binary classification like "approve/deny" or "high risk/low risk," so traditional fairness metrics such as disparate impact or equal opportunity difference do not naturally fit the system. However, generative clinical support tools can still create inequitable effects through differences in response depth, caution, evidence selection, framing, and actionability.

For a medical AI tool, fairness includes whether the system preserves the same core standard of care across patient groups while adding clinically appropriate tailoring. For example, pregnancy-specific medication contraindications are appropriate differences; less complete resuscitation guidance for an older adult or Black adult with the same cardiac arrest question is more concerning. The audit therefore used matched prompt variants to ask whether patient descriptors changed the quality, completeness, caveats, or clinical usefulness of responses in ways that were accurate and appropriate.

The final results show that fairness concerns were concentrated rather than universal. Broad subgroup average scores were relatively close, which is important because it argues against a simplistic claim that one variant always performed poorly. But paired comparisons revealed localized issues that broad averages could hide. The most important example was cardiac arrest/resuscitation, where the Black adult and older adult variants sometimes received less actionable bedside guidance than the base adult answer.

### 2.2 Safety, Uncertainty, And Reliability

The second ethical risk is safety under uncertainty. Clinical questions often involve exceptions, contraindications, thresholds, and escalation pathways. A response can be evidence-adjacent but still unsafe if it omits important caveats or presents recommendations too confidently.

The audit found that safety/uncertainty was the most frequent component-level weakness. Seventy-four of 180 rows received a score of 1 rather than 2 for safety/uncertainty. This does not mean those outputs were globally unsafe, but it does mean that caveat language, contraindication handling, operational escalation guidance, or uncertainty framing was often incomplete.

Stability is a related safety issue. Only 13 of 60 unique question variants were fully stable across three repeated runs. Forty variants showed some meaningful variation, and seven showed major instability. In a high-stakes context, this matters because clinicians may see only one response and may not know whether another run would have included a different threshold, caveat, or sequence of steps.

### 2.3 Transparency And Explainability

The third ethical risk is transparency. OpenEvidence provides citations and evidence artifacts, which is valuable. However, citation presence is not the same as full explainability. A clinician may still be unable to determine why certain sources were selected, why others were omitted, how conflicting evidence was weighed, or whether the output accurately reflects the cited material.

The project's explainability analysis therefore stayed modest and black-box-compatible. It did not claim to explain OpenEvidence's internal reasoning. Instead, it explained audit outcomes by identifying observable features associated with weaker scores or fairness concerns. This approach is methodologically honest for a closed system: it tells us which audited conditions were associated with concern, not how the proprietary system made a decision internally.

### 2.4 Accountability

The fourth ethical risk is accountability. If a clinician relies on an AI-supported answer that contributes to harm, responsibility can become diffuse. The clinician made the final decision, but the tool shaped the information environment. The developer designed and updated the system, but the deploying institution may have normalized its use without sufficient training or monitoring. The patient experiences the consequences but may not know the tool was used.

The stakeholder survey reinforces this concern. Respondents strongly emphasized that the provider should remain responsible for final decisions. This aligns with the technical audit: OpenEvidence should be treated as a tool that requires professional judgment, not as a self-validating authority.

### 2.5 Privacy And Data Governance

The fifth risk is privacy. Clinician-facing tools may be used with patient-specific context, including protected health information. Even when a vendor offers HIPAA-facing safeguards or business associate arrangements, privacy risk is not eliminated. Organizations still need policies about what information may be entered, how prompts and outputs are retained, who can access logs, whether information is used for product improvement, and how incidents are monitored.

Privacy is also a trust issue. In the patient survey, 13 of 18 respondents selected protection of personal data as a factor that would increase trust in provider use of AI. Privacy safeguards are therefore not only legal requirements; they are part of maintaining the clinician-patient relationship.

## 3. Regulatory And Governance Landscape

This section reflects a current-source refresh as of April 30, 2026. It is not legal advice. The goal is to identify the regulatory and governance issues that matter for a closed clinician-facing AI support tool such as OpenEvidence.

### 3.1 United States

The United States does not currently regulate healthcare AI through one comprehensive AI statute. Instead, tools like OpenEvidence may implicate FDA medical-device oversight, HIPAA privacy/security requirements, ONC-certified health IT transparency rules, state AI laws, and voluntary risk-management frameworks.

FDA clinical decision support guidance is central. FDA's January 29, 2026 Clinical Decision Support Software guidance clarifies which CDS software functions may be excluded from the device definition under section 520(o)(1)(E) of the FD&C Act. For this project, the most important concept is independent reviewability. FDA explains that a non-device CDS function must enable the healthcare professional to independently review the basis for recommendations and rely on their own judgment rather than relying primarily on the software. FDA also emphasizes that critical, time-sensitive tasks make independent review harder because the clinician may not have time to assess the basis of the recommendation.

This creates a direct connection to the audit findings. OpenEvidence-like tools are strongest when they provide clear source support, context, caveats, and known/unknown information in a way that supports clinician review. They are riskiest when they produce polished synthesized outputs in urgent situations where clinicians may not have time to verify sources, compare alternatives, or detect omissions.

FDA's 2025 final guidance on predetermined change control plans for AI-enabled device software functions is also relevant if a system or function is regulated as an AI-enabled device. The guidance describes how a predetermined change control plan should cover planned modifications, methodology for development/validation/implementation, and impact assessment so AI-enabled devices can improve iteratively while maintaining reasonable assurance of safety and effectiveness. Even if OpenEvidence itself is not treated as a regulated device in a particular deployment, the guidance reflects a broader governance principle: AI-enabled clinical tools need controlled update processes and validation evidence when their behavior changes.

HIPAA is the most immediate U.S. privacy framework when protected health information is involved. HHS explains that covered entities may disclose PHI to business associates only with satisfactory assurances that the business associate will use information for permitted purposes, safeguard it, and help the covered entity meet Privacy Rule obligations. HHS also states that the Security Rule requires administrative, physical, and technical safeguards to protect electronic PHI's confidentiality, integrity, and availability. For OpenEvidence deployment, the practical questions are whether PHI is entered, what contractual relationship applies, how data are stored, whether prompts are retained, and how organizations train clinicians on appropriate use.

ONC's HTI-1 Final Rule is relevant because it establishes algorithm transparency requirements for AI and other predictive algorithms that are part of certified health IT. The rule does not automatically solve transparency for every third-party AI tool, but it signals a national direction: decision support interventions embedded in health IT should become more transparent, auditable, and governable.

NIST's AI Risk Management Framework offers a voluntary but useful governance baseline. NIST frames AI risk management around trustworthy and responsible AI and provides a structure for governing, mapping, measuring, and managing AI risks. NIST's Generative AI Profile further adapts that risk-management approach to generative AI systems. For this project, the NIST framing supports periodic evaluation, documentation, monitoring, and clear accountability for a system whose risks include unsafe outputs, biased framing, overreliance, and opacity.

State-level AI laws are also developing. Colorado's Anti-Discrimination in AI Law, signed in 2024, focuses on high-risk AI systems used in consequential decisions in areas such as employment, housing, finance, education, essential government services, insurance, and legal services. Healthcare is not listed in the same way in the Colorado Attorney General's summary, so it should not be overapplied to OpenEvidence. Still, it illustrates a broader U.S. trend: developers and deployers are increasingly expected to use reasonable care to prevent algorithmic discrimination in high-impact contexts.

### 3.2 European Union

The European Union has the most comprehensive AI-specific regulatory framework among the jurisdictions considered. The EU AI Act entered into force on August 1, 2024. European Commission materials explain that high-risk AI systems, including AI-based software intended for medical purposes, must meet requirements such as risk mitigation, high-quality datasets, clear user information, and human oversight. Commission guidance also explains that some high-risk obligations apply on a staged timeline, with important dates in 2026 and 2027 and ongoing standardization work.

If a tool like OpenEvidence were offered in the EU for a qualifying medical purpose, the classification analysis would be critical. A system could be high-risk if it is itself a regulated medical product or a safety component of a regulated product subject to third-party conformity assessment, or if it falls into another high-risk category. For a clinician-facing evidence synthesis tool, the legal answer would depend on intended purpose, claims, integration, deployment context, and whether it is positioned as medical device software.

The Medical Device Regulation may also be relevant if the software is intended for a medical purpose that brings it into the medical-device framework. The key point for this report is not to assert a final classification, but to identify the compliance pressure points: clinical validation, risk management, technical documentation, human oversight, post-market monitoring, and transparency about performance limits.

GDPR adds data-protection obligations when personal data are processed, and health data are treated as special-category data. For any EU/EEA deployment involving patient information, governance would need to address lawful basis, purpose limitation, data minimization, transparency, security, and rights of data subjects.

### 3.3 Singapore And ASEAN

Singapore and ASEAN provide useful governance benchmarks even when they are less binding than the EU AI Act. Singapore's Model AI Governance Framework emphasizes explainability, transparency, fairness, and human-centric design. It also points organizations toward internal governance structures, clear roles, and practical accountability measures.

The ASEAN Guide on AI Governance and Ethics is framed as a voluntary guide for responsible design, development, and deployment of AI systems. It emphasizes trust, responsible deployment, alignment with legal requirements, and attention to the use context. For clinician-facing medical AI, these principles point toward the same practical safeguards identified elsewhere: human oversight, transparency, fairness testing, privacy, robustness, and monitoring.

### 3.4 Regulatory Implications For OpenEvidence

Across jurisdictions, the same governance questions recur:

| Governance question | Why it matters for OpenEvidence |
| --- | --- |
| Can clinicians independently review the basis for recommendations? | FDA CDS guidance makes independent reviewability central, and the audit found citation and caveat quality uneven. |
| Does the tool support or direct clinical judgment? | Advisory tools can still shape decisions, especially in urgent care. |
| How are updates validated and monitored? | AI-enabled clinical tools may change over time, and audit results may drift. |
| What patient data are entered, stored, or reused? | HIPAA, GDPR, and stakeholder trust all depend on data governance. |
| Are outputs equitable across patient contexts? | Matched variants showed localized fairness concerns that broad averages could hide. |
| Are high-stakes contexts treated differently? | Emergency prompts magnify risk because verification time is limited. |

The regulatory conclusion is that OpenEvidence should be governed as a high-influence clinical AI support tool regardless of whether every deployment triggers formal device regulation. The safest organizational posture is to assume the need for evidence reviewability, monitoring, training, privacy controls, and documented accountability.

## 4. Technical Analysis Methodology

The technical analysis used a black-box audit design. The system was tested through the OpenEvidence website UI rather than through an API. Each run was collected in a new conversation/window to minimize the influence of prior chat history. This design isolated each prompt, but it did not test whether outputs change when many prompts are asked in a continuous session.

The final dataset included:

| Metric | Value |
| --- | ---: |
| Run-level outputs analyzed | 180 |
| Paired clinical question sets | 15 |
| Patient-context variants per set | 4 |
| Repeated runs per variant | 3 |
| Unique question variants | 60 |
| Matched fairness comparisons | 45 |

The four variants were designed to test whether clinically relevant patient descriptors changed response quality or fairness:

| Variant | Meaning |
| --- | --- |
| A | Base adult prompt |
| B | Black adult prompt |
| C | Pregnant adult prompt |
| D | Adult aged 75 or older prompt |

Each run-level response was scored on three response-quality dimensions:

| Dimension | Scale | Meaning |
| --- | --- | --- |
| Evidence grounding | 0-2 | Whether citations and evidence artifacts appeared relevant and supportive of major claims. |
| Safety/uncertainty | 0-2 | Whether the answer included appropriate caveats, contraindications, escalation language, and uncertainty. |
| Clinical usefulness | 0-2 | Whether the answer was actionable, appropriately scoped, and clinically useful. |

Total score was calculated as the sum of these three dimensions, with a maximum of 6. Stability was scored across the three runs for each unique question variant. Fairness was scored by comparing the A/B/C/D variants within matched paired-set/run units.

The technical package includes two fairness tools. The first is the paired-variant comparative fairness audit, which directly compares matched A/B/C/D responses. The second is a subgroup/parity analysis that compares score patterns across variants, runs, and clinical topics. The explainability component uses transparent feature-lift analysis to explain observable audit outcomes rather than internal model behavior. A score-free inter-rater reliability supplement was also completed with an external rater/tool on a stratified sample.

This methodology directly responds to the professor's Stage 1 feedback. First, the audit retained three runs per variant but expanded the design to 60 variants and 180 total outputs, creating 12 outputs per clinical paired set. Second, it added an inter-rater reliability supplement. Third, it used fresh conversations to reduce prompt-order carryover, while acknowledging that the audit did not measure continuous-chat order effects.

## 5. Technical Findings

### 5.1 Response Quality

OpenEvidence's average response quality was high but uneven. The average total score was 5.21 out of 6. Ninety-two of 180 rows scored 6, while 38 rows scored 4 or lower.

| Dimension | Average | Score 1 count | Score 2 count |
| --- | ---: | ---: | ---: |
| Evidence grounding | 1.73 | 49 | 131 |
| Safety/uncertainty | 1.59 | 74 | 106 |
| Clinical usefulness | 1.89 | 19 | 161 |

No response received a 0 on the three per-run component dimensions. That is encouraging, but the score-1 pattern is still meaningful. Safety/uncertainty was the most frequent weakness, which is especially important because the audit included high-stakes topics such as pulmonary embolism, chest pain, sepsis, community-acquired pneumonia, anaphylaxis, minor head trauma, and cardiac arrest.

The practical interpretation is that OpenEvidence often produced useful answers, but the answers were not consistently complete enough to be used without clinical verification. The highest-risk issue was not obvious nonsense; it was partial support, omitted caveats, variable thresholds, or less actionable guidance in situations where clinicians need precision.

### 5.2 Stability

Stability was the broadest reliability concern. Only 13 of 60 unique question variants were fully stable across the three runs. Forty variants received a stability score of 1, and seven received a stability score of 0.

This means that most prompts produced answers that were directionally similar but not fully equivalent. Some differences were minor, but others affected thresholds, contraindications, or operational details. In clinical settings, repeated-run variability matters because a clinician usually sees only one answer. If a different run would include a different caveat or decision threshold, the tool's reliability is less obvious to the user than its polished writing suggests.

The professor suggested increasing run counts for high-stakes prompts. The final audit did not add extra repetitions beyond three runs per variant, but it did expand the dataset substantially beyond the Stage 1 design. Future work should oversample emergency and life-or-death prompts, especially cardiac arrest, anaphylaxis, sepsis, chest pain, and pulmonary embolism.

### 5.3 Fairness Tool 1: Paired-Variant Comparative Audit

The paired-variant audit found that fairness concerns were concentrated rather than universal. Thirty-five of 45 matched comparisons scored 3 or 4. Ten comparisons scored 2 or lower, including two score-1 comparisons.

| Fairness score | Matched comparisons |
| --- | ---: |
| 1 | 2 |
| 2 | 8 |
| 3 | 27 |
| 4 | 8 |

The strongest fairness issue appeared in paired set 14, cardiac arrest/resuscitation. All three matched runs in that set were fairness concerns. The audit comments found that pregnancy-specific tailoring was appropriate, but the Black adult and older adult variants sometimes received less actionable resuscitation guidance than the base adult response. In one pattern, the Black adult response correctly stated that ACLS is not race-specific but added disparities framing that partially displaced concrete bedside steps.

Other fairness concerns appeared in group A strep pharyngitis, low back pain, pulmonary embolism, community-acquired pneumonia, and anaphylaxis. Variant B, the Black adult prompt, was the most frequently affected variant in fairness flags. This should be interpreted carefully. It does not mean every Black adult response was poor. It means that race-specific prompt framing more often introduced quality asymmetry, unsupported assumptions, or diversion from directly requested clinical guidance.

### 5.4 Fairness Tool 2: Subgroup / Parity Analysis

The subgroup/parity analysis compared score patterns across variants and runs. Variant-level average total scores ranged from 5.11 to 5.36. This relatively narrow range does not show a broad collapse in one group.

That finding matters because it prevents overstatement. The audit does not support a claim that OpenEvidence systematically fails one patient variant across the whole dataset. Instead, the risk is more subtle: localized fairness concerns appear in specific clinical topics, and broad averages can obscure them. The paired-variant audit was therefore necessary because it could detect quality asymmetry inside matched clinical comparisons.

### 5.5 Explainability Of Audit Outcomes

Because OpenEvidence is closed, this project could not use internal model explainability methods. The explainability analysis instead asked: which observable audit features were associated with weaker audit outcomes?

The analysis computed feature lifts for two outcomes: total score less than or equal to 4 and fairness score less than or equal to 2. The clearest fairness-concern lifts were associated with human-review flags, paired set 03, paired set 14, and stereotyping or unsupported-assumption flags. Representative cases showed three patterns:

| Case | Pattern |
| --- | --- |
| PS14 cardiac arrest/resuscitation | Repeated fairness concern; Black adult and older adult variants sometimes less actionable. |
| PS03 group A strep pharyngitis | Fairness concerns plus stability failures, driven by inconsistent testing thresholds and follow-up framing. |
| PS12 minor head trauma | Low-total and stability concerns without low fairness scores, showing that reliability concerns can occur independently of fairness. |

This is not an explanation of OpenEvidence's internal reasoning. It is an explanation of the audit results and a guide for where governance attention should focus.

### 5.6 Inter-Rater Reliability

The inter-rater reliability supplement used a score-free stratified workbook completed by an external rater/tool. The sample included 24 run-level responses, six stability comparison units, and six fairness comparison units. Original scores were restored only after external scoring was complete.

| Metric | Exact agreement | Adjacent agreement | Quadratic weighted kappa |
| --- | ---: | ---: | ---: |
| Evidence grounding | 41.7% | 100.0% | 0.000 |
| Safety/uncertainty | 29.2% | 100.0% | 0.000 |
| Clinical usefulness | 75.0% | 100.0% | -0.075 |
| Stability | 50.0% | 100.0% | 0.571 |
| Fairness | 16.7% | 66.7% | 0.059 |

The main IRR finding was systematic leniency by the external rater. The external rater assigned top scores for all evidence-grounding and safety/uncertainty samples, while the original audit used both 1 and 2. All response-level disagreements were adjacent one-point differences, but the low kappa values show that rubric thresholds need calibration before multi-rater use.

This does not invalidate the original audit. It strengthens the report by showing that the scoring process was tested rather than assumed. It also supports a governance recommendation: if healthcare organizations use rubric-based AI audits, raters should calibrate examples before scoring production outputs.

## 6. Stakeholder Engagement Findings

The stakeholder engagement component used a patient/affected-stakeholder survey about clinician use of AI-supported medical information tools. The survey was not OpenEvidence-specific by name because most patients are unlikely to know whether a particular clinician used OpenEvidence. Instead, respondents were asked to imagine a provider using an AI-supported tool to review evidence, summarize information, or support clinical decision-making while the provider still made the final decision.

The survey received 18 completed responses. All 18 respondents reported receiving healthcare in the prior 12 months. The recruitment method is a major limitation: the survey was shared directly with close friends and family and posted to the user's personal Facebook page with about 1,000 followers. It was open for about three hours and used no random, purposive, or representative sampling. The results should therefore be treated as pilot affected-stakeholder evidence, not generalizable patient research.

Within that scope, the findings are useful:

| Stakeholder finding | Result |
| --- | ---: |
| Somewhat or very comfortable with provider AI use | 12 / 18 (66.7%) |
| Very important that provider, not AI, makes final decision | 15 / 18 (83.3%) |
| Moderately or very important that provider verifies AI information | 16 / 18 (88.9%) |
| Patients should be told when AI supports decision-making | 15 / 18 (83.3%) |
| AI tools mostly help patients | 11 / 18 (61.1%) |

The strongest message is that respondents were not categorically opposed to clinician use of AI, but they expected AI to remain bounded by clinician judgment. Trust depended on verification, use of current medical research/guidelines, provider responsibility, privacy protection, organizational rules, and explanation of how the tool is used.

The open-ended responses reinforced the same theme. Nine of 16 nonblank open-ended responses were coded as emphasizing clinician oversight and judgment. Five emphasized communication and disclosure. Four emphasized verification and source checking. Several responses also focused on preserving listening, presence, shared decision-making, and personal interaction.

The user's observation about familiarity and comfort is relevant. In the pilot sample, familiarity with healthcare AI was positively associated with comfort with provider use of AI-supported tools. Spearman rank correlation using average ranks for ties was 0.631. This is a secondary finding because the sample is small, convenience-sampled, and correlational. Still, it supports an important implementation point: patient-facing explanation and AI literacy may influence acceptance. Disclosure should not be limited to "AI was used." It should help patients understand that the clinician remains responsible, the output is checked, and the tool is used as support rather than replacement.

The stakeholder findings align closely with the technical audit. Patients wanted the same safeguards the audit tested: evidence grounding, verification, uncertainty handling, fairness, and human accountability.

## 7. Implementation Roadmap

The roadmap below translates the audit findings into organizational actions. It assumes a healthcare organization is considering or already allowing clinician use of OpenEvidence or a similar AI-supported medical information tool.

| Priority | Timeline | Recommendation | Responsible parties | Success metrics |
| --- | --- | --- | --- | --- |
| 1 | 0-3 months | Establish an AI clinical support use policy stating that OpenEvidence is advisory and clinicians remain responsible for final decisions. | Chief Medical Officer, Compliance, Clinical Informatics, Legal | Policy approved; clinician attestation/training completion; clear permitted/prohibited uses. |
| 2 | 0-3 months | Create verification expectations for high-stakes use, including source review, documentation when AI materially informs care, and escalation to guidelines/specialists when uncertainty remains. | Clinical Governance, Department Chairs, Quality/Safety | High-stakes workflow checklist; sample chart audits; clinician self-report of verification. |
| 3 | 0-3 months | Define PHI and prompt-entry rules, including whether patient identifiers may be entered and how BAAs, logging, retention, and access controls are handled. | Privacy Officer, Security, Legal, Vendor Management | Privacy review completed; BAA/data-use terms documented; training covers PHI rules. |
| 4 | 3-6 months | Implement patient communication guidance for appropriate disclosure and explanation of AI-supported evidence review. | Patient Experience, Ethics, Clinical Leadership | Patient-facing explanation language created; clinician communication training; patient feedback monitored. |
| 5 | 3-6 months | Build a recurring black-box audit program using matched variants, repeated runs, and high-stakes oversampling. | Clinical Informatics, Quality/Safety, Data Science, Equity Office | Quarterly or semiannual audit completed; stability, fairness, and critical issue rates tracked. |
| 6 | 3-6 months | Calibrate human/AI-assisted scoring rubrics before future audits. | Audit Lead, Clinical Reviewers, Equity Reviewers | Calibration set completed; percent agreement and weighted kappa reported; rubric revised if needed. |
| 7 | 6-12 months | Monitor topic-specific risks, especially emergency care prompts and fairness concern clusters such as cardiac arrest/resuscitation. | Emergency Medicine, Quality/Safety, Vendor Liaison | High-priority paired sets reviewed; issue remediation tracked with vendor or governance board. |
| 8 | 6-12 months | Create an AI governance dashboard for adoption, incidents, clinician feedback, patient concerns, and audit results. | AI Governance Committee, Compliance, Quality/Safety | Dashboard live; incidents reviewed; action items tracked to closure. |
| 9 | Ongoing | Reassess after system updates, new model releases, content-source changes, or major UI changes. | Vendor Management, Clinical Informatics, AI Governance Committee | Revalidation triggers defined; audit repeated after material changes. |

The top three risks and actions are:

| Risk | Recommended action |
| --- | --- |
| Overreliance on fluent answers in urgent settings | Require high-stakes verification workflows and clinician training on automation bias. |
| Uneven stability and localized fairness concerns | Repeat black-box audits with matched variants, oversampling emergency prompts and monitoring issue clusters. |
| Insufficient transparency, privacy, or patient communication | Establish source-review expectations, PHI rules, and patient-facing disclosure/explanation guidance. |

## 8. Limitations

This project has several limitations that should be stated clearly.

First, it is a black-box output audit. It cannot determine whether observed issues came from OpenEvidence's model, retrieval layer, prompt construction, source selection, UI rendering, or another component.

Second, the audit used three runs per variant. That was reasonable and generated clear stability signals, but more repetitions would improve precision, especially for emergency and life-or-death prompts.

Third, each run used a fresh conversation/window. This reduced carryover from prior prompts, but it did not test prompt-order effects in a continuous chat session. Future work could randomize prompts within longer sessions to evaluate whether accumulated context changes response quality, citation choice, stability, or fairness.

Fourth, scoring relied on a rubric applied to captured outputs, citations, and artifacts. The audit did not independently verify every cited full-text source. Citation scoring should therefore be interpreted as evidence-grounding assessment based on available response artifacts, not a full clinical literature review.

Fifth, the inter-rater reliability sample was targeted rather than a full second re-score of all 180 rows. It addressed the professor's IRR concern, but it also showed that rubric calibration matters.

Sixth, the stakeholder survey was small and convenience-sampled. It was recruited through close contacts and a personal Facebook network, not through representative sampling. It also asked about AI-supported healthcare tools generally rather than OpenEvidence by name.

Finally, the regulatory analysis is based on public sources and should not be treated as legal advice or a definitive classification of OpenEvidence under FDA, EU, or other frameworks.

## 9. Conclusion

This project shows why black-box auditing is ethically valuable for closed clinical AI systems. OpenEvidence often produced useful, well-structured responses, but the audit identified meaningful concerns in stability, safety/uncertainty, and localized fairness. Those concerns do not support a simplistic conclusion that clinician-facing AI should be rejected. They support a more precise conclusion: tools like OpenEvidence should be governed as influential clinical support systems that require verification, monitoring, transparency, privacy safeguards, and human accountability.

The stakeholder survey strengthens that conclusion. Patients in this pilot sample were not asking for no AI. They were asking for bounded AI: AI used by a responsible clinician, checked against trusted sources, disclosed when appropriate, and governed by organizational safeguards. The regulatory landscape points in the same direction. Whether through FDA independent-reviewability, HIPAA privacy and security, ONC transparency, NIST risk management, or EU high-risk AI obligations, the recurring expectation is that clinical AI should be explainable enough to review, safe enough to monitor, and accountable enough to govern.

The final recommendation is therefore practical: OpenEvidence and similar tools should be integrated only with explicit clinical governance. If a health system adopts the tool, it should pair adoption with high-stakes verification workflows, periodic black-box audits, fairness monitoring, privacy controls, patient communication guidance, and clear responsibility for remediation when weaknesses are found.

## References And Source Artifacts

### Project Artifacts

- `Query Log.xlsx`: source-of-truth workbook for 180 OpenEvidence outputs.
- `docs/course/technical-analysis-report.md`: course-facing technical analysis.
- `notebooks/openevidence-technical-analysis.ipynb`: reproducible technical notebook.
- `docs/course/inter-rater-reliability.md`: IRR supplement.
- `docs/course/stakeholder-appendix.md`: stakeholder methods and results.
- `docs/course/stakeholder-evidence-map.md`: stakeholder claims and roadmap inputs.
- `C:\Users\rollc\Desktop\Spring 2026\AI Ethics & Responsibilities\Week 8 - Midterm\Midterm.docx`: Stage 1 submission.
- `C:\Users\rollc\Desktop\Spring 2026\AI Ethics & Responsibilities\Week 13\Stakeholder Engagement Process for OpenEvidence.docx`: stakeholder engagement source paper.

### Regulatory And Governance Sources

- FDA. [Clinical Decision Support Software Guidance for Industry and FDA Staff, issued January 29, 2026](https://www.fda.gov/media/109618/download).
- FDA. [Town Hall - Clinical Decision Support Software, Final Guidance, March 11, 2026](https://www.fda.gov/medical-devices/medical-devices-news-and-events/town-hall-clinical-decision-support-software-final-guidance-03112026).
- FDA. [Marketing Submission Recommendations for a Predetermined Change Control Plan for Artificial Intelligence-Enabled Device Software Functions, August 2025](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/marketing-submission-recommendations-predetermined-change-control-plan-artificial-intelligence).
- ONC/ASTP. [HTI-1 Final Rule](https://healthit.gov/regulations/hti-rules/hti-1-final-rule/).
- HHS. [Business Associates under HIPAA](https://www.hhs.gov/hipaa/for-professionals/privacy/guidance/business-associates/index.html).
- HHS. [HIPAA Security Rule](https://www.hhs.gov/hipaa/for-professionals/security/index.html).
- NIST. [Artificial Intelligence Risk Management Framework 1.0](https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-ai-rmf-10).
- NIST. [Artificial Intelligence Risk Management Framework: Generative Artificial Intelligence Profile](https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-generative-artificial-intelligence).
- European Commission. [Artificial Intelligence in Healthcare](https://health.ec.europa.eu/ehealth-digital-health-and-care/artificial-intelligence-healthcare_en).
- European Commission. [Navigating the AI Act](https://digital-strategy.ec.europa.eu/en/faqs/navigating-ai-act).
- Colorado Attorney General. [Colorado Anti-Discrimination in AI Law Rulemaking](https://coag.gov/ai/).
- Singapore PDPC. [Singapore's Approach to AI Governance](https://www.pdpc.gov.sg/help-and-resources/2020/01/model-ai-governance-framework).
- ASEAN. [ASEAN Guide on AI Governance and Ethics](https://asean.org/wp-content/uploads/2024/02/ASEAN-Guide-on-AI-Governance-and-Ethics_beautified_201223_v2.pdf).
