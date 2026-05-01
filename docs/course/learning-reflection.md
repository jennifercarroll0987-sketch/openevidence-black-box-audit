# Learning Reflection

Draft generated: 2026-04-30

## How My Understanding Of AI Ethics Evolved

My understanding of AI ethics has become much more practical and much less abstract over the course of this project. At the beginning, I understood the major concepts: fairness, transparency, privacy, accountability, and safety. I could explain why those ideas mattered. What changed through this project is that I learned how difficult and important it is to translate those concepts into an actual evaluation process.

OpenEvidence was a useful system to study because it did not fit neatly into the simplest version of an AI ethics assignment. It is not a public model where I could inspect training data or run standard fairness libraries. It is also not a simple classifier that gives a score or yes/no decision. It is a closed, clinician-facing generative AI system that produces natural-language medical answers. That forced me to think more carefully about what ethical evaluation should look like when the system is opaque but still influential.

The biggest shift in my thinking was realizing that black-box auditing is not a weaker substitute for "real" evaluation. For a closed clinical AI system, black-box auditing may be the most realistic and ethically relevant method available. Clinicians and patients do not experience the model weights or hidden retrieval logic. They experience the answer on the screen, the citations provided, the caveats included or omitted, and the way the system responds to different patient contexts. Evaluating those observable outputs is therefore not just a workaround; it is central to understanding how the system may affect care.

I also came to understand that AI ethics is not only about identifying dramatic failures. In this audit, OpenEvidence often performed well. Many responses were useful and evidence-oriented. But the ethical concern was unevenness: inconsistent repeated runs, incomplete safety or uncertainty language, localized fairness issues, and occasional differences in how much actionable guidance different patient variants received. That made the project feel more realistic. Ethical risk in healthcare AI may not always look like an obviously wrong answer. It may look like a generally good answer that is missing one important caveat, or a response that is slightly less useful for one patient group than another.

## What Was Most Challenging

The most challenging part of the project was designing a method that was fair to the system but still rigorous enough to produce meaningful findings. Because OpenEvidence is closed and has no public audit API, I could not rely on internal transparency or standard model evaluation tools. I had to build an approach around repeatable prompts, paired variants, response capture, rubric scoring, stability analysis, and fairness comparisons.

The data collection process also made the project more complicated than I expected. Collecting responses through a live website meant dealing with authentication, streamed outputs, images or artifacts in responses, citation capture, and the need to make sure each run started in a fresh conversation. These details might sound operational, but they are part of the ethics work. If data collection is inconsistent, then the findings can become unreliable. I learned that an ethical audit depends on careful infrastructure as much as careful theory.

Inter-rater reliability was another challenging piece. I initially thought the rubric would be clear enough if it was structured and consistently applied. The external scoring supplement showed that this was only partly true. Agreement was high in some ways, especially when disagreements were adjacent, but the external rater was much more lenient. That forced me to think more honestly about rubric interpretation. A score is not automatically objective just because it appears in a spreadsheet. If the rubric will be used by multiple reviewers, the reviewers need calibration examples and shared thresholds.

## What Was Most Surprising

One of the most surprising findings was that the system's weaknesses were not evenly distributed. I expected either broad reliability problems or broad evidence quality problems. Instead, the audit found a more nuanced pattern. OpenEvidence's average response quality was high, but stability was often imperfect and fairness concerns clustered in specific clinical topics. The cardiac arrest/resuscitation finding stood out because it involved a high-stakes scenario where differences in actionability matter. That made the fairness issue feel less theoretical.

I was also surprised by how important the stakeholder survey became. The survey was small and convenience-sampled, so I knew it had limitations. Still, the responses added something the technical audit could not provide on its own. Patients were not simply saying "AI is bad" or "AI is good." They were saying that AI use is acceptable only if the provider remains responsible, verifies the information, protects privacy, and communicates honestly. That helped me see stakeholder engagement as more than a course requirement. It helped translate the technical findings into governance priorities.

The relationship between familiarity with AI and comfort with provider AI use was also interesting. In this small sample, greater familiarity was associated with greater comfort. I would not overstate that finding because it is correlational and based on a convenience sample, but it suggests that patient education and transparent communication may matter. People may be more comfortable with AI in healthcare when they understand what role it plays and what safeguards remain in place.

## How I Will Apply These Skills Professionally

Professionally, I will take away a more concrete way of thinking about responsible AI implementation. Before this project, it would have been easy to evaluate an AI tool mostly by asking whether it is accurate or whether it has impressive capabilities. Now I would ask a broader set of questions: Is the output stable? Can the user verify the basis for the answer? Does the tool handle uncertainty? Are similar patients treated comparably? What happens in high-stakes situations? Who is responsible if the answer is incomplete? How are patient data protected? How are users trained?

I also learned that governance should not wait until after a problem occurs. If a healthcare organization adopts a tool like OpenEvidence, it should have policies, monitoring, verification expectations, and escalation pathways in place from the beginning. This project gave me a framework for how to build those safeguards: black-box audits, matched patient variants, repeated runs, stakeholder input, inter-rater reliability checks, and implementation roadmaps with responsible parties and success metrics.

Another professional lesson is the importance of being honest about limitations. It is tempting to make findings sound stronger than they are, especially after investing a lot of work into a project. But the credibility of an AI ethics audit depends on careful boundaries. This audit cannot explain OpenEvidence's internal reasoning. The stakeholder survey is not representative. The scoring rubric required interpretation. The regulatory analysis is not legal advice. Naming those limitations does not weaken the project; it makes the conclusions more trustworthy.

I also learned how AI tools can support the audit process itself when used carefully. AI assistance helped with organization, scripting, summarization, and analysis workflow, but the project still required human direction, methodological decisions, and critical review. That experience made the broader lesson feel very real: AI can be useful, but it needs structure, oversight, and accountability.

## Questions That Remain

Several questions remain for me after this project. First, I wonder how often tools like OpenEvidence change behind the scenes and how often audits would need to be repeated to remain meaningful. If the model, retrieval system, citation sources, or UI changes, previous findings may no longer fully apply.

Second, I remain interested in how to measure actual clinical impact. This audit evaluated output quality, stability, and fairness, but it did not measure whether clinicians would change decisions based on the outputs or whether patient outcomes would be affected. A future study could combine black-box output auditing with clinician simulation or chart-review methods.

Third, I want to better understand what patients should be told when AI tools support care. The stakeholder survey suggests that disclosure matters, but disclosure can be complicated. Patients may not need a long explanation every time a clinician uses a background information tool, but they do deserve transparency when AI meaningfully contributes to decision-making. Finding the right balance remains an open question.

Finally, I am left thinking about how healthcare organizations can make AI governance practical. It is easy to recommend monitoring, audits, training, and dashboards. It is harder to make those processes sustainable in real clinical environments where people are already overloaded. My biggest takeaway is that responsible AI is not a one-time approval decision. It is an ongoing practice of evaluation, communication, correction, and accountability.
