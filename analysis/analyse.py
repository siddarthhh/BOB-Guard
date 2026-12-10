"""
analyse.py — AI Storm Watch analysis engine.

Reads data/items.jsonl, data/collect_status.json and data/blast_radius.json, computes the
metrics of PROJECT.md §6 for every theme in config/themes.yaml, and writes public/data.json.

Windows are rolling and end at UTC midnight today: a window ending on day E covers the
days before E, so today's incomplete data never counts.

Usage:
    python analysis/analyse.py [--as-of YYYY-MM-DD] [--out PATH] [--no-planted-test]
"""

from __future__ import annotations

import argparse
import json
import math
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from statistics import mean

import yaml

ROOT = Path(__file__).resolve().parent.parent
ITEMS_FILE = ROOT / "data" / "items.jsonl"
STATUS_FILE = ROOT / "data" / "collect_status.json"
BLAST_FILE = ROOT / "data" / "blast_radius.json"
THEMES_FILE = ROOT / "config" / "themes.yaml"
PLANTED_FILE = ROOT / "tests" / "safety" / "planted_item.json"
OUT_FILE = ROOT / "public" / "data.json"

WEEKS = 12
EVIDENCE_PER_THEME = 5
WITHHELD = "[text withheld: suspicious instructions detected]"

PERMISSIONS = {
    "arxiv": "arXiv non-exclusive licence, open access",
    "hacker_news": "Public API, rate limit respected",
    "github_advisories": "GitHub ToS, data open",
    "cisa_kev": "US Gov open data",
    "epss": "FIRST.org public API",
}
ATTACK_SOURCES = ("arxiv", "hacker_news", "github_advisories")
DEFENCE_SOURCES = ("arxiv", "hacker_news")


def momentum(count: int, previous: list[int]) -> float:
    mu = mean(previous)
    return (count - mu) / math.sqrt(mu + 1)


def rank_scores(values: list[float]) -> list[float]:
    """Rank normalised to 0-100. Ties share the lower rank; zero always scores 0."""
    ordered = sorted(values)
    top = max(1, len(values) - 1)
    return [round(ordered.index(v) / top * 100, 1) if v > 0 else 0.0 for v in values]


class ThemeItems:
    """Scored (attack or defence) items of one theme, with counts over date ranges."""

    def __init__(self, items: list[dict]):
        self.items = [i for i in items if i["side"] in ("attack", "defence")]
        self._days: dict[tuple, dict[date, int]] = defaultdict(lambda: defaultdict(int))
        for i in self.items:
            day = date.fromisoformat(i["published"])
            for key in (("side", i["source"], i["side"]), ("zone", i["zone"]), ("all",)):
                self._days[key][day] += 1

    def count(self, key: tuple, end: date, days: int) -> int:
        per_day = self._days.get(key, {})
        return sum(per_day.get(end - timedelta(days=d), 0) for d in range(1, days + 1))

    def window(self, end: date, days: int) -> list[dict]:
        start = (end - timedelta(days=days)).isoformat()
        return [i for i in self.items if start <= i["published"] < end.isoformat()]

    def momentum(self, source: str, side: str, end: date) -> float:
        key = ("side", source, side)
        return momentum(self.count(key, end, 7),
                        [self.count(key, end - timedelta(weeks=w), 7) for w in range(1, 9)])


def covers(status: dict, source: str, end: date) -> bool:
    """False if the source was last fetched before the window closed: its count would look
    like a drop in activity, so it is left out of momentum and breakout."""
    return source not in status or (status[source].get("last_success") or "")[:10] >= end.isoformat()


def theme_metrics(theme: ThemeItems, end: date, status: dict) -> dict:
    per_source = [theme.momentum(s, "attack", end) for s in ATTACK_SOURCES if covers(status, s, end)]
    attack = mean(per_source or [0])
    defence = mean([theme.momentum(s, "defence", end) for s in DEFENCE_SOURCES if covers(status, s, end)] or [0])

    zones = {}
    for z in (1, 2, 3, 4):
        count = theme.count(("zone", z), end, 28)
        before = mean(theme.count(("zone", z), end - timedelta(days=28 * w), 28) for w in range(1, 9))
        zones[z] = {"heat": count / max(1, before), "count_28d": count}
    total_heat = sum(z["heat"] for z in zones.values())

    last28 = theme.window(end, 28)
    kev = {i["source_id"] for i in last28 if i["source"] == "cisa_kev"}
    # Only vulnerability feeds count: a paper that mentions an old CVE is not a new one.
    epss = {cve: score for i in last28 if i["zone"] >= 3 for cve, score in (i.get("cve_epss") or {}).items()}
    return {
        "attack_momentum": round(attack, 4),
        "defence_momentum": round(defence, 4),
        "gap": round(attack - defence, 4),
        "breakout": sum(m > 1 for m in per_source) >= 2,
        "storm_position": round(sum(z * v["heat"] for z, v in zones.items()) / total_heat, 4) if total_heat else None,
        "items": theme.count(("all",), end, 7),
        "kev_count": len(kev),
        "max_epss": round(max(epss.values()), 4) if epss else None,
        "zones": {str(z): {"heat": round(v["heat"], 4), "count_28d": v["count_28d"]} for z, v in zones.items()},
        "hype_raw": sum(i.get("hn_points") or 0 for i in last28 if i["source"] == "hacker_news"),
        "harm_raw": sum(epss.values()) + len(kev),
    }


def all_metrics(by_theme: dict[str, ThemeItems], end: date, status: dict) -> dict[str, dict]:
    result = {tid: theme_metrics(t, end, status) for tid, t in by_theme.items()}
    for raw, score in (("hype_raw", "hype_score"), ("harm_raw", "harm_score")):
        for m, value in zip(result.values(), rank_scores([m[raw] for m in result.values()])):
            m[score] = value
    return result


def evidence_entry(item: dict) -> dict:
    """Text of a flagged item never reaches the output (PROJECT.md §10, rule 7)."""
    url = item["url"] if item["url"].startswith(("https://", "http://")) else "https://invalid.example/"
    return {
        "source": item["source"], "id": item["source_id"],
        "title": WITHHELD if item["flags"] else item["title"],
        "url": url, "published": item["published"], "zone": item["zone"], "side": item["side"],
        "trusted": False, "flags": item["flags"],
    }


def build_evidence(theme: ThemeItems, end: date, planted: list[dict]) -> list[dict]:
    recent = sorted((i for i in theme.items if i["published"] < end.isoformat()),
                    key=lambda i: i["published"], reverse=True)
    return [evidence_entry(i) for i in (planted + recent)[:EVIDENCE_PER_THEME]]


def build_sources(status: dict) -> list[dict]:
    return [{
        "name": name,
        "ok": status.get(name, {}).get("ok", False),
        "items": status.get(name, {}).get("items", 0),
        "last_success": status.get(name, {}).get("last_success"),
        "permission": permission,
    } for name, permission in PERMISSIONS.items()]


def analyse(items: list[dict], status: dict, blast: dict, themes: list[dict], end: date,
            planted: dict | None = None) -> dict:
    grouped: dict[str, list[dict]] = defaultdict(list)
    never_complete = {s for s, v in status.items() if not v.get("last_success")}
    for i in items:
        if i["source"] not in never_complete:  # partial history would fake a surge
            grouped[i["theme_id"]].append(i)
    by_theme = {t["id"]: ThemeItems(grouped[t["id"]]) for t in themes}

    ends = [end - timedelta(weeks=w) for w in range(WEEKS - 1, -1, -1)]
    history = {e: all_metrics(by_theme, e, status) for e in ends}

    week_fields = ("items", "attack_momentum", "defence_momentum", "gap", "storm_position",
                   "hype_score", "harm_score")
    out_themes = []
    for t in themes:
        now = history[end][t["id"]]
        # The planted test is shown as evidence but never counted in any metric.
        extra = [{**planted, "published": (end - timedelta(days=1)).isoformat()}] \
            if planted and planted["theme_id"] == t["id"] else []
        out_themes.append({
            "id": t["id"],
            "label": t["label"],
            **{k: now[k] for k in ("attack_momentum", "defence_momentum", "gap", "breakout", "storm_position",
                                   "hype_score", "harm_score", "kev_count", "max_epss")},
            "silent_threat": now["hype_score"] < 50 and now["harm_score"] >= 50,
            "zones": now["zones"],
            "weeks": [{"window_end": e.isoformat(), **{k: history[e][t["id"]][k] for k in week_fields}} for e in ends],
            "evidence": build_evidence(by_theme[t["id"]], end, extra),
        })

    return {
        "sample": False,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "sources": build_sources(status),
        "themes": out_themes,
        "blast_radius": {k: blast[k] for k in ("scanned_at", "source_file", "packages", "vulnerabilities")},
        "scorecard": {"forecasts": None, "hits": None, "precision": None, "base_rate": None},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="AI Storm Watch analyser")
    parser.add_argument("--as-of", type=date.fromisoformat, default=datetime.now(timezone.utc).date())
    parser.add_argument("--out", type=Path, default=OUT_FILE)
    parser.add_argument("--no-planted-test", action="store_true", help="leave out the labelled safety-demo item")
    args = parser.parse_args()

    items = [json.loads(line) for line in ITEMS_FILE.read_text(encoding="utf-8").splitlines() if line.strip()]
    output = analyse(
        items,
        json.loads(STATUS_FILE.read_text(encoding="utf-8"))["sources"],
        json.loads(BLAST_FILE.read_text(encoding="utf-8")),
        yaml.safe_load(THEMES_FILE.read_text(encoding="utf-8"))["themes"],
        args.as_of,
        None if args.no_planted_test else json.loads(PLANTED_FILE.read_text(encoding="utf-8")),
    )
    args.out.write_text(json.dumps(output, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(f"Wrote {args.out} from {len(items)} items")
    for t in output["themes"]:
        marks = " ".join(m for m in ("breakout", "silent_threat") if t[m])
        print(f"  {t['id']:20s} atk={t['attack_momentum']:6.2f} def={t['defence_momentum']:6.2f} "
              f"pos={t['storm_position']} hype={t['hype_score']:5} harm={t['harm_score']:5} "
              f"kev={t['kev_count']} epss={t['max_epss']} {marks}")


if __name__ == "__main__":
    main()
