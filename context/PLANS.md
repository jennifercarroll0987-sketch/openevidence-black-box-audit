# Codex Execution Plans (ExecPlans)

This file defines the contract for an execution plan, or "ExecPlan," in this repository. An ExecPlan is a task-specific design-and-delivery document that another Codex run, or a human reading the repo for the first time, can follow from a cold start to produce a working result.

Write every ExecPlan as though the reader has only two things: the current working tree and the single plan file in front of them. Do not assume remembered chat context, unstated decisions, or access to prior plan drafts.

## Repository Conventions

`PLANS.md` lives at the repository root and is the source of truth for the ExecPlan workflow in this project.

Store task-specific ExecPlans under `.codex/plans/<short-hyphenated-name>.md`.

If an ExecPlan depends on broader project context, read `masterplan.md`, but copy the relevant context into the plan itself. `masterplan.md` is a program-level handoff, not a substitute for a task-specific ExecPlan.

If the work belongs to an audit phase with explicit user approval gates, bake those checkpoints into the plan's milestones and progress tracking. Do not rely on conversation memory to preserve them.

## How to Use This File

Before writing an ExecPlan, re-read this entire file. Start from the skeleton at the end and fill it in only after you have read enough of the repository to make the plan self-contained.

Before executing an ExecPlan, read both this file and the target plan in full. Work milestone by milestone. Do not pause to ask for generic "next steps" when the next step is already implied by the plan. Instead, continue, keep the plan current, and record what changed.

When discussion or implementation causes the plan to change, update the plan immediately. Every meaningful change in direction belongs in the `Decision Log`, and every stopping point belongs in `Progress`.

When a task has meaningful uncertainty, include explicit proof-of-concept or prototype milestones that reduce risk before broader implementation.

## Non-Negotiable Requirements

- Every ExecPlan must be self-contained in its current form.
- Every ExecPlan must be a living document that stays accurate as work proceeds.
- Every ExecPlan must be understandable to a newcomer with no prior repo knowledge.
- Every ExecPlan must target a demonstrably working outcome, not just code edits on paper.
- Every ExecPlan must define any repo-specific or technical term that is not ordinary English.
- Every ExecPlan must name exact files, commands, and expected observations wherever they matter.
- Every ExecPlan must explain how to validate the work and how to recover from partial failure or a bad intermediate state.

Begin with user-visible purpose. Explain what someone will be able to do after the change, how they can tell it works, and why the change matters. Then walk the reader through the repository context, the edits to make, the commands to run, and the evidence that proves success.

The executor may be able to search files, inspect code, run the project, and run tests, but must not be forced to guess hidden intent. Repeat assumptions instead of relying on implied context. If prior work matters and is not checked in, restate it inside the ExecPlan.

## Formatting Rules

When an ExecPlan is shown inline in another document or a chat response, present it as a single fenced code block labeled `md`. Do not nest additional triple-backtick fences inside it. Use indented blocks for commands, diffs, snippets, or transcripts.

When the plan is stored in its own Markdown file and the file contains only the ExecPlan, omit the outer triple backticks.

Write prose first. Lists are allowed when they improve clarity, but avoid turning the plan into a checklist-heavy outline. The one required checklist section is `Progress`, which must use checkboxes and timestamps.

Use proper Markdown headings and leave blank lines after headings so the document remains easy to scan and edit.

## Authoring Guidance

Favor observable outcomes over internal descriptions. "Visiting `http://localhost:3000/health` returns HTTP 200 and the text `ok`" is better than "add a health check route." If the work is internal-only, explain how to prove that it matters through tests, scripts, logs, or another reproducible behavior.

Be explicit about repository context. Name repository-relative paths, concrete modules, entry points, functions, commands, and working directories. If the task touches multiple areas, add a short orientation paragraph that explains how those areas fit together.

Resolve ambiguity inside the plan. Do not outsource key decisions to the future executor unless the plan also explains the decision boundary and the safe default. If you choose one approach over another, capture why.

Make repeated execution safe. If a step can be run twice, say so. If a step can fail halfway, explain how to retry safely. If a step is destructive, include the backup or rollback path.

Validation is mandatory. State the exact commands to run, what success looks like, what failure looks like, and how a newcomer can tell whether the change really works.

Capture small but useful evidence. Short command transcripts, narrow diffs, or concise log excerpts are valuable when they prove a milestone succeeded.

## Milestones

Milestones should read like a delivery story, not a project-management form. Each milestone should explain its scope, the state of the world after it completes, the commands to run, and the proof that confirms success.

Each milestone must be independently verifiable and should advance the final goal in a meaningful way. If a milestone exists only to de-risk the rest of the work, label it clearly as a prototype or spike and explain how its results change the later implementation.

## Required Living Sections

Every ExecPlan must contain and maintain these sections:

- `Progress`: A checkbox list with timestamps that reflects the real current state at every stop.
- `Surprises & Discoveries`: Unexpected behavior, constraints, bugs, or useful findings, with short evidence when possible.
- `Decision Log`: Decisions, why they were made, and who made them.
- `Outcomes & Retrospective`: What was achieved, what remains, and what was learned.

These sections are never optional. They are what make the plan restartable.

## Prototypes and Parallel Paths

It is acceptable to include additive prototype work when it reduces risk. A small spike, isolated proof of concept, or temporary parallel path can be the fastest route to a confident final implementation.

If you do this, describe exactly how to run the prototype, what question it answers, what outcome would justify keeping it, and how to retire it safely once the real path is ready.

## Skeleton for a Good ExecPlan

Use the following section layout as the starting point for every new ExecPlan in this repository.

# <Short action-oriented title>

This ExecPlan is a living document. Keep `Progress`, `Surprises & Discoveries`, `Decision Log`, and `Outcomes & Retrospective` current as work proceeds.

This plan follows `PLANS.md` at the repository root. If this plan lives under `.codex/plans/`, keep it aligned with that file whenever the plan changes.

## Purpose / Big Picture

Explain what changes for the user or operator after this work and how to see it working.

## Progress

Use timestamped checkboxes that always reflect reality.

- [ ] Example incomplete step.
- [x] (2026-04-21 15:00Z) Example completed step.
- [ ] Example partially completed step with the completed portion and remaining work called out explicitly.

## Surprises & Discoveries

Record unexpected findings with concise evidence.

- Observation: ...
  Evidence: ...

## Decision Log

Record decisions in this format.

- Decision: ...
  Rationale: ...
  Date/Author: ...

## Outcomes & Retrospective

Summarize what was delivered, what remains, and what a future contributor should know.

## Context and Orientation

Assume the reader knows nothing about this repository. Name the important files and explain how they relate to the task.

## Plan of Work

Describe the intended sequence of edits and additions in concrete prose. Name the files and the parts of those files that will change.

## Concrete Steps

State exact commands, working directories, and expected short outputs. Update this section as implementation evolves.

## Validation and Acceptance

Describe how to exercise the finished behavior and what success looks like in concrete terms.

## Idempotence and Recovery

Explain which steps are safe to repeat and how to recover from partial completion, failed migrations, or incorrect intermediate results.

## Artifacts and Notes

Include only the most useful small transcripts, snippets, or diffs that help prove the work.

## Interfaces and Dependencies

Be explicit about the libraries, services, modules, file formats, interfaces, and function signatures that matter to the implementation. Say why each dependency is being used.
