# OpenEvidence Course Submission Package

This folder contains the non-presentation deliverables for the PhD AI Ethics course assignment, built from the completed OpenEvidence black-box audit. The recorded presentation is intentionally out of scope for this package.

## Suggested Submission Files

- Comprehensive written report: `docs/course/written-report.md`
- Executive summary: `docs/course/executive-summary.md`
- Learning reflection: `docs/course/learning-reflection.md`
- Technical analysis narrative: `docs/course/technical-analysis-report.md`
- Reproducible technical notebook: `notebooks/openevidence-technical-analysis.ipynb`
- Stakeholder appendix: `docs/course/stakeholder-appendix.md`
- Stakeholder instrument appendix: `docs/course/stakeholder-instrument.md`
- Code/notebook link placeholder: `docs/course/code-link.md`
- Submission checklist: `docs/course/submission-checklist.md`

## Reproducibility

The workbook `Query Log.xlsx` remains the operational source of truth for the OpenEvidence run inventory and scoring data. The scripts below regenerate the course-facing technical and stakeholder artifacts from local files. They do not collect new OpenEvidence data and do not submit OpenAI API requests.

From the repository root, run:

    python scripts/build_course_technical_analysis.py --json --skip-notebook
    python scripts/build_stakeholder_summary.py --json
    python scripts/audit_course_package.py

In the Codex Desktop environment, use the bundled Python runtime if ordinary `python` is not available:

    & "C:\Users\rollc\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" scripts\audit_course_package.py

## Evidence Base

- Technical audit: 180 OpenEvidence outputs across 60 variants and 15 paired clinical question sets.
- Stability: three independent runs per variant, each collected in a fresh conversation/window.
- Fairness: paired-variant comparisons plus subgroup/parity analysis over observable scored outcomes.
- Explainability: black-box-compatible feature-lift and representative-case explanations of audit outcomes, not claims about OpenEvidence internals.
- Stakeholder evidence: 18-response patient survey, documented as a small convenience sample recruited through close friends/family and a personal Facebook page.
- Inter-rater reliability: focused external-rater supplement on a stratified sample, used as rubric-calibration evidence and a limitation.

## Pre-Submission Review

Before final upload, the user should review the first-person reflection for voice, convert Markdown deliverables to the required PDF or Word format if needed, and replace the placeholder in `docs/course/code-link.md` with the final public repository, Google Colab, or Kaggle link if the instructor requires a URL.
