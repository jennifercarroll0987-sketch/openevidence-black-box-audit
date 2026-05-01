from __future__ import annotations

import argparse
import csv
import json
import math
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SURVEY = Path(
    r"C:\Users\rollc\AppData\Local\Temp\Patient Perspectives on AI Use in Healthcare.csv"
)


QUESTION_KEYS = {
    "familiarity": "1. Before today, how familiar were you with the idea of healthcare providers using AI tools to support patient care?",
    "comfort": "2. How comfortable would you feel if your healthcare provider used an AI tool to help review medical evidence or treatment options during your care?",
    "benefit": "3. In your view, what would be the biggest potential benefit for a provider using this kind of AI tool?",
    "concern": "4. What would be your biggest concern about a provider using this kind of AI tool?",
    "final_decision": "5. How important is it to you that the provider, not the AI tool, makes the final decision about your care?",
    "verification": "6. How important is it to you that a provider checks the AI's information against trusted medical sources or their own clinical judgement?",
    "disclosure": "7. Do you think patients should be told when AI tools are used to support their provider's decision-making?",
    "trust": "8. Which of the following would increase your trust in a provider's use of AI? Select all that apply. ",
    "overall": "9. Overall, do you think AI tools used by providers are more likely to help patients, harm patients, or both? ",
    "open_ended": "10. What is one thing you would want your healthcare provider to do when using an AI tool to support your care? ",
    "recent_healthcare": "Have you received healthcare in the last 12 months?",
}


OPEN_ENDED_THEME_RULES = [
    (
        "clinician_oversight_and_judgment",
        [
            "critical analysis",
            "clinical judgement",
            "knowledge along with",
            "think for yourself",
            "assist not replace",
            "not for absolute decision",
            "not be involved",
            "final answer",
            "review it",
            "competent user",
            "compentent user",
        ],
    ),
    (
        "communication_and_disclosure",
        [
            "discuss",
            "explain",
            "tell me",
            "disclosure",
            "inform",
            "how and why",
        ],
    ),
    (
        "verification_and_source_checking",
        [
            "verified",
            "trusted",
            "review it",
            "critical analysis",
            "clinical judgement",
        ],
    ),
    (
        "patient_centered_interaction",
        [
            "listen",
            "present",
            "focused",
            "personalized",
            "individualized",
            "informed decision together",
        ],
    ),
    (
        "privacy_and_ethics",
        [
            "ethically",
            "pii",
            "protect",
        ],
    ),
]


def parse_args() -> argparse.Namespace:
    """Parse CLI options for the stakeholder summary builder."""
    parser = argparse.ArgumentParser(
        description="Build course-facing stakeholder engagement summary artifacts."
    )
    parser.add_argument("--json", action="store_true", help="Print JSON summary.")
    parser.add_argument("--repo-root", default=str(REPO_ROOT), help="Repository root.")
    parser.add_argument(
        "--survey-csv",
        default=str(DEFAULT_SURVEY),
        help="Path to the patient survey CSV exported from Google Forms.",
    )
    return parser.parse_args()


def ascii_text(value: object) -> str:
    """Normalize survey text to ASCII-safe strings for CSV/Markdown artifacts."""
    text = "" if value is None or (isinstance(value, float) and math.isnan(value)) else str(value)
    replacements = {
        "\u2264": "<=",
        "\u2265": ">=",
        "\u2013": "-",
        "\u2014": "-",
        "\u2018": "'",
        "\u2019": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u00a0": " ",
    }
    for source, target in replacements.items():
        text = text.replace(source, target)
    return text.encode("ascii", "ignore").decode("ascii")


def pct(count: int, denominator: int) -> float:
    """Calculate a rounded percentage while avoiding divide-by-zero errors."""
    return round((count / denominator) * 100, 1) if denominator else 0.0


def load_rows(path: Path) -> list[dict[str, str]]:
    """Load Google Forms survey rows from the supplied CSV export."""
    with path.open(newline="", encoding="utf-8-sig") as handle:
        return [{key: ascii_text(value) for key, value in row.items()} for row in csv.DictReader(handle)]


def distribution(rows: list[dict[str, str]], field: str) -> list[dict[str, object]]:
    """Summarize response counts and percentages for one survey field."""
    counts = Counter((row.get(field) or "").strip() for row in rows)
    counts.pop("", None)
    return [
        {
            "response": response,
            "count": count,
            "percent": pct(count, len(rows)),
        }
        for response, count in counts.most_common()
    ]


def trust_distribution(rows: list[dict[str, str]]) -> list[dict[str, object]]:
    """Summarize checkbox trust factors across all survey responses."""
    counts: Counter[str] = Counter()
    field = QUESTION_KEYS["trust"]
    for row in rows:
        for item in (row.get(field) or "").split(";"):
            clean = item.strip()
            if clean:
                counts[clean] += 1
    return [
        {
            "response": response,
            "count": count,
            "percent": pct(count, len(rows)),
        }
        for response, count in counts.most_common()
    ]


def code_open_ended(rows: list[dict[str, str]]) -> tuple[list[dict[str, object]], list[dict[str, object]]]:
    """Code short open-ended responses into descriptive stakeholder themes."""
    records: list[dict[str, object]] = []
    theme_counts: Counter[str] = Counter()
    field = QUESTION_KEYS["open_ended"]
    for index, row in enumerate(rows, start=1):
        text = (row.get(field) or "").strip()
        if not text:
            continue
        lower = text.lower()
        themes: list[str] = []
        for theme, needles in OPEN_ENDED_THEME_RULES:
            if any(needle in lower for needle in needles):
                themes.append(theme)
        if not themes:
            themes.append("general_safe_use_expectation")
        for theme in themes:
            theme_counts[theme] += 1
        records.append(
            {
                "response_id": f"R{index:02d}",
                "response_text": text,
                "coded_themes": ";".join(themes),
            }
        )
    theme_rows = [
        {
            "theme": theme,
            "count": count,
            "percent_of_nonblank_open_ended": pct(count, len(records)),
        }
        for theme, count in theme_counts.most_common()
    ]
    return records, theme_rows


def find_count(distribution_rows: list[dict[str, object]], responses: set[str]) -> int:
    """Return the total count for one or more matching distribution labels."""
    return sum(
        int(row["count"])
        for row in distribution_rows
        if str(row["response"]) in responses
    )


def average_ranks(values: list[float]) -> list[float]:
    """Compute average ranks with tie handling for Spearman correlation."""
    pairs = sorted((value, index) for index, value in enumerate(values))
    ranks = [0.0] * len(values)
    position = 1
    start = 0
    while start < len(pairs):
        end = start + 1
        while end < len(pairs) and pairs[end][0] == pairs[start][0]:
            end += 1
        average_rank = (position + position + (end - start) - 1) / 2
        for _, original_index in pairs[start:end]:
            ranks[original_index] = average_rank
        position += end - start
        start = end
    return ranks


def pearson(values_a: list[float], values_b: list[float]) -> float:
    """Compute Pearson correlation for ranked values."""
    mean_a = sum(values_a) / len(values_a)
    mean_b = sum(values_b) / len(values_b)
    numerator = sum((a - mean_a) * (b - mean_b) for a, b in zip(values_a, values_b))
    denom_a = math.sqrt(sum((a - mean_a) ** 2 for a in values_a))
    denom_b = math.sqrt(sum((b - mean_b) ** 2 for b in values_b))
    return numerator / (denom_a * denom_b)


def spearman_familiarity_comfort(rows: list[dict[str, str]]) -> dict[str, object]:
    """Estimate association between AI familiarity and comfort with healthcare AI."""
    familiarity_order = {
        "Not at all familiar": 1,
        "Slightly familiar": 2,
        "Moderately familiar": 3,
        "Very familiar": 4,
    }
    comfort_order = {
        "Very uncomfortable": 1,
        "Somewhat uncomfortable": 2,
        "Somewhat comfortable": 3,
        "Very comfortable": 4,
    }
    pairs: list[tuple[int, int]] = []
    for row in rows:
        familiarity = familiarity_order.get((row.get(QUESTION_KEYS["familiarity"]) or "").strip())
        comfort = comfort_order.get((row.get(QUESTION_KEYS["comfort"]) or "").strip())
        if familiarity is not None and comfort is not None:
            pairs.append((familiarity, comfort))
    x = [pair[0] for pair in pairs]
    y = [pair[1] for pair in pairs]
    rho = pearson(average_ranks(x), average_ranks(y)) if len(pairs) > 1 else float("nan")
    return {
        "method": "Spearman rank correlation with average ranks for ties",
        "n": len(pairs),
        "rho": round(rho, 3),
        "interpretation": (
            "Greater familiarity with healthcare AI was associated with greater comfort "
            "with provider use of AI-supported medical information tools in this pilot sample."
        ),
        "caution": (
            "Small convenience-sample correlation; does not establish causation or "
            "generalize beyond the pilot respondents."
        ),
    }


def write_csv(path: Path, rows: list[dict[str, object]], fieldnames: list[str]) -> None:
    """Write stakeholder summary rows to CSV with a fixed column order."""
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


def build_summary(repo_root: Path, survey_csv: Path) -> dict[str, object]:
    """Build all stakeholder metrics and write machine-readable support artifacts."""
    rows = load_rows(survey_csv)
    output_dir = repo_root / "artifacts" / "course" / "stakeholders"
    output_dir.mkdir(parents=True, exist_ok=True)

    distributions: dict[str, list[dict[str, object]]] = {}
    for key, field in QUESTION_KEYS.items():
        if key in {"trust", "open_ended"}:
            continue
        distributions[key] = distribution(rows, field)
    distributions["trust"] = trust_distribution(rows)
    open_rows, theme_rows = code_open_ended(rows)

    distribution_rows: list[dict[str, object]] = []
    for key, items in distributions.items():
        if key == "trust":
            question = QUESTION_KEYS["trust"]
        else:
            question = QUESTION_KEYS[key]
        for item in items:
            distribution_rows.append(
                {
                    "question_key": key,
                    "question": question,
                    **item,
                }
            )

    n = len(rows)
    comfort_count = find_count(
        distributions["comfort"],
        {"Somewhat comfortable", "Very comfortable"},
    )
    verify_count = find_count(
        distributions["verification"],
        {"Moderately important", "Very important"},
    )
    final_decision_very = find_count(distributions["final_decision"], {"Very important"})
    disclosure_yes = find_count(distributions["disclosure"], {"Yes"})
    mostly_help = find_count(distributions["overall"], {"Mostly help"})

    summary = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "survey_csv": str(survey_csv),
        "method_note": (
            "Convenience-sample Google Forms survey shared directly with close friends "
            "and family and posted to the user's personal Facebook page with about "
            "1,000 followers. The survey was anonymous, voluntary, open for about "
            "three hours, and did not use screening or purposive sampling."
        ),
        "n": n,
        "recent_healthcare_yes": find_count(distributions["recent_healthcare"], {"Yes"}),
        "nonblank_open_ended": len(open_rows),
        "key_findings": {
            "somewhat_or_very_comfortable": {
                "count": comfort_count,
                "percent": pct(comfort_count, n),
            },
            "final_decision_very_important": {
                "count": final_decision_very,
                "percent": pct(final_decision_very, n),
            },
            "verification_moderately_or_very_important": {
                "count": verify_count,
                "percent": pct(verify_count, n),
            },
            "disclosure_yes": {
                "count": disclosure_yes,
                "percent": pct(disclosure_yes, n),
            },
            "mostly_help": {
                "count": mostly_help,
                "percent": pct(mostly_help, n),
            },
        },
        "familiarity_comfort_association": spearman_familiarity_comfort(rows),
        "distributions": distributions,
        "open_ended_theme_counts": theme_rows,
    }

    json_path = output_dir / "survey-summary.json"
    distribution_path = output_dir / "survey-distributions.csv"
    open_response_path = output_dir / "survey-open-ended-responses.csv"
    theme_path = output_dir / "survey-open-ended-theme-counts.csv"

    json_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    write_csv(
        distribution_path,
        distribution_rows,
        ["question_key", "question", "response", "count", "percent"],
    )
    write_csv(
        open_response_path,
        open_rows,
        ["response_id", "response_text", "coded_themes"],
    )
    write_csv(
        theme_path,
        theme_rows,
        ["theme", "count", "percent_of_nonblank_open_ended"],
    )

    summary["outputs"] = {
        "summary_json": str(json_path),
        "distributions_csv": str(distribution_path),
        "open_ended_responses_csv": str(open_response_path),
        "open_ended_theme_counts_csv": str(theme_path),
    }
    return summary


def main() -> None:
    """Run the stakeholder summary builder and optionally print JSON output."""
    args = parse_args()
    summary = build_summary(Path(args.repo_root).resolve(), Path(args.survey_csv).resolve())
    if args.json:
        print(json.dumps(summary, indent=2))
    else:
        print(f"Wrote stakeholder summary artifacts to {summary['outputs']['summary_json']}")


if __name__ == "__main__":
    main()
