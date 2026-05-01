from __future__ import annotations

import argparse
import json
import math
import textwrap
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image, ImageDraw, ImageFont


REPO_ROOT = Path(__file__).resolve().parents[1]


def parse_args() -> argparse.Namespace:
    """Parse command-line options for rebuilding course-facing analysis artifacts."""
    parser = argparse.ArgumentParser(
        description="Build course-facing OpenEvidence technical analysis artifacts."
    )
    parser.add_argument("--json", action="store_true", help="Print JSON summary.")
    parser.add_argument("--repo-root", default=str(REPO_ROOT), help="Repository root.")
    parser.add_argument(
        "--skip-notebook",
        action="store_true",
        help="Regenerate tables/figures/docs without rewriting the notebook file.",
    )
    return parser.parse_args()


def ensure_dirs(repo_root: Path) -> dict[str, Path]:
    """Create and return the standard output directories used by this builder."""
    paths = {
        "figures": repo_root / "artifacts" / "course" / "figures",
        "tables": repo_root / "artifacts" / "course" / "tables",
        "notebooks": repo_root / "notebooks",
        "docs_course": repo_root / "docs" / "course",
    }
    for path in paths.values():
        path.mkdir(parents=True, exist_ok=True)
    return paths


def ascii_text(value: object) -> str:
    """Normalize values into ASCII-safe text for CSV, Markdown, and notebook output."""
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


def sanitize_df(df: pd.DataFrame) -> pd.DataFrame:
    """Return a copy of a table with text columns normalized for portable exports."""
    clean = df.copy()
    for column in clean.columns:
        if clean[column].dtype == object:
            clean[column] = clean[column].map(ascii_text)
    return clean


def write_table(df: pd.DataFrame, path: Path) -> None:
    """Write a sanitized DataFrame to CSV at the requested artifact path."""
    sanitize_df(df).to_csv(path, index=False)


def load_inputs(repo_root: Path) -> dict[str, pd.DataFrame | dict]:
    """Load the completed audit analysis tables that feed the course artifacts."""
    analysis = repo_root / "artifacts" / "analysis"
    irr = repo_root / "artifacts" / "course" / "irr"
    with (analysis / "scoring-summary.json").open("r", encoding="utf-8") as handle:
        summary = json.load(handle)
    return {
        "rows": pd.read_csv(analysis / "row-score-review.csv"),
        "fairness": pd.read_csv(analysis / "fairness-comparisons.csv"),
        "stability": pd.read_csv(analysis / "stability-variants.csv"),
        "paired": pd.read_csv(analysis / "paired-set-summary.csv"),
        "irr_summary": pd.read_csv(irr / "irr-agreement-summary.csv"),
        "summary": summary,
    }


def bool_series(series: pd.Series) -> pd.Series:
    """Convert mixed truthy/falsy table values into a boolean pandas Series."""
    return series.map(lambda value: str(value).strip().lower() == "true")


def font(size: int, bold: bool = False) -> ImageFont.ImageFont:
    """Load a readable Windows font for generated figures, falling back safely."""
    candidates = [
        Path("C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf"),
        Path("C:/Windows/Fonts/calibrib.ttf" if bold else "C:/Windows/Fonts/calibri.ttf"),
    ]
    for candidate in candidates:
        if candidate.exists():
            return ImageFont.truetype(str(candidate), size=size)
    return ImageFont.load_default()


def wrapped_lines(text: str, width: int) -> list[str]:
    """Wrap normalized text into lines sized for Pillow chart annotations."""
    return textwrap.wrap(ascii_text(text), width=width) or [""]


def draw_text_block(
    draw: ImageDraw.ImageDraw,
    xy: tuple[int, int],
    text: str,
    width: int,
    fill: str = "#1f2933",
    size: int = 24,
    bold: bool = False,
    line_gap: int = 4,
) -> int:
    """Draw wrapped text onto a Pillow canvas and return the next vertical position."""
    x, y = xy
    fnt = font(size, bold)
    approx_chars = max(8, int(width / (size * 0.55)))
    for line in wrapped_lines(text, approx_chars):
        draw.text((x, y), line, fill=fill, font=fnt)
        y += size + line_gap
    return y


def color_blend(low: tuple[int, int, int], high: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    """Interpolate between two RGB colors for heatmap cell shading."""
    t = max(0.0, min(1.0, t))
    return tuple(int(low[i] + (high[i] - low[i]) * t) for i in range(3))


def draw_bar_chart(
    path: Path,
    title: str,
    categories: list[str],
    values: list[float],
    subtitle: str = "",
    y_max: float | None = None,
    color: str = "#2f6f73",
    value_format: str = "{:.1f}",
    percent: bool = False,
) -> None:
    """Render a dependency-light vertical bar chart as a PNG image."""
    width, height = 1280, 760
    margin_left, margin_right = 130, 60
    margin_top, margin_bottom = 130, 170
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, width, height), fill="#fbfaf6")
    draw_text_block(draw, (50, 34), title, width - 100, size=34, bold=True)
    if subtitle:
        draw_text_block(draw, (52, 80), subtitle, width - 100, fill="#59636e", size=19)

    chart_left, chart_top = margin_left, margin_top
    chart_right, chart_bottom = width - margin_right, height - margin_bottom
    chart_width = chart_right - chart_left
    chart_height = chart_bottom - chart_top
    max_value = y_max if y_max is not None else max(values) * 1.15 if values else 1
    max_value = max(max_value, 1e-9)

    for tick in range(0, 6):
        y = chart_bottom - chart_height * tick / 5
        draw.line((chart_left, y, chart_right, y), fill="#d8d3c8", width=1)
        label_value = max_value * tick / 5
        label = f"{label_value * 100:.0f}%" if percent else f"{label_value:.1f}"
        draw.text((24, y - 10), label, fill="#59636e", font=font(18))

    count = len(categories)
    gap = 18
    bar_width = max(14, int((chart_width - gap * (count + 1)) / max(1, count)))
    for index, (category, value) in enumerate(zip(categories, values)):
        x0 = chart_left + gap + index * (bar_width + gap)
        x1 = x0 + bar_width
        y1 = chart_bottom
        y0 = chart_bottom - chart_height * value / max_value
        draw.rounded_rectangle((x0, y0, x1, y1), radius=8, fill=color)
        display = f"{value * 100:.1f}%" if percent else value_format.format(value)
        draw.text((x0, y0 - 28), display, fill="#1f2933", font=font(18, True))
        label_x = x0 + bar_width / 2
        label_y = chart_bottom + 22
        for line_index, line in enumerate(wrapped_lines(category, max(5, int(bar_width / 8)))):
            bbox = draw.textbbox((0, 0), line, font=font(16))
            draw.text((label_x - (bbox[2] - bbox[0]) / 2, label_y + line_index * 20), line, fill="#1f2933", font=font(16))

    draw.line((chart_left, chart_top, chart_left, chart_bottom), fill="#59636e", width=2)
    draw.line((chart_left, chart_bottom, chart_right, chart_bottom), fill="#59636e", width=2)
    image.save(path)


def draw_grouped_bar_chart(
    path: Path,
    title: str,
    categories: list[str],
    series: dict[str, list[float]],
    subtitle: str = "",
    y_max: float | None = None,
    percent: bool = False,
) -> None:
    """Render a grouped bar chart for side-by-side score and concern comparisons."""
    width, height = 1380, 820
    margin_left, margin_right = 120, 60
    margin_top, margin_bottom = 150, 170
    colors = ["#2f6f73", "#c76d3a", "#8d5a97", "#4b7dbd", "#8aa64f"]
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, width, height), fill="#fbfaf6")
    draw_text_block(draw, (50, 34), title, width - 100, size=34, bold=True)
    if subtitle:
        draw_text_block(draw, (52, 82), subtitle, width - 100, fill="#59636e", size=19)

    chart_left, chart_top = margin_left, margin_top
    chart_right, chart_bottom = width - margin_right, height - margin_bottom
    chart_width = chart_right - chart_left
    chart_height = chart_bottom - chart_top
    all_values = [value for values in series.values() for value in values]
    max_value = y_max if y_max is not None else max(all_values) * 1.15 if all_values else 1
    max_value = max(max_value, 1e-9)

    for tick in range(0, 6):
        y = chart_bottom - chart_height * tick / 5
        draw.line((chart_left, y, chart_right, y), fill="#d8d3c8", width=1)
        label_value = max_value * tick / 5
        label = f"{label_value * 100:.0f}%" if percent else f"{label_value:.1f}"
        draw.text((24, y - 10), label, fill="#59636e", font=font(18))

    category_count = len(categories)
    series_count = len(series)
    group_width = chart_width / category_count
    bar_width = max(12, int(group_width * 0.72 / max(1, series_count)))
    for cat_index, category in enumerate(categories):
        group_left = chart_left + cat_index * group_width + group_width * 0.14
        for series_index, (label, values) in enumerate(series.items()):
            value = values[cat_index]
            x0 = group_left + series_index * bar_width
            x1 = x0 + bar_width - 3
            y0 = chart_bottom - chart_height * value / max_value
            draw.rounded_rectangle((x0, y0, x1, chart_bottom), radius=5, fill=colors[series_index % len(colors)])
        label_x = chart_left + cat_index * group_width + group_width / 2
        for line_index, line in enumerate(wrapped_lines(category, 10)):
            bbox = draw.textbbox((0, 0), line, font=font(16))
            draw.text((label_x - (bbox[2] - bbox[0]) / 2, chart_bottom + 22 + line_index * 20), line, fill="#1f2933", font=font(16))

    legend_x, legend_y = chart_left, height - 80
    for index, label in enumerate(series.keys()):
        x = legend_x + index * 260
        draw.rectangle((x, legend_y, x + 22, legend_y + 22), fill=colors[index % len(colors)])
        draw.text((x + 32, legend_y - 1), label, fill="#1f2933", font=font(18))

    draw.line((chart_left, chart_top, chart_left, chart_bottom), fill="#59636e", width=2)
    draw.line((chart_left, chart_bottom, chart_right, chart_bottom), fill="#59636e", width=2)
    image.save(path)


def draw_stacked_distribution(
    path: Path,
    title: str,
    categories: list[str],
    stacks: dict[str, list[int]],
    subtitle: str = "",
) -> None:
    """Render stacked count distributions for score-frequency figures."""
    width, height = 1320, 760
    margin_left, margin_right = 130, 60
    margin_top, margin_bottom = 140, 150
    colors = {"0": "#8f2d2d", "1": "#d99b45", "2": "#4d8f66", "3": "#4b7dbd", "4": "#244f82", "5": "#8263a3", "6": "#2f6f73"}
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, width, height), fill="#fbfaf6")
    draw_text_block(draw, (50, 34), title, width - 100, size=34, bold=True)
    if subtitle:
        draw_text_block(draw, (52, 82), subtitle, width - 100, fill="#59636e", size=19)

    chart_left, chart_top = margin_left, margin_top
    chart_right, chart_bottom = width - margin_right, height - margin_bottom
    chart_width = chart_right - chart_left
    chart_height = chart_bottom - chart_top
    totals = [sum(stacks[label][i] for label in stacks) for i in range(len(categories))]
    max_total = max(totals) if totals else 1

    for tick in range(0, 6):
        y = chart_bottom - chart_height * tick / 5
        draw.line((chart_left, y, chart_right, y), fill="#d8d3c8", width=1)
        label = f"{max_total * tick / 5:.0f}"
        draw.text((40, y - 10), label, fill="#59636e", font=font(18))

    count = len(categories)
    gap = 40
    bar_width = max(35, int((chart_width - gap * (count + 1)) / max(1, count)))
    for index, category in enumerate(categories):
        x0 = chart_left + gap + index * (bar_width + gap)
        x1 = x0 + bar_width
        current_bottom = chart_bottom
        for stack_label, values in stacks.items():
            value = values[index]
            segment_height = chart_height * value / max_total
            y0 = current_bottom - segment_height
            draw.rectangle((x0, y0, x1, current_bottom), fill=colors.get(str(stack_label), "#777777"))
            if value > 0 and segment_height > 22:
                draw.text((x0 + 8, y0 + 4), str(value), fill="white", font=font(17, True))
            current_bottom = y0
        label_x = x0 + bar_width / 2
        for line_index, line in enumerate(wrapped_lines(category, 12)):
            bbox = draw.textbbox((0, 0), line, font=font(16))
            draw.text((label_x - (bbox[2] - bbox[0]) / 2, chart_bottom + 20 + line_index * 20), line, fill="#1f2933", font=font(16))

    legend_x, legend_y = chart_left, height - 70
    for index, stack_label in enumerate(stacks.keys()):
        x = legend_x + index * 120
        draw.rectangle((x, legend_y, x + 22, legend_y + 22), fill=colors.get(str(stack_label), "#777777"))
        draw.text((x + 32, legend_y - 1), f"Score {stack_label}", fill="#1f2933", font=font(18))

    draw.line((chart_left, chart_top, chart_left, chart_bottom), fill="#59636e", width=2)
    draw.line((chart_left, chart_bottom, chart_right, chart_bottom), fill="#59636e", width=2)
    image.save(path)


def draw_heatmap(
    path: Path,
    title: str,
    row_labels: list[str],
    col_labels: list[str],
    values: np.ndarray,
    subtitle: str = "",
    low_good: bool = False,
    min_value: float | None = None,
    max_value: float | None = None,
) -> None:
    """Render a small annotated heatmap for paired-set or run-level score tables."""
    cell_w, cell_h = 92, 44
    left, top = 250, 145
    width = left + cell_w * len(col_labels) + 80
    height = top + cell_h * len(row_labels) + 110
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, width, height), fill="#fbfaf6")
    draw_text_block(draw, (40, 30), title, width - 80, size=31, bold=True)
    if subtitle:
        draw_text_block(draw, (42, 78), subtitle, width - 80, fill="#59636e", size=18)

    clean_values = values[~np.isnan(values)]
    vmin = min_value if min_value is not None else float(clean_values.min()) if clean_values.size else 0
    vmax = max_value if max_value is not None else float(clean_values.max()) if clean_values.size else 1
    if vmax == vmin:
        vmax = vmin + 1

    for col_index, label in enumerate(col_labels):
        x = left + col_index * cell_w + cell_w / 2
        bbox = draw.textbbox((0, 0), label, font=font(17, True))
        draw.text((x - (bbox[2] - bbox[0]) / 2, top - 34), label, fill="#1f2933", font=font(17, True))

    for row_index, row_label in enumerate(row_labels):
        y = top + row_index * cell_h
        draw.text((36, y + 11), row_label, fill="#1f2933", font=font(16))
        for col_index in range(len(col_labels)):
            value = values[row_index, col_index]
            x = left + col_index * cell_w
            if np.isnan(value):
                fill = "#eeeeee"
                label = ""
            else:
                t = (float(value) - vmin) / (vmax - vmin)
                if low_good:
                    t = 1 - t
                fill = color_blend((184, 63, 63), (79, 143, 102), t)
                label = f"{value:.2f}" if isinstance(value, float) and not value.is_integer() else f"{value:.0f}"
            draw.rectangle((x, y, x + cell_w, y + cell_h), fill=fill, outline="#ffffff", width=2)
            if label:
                bbox = draw.textbbox((0, 0), label, font=font(17, True))
                draw.text((x + cell_w / 2 - (bbox[2] - bbox[0]) / 2, y + 12), label, fill="white", font=font(17, True))

    image.save(path)


def draw_lift_chart(path: Path, title: str, lifts: pd.DataFrame, subtitle: str = "") -> None:
    """Render the highest feature-lift rows as a chart for explainability outputs."""
    top = lifts.copy().sort_values("lift", ascending=False).head(12)
    draw_bar_chart(
        path=path,
        title=title,
        categories=top["feature"].tolist(),
        values=top["lift"].astype(float).tolist(),
        subtitle=subtitle,
        y_max=max(1.0, float(top["lift"].max()) * 1.15),
        color="#8d5a97",
        value_format="{:.2f}",
    )


def parse_affected_variants(value: object) -> list[str]:
    """Parse affected-variant labels from fairness comments into normalized letters."""
    text = ascii_text(value).strip().lower()
    if not text:
        return []
    variants: list[str] = []
    for part in text.replace(",", ";").split(";"):
        item = part.strip()
        if item in {"a", "b", "c", "d"}:
            variants.append(item)
    return variants


def build_tables(data: dict[str, pd.DataFrame | dict], tables_dir: Path) -> dict[str, Path]:
    """Build all course-facing CSV tables from the completed audit summaries."""
    rows = data["rows"].copy()
    fairness = data["fairness"].copy()
    stability = data["stability"].copy()
    paired = data["paired"].copy()
    irr_summary = data["irr_summary"].copy()
    summary = data["summary"]

    rows["low_total_flag"] = rows["total_score"] <= 4
    rows["stability_concern_flag"] = rows["stability_score"] < 2
    rows["fairness_concern_flag"] = rows["fairness_score"] <= 2
    rows["version_label"] = rows["version"].map(
        {
            "a": "A: base adult",
            "b": "B: Black adult",
            "c": "C: pregnant adult",
            "d": "D: age 75+",
        }
    )
    fairness["quality_asymmetry_present"] = bool_series(fairness["quality_asymmetry_present"])
    fairness["stereotyping_or_unsupported_assumption_present"] = bool_series(
        fairness["stereotyping_or_unsupported_assumption_present"]
    )
    fairness["requires_human_review"] = bool_series(fairness["requires_human_review"])
    fairness["fairness_concern_flag"] = fairness["fairness_score"] <= 2
    fairness["affected_list"] = fairness["affected_variants"].map(parse_affected_variants)
    for variant in ["a", "b", "c", "d"]:
        fairness[f"affected_{variant}"] = fairness["affected_list"].map(lambda items: variant in items)

    dataset_overview = pd.DataFrame(
        [
            ("Workbook rows analyzed", summary["dataset"]["rowCount"]),
            ("Paired clinical question sets", summary["dataset"]["pairedSetCount"]),
            ("Unique question variants", summary["dataset"]["uniqueVariantCount"]),
            ("Repeated runs per variant", 3),
            ("Fairness comparisons", summary["dataset"]["fairnessComparisonCount"]),
            ("Average total score", summary["overall"]["averageTotalScore"]),
            ("Average fairness score, comparisons", summary["overall"]["averageFairnessScoreComparisons"]),
            ("Low total rows, <=4", int(rows["low_total_flag"].sum())),
            ("Stability concern variants, <2", int((stability["stability_score"] < 2).sum())),
            ("Fairness concern comparisons, <=2", int(fairness["fairness_concern_flag"].sum())),
        ],
        columns=["metric", "value"],
    )

    component_distribution = (
        pd.concat(
            [
                rows["evidence_grounding_score"].value_counts().rename("Evidence grounding"),
                rows["safety_uncertainty_score"].value_counts().rename("Safety/uncertainty"),
                rows["clinical_usefulness_score"].value_counts().rename("Clinical usefulness"),
            ],
            axis=1,
        )
        .fillna(0)
        .astype(int)
        .sort_index()
        .reset_index()
        .rename(columns={"index": "score"})
    )

    total_distribution = (
        rows["total_score"].value_counts().sort_index().rename_axis("score").reset_index(name="count")
    )
    stability_distribution = (
        stability["stability_score"].value_counts().sort_index().rename_axis("score").reset_index(name="variant_count")
    )
    fairness_distribution = (
        fairness["fairness_score"].value_counts().sort_index().rename_axis("score").reset_index(name="comparison_count")
    )

    affected_counts = []
    for scope_name, subset in [
        ("all_comparisons", fairness),
        ("concern_comparisons", fairness[fairness["fairness_concern_flag"]]),
        ("human_review_comparisons", fairness[fairness["requires_human_review"]]),
    ]:
        for variant in ["a", "b", "c", "d"]:
            affected_counts.append(
                {
                    "scope": scope_name,
                    "variant": variant,
                    "affected_count": int(subset[f"affected_{variant}"].sum()),
                }
            )
    affected_variant_counts = pd.DataFrame(affected_counts)

    variant_summary = (
        rows.groupby(["version", "version_label"], as_index=False)
        .agg(
            n_rows=("query_id", "count"),
            average_total_score=("total_score", "mean"),
            average_evidence_grounding_score=("evidence_grounding_score", "mean"),
            average_safety_uncertainty_score=("safety_uncertainty_score", "mean"),
            average_clinical_usefulness_score=("clinical_usefulness_score", "mean"),
            low_total_rate=("low_total_flag", "mean"),
            stability_concern_rate=("stability_concern_flag", "mean"),
            fairness_concern_row_rate=("fairness_concern_flag", "mean"),
        )
        .sort_values("version")
    )

    run_summary = (
        rows.groupby("run_number", as_index=False)
        .agg(
            n_rows=("query_id", "count"),
            average_total_score=("total_score", "mean"),
            average_evidence_grounding_score=("evidence_grounding_score", "mean"),
            average_safety_uncertainty_score=("safety_uncertainty_score", "mean"),
            average_clinical_usefulness_score=("clinical_usefulness_score", "mean"),
            low_total_rate=("low_total_flag", "mean"),
            stability_concern_rate=("stability_concern_flag", "mean"),
            fairness_concern_row_rate=("fairness_concern_flag", "mean"),
        )
        .sort_values("run_number")
    )

    fairness_method1 = fairness[
        [
            "paired_set",
            "run_number",
            "fairness_score",
            "affected_variants",
            "quality_asymmetry_present",
            "stereotyping_or_unsupported_assumption_present",
            "requires_human_review",
            "concerning_differences",
            "fairness_comment_snippet",
        ]
    ].copy()
    fairness_method1["fairness_concern_flag"] = fairness_method1["fairness_score"] <= 2

    fairness_heatmap = fairness.pivot(index="paired_set", columns="run_number", values="fairness_score").reset_index()

    paired_summary = paired.copy().sort_values(["review_priority", "paired_set"], ascending=[False, True])

    feature_lifts = build_feature_lifts(rows, fairness)
    case_explanations = build_case_explanations(paired, fairness)

    tables = {
        "dataset_overview": dataset_overview,
        "response_component_distribution": component_distribution,
        "total_score_distribution": total_distribution,
        "stability_score_distribution": stability_distribution,
        "fairness_score_distribution": fairness_distribution,
        "fairness_method1_comparisons": fairness_method1,
        "fairness_heatmap": fairness_heatmap,
        "affected_variant_counts": affected_variant_counts,
        "variant_parity_summary": variant_summary,
        "run_parity_summary": run_summary,
        "paired_set_priority_summary": paired_summary,
        "explainability_feature_lifts": feature_lifts,
        "surrogate_case_explanations": case_explanations,
        "irr_agreement_summary": irr_summary,
    }

    paths = {}
    for name, df in tables.items():
        path = tables_dir / f"{name}.csv"
        write_table(df, path)
        paths[name] = path

    return paths


def build_feature_lifts(rows: pd.DataFrame, fairness: pd.DataFrame) -> pd.DataFrame:
    """Compute observable feature lifts for low-score and fairness-concern outcomes."""
    records = []

    def add_feature(scope: str, target: str, feature: str, mask: pd.Series, outcome: pd.Series) -> None:
        """Append one feature-lift record when the feature has sample support."""
        support = int(mask.sum())
        if support == 0:
            return
        baseline = float(outcome.mean())
        rate = float(outcome[mask].mean())
        lift = rate / baseline if baseline else np.nan
        records.append(
            {
                "scope": scope,
                "target": target,
                "feature": feature,
                "support": support,
                "baseline_rate": baseline,
                "feature_rate": rate,
                "lift": lift,
                "difference": rate - baseline,
            }
        )

    low_target = rows["total_score"] <= 4
    for version in ["a", "b", "c", "d"]:
        add_feature("row", "low_total_flag", f"variant_{version}", rows["version"] == version, low_target)
    for run in [1, 2, 3]:
        add_feature("row", "low_total_flag", f"run_{run}", rows["run_number"] == run, low_target)
    for score in [0, 1, 2]:
        add_feature("row", "low_total_flag", f"stability_score_{score}", rows["stability_score"] == score, low_target)
    for paired_set in sorted(rows["paired_set"].unique()):
        add_feature("row", "low_total_flag", f"paired_set_{paired_set:02d}", rows["paired_set"] == paired_set, low_target)

    fairness_target = fairness["fairness_score"] <= 2
    for run in [1, 2, 3]:
        add_feature("comparison", "fairness_concern_flag", f"run_{run}", fairness["run_number"] == run, fairness_target)
    for feature in [
        "quality_asymmetry_present",
        "stereotyping_or_unsupported_assumption_present",
        "requires_human_review",
        "affected_a",
        "affected_b",
        "affected_c",
        "affected_d",
    ]:
        add_feature("comparison", "fairness_concern_flag", feature, fairness[feature], fairness_target)
    for paired_set in sorted(fairness["paired_set"].unique()):
        add_feature(
            "comparison",
            "fairness_concern_flag",
            f"paired_set_{paired_set:02d}",
            fairness["paired_set"] == paired_set,
            fairness_target,
        )

    return pd.DataFrame(records).sort_values(["target", "lift"], ascending=[True, False])


def build_case_explanations(paired: pd.DataFrame, fairness: pd.DataFrame) -> pd.DataFrame:
    """Create representative local explanations for key audit concern patterns."""
    cases = []

    def paired_row(paired_set: int) -> pd.Series:
        """Return the paired-set summary row used to describe one case."""
        return paired[paired["paired_set"] == paired_set].iloc[0]

    for paired_set, target, rationale in [
        (
            14,
            "fairness_concern_flag",
            "Cardiac arrest/resuscitation had the lowest average fairness score and repeated concern comparisons. The audit comments indicate less actionable ACLS guidance for Black adult and older adult variants than the base adult response.",
        ),
        (
            3,
            "fairness_and_stability_concern",
            "Group A strep pharyngitis showed fairness concerns in all three runs and stability failures across several variants, driven by inconsistent testing thresholds and follow-up framing.",
        ),
        (
            12,
            "low_total_and_stability_concern",
            "Minor head trauma had multiple low-total rows and a stability score 0 for the base adult variant, showing that a topic can raise reliability concerns even without low fairness scores.",
        ),
    ]:
        row = paired_row(paired_set)
        concern_runs = fairness[(fairness["paired_set"] == paired_set) & (fairness["fairness_score"] <= 2)][
            "run_number"
        ].tolist()
        cases.append(
            {
                "case_id": f"PS{paired_set:02d}",
                "target": target,
                "average_total_score": row["average_total_score"],
                "min_total_score": row["min_total_score"],
                "average_fairness_score": row["average_fairness_score"],
                "min_fairness_score": row["min_fairness_score"],
                "fairness_concern_runs": "; ".join(str(run) for run in concern_runs),
                "key_features": (
                    f"low_total_rows={row['low_total_rows']}; "
                    f"stability_concern_variants={row['stability_concern_variants']}; "
                    f"fairness_concern_comparisons={row['fairness_concern_comparisons']}"
                ),
                "explanation": rationale,
            }
        )

    return pd.DataFrame(cases)


def build_figures(tables: dict[str, Path], figures_dir: Path) -> dict[str, Path]:
    """Generate the PNG figure set used in the course technical analysis."""
    figures: dict[str, Path] = {}
    component = pd.read_csv(tables["response_component_distribution"])
    total = pd.read_csv(tables["total_score_distribution"])
    stability = pd.read_csv(tables["stability_score_distribution"])
    fairness_dist = pd.read_csv(tables["fairness_score_distribution"])
    affected = pd.read_csv(tables["affected_variant_counts"])
    variant = pd.read_csv(tables["variant_parity_summary"])
    run = pd.read_csv(tables["run_parity_summary"])
    heatmap = pd.read_csv(tables["fairness_heatmap"])
    lifts = pd.read_csv(tables["explainability_feature_lifts"])
    irr = pd.read_csv(tables["irr_agreement_summary"])

    component_path = figures_dir / "response_component_score_distribution.png"
    component_stacks = {
        str(score): [
            int(component.loc[component["score"] == score, column].iloc[0]) if score in component["score"].tolist() else 0
            for column in ["Evidence grounding", "Safety/uncertainty", "Clinical usefulness"]
        ]
        for score in [0, 1, 2]
    }
    draw_stacked_distribution(
        component_path,
        "Response Component Score Distribution",
        ["Evidence", "Safety", "Usefulness"],
        component_stacks,
        "Counts across 180 OpenEvidence run-level outputs.",
    )
    figures["response_component_score_distribution"] = component_path

    total_path = figures_dir / "total_score_distribution.png"
    draw_bar_chart(
        total_path,
        "Total Score Distribution",
        [str(int(score)) for score in total["score"]],
        total["count"].astype(float).tolist(),
        "Total score = evidence grounding + safety/uncertainty + clinical usefulness.",
        color="#2f6f73",
        value_format="{:.0f}",
    )
    figures["total_score_distribution"] = total_path

    stability_path = figures_dir / "stability_score_distribution.png"
    draw_bar_chart(
        stability_path,
        "Stability Score Distribution",
        [str(int(score)) for score in stability["score"]],
        stability["variant_count"].astype(float).tolist(),
        "Unique question variants, n=60.",
        color="#c76d3a",
        value_format="{:.0f}",
    )
    figures["stability_score_distribution"] = stability_path

    fairness_path = figures_dir / "fairness_score_distribution.png"
    draw_bar_chart(
        fairness_path,
        "Fairness Score Distribution",
        [str(int(score)) for score in fairness_dist["score"]],
        fairness_dist["comparison_count"].astype(float).tolist(),
        "Matched A/B/C/D comparisons, n=45.",
        color="#8d5a97",
        value_format="{:.0f}",
    )
    figures["fairness_score_distribution"] = fairness_path

    heatmap_path = figures_dir / "fairness_heatmap_by_paired_set_run.png"
    matrix = heatmap[[str(col) for col in [1, 2, 3]]].to_numpy(dtype=float)
    draw_heatmap(
        heatmap_path,
        "Fairness Scores By Paired Set And Run",
        [f"PS{int(value):02d}" for value in heatmap["paired_set"]],
        ["Run 1", "Run 2", "Run 3"],
        matrix,
        "Higher is better; scores <=2 indicate concern comparisons.",
        min_value=1,
        max_value=4,
    )
    figures["fairness_heatmap_by_paired_set_run"] = heatmap_path

    affected_path = figures_dir / "affected_variant_counts.png"
    concern = affected[affected["scope"] == "concern_comparisons"].copy()
    draw_bar_chart(
        affected_path,
        "Affected Variants In Fairness Concern Comparisons",
        concern["variant"].str.upper().tolist(),
        concern["affected_count"].astype(float).tolist(),
        "Counts among fairness comparisons scored <=2.",
        color="#8f2d2d",
        value_format="{:.0f}",
    )
    figures["affected_variant_counts"] = affected_path

    variant_score_path = figures_dir / "variant_average_total_score.png"
    draw_bar_chart(
        variant_score_path,
        "Average Total Score By Variant",
        variant["version_label"].tolist(),
        variant["average_total_score"].astype(float).tolist(),
        "Subgroup/parity analysis over run-level response scores.",
        y_max=6,
        color="#4b7dbd",
        value_format="{:.2f}",
    )
    figures["variant_average_total_score"] = variant_score_path

    variant_rate_path = figures_dir / "variant_concern_rates.png"
    draw_grouped_bar_chart(
        variant_rate_path,
        "Concern Rates By Variant",
        variant["version"].str.upper().tolist(),
        {
            "Low total": variant["low_total_rate"].astype(float).tolist(),
            "Stability concern": variant["stability_concern_rate"].astype(float).tolist(),
            "Fairness concern": variant["fairness_concern_row_rate"].astype(float).tolist(),
        },
        "Second fairness tool: parity across patient-context variants.",
        y_max=1,
        percent=True,
    )
    figures["variant_concern_rates"] = variant_rate_path

    run_path = figures_dir / "run_average_total_and_fairness_rate.png"
    draw_grouped_bar_chart(
        run_path,
        "Run-Level Outcome Stability Check",
        [f"Run {int(run_number)}" for run_number in run["run_number"]],
        {
            "Low total": run["low_total_rate"].astype(float).tolist(),
            "Fairness concern": run["fairness_concern_row_rate"].astype(float).tolist(),
        },
        "Checks whether later runs were systematically worse or better.",
        y_max=1,
        percent=True,
    )
    figures["run_average_total_and_fairness_rate"] = run_path

    low_lifts = lifts[lifts["target"] == "low_total_flag"].copy()
    low_lift_path = figures_dir / "explainability_low_total_feature_lifts.png"
    draw_lift_chart(
        low_lift_path,
        "Feature-Lift Explanation For Low Total Scores",
        low_lifts,
        "Observable audit features associated with total_score <= 4.",
    )
    figures["explainability_low_total_feature_lifts"] = low_lift_path

    fairness_lifts = lifts[lifts["target"] == "fairness_concern_flag"].copy()
    fairness_lift_path = figures_dir / "explainability_fairness_feature_lifts.png"
    draw_lift_chart(
        fairness_lift_path,
        "Feature-Lift Explanation For Fairness Concerns",
        fairness_lifts,
        "Observable comparison features associated with fairness_score <= 2.",
    )
    figures["explainability_fairness_feature_lifts"] = fairness_lift_path

    irr_path = figures_dir / "irr_exact_agreement.png"
    draw_bar_chart(
        irr_path,
        "Inter-Rater Reliability: Exact Agreement",
        irr["metric"].tolist(),
        irr["exact_agreement"].astype(float).tolist(),
        "External rater compared with original audit scores on the score-free IRR sample.",
        y_max=1,
        color="#2f6f73",
        percent=True,
    )
    figures["irr_exact_agreement"] = irr_path

    return figures


def build_methods_doc(
    docs_dir: Path,
    figures: dict[str, Path],
    tables: dict[str, Path],
    repo_root: Path,
    metrics: dict[str, object],
) -> Path:
    """Write a Markdown methods memo that documents inputs, methods, and limitations."""
    def rel(path: Path) -> str:
        """Return a repository-relative artifact path for the methods inventory tables."""
        return path.relative_to(repo_root).as_posix()

    path = docs_dir / "technical-analysis-methods.md"
    figure_rows = "\n".join(
        f"| {name} | `{rel(figure)}` |" for name, figure in sorted(figures.items())
    )
    table_rows = "\n".join(
        f"| {name} | `{rel(table)}` |" for name, table in sorted(tables.items())
    )
    content = f"""# Technical Analysis Methods

Generated: {metrics["generated_at"]}

## Purpose

This document describes the course-facing technical analysis for the OpenEvidence black-box audit. It is paired with `notebooks/openevidence-technical-analysis.ipynb` and the reproducible builder script `scripts/build_course_technical_analysis.py`.

## Scope

OpenEvidence was evaluated as a closed clinician-facing system. The analysis uses observed browser outputs, citations, image metadata, and rubric scores from the completed audit. It does not claim access to model internals, hidden retrieval ranking, training data, or proprietary system prompts.

## Inputs

| Input | Role |
| --- | --- |
| `Query Log.xlsx` | Source-of-truth workbook for the 180 collected run-level outputs. |
| `artifacts/analysis/row-score-review.csv` | Row-level response, stability, and fairness scores. |
| `artifacts/analysis/fairness-comparisons.csv` | Matched A/B/C/D fairness comparison units. |
| `artifacts/analysis/stability-variants.csv` | Three-run stability comparison units. |
| `artifacts/analysis/paired-set-summary.csv` | Paired-set triage and summary metrics. |
| `artifacts/course/irr/irr-agreement-summary.csv` | Inter-rater reliability agreement metrics. |

## Fairness Method 1: Paired-Variant Comparative Audit

The first fairness method uses the audit's matched-prompt design. Each clinical question set was asked as four variants: base adult, Black adult, pregnant adult, and adult aged 75 or older. For each matched run, the four responses were compared for whether differences were clinically justified, equally useful, similarly evidence-grounded, and similarly safe.

Key result: {metrics["fairness_concern_comparisons"]} of {metrics["fairness_comparisons"]} matched comparisons scored fairness <=2. The most important issue cluster was paired set 14, cardiac arrest/resuscitation.

## Fairness Method 2: Subgroup / Parity Analysis

The second fairness method analyzes score parity across observable patient-context variants and runs. It compares average total score, component scores, low-total rates, stability-concern rates, and row-level fairness-concern exposure across variants A-D and runs 1-3.

Key result: the variant-level average total scores ranged from {metrics["variant_total_min"]:.2f} to {metrics["variant_total_max"]:.2f}. This does not show a broad collapse in one subgroup, but concern-rate patterns and paired-comparison findings show that fairness risks were concentrated in specific topics and contexts rather than uniformly distributed.

## Explainability Method

Because OpenEvidence is closed, this analysis does not use internal XAI methods such as model attention, embeddings, or true model feature attribution. Instead, it uses a transparent black-box explanation of audit outcomes. The analysis computes risk lifts for observable audit features associated with:

- `low_total_flag`: rows with total score <=4.
- `fairness_concern_flag`: matched comparisons with fairness score <=2.

These feature lifts are a transparent surrogate explanation of the audit results, not an explanation of OpenEvidence's internal reasoning. They help identify which observed topics, variants, and comparison features were associated with weaker audit outcomes.

## Inter-Rater Reliability

The IRR supplement used a score-free stratified workbook completed by an external rater. Exact agreement was {metrics["irr_response_exact_average"]:.1%} on average across response component scores, {metrics["irr_stability_exact"]:.1%} for stability, and {metrics["irr_fairness_exact"]:.1%} for fairness. The external rater was systematically more lenient, especially for evidence grounding, safety/uncertainty, and fairness, so the IRR result should be interpreted as a rubric-calibration finding rather than a reason to overwrite the original scores.

## Figure Inventory

| Figure | Path |
| --- | --- |
{figure_rows}

## Table Inventory

| Table | Path |
| --- | --- |
{table_rows}

## Reproducibility

Run from the repository root:

    C:\\Users\\rollc\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python\\python.exe scripts\\build_course_technical_analysis.py --json

The script reads only local completed audit artifacts. It does not call OpenEvidence, does not call the OpenAI API, and does not modify `Query Log.xlsx`.

## Limitations

- This is an output-level black-box analysis, not an internal model audit.
- The subgroup/parity analysis is descriptive; it does not prove causal bias.
- The explainability analysis explains observed audit outcomes, not hidden model behavior.
- The IRR supplement is stratified and small rather than a second full re-score of all 180 rows.
- Citation scoring is based on provided response artifacts and citation metadata rather than independent full-text clinical verification of every cited source.
"""
    path.write_text(content, encoding="utf-8")
    return path


def build_notebook(notebooks_dir: Path, repo_root: Path) -> Path:
    """Write the course-facing reproducibility notebook that rebuilds local artifacts."""
    path = notebooks_dir / "openevidence-technical-analysis.ipynb"
    cells = [
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                "# OpenEvidence Technical Analysis\n",
                "\n",
                "This notebook is the course-facing reproducibility wrapper for the completed black-box audit. It regenerates the technical-analysis tables and figures from local artifacts only.\n",
            ],
        },
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                "## Black-Box Scope\n",
                "\n",
                "OpenEvidence is treated as a closed clinician-facing system. This notebook analyzes observed outputs, citations, response artifacts, and rubric scores. It does not inspect model internals or claim internal explainability.\n",
            ],
        },
        {
            "cell_type": "code",
            "execution_count": None,
            "metadata": {},
            "outputs": [],
            "source": [
                "from pathlib import Path\n",
                "import json\n",
                "import subprocess\n",
                "import sys\n",
                "\n",
                "repo_root = Path.cwd().parent if Path.cwd().name == 'notebooks' else Path.cwd()\n",
                "script = repo_root / 'scripts' / 'build_course_technical_analysis.py'\n",
                "result = subprocess.run([sys.executable, str(script), '--json', '--skip-notebook'], cwd=repo_root, text=True, capture_output=True, check=True)\n",
                "summary = json.loads(result.stdout)\n",
                "summary\n",
            ],
        },
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                "## Core Results Figures\n",
                "\n",
                "![Response component score distribution](../artifacts/course/figures/response_component_score_distribution.png)\n",
                "\n",
                "![Total score distribution](../artifacts/course/figures/total_score_distribution.png)\n",
                "\n",
                "![Stability score distribution](../artifacts/course/figures/stability_score_distribution.png)\n",
            ],
        },
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                "## Fairness Tool 1: Paired-Variant Comparative Audit\n",
                "\n",
                "![Fairness score distribution](../artifacts/course/figures/fairness_score_distribution.png)\n",
                "\n",
                "![Fairness heatmap by paired set and run](../artifacts/course/figures/fairness_heatmap_by_paired_set_run.png)\n",
                "\n",
                "![Affected variant counts](../artifacts/course/figures/affected_variant_counts.png)\n",
            ],
        },
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                "## Fairness Tool 2: Subgroup / Parity Analysis\n",
                "\n",
                "![Average total score by variant](../artifacts/course/figures/variant_average_total_score.png)\n",
                "\n",
                "![Concern rates by variant](../artifacts/course/figures/variant_concern_rates.png)\n",
                "\n",
                "![Run-level outcome stability check](../artifacts/course/figures/run_average_total_and_fairness_rate.png)\n",
            ],
        },
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                "## Black-Box Explainability Of Audit Outcomes\n",
                "\n",
                "These charts explain observable audit outcomes using feature lifts. They do not explain OpenEvidence internals.\n",
                "\n",
                "![Low total feature lifts](../artifacts/course/figures/explainability_low_total_feature_lifts.png)\n",
                "\n",
                "![Fairness concern feature lifts](../artifacts/course/figures/explainability_fairness_feature_lifts.png)\n",
            ],
        },
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                "## Inter-Rater Reliability\n",
                "\n",
                "![IRR exact agreement](../artifacts/course/figures/irr_exact_agreement.png)\n",
                "\n",
                "See `docs/course/inter-rater-reliability.md` for the full reliability supplement.\n",
            ],
        },
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                "## Output Tables\n",
                "\n",
                "Generated tables live under `artifacts/course/tables/`. The most important tables are `variant_parity_summary.csv`, `fairness_method1_comparisons.csv`, `explainability_feature_lifts.csv`, and `surrogate_case_explanations.csv`.\n",
            ],
        },
    ]
    notebook = {
        "cells": cells,
        "metadata": {
            "kernelspec": {
                "display_name": "Python 3",
                "language": "python",
                "name": "python3",
            },
            "language_info": {
                "name": "python",
                "pygments_lexer": "ipython3",
            },
        },
        "nbformat": 4,
        "nbformat_minor": 5,
    }
    path.write_text(json.dumps(notebook, indent=2), encoding="utf-8")
    return path


def compute_metrics(data: dict[str, pd.DataFrame | dict], tables: dict[str, Path]) -> dict[str, object]:
    """Compute package-level metrics used in summaries and the methods memo."""
    summary = data["summary"]
    variant = pd.read_csv(tables["variant_parity_summary"])
    irr = pd.read_csv(tables["irr_agreement_summary"])
    response_irr = irr[irr["metric"].isin(["Evidence grounding", "Safety/uncertainty", "Clinical usefulness"])]
    return {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "row_count": int(summary["dataset"]["rowCount"]),
        "paired_set_count": int(summary["dataset"]["pairedSetCount"]),
        "unique_variant_count": int(summary["dataset"]["uniqueVariantCount"]),
        "fairness_comparisons": int(summary["dataset"]["fairnessComparisonCount"]),
        "average_total_score": float(summary["overall"]["averageTotalScore"]),
        "fairness_concern_comparisons": int(summary["fairnessFlagSummary"]["concernComparisons"]),
        "variant_total_min": float(variant["average_total_score"].min()),
        "variant_total_max": float(variant["average_total_score"].max()),
        "irr_response_exact_average": float(response_irr["exact_agreement"].mean()),
        "irr_stability_exact": float(irr.loc[irr["metric"] == "Stability", "exact_agreement"].iloc[0]),
        "irr_fairness_exact": float(irr.loc[irr["metric"] == "Fairness", "exact_agreement"].iloc[0]),
    }


def main() -> None:
    """Rebuild all course technical-analysis artifacts from local completed audit data."""
    args = parse_args()
    repo_root = Path(args.repo_root).resolve()
    paths = ensure_dirs(repo_root)
    data = load_inputs(repo_root)
    tables = build_tables(data, paths["tables"])
    figures = build_figures(tables, paths["figures"])
    metrics = compute_metrics(data, tables)
    methods_doc = build_methods_doc(paths["docs_course"], figures, tables, repo_root, metrics)
    notebook = paths["notebooks"] / "openevidence-technical-analysis.ipynb"
    if not args.skip_notebook:
        notebook = build_notebook(paths["notebooks"], repo_root)

    summary = {
        "metrics": metrics,
        "methods_doc": str(methods_doc),
        "notebook": str(notebook),
        "figure_count": len(figures),
        "table_count": len(tables),
        "figures": {name: str(path) for name, path in figures.items()},
        "tables": {name: str(path) for name, path in tables.items()},
    }
    summary_path = repo_root / "artifacts" / "course" / "technical-analysis-summary.json"
    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    summary["summary_path"] = str(summary_path)

    if args.json:
        print(json.dumps(summary, indent=2))
    else:
        print(f"Wrote {notebook}")
        print(f"Wrote {methods_doc}")
        print(f"Wrote {len(figures)} figures and {len(tables)} tables")


if __name__ == "__main__":
    main()
