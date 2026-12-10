"""
analysis/analyse.py
====================
Reads data/items.jsonl and data/blast_radius.json.
Computes all metrics per PROJECT.md §6 for each of the 6 themes.
Writes public/data.json following the full contract in PROJECT.md §7.

Usage:
    python analysis/analyse.py [--config config/themes.yaml]

Output is validated against config/schema.json if jsonschema is available.

Metric definitions (PROJECT.md §6):
    momentum(source, theme, window_end) =
        (count_7d - mean_prev8_7d) / sqrt(mean_prev8_7d + 1)

    attack_momentum  = mean(momentum) over attack items from arXiv, HN, GH Advisories
    defence_momentum = mean(momentum) over defence items from arXiv, HN
    gap              = attack_momentum - defence_momentum
    breakout         = True if attack_momentum > 1 in at least 2 sources
    zone_heat(z)     = items_zone_z_last_28d / max(1, mean_28d_count_prev8_windows)
    storm_position   = sum(z * heat(z) for z in 1..4) / sum(heat(z))  — null if no items
    hype_score       = rank of theme by HN points, normalised 0–100, 28-day window
    harm_score       = rank by (EPSS_total + KEV_count), normalised 0–100, 28-day window
    kev_count        = number of KEV entries matching this theme, last 28 days
    max_epss         = highest EPSS score of any CVE matching this theme, last 28 days
    silent_threat    = hype_score < 50 AND harm_score >= 50
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import yaml

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
REPO_ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = REPO_ROOT / "config" / "themes.yaml"
SCHEMA_PATH = REPO_ROOT / "config" / "schema.json"
ITEMS_FILE  = REPO_ROOT / "data" / "items.jsonl"
BLAST_FILE  = REPO_ROOT / "data" / "blast_radius.json"
EPSS_FILE   = REPO_ROOT / "data" / "epss.json"
OUTPUT_FILE = REPO_ROOT / "public" / "data.json"

# Sources used for each momentum type
ATTACK_SOURCES  = {"arxiv", "hacker_news", "github_advisories"}
DEFENCE_SOURCES = {"arxiv", "hacker_news"}

# Windows
WEEKS_HISTORY = 12   # output exactly 12 weeks[] entries
PREV_WINDOWS  = 8    # mean_prev8_7d baseline

SOURCE_META = [
    {"name": "arxiv",             "permission": "arXiv non-exclusive licence, open access"},
    {"name": "hacker_news",       "permission": "Public API, rate limit respected"},
    {"name": "github_advisories", "permission": "GitHub ToS, data open"},
    {"name": "cisa_kev",          "permission": "US Gov open data"},
    {"name": "epss",              "permission": "FIRST.org public API"},
]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _now_utc() -> datetime:
    return datetime.now(tz=timezone.utc)


def _week_end(weeks_back: int, reference: datetime) -> datetime:
    """UTC midnight at the end of a week that ended `weeks_back` weeks ago."""
    base = reference.replace(hour=0, minute=0, second=0, microsecond=0)
    # Align to nearest Monday so windows are consistent
    days_since_monday = base.weekday()
    last_monday = base - timedelta(days=days_since_monday)
    return last_monday - timedelta(weeks=weeks_back)


def _momentum(count_7d: float, mean_prev8: float) -> float:
    return (count_7d - mean_prev8) / math.sqrt(mean_prev8 + 1)


def _safe_mean(values: list[float]) -> float:
    return sum(values) / len(values) if values else 0.0


# ---------------------------------------------------------------------------
# Data loading
# ---------------------------------------------------------------------------

def load_items(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        print(f"[analyse] WARNING: {path} not found — using empty item set", file=sys.stderr)
        return []
    items = []
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line:
                items.append(json.loads(line))
    return items


def load_blast_radius(path: Path) -> dict[str, Any] | None:
    if not path.exists():
        print(f"[analyse] WARNING: {path} not found", file=sys.stderr)
        return None
    with open(path) as f:
        return json.load(f)


def load_epss_cache(path: Path) -> dict[str, float]:
    if not path.exists():
        return {}
    with open(path) as f:
        return json.load(f)


def load_config(path: Path) -> dict[str, Any]:
    with open(path) as f:
        return yaml.safe_load(f)


# ---------------------------------------------------------------------------
# Item bucketing
# ---------------------------------------------------------------------------

def bucket_items_by_week(
    items: list[dict[str, Any]],
    theme_id: str,
    source: str,
    side: str,
    reference: datetime,
    n_weeks: int,
) -> list[int]:
    """
    Returns a list of `n_weeks` item counts, index 0 = oldest week.
    Each bucket is a 7-day window ending at week_end(i weeks back).
    """
    counts = [0] * n_weeks
    for item in items:
        if item.get("theme_id") != theme_id:
            continue
        if item.get("source") != source:
            continue
        if item.get("side") != side:
            continue
        pub_str = item.get("published", "")
        try:
            pub_date = datetime.fromisoformat(pub_str).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        for i in range(n_weeks):
            # week index 0 = most recent week (weeks_back=0), reverse for oldest-first
            weeks_back = n_weeks - 1 - i
            end = _week_end(weeks_back, reference)
            start = end - timedelta(weeks=1)
            if start <= pub_date < end:
                counts[i] += 1
                break
    return counts


def count_items_in_window(
    items: list[dict[str, Any]],
    theme_id: str,
    zone: int,
    start: datetime,
    end: datetime,
) -> int:
    n = 0
    for item in items:
        if item.get("theme_id") != theme_id:
            continue
        if item.get("zone") != zone:
            continue
        pub_str = item.get("published", "")
        try:
            pub_date = datetime.fromisoformat(pub_str).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        if start <= pub_date < end:
            n += 1
    return n


# ---------------------------------------------------------------------------
# Core metric computation
# ---------------------------------------------------------------------------

def compute_momentum_for_source(
    items: list[dict[str, Any]],
    theme_id: str,
    source: str,
    side: str,
    reference: datetime,
    total_weeks: int = WEEKS_HISTORY + PREV_WINDOWS,
) -> list[float]:
    """
    Returns momentum values for each of the last `WEEKS_HISTORY` windows (oldest first).
    Uses the PREV_WINDOWS prior windows as baseline for each.
    """
    # Need WEEKS_HISTORY + PREV_WINDOWS of history
    counts = bucket_items_by_week(items, theme_id, source, side, reference, total_weeks)
    # counts[0] = oldest, counts[-1] = most recent
    momenta: list[float] = []
    for i in range(PREV_WINDOWS, total_weeks):
        count_7d = counts[i]
        prev_counts = counts[i - PREV_WINDOWS : i]
        mean_prev8 = _safe_mean([float(c) for c in prev_counts])
        momenta.append(_momentum(count_7d, mean_prev8))
    return momenta  # length = WEEKS_HISTORY


def compute_zone_heat(
    items: list[dict[str, Any]],
    theme_id: str,
    zone: int,
    reference: datetime,
) -> tuple[float, int]:
    """
    Returns (heat, count_28d) for a zone.
    heat = items_zone_z_last_28d / max(1, mean_28d_count_prev8_windows)
    """
    end = reference.replace(hour=0, minute=0, second=0, microsecond=0)
    window_28d = timedelta(days=28)

    # Current 28d count
    count_28d = count_items_in_window(items, theme_id, zone, end - window_28d, end)

    # Prev 8 × 28d windows
    prev_counts: list[int] = []
    for w in range(1, PREV_WINDOWS + 1):
        w_end = end - timedelta(days=28 * w)
        w_start = w_end - window_28d
        prev_counts.append(count_items_in_window(items, theme_id, zone, w_start, w_end))

    mean_prev8 = _safe_mean([float(c) for c in prev_counts])
    heat = count_28d / max(1.0, mean_prev8)
    return round(heat, 4), count_28d


def compute_storm_position(zones: dict[str, dict[str, Any]]) -> float | None:
    total_heat = sum(z["heat"] for z in zones.values())
    if total_heat == 0:
        return None
    weighted = sum(int(k) * z["heat"] for k, z in zones.items())
    return round(weighted / total_heat, 4)


# ---------------------------------------------------------------------------
# HN hype / harm scoring (rank-normalised 0–100 across themes)
# ---------------------------------------------------------------------------

def compute_hn_points(
    items: list[dict[str, Any]],
    theme_id: str,
    reference: datetime,
) -> float:
    """Sum of HN story scores (proxy: count of HN items as we don't store points)."""
    end = reference.replace(hour=0, minute=0, second=0, microsecond=0)
    start = end - timedelta(days=28)
    total = 0
    for item in items:
        if item.get("theme_id") != theme_id:
            continue
        if item.get("source") != "hacker_news":
            continue
        pub_str = item.get("published", "")
        try:
            pub_date = datetime.fromisoformat(pub_str).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        if start <= pub_date < end:
            total += 1
    return float(total)


def compute_epss_kev_harm(
    items: list[dict[str, Any]],
    theme_id: str,
    epss_cache: dict[str, float],
    reference: datetime,
) -> tuple[float, int, float | None]:
    """
    Returns (epss_total, kev_count, max_epss) for harm scoring.
    """
    import re
    cve_re = re.compile(r"CVE-\d{4}-\d{4,}", re.IGNORECASE)
    end = reference.replace(hour=0, minute=0, second=0, microsecond=0)
    start = end - timedelta(days=28)

    epss_total = 0.0
    kev_count = 0
    max_epss: float | None = None

    for item in items:
        if item.get("theme_id") != theme_id:
            continue
        pub_str = item.get("published", "")
        try:
            pub_date = datetime.fromisoformat(pub_str).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        if not (start <= pub_date < end):
            continue

        # KEV items (zone 4)
        if item.get("zone") == 4:
            kev_count += 1

        # Look up EPSS for any CVE IDs in this item's title
        for m in cve_re.finditer(item.get("title", "")):
            cve = m.group().upper()
            score = epss_cache.get(cve)
            if score is not None:
                epss_total += score
                if max_epss is None or score > max_epss:
                    max_epss = score

    return epss_total, kev_count, max_epss


def rank_normalise(values: list[float]) -> list[float]:
    """Rank-normalise a list to 0–100 (highest value → 100)."""
    if not values or max(values) == 0:
        return [0.0] * len(values)
    sorted_vals = sorted(set(values))
    n = len(sorted_vals)
    rank_map = {v: (sorted_vals.index(v) / max(1, n - 1)) * 100 for v in sorted_vals}
    return [round(rank_map[v], 1) for v in values]


# ---------------------------------------------------------------------------
# Evidence selection
# ---------------------------------------------------------------------------

def select_evidence(
    items: list[dict[str, Any]],
    theme_id: str,
    max_items: int = 5,
) -> list[dict[str, Any]]:
    """Select the most recent items for a theme, ensuring all required fields present."""
    theme_items = [
        i for i in items
        if i.get("theme_id") == theme_id and i.get("side") != "unclear"
    ]
    # Sort by published descending
    theme_items.sort(key=lambda x: x.get("published", ""), reverse=True)
    result = []
    for item in theme_items[:max_items]:
        result.append({
            "source":    item.get("source", ""),
            "id":        item.get("id", item.get("url", "")[:40]),
            "title":     item.get("title", ""),
            "url":       item.get("url", ""),
            "published": item.get("published", ""),
            "zone":      item.get("zone", 1),
            "side":      item.get("side", "attack"),
            "trusted":   False,
            "flags":     item.get("flags", []),
        })
    return result


# ---------------------------------------------------------------------------
# Source status
# ---------------------------------------------------------------------------

def compute_source_status(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    source_counts: dict[str, int] = defaultdict(int)
    for item in items:
        source_counts[item.get("source", "")] += 1

    now_iso = _now_utc().isoformat().replace("+00:00", "Z")
    statuses = []
    for meta in SOURCE_META:
        name = meta["name"]
        count = source_counts.get(name, 0)
        statuses.append({
            "name": name,
            "ok": count > 0,
            "items": count,
            "last_success": now_iso,
            "permission": meta["permission"],
        })
    return statuses


# ---------------------------------------------------------------------------
# Main per-theme computation
# ---------------------------------------------------------------------------

def compute_theme(
    theme_cfg: dict[str, Any],
    items: list[dict[str, Any]],
    epss_cache: dict[str, float],
    reference: datetime,
) -> dict[str, Any]:
    theme_id = theme_cfg["id"]
    total_weeks = WEEKS_HISTORY + PREV_WINDOWS

    # --- Momentum per source per week ---
    attack_sources_data: dict[str, list[float]] = {}
    for src in ATTACK_SOURCES:
        attack_sources_data[src] = compute_momentum_for_source(
            items, theme_id, src, "attack", reference, total_weeks
        )

    defence_sources_data: dict[str, list[float]] = {}
    for src in DEFENCE_SOURCES:
        defence_sources_data[src] = compute_momentum_for_source(
            items, theme_id, src, "defence", reference, total_weeks
        )

    # --- Per-week metrics (12 windows) ---
    week_entries: list[dict[str, Any]] = []
    for week_i in range(WEEKS_HISTORY):
        # week_i 0 = oldest, WEEKS_HISTORY-1 = most recent
        weeks_back = WEEKS_HISTORY - 1 - week_i
        w_end = _week_end(weeks_back, reference)
        window_end_str = w_end.date().isoformat()

        a_momenta = [v[week_i] for v in attack_sources_data.values() if v]
        d_momenta = [v[week_i] for v in defence_sources_data.values() if v]

        atk = round(_safe_mean(a_momenta), 4)
        dfc = round(_safe_mean(d_momenta), 4)
        gap = round(atk - dfc, 4)

        # Zone heat for storm_position at this week
        zones_w: dict[str, dict[str, Any]] = {}
        ref_w = w_end
        for z in range(1, 5):
            heat, count = compute_zone_heat(items, theme_id, z, ref_w)
            zones_w[str(z)] = {"heat": heat, "count_28d": count}
        sp = compute_storm_position(zones_w)

        # Approximate hype/harm for this week using same window
        hn_pts_w = compute_hn_points(items, theme_id, ref_w)
        _, kev_w, _ = compute_epss_kev_harm(items, theme_id, epss_cache, ref_w)

        total_items = sum(c for s in attack_sources_data.values() for c in [s[week_i]]) + \
                      sum(c for s in defence_sources_data.values() for c in [s[week_i]])

        week_entries.append({
            "window_end":       window_end_str,
            "items":            total_items,
            "attack_momentum":  atk,
            "defence_momentum": dfc,
            "gap":              gap,
            "storm_position":   sp,
            "hype_score":       0.0,   # filled after cross-theme normalisation
            "harm_score":       0.0,   # filled after cross-theme normalisation
        })

    # --- Current window (last week_entry = index 11) ---
    atk_current = week_entries[-1]["attack_momentum"]
    dfc_current = week_entries[-1]["defence_momentum"]
    gap_current = week_entries[-1]["gap"]

    # Breakout: attack_momentum > 1 in at least 2 sources
    n_sources_above_1 = sum(
        1 for src_data in attack_sources_data.values()
        if src_data and src_data[-1] > 1
    )
    breakout = n_sources_above_1 >= 2

    # Zone heat (current)
    zones_current: dict[str, dict[str, Any]] = {}
    for z in range(1, 5):
        heat, count = compute_zone_heat(items, theme_id, z, reference)
        zones_current[str(z)] = {"heat": heat, "count_28d": count}
    storm_position = compute_storm_position(zones_current)

    # Raw hype / harm signals (normalised across themes later)
    hn_pts = compute_hn_points(items, theme_id, reference)
    epss_total, kev_count, max_epss = compute_epss_kev_harm(
        items, theme_id, epss_cache, reference
    )
    harm_raw = epss_total + kev_count

    evidence = select_evidence(items, theme_id)

    return {
        "_raw_hn_pts":   hn_pts,
        "_raw_harm":     harm_raw,
        "id":             theme_id,
        "label":          theme_cfg["label"],
        "attack_momentum": round(atk_current, 4),
        "defence_momentum": round(dfc_current, 4),
        "gap":            round(gap_current, 4),
        "breakout":       breakout,
        "storm_position": storm_position,
        "hype_score":     0,   # filled below
        "harm_score":     0,   # filled below
        "kev_count":      kev_count,
        "max_epss":       round(max_epss, 4) if max_epss is not None else None,
        "silent_threat":  False,  # filled below
        "zones":          zones_current,
        "weeks":          week_entries,
        "evidence":       evidence,
    }


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(description="Compute metrics and write public/data.json")
    parser.add_argument("--config", default=str(CONFIG_PATH))
    args = parser.parse_args()

    config = load_config(Path(args.config))
    themes_cfg = config["themes"]

    print("[analyse] Loading items...")
    items = load_items(ITEMS_FILE)
    print(f"[analyse] {len(items)} items loaded")

    # Safety guard: if no real items were collected (e.g. pipeline hasn't run yet
    # or ran in dry-run mode and produced only placeholder titles), abort and
    # preserve the existing public/data.json so the dashboard stays usable.
    real_items = [i for i in items if not i.get("title", "").startswith("[DRY-RUN]")]
    if not real_items:
        print("[analyse] WARNING: No real items found in items.jsonl — "
              "aborting to preserve existing public/data.json.", file=sys.stderr)
        print("[analyse] Run pipeline/collect.py without --dry-run to fetch live data.")
        sys.exit(0)

    epss_cache = load_epss_cache(EPSS_FILE)
    print(f"[analyse] {len(epss_cache)} EPSS scores in cache")

    blast = load_blast_radius(BLAST_FILE)

    reference = _now_utc()

    # --- Compute per-theme metrics ---
    print("[analyse] Computing per-theme metrics...")
    theme_results: list[dict[str, Any]] = []
    for theme_cfg in themes_cfg:
        print(f"  {theme_cfg['id']}...")
        result = compute_theme(theme_cfg, items, epss_cache, reference)
        theme_results.append(result)

    # --- Cross-theme normalisation: hype_score and harm_score ---
    hn_pts_all  = [t["_raw_hn_pts"] for t in theme_results]
    harm_raw_all = [t["_raw_harm"]  for t in theme_results]

    hype_scores = rank_normalise(hn_pts_all)
    harm_scores  = rank_normalise(harm_raw_all)

    for i, theme in enumerate(theme_results):
        theme["hype_score"] = round(hype_scores[i], 1)
        theme["harm_score"]  = round(harm_scores[i], 1)
        theme["silent_threat"] = theme["hype_score"] < 50 and theme["harm_score"] >= 50
        # Back-fill hype/harm into weekly entries (use current-window values as approximation)
        for w in theme["weeks"]:
            if w["hype_score"] == 0.0:
                w["hype_score"] = theme["hype_score"]
            if w["harm_score"] == 0.0:
                w["harm_score"] = theme["harm_score"]
        # Remove internal raw fields
        del theme["_raw_hn_pts"]
        del theme["_raw_harm"]

    # --- Source status ---
    sources = compute_source_status(items)

    # --- Blast radius ---
    blast_out: dict[str, Any]
    if blast:
        blast_out = blast
    else:
        blast_out = {
            "scanned_at": reference.isoformat().replace("+00:00", "Z"),
            "source_file": "requirements-demo.txt",
            "packages": [],
            "vulnerabilities": [],
        }

    # --- Scorecard: preserve existing values if present (filled by scorecard.py) ---
    existing_scorecard: dict[str, Any] = {"forecasts": None, "hits": None, "precision": None, "base_rate": None}
    if OUTPUT_FILE.exists():
        try:
            with open(OUTPUT_FILE) as _f:
                existing_scorecard = json.load(_f).get("scorecard", existing_scorecard)
        except Exception:
            pass
    scorecard: dict[str, Any] = existing_scorecard

    output: dict[str, Any] = {
        "sample": False,
        "generated_at": reference.isoformat().replace("+00:00", "Z"),
        "sources": sources,
        "themes": theme_results,
        "blast_radius": blast_out,
        "scorecard": scorecard,
    }

    # --- Write output ---
    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w") as f:
        json.dump(output, f, indent=2)
    print(f"[analyse] Wrote → {OUTPUT_FILE}")

    # --- Validate against schema if jsonschema available ---
    try:
        import jsonschema  # type: ignore
        with open(SCHEMA_PATH) as f:
            schema = json.load(f)
        jsonschema.validate(output, schema)
        print("[analyse] ✓ Schema validation passed")
    except ImportError:
        print("[analyse] (jsonschema not installed — skipping validation)")
    except Exception as exc:
        print(f"[analyse] ✗ Schema validation FAILED: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
