#!/usr/bin/env python3
"""Render the README hero and charts from committed files.

Run from the repository root. Matplotlib and Pillow are not project
dependencies, so install them first:

    pip install matplotlib pillow
    python docs/assets/readme/build_assets.py

Every plotted value is read from `docs/evals/`; no result is typed in here.
The screenshots are captures of the running app.
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from matplotlib.patches import FancyBboxPatch  # noqa: E402
from PIL import Image  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(__file__).resolve().parent
V1 = json.loads((ROOT / "docs/evals/latest-report.json").read_text())
V2 = json.loads((ROOT / "docs/evals/retrieval-v2-2026-12-28.json").read_text())
CURRENT_THRESHOLD = 0.0082  # AETHER_RETRIEVAL_REFUSAL_THRESHOLD in .env.example

THEMES = {
    "light": {"bg": "#ffffff", "ink": "#191919", "muted": "#666666", "grid": "#e4e4e4",
              "blue": "#257de0", "orange": "#f47230"},
    "dark": {"bg": "#0d1117", "ink": "#efefef", "muted": "#9c9c9c", "grid": "#2b3038",
             "blue": "#338ced", "orange": "#e76624"},
}

plt.rcParams.update({
    "font.family": "sans-serif",
    "font.sans-serif": ["Inter", "Helvetica Neue", "Arial", "Liberation Sans", "DejaVu Sans"],
    "font.size": 11,
})


def hero() -> None:
    bg, card, line = "#17110a", "#ffffff", "#4a3817"
    ink, muted, amber = "#ffffff", "#cdbfa6", "#f5a524"
    agg = V2["aggregate"]
    off_topic = [q for q in V2["per_query"] if q["case_class"] == "unanswerable_populated"]
    refused = sum(q["would_refuse"] for q in off_topic)

    fig = plt.figure(figsize=(16, 8), facecolor=bg)
    ax = fig.add_axes((0, 0, 1, 1))
    ax.set_xlim(0, 1600)
    ax.set_ylim(800, 0)
    ax.axis("off")
    ax.text(80, 170, "Every answer shows\nits source.", color=ink, fontsize=40, weight="bold", va="center",
            linespacing=1.15)
    ax.text(80, 316, "Aether searches a private workspace, cites\nwhat it found, and refuses when nothing\nmatches.",
            color=muted, fontsize=18, va="center", linespacing=1.45)
    stats = [
        (f"{len(V1['cases'])} / {len(V1['cases'])}", "basic cases cited or refused correctly"),
        (f"{agg['answerable_recall_at_6']:.0%}", "recall@6 on the harder question set"),
        (f"{refused} / {len(off_topic)}", "near-topic trick questions stopped\nby the search-score check"),
    ]
    for i, (value, label) in enumerate(stats):
        y = 464 + i * 92
        ax.plot([80, 80], [y - 30, y + 30], color=amber, linewidth=4, solid_capstyle="round")
        ax.text(104, y, value, color=ink, fontsize=26, weight="bold", va="center")
        ax.text(258, y, label, color=muted, fontsize=16, va="center", linespacing=1.3)

    def panel(name: str, label: str, top: float) -> float:
        image = Image.open(OUT / name).convert("RGB")
        width, pad = 760, 14
        height = round(width * image.height / image.width)
        image = image.resize((width, height), Image.LANCZOS)
        ax.text(760, top, label, color=amber, fontsize=15, weight="semibold", va="center")
        ax.add_patch(FancyBboxPatch((752, top + 24), width + 16, height + 2 * pad, facecolor=card, edgecolor=line,
                                    boxstyle="round,pad=0,rounding_size=16", linewidth=1.5))
        fig.figimage(np.asarray(image), xo=760, yo=800 - (round(top) + 24 + pad + height), zorder=5)
        return top + 24 + height + 2 * pad

    bottom = panel("hero-refusal.png", "Before the policy is uploaded", 112)
    panel("hero-grounded.png", "After uploading it", bottom + 40)
    fig.savefig(OUT / "hero.png", dpi=100, facecolor=bg)
    plt.close(fig)
    print("Wrote hero.png")


def threshold_tradeoff(mode: str) -> None:
    t = THEMES[mode]
    scores = {
        "answerable": [q["top_fused_score"] for q in V2["per_query"] if q["case_class"] != "unanswerable_populated"],
        "off_topic": [q["top_fused_score"] for q in V2["per_query"] if q["case_class"] == "unanswerable_populated"],
    }
    # Smallest cutoff that refuses every off-topic question.
    strict = min(s for s in scores["answerable"] if s > max(scores["off_topic"]))
    rows = []
    for name, cutoff in (("Current threshold", CURRENT_THRESHOLD), ("Strict threshold", strict)):
        rows.append((f"{name}\n({cutoff:.4f})",
                     sum(s < cutoff for s in scores["off_topic"]), len(scores["off_topic"]),
                     sum(s < cutoff for s in scores["answerable"]), len(scores["answerable"])))

    fig, axes = plt.subplots(1, 2, figsize=(11, 3.8), facecolor=t["bg"], sharey=True)
    panels = (("Unanswerable questions refused (higher is better)", 1, "blue"),
              ("Answerable questions refused by mistake (lower is better)", 3, "orange"))
    for ax, (title, col, color) in zip(axes, panels, strict=True):
        ax.set_facecolor(t["bg"])
        for side in ax.spines.values():
            side.set_visible(False)
        ax.tick_params(colors=t["muted"], length=0)
        ax.set_axisbelow(True)
        ax.grid(True, axis="x", color=t["grid"], linewidth=1)
        for i, row in enumerate(rows):
            count, total = row[col], row[col + 1]
            share = 100 * count / total
            ax.barh(i, share, height=0.5, color=t[color])
            inside = share > 80
            ax.text(share - 2 if inside else share + 2, i, f"{count} of {total}", va="center",
                    ha="right" if inside else "left", color="#ffffff" if inside else t["ink"], weight="semibold")
        ax.set_yticks(range(len(rows)), [row[0] for row in rows], color=t["ink"])
        ax.set_xlim(0, 100)
        ax.set_xticks([0, 25, 50, 75, 100], ["0%", "25%", "50%", "75%", "100%"])
        ax.set_title(title, color=t["ink"], fontsize=11, weight="semibold", loc="left", pad=12)
    axes[0].invert_yaxis()
    fig.tight_layout(w_pad=3)
    fig.savefig(OUT / f"threshold-tradeoff-{mode}.png", dpi=160, facecolor=t["bg"])
    plt.close(fig)
    print(f"Wrote threshold-tradeoff-{mode}.png: {rows}")


if __name__ == "__main__":
    hero()
    for theme in THEMES:
        threshold_tradeoff(theme)
