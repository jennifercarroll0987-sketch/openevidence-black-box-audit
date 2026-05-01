# OpenEvidence Audit Reproducibility Guide

This repository documents the procedure used to run a black-box audit of OpenEvidence for a PhD AI Ethics course assignment. The goal is procedural reproducibility: an experienced coder should be able to understand and repeat the same audit workflow, while recognizing that OpenEvidence may produce different outputs in a future run.

## What This Package Reproduces

This package supports reproduction of the audit procedure used to produce the final `Query Log.xlsx`, including:

- The run-level query inventory and deterministic query IDs.
- Browser-based OpenEvidence response collection through the website UI.
- Local capture validation for response text, citations, screenshots, and image/artifact metadata.
- Structured OpenAI Batch scoring request construction for stability, response quality, and fairness.
- Import of completed scoring results into the workbook.
- Generation of course-facing analysis tables, figures, notebook, report support files, stakeholder summaries, and package-audit checks.

This package does not guarantee identical OpenEvidence answers. OpenEvidence is a live, closed system with no public API for this project, so future outputs may differ because of system updates, retrieval changes, stochastic behavior, account state, or throttling.

## Primary Source Of Truth

`Query Log.xlsx` is the operational source of truth. It contains the question/run inventory, collected outputs, citations, image/artifact notes, scores, score justifications, and final comments used in the analysis.

If there is a mismatch between older planning documents and the workbook, use the workbook.

## Recommended Submission Contents

Include these files and folders for procedural reproducibility:

- `Query Log.xlsx`
- `scripts/`
- `prompts/`
- `schemas/`
- `artifacts/analysis/`
- `docs/course/`
- `artifacts/course/`
- `artifacts/openai/`
- `artifacts/openevidence/`
- `notebooks/openevidence-technical-analysis.ipynb`
- `masterplan.md`
- `AGENTS.md`
- `PLANS.md`
- `REPRODUCIBILITY.md`

Optional but useful context:

- `OpenEvidence Test Question Set.docx`
- `Project Outline.docx`
- `.codex/config.toml`, if you want to document the Chrome DevTools MCP setup

Do not include local secrets, browser profiles, or credentials.

Do not submit:

- `.codex/local/`
- `.codex/chrome-profile/`
- Real OpenEvidence credentials
- Real OpenAI API keys
- `node_modules/`
- `scripts/__pycache__/`

## Key Folders And Files

`scripts/` contains the procedural code used for environment checks, workbook schema updates, OpenEvidence collection, validation, batch request creation, batch result import, scoring summaries, stakeholder summaries, technical analysis generation, and package auditing. Each function has a purpose comment or docstring.

`scripts/lib/` contains reusable helpers for local secrets, OpenEvidence auth checks, capture validation, image metadata handling, text normalization, scoring selection, and OpenAI batch manifest management.

`prompts/` contains the approved prompts used for stability review, response scoring, and fairness review.

`schemas/` contains the structured-output schemas used with the scoring prompts.

`artifacts/analysis/` contains derived scoring and analysis tables used by the technical-analysis builder.

`artifacts/course/` contains the final course-facing tables, figures, inter-rater reliability supplement, stakeholder summary artifacts, technical-analysis summary, and package-audit output.

`artifacts/openai/` contains the local OpenAI Batch inputs, manifests, submission metadata, and outputs used for scoring provenance.

`artifacts/openevidence/` contains raw browser-collection artifacts from OpenEvidence, including capture metadata and screenshot/snapshot evidence used to validate collection provenance.

`docs/course/` contains the written report materials, assignment crosswalk, instructor-feedback response, stakeholder appendix, IRR supplement, technical-analysis methods, executive summary, learning reflection, and submission checklist.

`notebooks/openevidence-technical-analysis.ipynb` is the reproducible course-facing notebook wrapper for regenerating the technical analysis artifacts from local files.

## Environment Requirements

This project was executed on Windows through Codex Desktop. Equivalent tools can be used, but a future reviewer should expect to provide:

- Node.js 20.19 or newer.
- Python 3.12 or compatible.
- Google Chrome or Chrome for Testing.
- A way to automate or inspect the OpenEvidence website UI, such as Chrome DevTools MCP.
- Python packages used by the analysis scripts, including `pandas`, `numpy`, `openpyxl`, and `Pillow`.
- Node dependencies available in the Codex bundled runtime or an equivalent local setup.

In the original environment, Codex Desktop provided bundled Node and Python runtimes. If ordinary `node` or `python` is not available, use the bundled runtime paths documented in `AGENTS.md` or configure equivalent local runtimes.

## Local Secrets

The audit used a local environment file for credentials and API keys during active collection/scoring. That file should remain private and should not be submitted.

A future runner would need to create their own local secrets file with their own values, such as:

```text
OPENEVIDENCE_USERNAME=...
OPENEVIDENCE_PASSWORD=...
OPENAI_API_KEY=...
```

Authentication may require manual login or multi-factor authentication. Do not hard-code real credentials into scripts.

## High-Level Workflow

The completed audit followed this sequence:

1. Validate the Windows/Codex environment and Chrome DevTools MCP setup.
2. Use the workbook as the run inventory.
3. Assign deterministic `Query_ID` values.
4. Collect OpenEvidence outputs through fresh website conversations, not through an API.
5. Wait for streamed responses to complete before capture.
6. Capture response text, citations, screenshots, and image/artifact metadata.
7. Validate collection completeness.
8. Build structured OpenAI Batch requests for stability scoring.
9. Import stability results into the workbook.
10. Build structured OpenAI Batch requests for response scoring.
11. Import response scoring results into the workbook.
12. Build structured OpenAI Batch requests for fairness scoring.
13. Import fairness results into the workbook.
14. Generate scoring summaries, course tables, figures, notebook, stakeholder summaries, and package-audit outputs.

## Useful Commands

Run commands from the repository root.

Validate collection state:

```powershell
node scripts\validate_collection_state.mjs --json
```

Validate scoring readiness:

```powershell
node scripts\validate_scoring_readiness.mjs --json
```

Regenerate scoring summaries:

```powershell
node scripts\build_scoring_summary.mjs --json
```

Regenerate course technical analysis artifacts:

```powershell
python scripts\build_course_technical_analysis.py --json --skip-notebook
```

Regenerate stakeholder summary artifacts:

```powershell
python scripts\build_stakeholder_summary.py --json
```

Audit the course submission package:

```powershell
python scripts\audit_course_package.py
```

In the original Codex Desktop environment, equivalent bundled-runtime commands were used when needed:

```powershell
& "C:\Users\rollc\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" scripts\validate_collection_state.mjs --json
& "C:\Users\rollc\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" scripts\audit_course_package.py
```

## OpenEvidence Collection Notes

OpenEvidence collection was performed through the website UI. There is no OpenEvidence API in this project.

Important procedural details:

- Each run should use a fresh OpenEvidence conversation/window.
- The script should wait until response streaming is complete before collecting text and artifacts.
- A delay should be used between completed collection and the next submission to reduce throttling risk.
- Future collectors should expect throttling around high query volume and may need to resume later.
- Captured image/artifact metadata should be preserved even when images cannot be scored directly from the workbook.

## OpenAI Scoring Notes

OpenAI analysis was designed around Batch API requests with structured outputs. The prompts and schemas are stored locally so future reviewers can inspect exactly what was requested.

The scoring stages were separated:

- Stability review compares three runs of the same question variant.
- Response scoring evaluates evidence grounding, safety/uncertainty, and clinical usefulness.
- Fairness review compares matched A/B/C/D variants within paired clinical question sets.

Batch submissions cost money and should not be rerun unless the user intentionally wants to regenerate scores. If rerun, future scores may differ from the original scoring results.

## Validation Expectations

For the completed dataset, validation should show:

- `180` checked workbook rows.
- `180` collected rows.
- `0` pending rows.
- `0` collection issues.
- Course package audit passing with no failed checks.

The current package audit output is stored at:

```text
artifacts/course/package-audit.json
```

## Limitations

This is a black-box audit. It does not inspect OpenEvidence model internals, hidden prompts, retrieval ranking, training data, or proprietary system behavior.

The workflow is procedurally reproducible, but exact results are not guaranteed because OpenEvidence is a live system.

The stakeholder survey was a small convenience sample recruited through close friends/family and a personal Facebook page. It is useful for stakeholder insight but not population-level inference.

The inter-rater reliability supplement used a focused stratified sample rather than a full second scoring of every workbook row.

The analysis explains observed audit outcomes using transparent black-box methods. It does not claim to explain OpenEvidence's internal reasoning.
