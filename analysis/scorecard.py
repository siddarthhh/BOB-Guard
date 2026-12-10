"""
analysis/scorecard.py
======================
Reads all past public/data.json snapshots committed in git.
Computes precision and base_rate using only data known at forecast time.
Updates the scorecard object in public/data.json.

Usage:
    python analysis/scorecard.py

Precision definition:
    A forecast made on date D predicted breakout=True for a theme.
    One week later (date D+7), if that theme's actual breakout=True → hit.
    precision  = hits / forecasts
    base_rate  = fraction of all (theme, week) pairs where breakout=True

Needs at least 2 past snapshots to produce non-null values.
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
REPO_ROOT   = Path(__file__).resolve().parent.parent
OUTPUT_FILE = REPO_ROOT / "public" / "data.json"
DATA_JSON_REL = "public/data.json"   # path relative to repo root for git


# ---------------------------------------------------------------------------
# Git helpers
# ---------------------------------------------------------------------------

def git_log_hashes(rel_path: str) -> list[str]:
    """Return list of commit hashes that touched rel_path, newest first."""
    try:
        result = subprocess.run(
            ["git", "log", "--format=%H", "--", rel_path],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        return [h.strip() for h in result.stdout.splitlines() if h.strip()]
    except subprocess.CalledProcessError as exc:
        print(f"[scorecard] git log failed: {exc}", file=sys.stderr)
        return []


def git_show_file(commit_hash: str, rel_path: str) -> str | None:
    """Return file contents at a specific commit, or None on error."""
    try:
        result = subprocess.run(
            ["git", "show", f"{commit_hash}:{rel_path}"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        return result.stdout
    except subprocess.CalledProcessError:
        return None


def load_snapshot(commit_hash: str) -> dict[str, Any] | None:
    raw = git_show_file(commit_hash, DATA_JSON_REL)
    if not raw:
        return None
    try:
        data = json.loads(raw)
        # Skip sample snapshots — they don't represent real forecasts
        if data.get("sample", True):
            return None
        return data
    except json.JSONDecodeError:
        return None


# ---------------------------------------------------------------------------
# Scorecard computation
# ---------------------------------------------------------------------------

def compute_scorecard(snapshots: list[dict[str, Any]]) -> dict[str, Any]:
    """
    snapshots: list of data.json dicts, ordered newest → oldest.
    We pair snapshot[i] (forecast) with snapshot[i+1] (actual, one week later).
    forecast: breakout value at time T
    actual:   breakout value at time T-7d (the next snapshot — newer one)
    """
    if len(snapshots) < 2:
        return {"forecasts": None, "hits": None, "precision": None, "base_rate": None}

    forecasts = 0
    hits = 0
    total_breakout = 0
    total_observations = 0

    # snapshots[0] = most recent, snapshots[-1] = oldest
    # For each pair (newer, older): older is "forecast", newer is "actual"
    for i in range(len(snapshots) - 1):
        actual_snap  = snapshots[i]       # newer snapshot = what actually happened
        forecast_snap = snapshots[i + 1]  # older snapshot = what was predicted

        actual_themes   = {t["id"]: t for t in actual_snap.get("themes", [])}
        forecast_themes = {t["id"]: t for t in forecast_snap.get("themes", [])}

        for theme_id, forecast_theme in forecast_themes.items():
            if theme_id not in actual_themes:
                continue
            predicted_breakout = forecast_theme.get("breakout", False)
            actual_breakout    = actual_themes[theme_id].get("breakout", False)

            if predicted_breakout:
                forecasts += 1
                if actual_breakout:
                    hits += 1

            # Base rate: fraction of observations where breakout=True
            total_observations += 1
            if actual_breakout:
                total_breakout += 1

    precision = round(hits / forecasts, 4) if forecasts > 0 else None
    base_rate  = round(total_breakout / total_observations, 4) if total_observations > 0 else None

    return {
        "forecasts": forecasts,
        "hits":      hits,
        "precision": precision,
        "base_rate": base_rate,
    }


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    print("[scorecard] Fetching git history of public/data.json...")
    hashes = git_log_hashes(DATA_JSON_REL)
    print(f"[scorecard] Found {len(hashes)} commits touching {DATA_JSON_REL}")

    if len(hashes) < 2:
        print("[scorecard] Need at least 2 snapshots — leaving scorecard as null")
        return

    # Load snapshots (skip sample ones)
    snapshots: list[dict[str, Any]] = []
    for h in hashes:
        snap = load_snapshot(h)
        if snap is not None:
            snapshots.append(snap)
        if len(snapshots) >= 20:  # limit to last 20 real snapshots
            break

    print(f"[scorecard] {len(snapshots)} non-sample snapshots loaded")

    if len(snapshots) < 2:
        print("[scorecard] Need at least 2 non-sample snapshots — leaving scorecard as null")
        return

    scorecard = compute_scorecard(snapshots)
    print(f"[scorecard] precision={scorecard['precision']}, base_rate={scorecard['base_rate']}, "
          f"forecasts={scorecard['forecasts']}, hits={scorecard['hits']}")

    # --- Update public/data.json scorecard in place ---
    if not OUTPUT_FILE.exists():
        print(f"[scorecard] {OUTPUT_FILE} not found — run analyse.py first", file=sys.stderr)
        sys.exit(1)

    with open(OUTPUT_FILE) as f:
        output = json.load(f)

    output["scorecard"] = scorecard

    # Add note if precision does not beat base_rate
    p = scorecard["precision"]
    b = scorecard["base_rate"]
    if p is not None and b is not None and p <= b:
        output["scorecard"]["note"] = (
            f"Precision ({p:.0%}) does not beat base rate ({b:.0%}). "
            "More forecast history is needed for a reliable signal."
        )

    with open(OUTPUT_FILE, "w") as f:
        json.dump(output, f, indent=2)
    print(f"[scorecard] Updated scorecard → {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
