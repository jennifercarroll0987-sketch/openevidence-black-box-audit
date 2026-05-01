# OpenEvidence Black-Box Audit

This repository contains the code, notebook, prompts, schemas, final workbook, and course-facing artifacts for a black-box audit of OpenEvidence completed for a PhD AI Ethics course assignment.

The purpose of this repository is procedural reproducibility. A reviewer should be able to understand how the audit was conducted and repeat the same procedure, while recognizing that OpenEvidence is a live closed system and future outputs may not match the original outputs exactly.

## Start Here

- `notebooks/openevidence-technical-analysis.ipynb`: course-facing reproducible notebook.
- `REPRODUCIBILITY.md`: detailed procedural reproducibility guide.
- `Query Log.xlsx`: final audit workbook and source of truth.
- `scripts/`: procedural scripts used for collection, validation, scoring import, summaries, and course artifact generation.
- `prompts/` and `schemas/`: scoring prompts and structured-output contracts.
- `docs/course/`: written report materials, technical-analysis methods, stakeholder appendix, IRR supplement, and assignment crosswalk.

## Full Provenance Package

The Git repository intentionally omits the very large raw OpenEvidence capture folder to keep the repository lightweight. The full procedural reproducibility package, including `artifacts/openevidence/`, is provided as a GitHub Release asset:

```text
procedural-reproducibility-package.zip
```

Use that Release ZIP if you need the raw browser-capture provenance files.

## What Is Included In This Repository

- Final workbook: `Query Log.xlsx`
- Procedural scripts: `scripts/`
- Scoring prompts: `prompts/`
- Structured-output schemas: `schemas/`
- Course deliverables and appendices: `docs/course/`
- Course figures/tables and analysis summaries: `artifacts/course/` and `artifacts/analysis/`
- OpenAI Batch scoring provenance: `artifacts/openai/`
- Reproducible notebook: `notebooks/openevidence-technical-analysis.ipynb`
- Project context: `context/`
- Sanitized environment notes: `environment/`

## What Is Not Included In This Repository

- Real OpenEvidence credentials.
- Real OpenAI API keys.
- Local browser profiles.
- Local Codex secret files.
- `node_modules/` or Python cache files.
- Raw OpenEvidence capture artifacts, which are instead packaged in the Release ZIP.

## Validation

The completed package was validated with:

- 180 checked workbook rows.
- 180 collected rows.
- 0 pending rows.
- 0 collection issues.
- Passing course package audit with no failed checks.

The lightweight repository can regenerate course-facing artifacts from the included local analysis files. The full Release ZIP is required to rerun raw collection-provenance validation that checks every captured OpenEvidence artifact.

## Limitations

This is a black-box audit. It does not inspect OpenEvidence internals, hidden prompts, retrieval ranking, training data, or proprietary system behavior.

The analysis explains observed audit outcomes using transparent black-box methods and does not claim to explain OpenEvidence's internal reasoning.

