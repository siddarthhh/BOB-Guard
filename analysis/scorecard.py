"""
scorecard.py — did past forecasts come true?

Reads every public/data.json snapshot committed to git (real data only) and updates the
scorecard object in public/data.json.

  Forecast   a theme marked breakout in a snapshot.
  Hit        in the first snapshot at least 7 days later, that theme's storm_position is
             higher: the storm moved closer to real attacks.
  Base rate  how often the same thing happened across all themes, breakout or not.

Each forecast uses only what its own snapshot said, so nothing is judged with hindsight.

Usage:
    python analysis/scorecard.py [--data PATH]
"""

from __future__ import annotations

import argparse
import json
import subprocess
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "public" / "data.json"
HORIZON = timedelta(days=7)


def git_snapshots() -> list[dict]:
    def git(*args: str) -> str:
        return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, check=True, encoding="utf-8").stdout

    out = []
    for commit in git("log", "--format=%H", "--diff-filter=AM", "--", "public/data.json").split():
        try:
            out.append(json.loads(git("show", f"{commit}:public/data.json")))
        except json.JSONDecodeError:
            continue
    return out


def score(snapshots: list[dict]) -> dict:
    by_day: dict[date, dict] = {}
    for s in sorted(snapshots, key=lambda s: s["generated_at"]):
        if not s.get("sample"):
            by_day[date.fromisoformat(s["generated_at"][:10])] = {t["id"]: t for t in s["themes"]}
    days = sorted(by_day)

    outcomes: list[tuple[bool, bool]] = []  # (was forecast, happened)
    for day in days:
        later = next((d for d in days if d >= day + HORIZON), None)
        if later is None:
            continue
        for tid, theme in by_day[day].items():
            before, after = theme["storm_position"], by_day[later].get(tid, {}).get("storm_position")
            if before is not None and after is not None:
                outcomes.append((theme["breakout"], after > before))

    if not outcomes:
        return {"forecasts": None, "hits": None, "precision": None, "base_rate": None,
                "note": "Needs two real daily snapshots at least 7 days apart."}

    forecasts = [happened for forecast, happened in outcomes if forecast]
    precision = round(sum(forecasts) / len(forecasts), 4) if forecasts else None
    base_rate = round(sum(h for _, h in outcomes) / len(outcomes), 4)
    card = {"forecasts": len(forecasts), "hits": sum(forecasts), "precision": precision, "base_rate": base_rate}
    if precision is None:
        card["note"] = "No breakout has been forecast yet."
    elif precision <= base_rate:
        card["note"] = "Precision does not beat the base rate yet: breakouts are no better than chance so far."
    return card


def main() -> None:
    parser = argparse.ArgumentParser(description="Update the forecast scorecard")
    parser.add_argument("--data", type=Path, default=DATA_FILE)
    args = parser.parse_args()
    data = json.loads(args.data.read_text(encoding="utf-8"))
    data["scorecard"] = score([*git_snapshots(), data])
    args.data.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Scorecard: {data['scorecard']}")


if __name__ == "__main__":
    main()
