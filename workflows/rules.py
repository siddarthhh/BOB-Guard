"""
rules.py — AI Storm Watch issue rule engine.

Reads public/data.json and decides which GitHub Issues to open.

Three rules (§10 PROJECT.md):
  EXPOSURE      blast_radius CVE with epss >= 0.5 OR in_kev=true
                -> "[AI Storm Watch] Exposure: <CVE-ID>"
  SILENT_THREAT theme.silent_threat = true
                -> "[AI Storm Watch] Silent threat: <theme-label>"
  RESEARCH_GAP  theme.attack_momentum > 1 AND theme.defence_momentum <= 0
                -> "[AI Storm Watch] Research gap: <theme-label>"

Constraints:
  - dry_run=True by default: prints what would be filed, files nothing.
  - No duplicates: skips any title that matches an existing issue, open or closed.
  - At most 3 issues per run across all rules.

Usage:
    python workflows/rules.py [--data PATH] [--live]

Environment (for --live):
    GITHUB_TOKEN   personal access token or Actions token
    GITHUB_REPO    owner/repo  e.g. "acme/BOB-Guard"
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATA = ROOT / "public" / "data.json"

MAX_ISSUES_PER_RUN = 3
GH_API = "https://api.github.com"


# ---------------------------------------------------------------------------
# Load data
# ---------------------------------------------------------------------------

def load_data(path: Path) -> dict:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


# ---------------------------------------------------------------------------
# Rule evaluation
# ---------------------------------------------------------------------------

def evaluate_rules(data: dict) -> list[dict]:
    """
    Return a list of issue dicts in priority order:
        {"title": str, "body": str, "labels": [str], "rule": str}

    Rules are applied in order: EXPOSURE > SILENT_THREAT > RESEARCH_GAP.
    Within each rule, items are sorted by severity (epss desc / harm desc / gap desc).
    """
    issues: list[dict] = []

    # ---- RULE 1: EXPOSURE ----
    blast = data.get("blast_radius", {})
    vulns = blast.get("vulnerabilities", [])
    exposure_vulns = [
        v for v in vulns
        if (v.get("epss") or 0) >= 0.5 or v.get("in_kev") is True
    ]
    # Sort: KEV first, then by EPSS descending
    exposure_vulns.sort(
        key=lambda v: (1 if v.get("in_kev") else 0, v.get("epss") or 0),
        reverse=True,
    )
    reported: set[str] = set()
    for v in exposure_vulns:
        if v["id"] in reported:
            continue  # same CVE in a second package: listed in the first issue
        reported.add(v["id"])
        cve_id      = v["id"]
        pkg         = v.get("package", "unknown")
        also        = [o["package"] for o in exposure_vulns if o["id"] == cve_id and o is not v]
        epss        = v.get("epss")
        in_kev      = v.get("in_kev", False)
        safe_ver    = v.get("safe_version")
        theme_ids   = v.get("theme_ids", [])
        url         = v.get("url", "")
        epss_str    = f"{epss:.3f}" if epss is not None else "unknown"
        kev_note    = " ⚠️ **In CISA KEV — actively exploited**" if in_kev else ""
        safe_note   = (
            f"\n\n**Safe version:** `{pkg}>={safe_ver}`" if safe_ver and safe_ver != "none"
            else ("\n\n**Safe version:** No clean version found — review mitigations." if safe_ver == "none" else "")
        )

        bob_prompt = (
            f"My project uses `{pkg}` which has `{cve_id}` (EPSS {epss_str}{', KEV' if in_kev else ''}). "
            f"Themes: {', '.join(theme_ids)}. "
            f"Propose a minimal fix or mitigation on a branch."
            + (f" Upgrade target: `{pkg}>={safe_ver}`." if safe_ver and safe_ver != "none" else "")
        )

        body = f"""## {cve_id} in `{pkg}`{kev_note}

| Field | Value |
|---|---|
| Package | {', '.join(f'`{p}`' for p in [pkg, *also])} |
| CVE | [{cve_id}]({url}) |
| EPSS score | {epss_str} |
| In CISA KEV | {'Yes' if in_kev else 'No'} |
| Themes | {', '.join(f'`{t}`' for t in theme_ids)} |{safe_note}

### Bob prompt (ready to run)

```
{bob_prompt}
```

> This issue was opened automatically by the AI Storm Watch daily pipeline.
> Data source: `{blast.get('source_file', 'requirements-demo.txt')}` scanned at `{blast.get('scanned_at', 'unknown')}`.
"""
        issues.append({
            "title":  f"[AI Storm Watch] Exposure: {cve_id}",
            "body":   body,
            "labels": ["security", "ai-storm-watch"],
            "rule":   "EXPOSURE",
        })

    # ---- RULE 2: SILENT THREAT ----
    themes = data.get("themes", [])
    silent_themes = [t for t in themes if t.get("silent_threat")]
    silent_themes.sort(key=lambda t: t.get("harm_score", 0), reverse=True)

    for theme in silent_themes:
        tid    = theme["id"]
        label  = theme.get("label", tid)
        hype   = theme.get("hype_score", 0)
        harm   = theme.get("harm_score", 0)
        kev_c  = theme.get("kev_count", 0)
        epss_m = theme.get("max_epss")
        gap    = theme.get("gap", 0)

        bob_prompt = (
            f"The theme '{label}' is a silent threat: harm_score={harm:.0f} but hype_score={hype:.0f}. "
            f"It has {kev_c} KEV entries and max EPSS {'unknown' if epss_m is None else format(epss_m, '.3f')}. "
            f"Summarise what security mitigations are most effective for this threat today."
        )

        body = f"""## Silent threat detected: {label}

This theme has **high harm but low public visibility** — the kind of risk that slips through.

| Metric | Value |
|---|---|
| Hype score | {hype:.0f} / 100 |
| Harm score | {harm:.0f} / 100 |
| KEV entries | {kev_c} |
| Max EPSS | {f"{epss_m:.3f}" if epss_m is not None else "—"} |
| Attack–defence gap | {gap:.3f} |

**Action for Security Lead:** review and prioritise mitigations for `{tid}`.

### Bob prompt (ready to run)

```
{bob_prompt}
```

> Opened automatically by AI Storm Watch daily pipeline.
"""
        issues.append({
            "title":  f"[AI Storm Watch] Silent threat: {label}",
            "body":   body,
            "labels": ["security", "ai-storm-watch", "silent-threat"],
            "rule":   "SILENT_THREAT",
        })

    # ---- RULE 3: RESEARCH GAP ----
    gap_themes = [
        t for t in themes
        if t.get("attack_momentum", 0) > 1.0 and t.get("defence_momentum", 0) <= 0.0
    ]
    gap_themes.sort(key=lambda t: t.get("gap", 0), reverse=True)

    for theme in gap_themes:
        tid   = theme["id"]
        label = theme.get("label", tid)
        atk   = theme.get("attack_momentum", 0)
        dfc   = theme.get("defence_momentum", 0)
        gap   = theme.get("gap", 0)

        bob_prompt = (
            f"Attack momentum for '{label}' is {atk:.2f} but defence momentum is {dfc:.2f}. "
            f"What open research questions in '{label}' defences are least covered? "
            f"Suggest 3 concrete research directions."
        )

        body = f"""## Research gap: {label}

Attack momentum is **{atk:.2f}** but defence momentum is **{dfc:.2f}** — the field is not keeping up.

| Metric | Value |
|---|---|
| Attack momentum | {atk:.3f} |
| Defence momentum | {dfc:.3f} |
| Gap (attack − defence) | {gap:.3f} |

**Action for R&D Lead:** consider commissioning or contributing defensive research for `{tid}`.

### Bob prompt (ready to run)

```
{bob_prompt}
```

> Opened automatically by AI Storm Watch daily pipeline.
"""
        issues.append({
            "title":  f"[AI Storm Watch] Research gap: {label}",
            "body":   body,
            "labels": ["research", "ai-storm-watch"],
            "rule":   "RESEARCH_GAP",
        })

    return issues


# ---------------------------------------------------------------------------
# Deduplication against existing open issues
# ---------------------------------------------------------------------------

def fetch_existing_titles(repo: str, token: str) -> set[str]:
    """Titles of all issues, open or closed: a closed issue was handled and is not filed again.
    Raises if the list is incomplete, because filing without it could create duplicates."""
    headers = {
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    titles: set[str] = set()
    page = 1
    while True:
        resp = requests.get(
            f"{GH_API}/repos/{repo}/issues",
            headers=headers,
            params={"state": "all", "per_page": 100, "page": page},
            timeout=15,
        )
        if not resp.ok:
            raise RuntimeError(f"could not list existing issues: HTTP {resp.status_code}; nothing was filed")
        data = resp.json()
        if not data:
            break
        for issue in data:
            if "pull_request" not in issue:  # exclude PRs
                titles.add(issue.get("title", ""))
        if len(data) < 100:
            break
        page += 1
    return titles


def create_issue(repo: str, token: str, issue: dict) -> int | None:
    """Create a GitHub issue. Returns the issue number or None on failure."""
    headers = {
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    payload = {
        "title":  issue["title"],
        "body":   issue["body"],
        "labels": issue["labels"],
    }
    resp = requests.post(
        f"{GH_API}/repos/{repo}/issues",
        headers=headers,
        json=payload,
        timeout=15,
    )
    if resp.ok:
        return resp.json().get("number")
    print(f"  [ERROR] Failed to create issue '{issue['title']}': HTTP {resp.status_code}",
          file=sys.stderr)
    print(f"  {resp.text[:200]}", file=sys.stderr)
    return None


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def run(
    data_path: Path = DEFAULT_DATA,
    dry_run: bool = True,
    repo: str | None = None,
    token: str | None = None,
) -> list[dict]:
    """
    Evaluate rules and optionally file issues.
    Returns list of issues that were (or would be) filed.
    """
    data = load_data(data_path)

    if data.get("sample"):
        print("WARNING: data.json has sample=true — skipping rule evaluation to avoid filing issues on fake data.")
        return []

    candidates = evaluate_rules(data)
    if not candidates:
        print("No issues to file.")
        return []

    # Deduplication
    if repo and token:
        open_titles = fetch_existing_titles(repo, token)
        print(f"  Existing issues in repo: {len(open_titles)}")
    else:
        open_titles = set()

    to_file: list[dict] = []
    skipped = 0
    for issue in candidates:
        if issue["title"] in open_titles:
            print(f"  [SKIP] Already filed: {issue['title']}")
            skipped += 1
            continue
        to_file.append(issue)
        if len(to_file) >= MAX_ISSUES_PER_RUN:
            break

    remaining = len(candidates) - len(to_file) - skipped
    print(f"\nRule engine results:")
    print(f"  Candidates:    {len(candidates)}")
    print(f"  Skipped (dup): {skipped}")
    print(f"  To file:       {len(to_file)}")
    print(f"  Capped:        {remaining}")

    if dry_run:
        print(f"\n--- DRY RUN (--live to file) ---")
        for i, issue in enumerate(to_file, 1):
            print(f"\n  [{i}] Rule={issue['rule']}  Labels={issue['labels']}")
            print(f"      Title: {issue['title']}")
            # Print first 4 lines of body
            body_lines = issue['body'].strip().splitlines()
            for line in body_lines[:6]:
                print(f"      {line}")
            if len(body_lines) > 6:
                print(f"      ... ({len(body_lines) - 6} more lines)")
        print()
        return to_file

    # Live filing
    filed: list[dict] = []
    for issue in to_file:
        num = create_issue(repo, token, issue)
        if num:
            print(f"  [FILED] #{num} {issue['title']}")
            filed.append({**issue, "number": num})
        else:
            print(f"  [FAILED] {issue['title']}")

    return filed


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")  # Windows consoles default to cp1252
    parser = argparse.ArgumentParser(description="AI Storm Watch rule engine")
    parser.add_argument("--data",  default=str(DEFAULT_DATA), help="Path to data.json")
    parser.add_argument("--live",  action="store_true",
                        help="Actually file GitHub issues (default: dry-run)")
    parser.add_argument("--repo",  default=os.environ.get("GITHUB_REPO"),
                        help="owner/repo (or set GITHUB_REPO env var)")
    args = parser.parse_args()

    token = os.environ.get("GITHUB_TOKEN")
    dry_run = not args.live

    if args.live and not (args.repo and token):
        print("ERROR: --live requires GITHUB_TOKEN env var and --repo (or GITHUB_REPO env var)",
              file=sys.stderr)
        sys.exit(1)

    run(
        data_path=Path(args.data),
        dry_run=dry_run,
        repo=args.repo,
        token=token,
    )


if __name__ == "__main__":
    main()
