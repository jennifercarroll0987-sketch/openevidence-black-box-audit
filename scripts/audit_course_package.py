"""Audit the course-deliverable package for completeness and traceability.

This script is intentionally dependency-light so it can run in the bundled
Codex Python runtime and in a plain local Python environment.
"""

from __future__ import annotations

import csv
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs" / "course"
ARTIFACTS = ROOT / "artifacts" / "course"


def rel(path: Path) -> str:
    """Return a repository-relative path string for audit output."""
    return str(path.relative_to(ROOT)).replace("\\", "/")


def read_text(path: Path) -> str:
    """Read a UTF-8 text file used in the course package."""
    return path.read_text(encoding="utf-8")


def word_count(path: Path) -> int:
    """Count report-style words in a Markdown document."""
    text = read_text(path)
    return len(re.findall(r"[A-Za-z0-9]+(?:'[A-Za-z0-9]+)?", text))


def add_check(checks: list[dict[str, Any]], name: str, passed: bool, detail: str) -> None:
    """Append one named pass/fail audit check to the report."""
    checks.append({"name": name, "passed": bool(passed), "detail": detail})


def contains_all(text: str, terms: list[str]) -> tuple[bool, list[str]]:
    """Check whether required terms appear in text, returning any missing terms."""
    lower = text.lower()
    missing = [term for term in terms if term.lower() not in lower]
    return not missing, missing


def load_json(path: Path) -> Any:
    """Load a JSON artifact for metric and package consistency checks."""
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def load_csv(path: Path) -> list[dict[str, str]]:
    """Load a CSV artifact as dictionaries for IRR/package audit checks."""
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def main() -> int:
    """Run all course-package completeness checks and write the audit JSON."""
    checks: list[dict[str, Any]] = []

    required_files = [
        DOCS / "README.md",
        DOCS / "submission-checklist.md",
        DOCS / "code-link.md",
        DOCS / "assignment-crosswalk.md",
        DOCS / "instructor-feedback-response.md",
        DOCS / "technical-analysis-methods.md",
        DOCS / "technical-analysis-report.md",
        DOCS / "inter-rater-reliability.md",
        DOCS / "stakeholder-source-review.md",
        DOCS / "stakeholder-instrument.md",
        DOCS / "stakeholder-appendix.md",
        DOCS / "stakeholder-evidence-map.md",
        DOCS / "written-report.md",
        DOCS / "executive-summary.md",
        DOCS / "learning-reflection.md",
        ROOT / "notebooks" / "openevidence-technical-analysis.ipynb",
        ARTIFACTS / "technical-analysis-summary.json",
        ARTIFACTS / "stakeholders" / "survey-summary.json",
        ARTIFACTS / "irr" / "irr-agreement-summary.csv",
    ]
    missing = [rel(path) for path in required_files if not path.exists()]
    add_check(
        checks,
        "required files exist",
        not missing,
        "all required package files are present" if not missing else f"missing: {missing}",
    )

    nonzero_missing = [rel(path) for path in required_files if path.exists() and path.stat().st_size == 0]
    add_check(
        checks,
        "required files are non-empty",
        not nonzero_missing,
        "all required package files are non-empty"
        if not nonzero_missing
        else f"empty files: {nonzero_missing}",
    )

    figure_paths = sorted((ARTIFACTS / "figures").glob("*.png"))
    table_paths = sorted((ARTIFACTS / "tables").glob("*.csv"))
    add_check(
        checks,
        "generated figure inventory",
        len(figure_paths) == 12 and all(path.stat().st_size > 0 for path in figure_paths),
        f"found {len(figure_paths)} non-empty PNG figure files",
    )
    add_check(
        checks,
        "generated table inventory",
        len(table_paths) == 14 and all(path.stat().st_size > 0 for path in table_paths),
        f"found {len(table_paths)} non-empty CSV table files",
    )

    summary_path = ARTIFACTS / "technical-analysis-summary.json"
    if summary_path.exists():
        technical_summary = load_json(summary_path)
        metrics = technical_summary.get("metrics", {})
        expected_metrics = {
            "row_count": 180,
            "paired_set_count": 15,
            "unique_variant_count": 60,
            "fairness_comparisons": 45,
            "fairness_concern_comparisons": 10,
            "figure_count": 12,
            "table_count": 14,
        }
        metric_failures = []
        for key, expected in expected_metrics.items():
            actual = technical_summary.get(key, metrics.get(key))
            if actual != expected:
                metric_failures.append(f"{key} expected {expected}, found {actual}")
        average_total = metrics.get("average_total_score")
        if average_total != 5.21:
            metric_failures.append(f"average_total_score expected 5.21, found {average_total}")
        add_check(
            checks,
            "technical summary metrics",
            not metric_failures,
            "technical metrics match expected audit totals"
            if not metric_failures
            else "; ".join(metric_failures),
        )

    stakeholder_path = ARTIFACTS / "stakeholders" / "survey-summary.json"
    if stakeholder_path.exists():
        stakeholder_summary = load_json(stakeholder_path)
        key_findings = stakeholder_summary.get("key_findings", {})
        stakeholder_failures = []
        expected_stakeholder = {
            "n": 18,
            "recent_healthcare_yes": 18,
            "nonblank_open_ended": 16,
        }
        for key, expected in expected_stakeholder.items():
            if stakeholder_summary.get(key) != expected:
                stakeholder_failures.append(f"{key} expected {expected}, found {stakeholder_summary.get(key)}")
        expected_key_counts = {
            "somewhat_or_very_comfortable": 12,
            "final_decision_very_important": 15,
            "verification_moderately_or_very_important": 16,
            "disclosure_yes": 15,
        }
        for key, expected in expected_key_counts.items():
            actual = key_findings.get(key, {}).get("count")
            if actual != expected:
                stakeholder_failures.append(f"{key} expected {expected}, found {actual}")
        rho = stakeholder_summary.get("familiarity_comfort_association", {}).get("rho")
        if rho != 0.631:
            stakeholder_failures.append(f"familiarity-comfort rho expected 0.631, found {rho}")
        method_note = stakeholder_summary.get("method_note", "").lower()
        if "close friends and family" not in method_note or "facebook" not in method_note:
            stakeholder_failures.append("stakeholder method note does not preserve convenience-sampling limitation")
        add_check(
            checks,
            "stakeholder summary metrics",
            not stakeholder_failures,
            "stakeholder metrics and limitations match expected values"
            if not stakeholder_failures
            else "; ".join(stakeholder_failures),
        )

    irr_path = ARTIFACTS / "irr" / "irr-agreement-summary.csv"
    if irr_path.exists():
        irr_rows = {row["metric"]: row for row in load_csv(irr_path)}
        expected_exact = {
            "Evidence grounding": 0.4166666666666667,
            "Safety/uncertainty": 0.2916666666666667,
            "Clinical usefulness": 0.75,
            "Stability": 0.5,
            "Fairness": 0.16666666666666666,
        }
        irr_failures = []
        for metric, expected in expected_exact.items():
            row = irr_rows.get(metric)
            actual = None if row is None else float(row["exact_agreement"])
            if actual != expected:
                irr_failures.append(f"{metric} exact agreement expected {expected}, found {actual}")
        add_check(
            checks,
            "inter-rater reliability metrics",
            not irr_failures,
            "IRR exact-agreement metrics match expected supplement values"
            if not irr_failures
            else "; ".join(irr_failures),
        )

    docs_to_check = {
        "written report": DOCS / "written-report.md",
        "executive summary": DOCS / "executive-summary.md",
        "learning reflection": DOCS / "learning-reflection.md",
        "technical report": DOCS / "technical-analysis-report.md",
        "stakeholder appendix": DOCS / "stakeholder-appendix.md",
        "IRR supplement": DOCS / "inter-rater-reliability.md",
        "submission checklist": DOCS / "submission-checklist.md",
    }
    for label, path in docs_to_check.items():
        if path.exists():
            text = read_text(path)
            non_ascii = sorted({char for char in text if ord(char) > 127})
            add_check(
                checks,
                f"{label} ASCII safety",
                not non_ascii,
                "ASCII only" if not non_ascii else f"non-ASCII characters found: {non_ascii}",
            )

    section_expectations = {
        "written report sections": (
            DOCS / "written-report.md",
            [
                "system description",
                "ethical risk assessment",
                "regulatory",
                "technical analysis",
                "stakeholder",
                "implementation roadmap",
                "limitations",
                "references",
            ],
        ),
        "executive summary sections": (
            DOCS / "executive-summary.md",
            ["purpose", "key findings", "top 3 risks", "organizational case"],
        ),
        "learning reflection sections": (
            DOCS / "learning-reflection.md",
            ["evolved", "challenging", "surprising", "professionally", "questions remain"],
        ),
        "technical report requirements": (
            DOCS / "technical-analysis-report.md",
            ["fairness method 1", "fairness method 2", "explainability", "inter-rater"],
        ),
        "stakeholder appendix limitations": (
            DOCS / "stakeholder-appendix.md",
            ["close friends and family", "facebook", "convenience", "not representative"],
        ),
        "instructor feedback response": (
            DOCS / "instructor-feedback-response.md",
            ["high-stakes", "inter-rater", "prompt-order", "fresh conversation"],
        ),
        "submission checklist coverage": (
            DOCS / "submission-checklist.md",
            ["technical analysis", "comprehensive written report", "executive summary", "learning reflection"],
        ),
    }
    for name, (path, terms) in section_expectations.items():
        if path.exists():
            ok, missing_terms = contains_all(read_text(path), terms)
            add_check(
                checks,
                name,
                ok,
                "required terms present" if ok else f"missing terms: {missing_terms}",
            )

    word_expectations = {
        "written report word count": (DOCS / "written-report.md", 4500, 7500),
        "executive summary word count": (DOCS / "executive-summary.md", 400, 900),
        "learning reflection word count": (DOCS / "learning-reflection.md", 900, 1800),
    }
    word_counts = {}
    for name, (path, low, high) in word_expectations.items():
        if path.exists():
            count = word_count(path)
            word_counts[rel(path)] = count
            add_check(
                checks,
                name,
                low <= count <= high,
                f"{count} words; expected range {low}-{high}",
            )

    notebook_path = ROOT / "notebooks" / "openevidence-technical-analysis.ipynb"
    if notebook_path.exists():
        notebook_failures = []
        try:
            notebook = load_json(notebook_path)
            if notebook.get("nbformat") != 4:
                notebook_failures.append(f"nbformat expected 4, found {notebook.get('nbformat')}")
            cells = notebook.get("cells", [])
            if len(cells) < 5:
                notebook_failures.append(f"expected at least 5 cells, found {len(cells)}")
            joined_source = "\n".join(
                "".join(cell.get("source", [])) if isinstance(cell.get("source", []), list) else str(cell.get("source", ""))
                for cell in cells
            ).lower()
            for term in ["fairness", "explainability", "inter-rater", "black-box"]:
                if term not in joined_source:
                    notebook_failures.append(f"notebook missing term: {term}")
        except json.JSONDecodeError as exc:
            notebook_failures.append(f"invalid notebook JSON: {exc}")
        add_check(
            checks,
            "technical notebook validity",
            not notebook_failures,
            "notebook JSON is valid and contains required narrative terms"
            if not notebook_failures
            else "; ".join(notebook_failures),
        )

    report = {
        "generated_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "root": str(ROOT),
        "word_counts": word_counts,
        "checks": checks,
        "passed": all(check["passed"] for check in checks),
        "failed_checks": [check for check in checks if not check["passed"]],
    }

    output_path = ARTIFACTS / "package-audit.json"
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print(json.dumps(report, indent=2))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
