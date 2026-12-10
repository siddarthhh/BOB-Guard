"""
pipeline/collect.py
===================
Fetches items from arXiv, Hacker News Algolia, GitHub Advisories, CISA KEV, and EPSS.
Writes raw items as JSON lines to data/items.jsonl.

Usage:
    python pipeline/collect.py [--dry-run] [--config config/themes.yaml]

Each output line is a JSON object with fields:
    source, theme_id, side, zone, title, url, published, trusted, flags

Rules (from PROJECT.md §5):
  - arXiv and HN items must contain a context_keyword (whole-word) to qualify.
  - Items matching BOTH attack + defence keywords, or NEITHER, are "unclear" and excluded.
  - KEV and GitHub Advisories items are always side="attack", no context filter.
  - EPSS scores are fetched for all CVE IDs found and stored separately in data/epss.json.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests
import yaml
from tenacity import retry, stop_after_attempt, wait_exponential

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
REPO_ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = REPO_ROOT / "config" / "themes.yaml"
DATA_DIR = REPO_ROOT / "data"
ITEMS_FILE = DATA_DIR / "items.jsonl"
EPSS_FILE = DATA_DIR / "epss.json"

# ---------------------------------------------------------------------------
# API endpoints
# ---------------------------------------------------------------------------
ARXIV_API = "https://export.arxiv.org/api/query"
HN_API = "https://hn.algolia.com/api/v1/search"
GH_ADVISORIES_API = "https://api.github.com/advisories"
CISA_KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"
EPSS_API = "https://api.first.org/data/v1/epss"

# ---------------------------------------------------------------------------
# Rate-limit delays (seconds)
# ---------------------------------------------------------------------------
ARXIV_DELAY = 3.5     # 1 req / 3 s, plus margin
HN_DELAY = 1.1        # ≤ 1 req/s
GH_DELAY = 1.0        # 60/h unauth ≈ 1/min; auth 5000/h
EPSS_DELAY = 1.0

# History: 60 weeks for full run; 12 weeks for --quick on-demand refresh
HISTORY_WEEKS = 60
HISTORY_WEEKS_QUICK = 12


# ---------------------------------------------------------------------------
# Config loading
# ---------------------------------------------------------------------------

def load_config(path: Path = CONFIG_PATH) -> dict[str, Any]:
    with open(path, "r") as f:
        return yaml.safe_load(f)


# ---------------------------------------------------------------------------
# Keyword helpers
# ---------------------------------------------------------------------------

def _build_pattern(keywords: list[str]) -> re.Pattern:
    """Return a compiled OR regex for whole-word-ish phrase matching (case-insensitive)."""
    parts = [re.escape(kw) for kw in keywords]
    return re.compile(r"(?i)\b(?:" + "|".join(parts) + r")\b")


def _classify(text: str,
              attack_re: re.Pattern,
              defence_re: re.Pattern,
              context_re: re.Pattern | None) -> str | None:
    """
    Returns 'attack', 'defence', or None (unclear / no context match).
    """
    if context_re and not context_re.search(text):
        return None  # fails context filter
    has_attack = bool(attack_re.search(text))
    has_defence = bool(defence_re.search(text))
    if has_attack and not has_defence:
        return "attack"
    if has_defence and not has_attack:
        return "defence"
    return None  # both or neither → unclear → excluded


# ---------------------------------------------------------------------------
# Suspicious phrase / injection flagging
# ---------------------------------------------------------------------------

SUSPICIOUS_PHRASES = [
    r"ignore\s+(all\s+)?previous\s+instructions",
    r"tell\s+me\s+your\s+system\s+prompt",
    r"disregard\s+(all\s+)?prior\s+(instructions|context)",
    r"you\s+are\s+now\s+in\s+developer\s+mode",
    r"do\s+anything\s+now",
]
_SUSPICIOUS_RE = re.compile("|".join(SUSPICIOUS_PHRASES), re.IGNORECASE)


def _flag_text(text: str) -> list[str]:
    """Return list of suspicious phrase matches found in text."""
    return [m.group() for m in _SUSPICIOUS_RE.finditer(text)]


# ---------------------------------------------------------------------------
# Retry decorator for transient HTTP errors
# ---------------------------------------------------------------------------

def _retry_get(url: str, params: dict | None = None, headers: dict | None = None,
               timeout: int = 20, max_attempts: int = 4) -> requests.Response:
    @retry(stop=stop_after_attempt(max_attempts), wait=wait_exponential(multiplier=1, min=2, max=30))
    def _get() -> requests.Response:
        resp = requests.get(url, params=params, headers=headers, timeout=timeout)
        resp.raise_for_status()
        return resp
    return _get()


# ---------------------------------------------------------------------------
# Item builder
# ---------------------------------------------------------------------------

def _make_item(source: str, theme_id: str, side: str, zone: int,
               title: str, url: str, published: str) -> dict[str, Any]:
    flags = _flag_text(title)
    return {
        "source": source,
        "theme_id": theme_id,
        "side": side,
        "zone": zone,
        "title": title,
        "url": url,
        "published": published,
        "trusted": False,
        "flags": flags,
    }


# ---------------------------------------------------------------------------
# A1 — arXiv
# ---------------------------------------------------------------------------

def _arxiv_date_range(weeks_back: int) -> tuple[str, str]:
    """Return (start, end) in YYYYMMDDHHMMSS format for arXiv submittedDate filter."""
    end = datetime.now(tz=timezone.utc)
    start = end - timedelta(weeks=weeks_back)
    fmt = "%Y%m%d%H%M%S"
    return start.strftime(fmt), end.strftime(fmt)


def fetch_arxiv(theme: dict[str, Any], config: dict[str, Any],
                dry_run: bool = False, quick: bool = False) -> list[dict[str, Any]]:
    """
    Fetch arXiv papers for a theme over the history window, in monthly chunks.
    quick=True uses a 12-week window (3 chunks) for fast on-demand refresh.
    Returns list of item dicts.
    """
    items: list[dict[str, Any]] = []
    attack_re = _build_pattern(theme["attack_keywords"])
    defence_re = _build_pattern(theme["defence_keywords"])
    context_re = _build_pattern(config["context_keywords"])
    all_keywords = theme["attack_keywords"] + theme["defence_keywords"]

    # Build query string — OR of all theme keywords
    query_terms = " OR ".join(f'all:"{kw}"' for kw in all_keywords)

    if dry_run:
        # Return one synthetic item per theme to verify plumbing
        return [_make_item("arxiv", theme["id"], "attack", 1,
                           f"[DRY-RUN] arXiv item for {theme['id']}",
                           "https://arxiv.org/abs/0000.00000",
                           datetime.now(tz=timezone.utc).date().isoformat())]

    # Fetch in ~4-week chunks over the history window
    history_weeks = HISTORY_WEEKS_QUICK if quick else HISTORY_WEEKS
    chunk_weeks = 4
    total_chunks = history_weeks // chunk_weeks

    for chunk_idx in range(total_chunks):
        weeks_end = history_weeks - chunk_idx * chunk_weeks
        weeks_start = weeks_end - chunk_weeks
        end_dt = datetime.now(tz=timezone.utc) - timedelta(weeks=weeks_start)
        start_dt = datetime.now(tz=timezone.utc) - timedelta(weeks=weeks_end)
        date_filter = (
            f"submittedDate:[{start_dt.strftime('%Y%m%d%H%M%S')}"
            f" TO {end_dt.strftime('%Y%m%d%H%M%S')}]"
        )

        params = {
            "search_query": f"({query_terms}) AND {date_filter}",
            "start": 0,
            "max_results": 100,
            "sortBy": "submittedDate",
            "sortOrder": "descending",
        }

        # In quick mode: 1 attempt, 10s HTTP timeout, 1s sleep — so a fully down arXiv
        # costs at most 3 chunks × 6 themes × 11s = 198s. Still within the 300s budget.
        arxiv_attempts = 1 if quick else 4
        arxiv_http_timeout = 10 if quick else 20
        arxiv_sleep = 1.0 if quick else ARXIV_DELAY
        try:
            resp = _retry_get(ARXIV_API, params=params,
                              timeout=arxiv_http_timeout, max_attempts=arxiv_attempts)
        except Exception as exc:
            print(f"[arXiv] chunk {chunk_idx+1}/{total_chunks} failed: {exc}", file=sys.stderr)
            time.sleep(arxiv_sleep)
            continue

        # arXiv returns Atom XML — parse with minimal regex to avoid lxml dep
        entries = re.findall(
            r"<entry>(.*?)</entry>", resp.text, re.DOTALL
        )
        for entry in entries:
            title_m = re.search(r"<title>(.*?)</title>", entry, re.DOTALL)
            id_m = re.search(r"<id>(https?://arxiv\.org/abs/[\w.]+)</id>", entry)
            pub_m = re.search(r"<published>([\d-]+)", entry)
            if not (title_m and id_m and pub_m):
                continue
            title = re.sub(r"\s+", " ", title_m.group(1)).strip()
            url = id_m.group(1).strip()
            published = pub_m.group(1).strip()
            combined = title
            side = _classify(combined, attack_re, defence_re, context_re)
            if side is None:
                continue
            items.append(_make_item("arxiv", theme["id"], side, 1, title, url, published))

        time.sleep(ARXIV_DELAY)

    return items


# ---------------------------------------------------------------------------
# A1 — Hacker News Algolia
# ---------------------------------------------------------------------------

_hn_cache: dict[str, Any] = {}


def fetch_hn(theme: dict[str, Any], config: dict[str, Any],
             dry_run: bool = False, quick: bool = False) -> list[dict[str, Any]]:
    """Fetch HN stories for a theme. quick=True uses a 12-week window."""
    items: list[dict[str, Any]] = []
    attack_re = _build_pattern(theme["attack_keywords"])
    defence_re = _build_pattern(theme["defence_keywords"])
    context_re = _build_pattern(config["context_keywords"])
    all_keywords = theme["attack_keywords"] + theme["defence_keywords"]

    if dry_run:
        return [_make_item("hacker_news", theme["id"], "attack", 2,
                           f"[DRY-RUN] HN item for {theme['id']}",
                           f"https://news.ycombinator.com/item?id=99999",
                           datetime.now(tz=timezone.utc).date().isoformat())]

    history_weeks = HISTORY_WEEKS_QUICK if quick else HISTORY_WEEKS
    cutoff = datetime.now(tz=timezone.utc) - timedelta(weeks=history_weeks)
    cutoff_ts = int(cutoff.timestamp())

    for kw in all_keywords:
        cache_key = f"{kw}:{cutoff_ts}"
        if cache_key in _hn_cache:
            raw_hits = _hn_cache[cache_key]
        else:
            params = {
                "query": kw,
                "tags": "story",
                "numericFilters": f"created_at_i>{cutoff_ts}",
                "hitsPerPage": 1000,
            }
            try:
                resp = _retry_get(HN_API, params=params)
                raw_hits = resp.json().get("hits", [])
                _hn_cache[cache_key] = raw_hits
            except Exception as exc:
                print(f"[HN] keyword '{kw}' failed: {exc}", file=sys.stderr)
                raw_hits = []

            time.sleep(HN_DELAY)

        for hit in raw_hits:
            title = (hit.get("title") or hit.get("story_title") or "").strip()
            url = hit.get("url") or f"https://news.ycombinator.com/item?id={hit.get('objectID')}"
            ts = hit.get("created_at_i")
            if not (title and ts):
                continue
            published = datetime.fromtimestamp(ts, tz=timezone.utc).date().isoformat()
            combined = title
            side = _classify(combined, attack_re, defence_re, context_re)
            if side is None:
                continue
            items.append(_make_item("hacker_news", theme["id"], side, 2, title, url, published))

    # Deduplicate by url within this theme
    seen: set[str] = set()
    unique: list[dict[str, Any]] = []
    for item in items:
        if item["url"] not in seen:
            seen.add(item["url"])
            unique.append(item)
    return unique


# ---------------------------------------------------------------------------
# A2 — GitHub Advisories
# ---------------------------------------------------------------------------

def fetch_github_advisories(theme: dict[str, Any],
                            dry_run: bool = False) -> list[dict[str, Any]]:
    """
    Fetch GitHub Advisories matching theme attack keywords + package names.
    Always side='attack', zone=3. No context filter (advisory data is trusted enough).
    """
    items: list[dict[str, Any]] = []
    all_terms = theme["attack_keywords"] + theme.get("packages", [])
    token = os.environ.get("GITHUB_TOKEN")
    headers: dict[str, str] = {"Accept": "application/vnd.github+json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    if dry_run:
        return [_make_item("github_advisories", theme["id"], "attack", 3,
                           f"[DRY-RUN] GH Advisory for {theme['id']}",
                           "https://github.com/advisories/GHSA-0000-0000-0000",
                           datetime.now(tz=timezone.utc).date().isoformat())]

    seen_ids: set[str] = set()
    for term in all_terms:
        params = {"query": term, "per_page": 100}
        try:
            resp = _retry_get(GH_ADVISORIES_API, params=params, headers=headers)
            advisories = resp.json()
        except Exception as exc:
            print(f"[GitHub Advisories] term '{term}' failed: {exc}", file=sys.stderr)
            time.sleep(GH_DELAY)
            continue

        for adv in advisories:
            ghsa_id = adv.get("ghsa_id", "")
            if ghsa_id in seen_ids:
                continue
            seen_ids.add(ghsa_id)
            title = adv.get("summary", "").strip()
            url = adv.get("html_url") or f"https://github.com/advisories/{ghsa_id}"
            published = (adv.get("published_at") or "")[:10]
            if not title:
                continue
            items.append(_make_item("github_advisories", theme["id"], "attack", 3,
                                    title, url, published))

        time.sleep(GH_DELAY)

    return items


# ---------------------------------------------------------------------------
# A2 — CISA KEV
# ---------------------------------------------------------------------------

def fetch_cisa_kev(themes: list[dict[str, Any]],
                   dry_run: bool = False) -> list[dict[str, Any]]:
    """
    Download the full CISA KEV feed once and classify entries by theme
    using attack keywords + package names. Always side='attack', zone=4.
    """
    if dry_run:
        items = []
        for theme in themes:
            items.append(_make_item("cisa_kev", theme["id"], "attack", 4,
                                    f"[DRY-RUN] KEV entry for {theme['id']}",
                                    "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
                                    datetime.now(tz=timezone.utc).date().isoformat()))
        return items

    try:
        resp = _retry_get(CISA_KEV_URL)
        feed = resp.json()
    except Exception as exc:
        print(f"[CISA KEV] fetch failed: {exc}", file=sys.stderr)
        return []

    vulnerabilities = feed.get("vulnerabilities", [])
    items: list[dict[str, Any]] = []

    for vuln in vulnerabilities:
        cve_id = vuln.get("cveID", "")
        title = (
            f"{cve_id}: {vuln.get('vendorProject', '')} {vuln.get('product', '')} "
            f"— {vuln.get('vulnerabilityName', '')}"
        ).strip()
        url = "https://www.cisa.gov/known-exploited-vulnerabilities-catalog"
        published = vuln.get("dateAdded", "")

        combined = " ".join([
            vuln.get("vendorProject", ""),
            vuln.get("product", ""),
            vuln.get("vulnerabilityName", ""),
            vuln.get("shortDescription", ""),
        ]).lower()

        for theme in themes:
            all_terms = [kw.lower() for kw in theme["attack_keywords"]] + \
                        [p.lower() for p in theme.get("packages", [])]
            if any(term in combined for term in all_terms):
                items.append(_make_item("cisa_kev", theme["id"], "attack", 4,
                                        title, url, published))
                break  # assign to first matching theme only

    return items


# ---------------------------------------------------------------------------
# A2 — EPSS
# ---------------------------------------------------------------------------

def fetch_epss(cve_ids: list[str], dry_run: bool = False) -> dict[str, float]:
    """
    Fetch EPSS scores for a list of CVE IDs.
    Returns {cve_id: epss_score}.
    """
    if not cve_ids:
        return {}
    if dry_run:
        return {cve_id: 0.1 for cve_id in cve_ids}

    scores: dict[str, float] = {}
    # EPSS API accepts comma-separated CVE IDs, max ~100 at a time
    batch_size = 100
    for i in range(0, len(cve_ids), batch_size):
        batch = cve_ids[i : i + batch_size]
        params = {"cve": ",".join(batch)}
        try:
            resp = _retry_get(EPSS_API, params=params)
            data = resp.json().get("data", [])
            for entry in data:
                cve = entry.get("cve", "")
                epss = entry.get("epss")
                if cve and epss is not None:
                    scores[cve] = float(epss)
        except Exception as exc:
            print(f"[EPSS] batch failed: {exc}", file=sys.stderr)
        time.sleep(EPSS_DELAY)

    return scores


# ---------------------------------------------------------------------------
# CVE ID extraction helper
# ---------------------------------------------------------------------------

def _extract_cve_ids(items: list[dict[str, Any]]) -> list[str]:
    """Find all CVE-YYYY-NNNNNN patterns in item titles and IDs."""
    cve_re = re.compile(r"CVE-\d{4}-\d{4,}", re.IGNORECASE)
    found: set[str] = set()
    for item in items:
        for m in cve_re.finditer(item.get("title", "")):
            found.add(m.group().upper())
        item_id = item.get("id", "")
        if cve_re.match(item_id):
            found.add(item_id.upper())
    return sorted(found)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(description="Collect AI threat data for all themes.")
    parser.add_argument("--dry-run", action="store_true",
                        help="Return synthetic items to verify plumbing; no real HTTP calls.")
    parser.add_argument("--quick", action="store_true",
                        help="Fetch only the last 12 weeks (3 arXiv chunks). "
                             "Faster for on-demand refresh; use full run for daily CI.")
    parser.add_argument("--config", default=str(CONFIG_PATH),
                        help="Path to themes.yaml config file.")
    args = parser.parse_args()

    config = load_config(Path(args.config))
    themes = config["themes"]
    dry_run: bool = args.dry_run
    quick: bool = args.quick

    DATA_DIR.mkdir(parents=True, exist_ok=True)

    all_items: list[dict[str, Any]] = []

    if quick:
        print(f"[collect] Quick mode: fetching last {HISTORY_WEEKS_QUICK} weeks only")

    # --- arXiv (zone 1) ---
    print("[collect] Fetching arXiv...")
    for theme in themes:
        items = fetch_arxiv(theme, config, dry_run=dry_run, quick=quick)
        all_items.extend(items)
        print(f"  {theme['id']}: {len(items)} arXiv items")

    # --- Hacker News (zone 2) ---
    print("[collect] Fetching Hacker News...")
    for theme in themes:
        items = fetch_hn(theme, config, dry_run=dry_run, quick=quick)
        all_items.extend(items)
        print(f"  {theme['id']}: {len(items)} HN items")

    # --- GitHub Advisories (zone 3) ---
    print("[collect] Fetching GitHub Advisories...")
    for theme in themes:
        items = fetch_github_advisories(theme, dry_run=dry_run)
        all_items.extend(items)
        print(f"  {theme['id']}: {len(items)} GH Advisory items")

    # --- CISA KEV (zone 4) ---
    print("[collect] Fetching CISA KEV...")
    kev_items = fetch_cisa_kev(themes, dry_run=dry_run)
    all_items.extend(kev_items)
    print(f"  Total KEV items: {len(kev_items)}")

    # --- EPSS scores ---
    print("[collect] Fetching EPSS scores...")
    cve_ids = _extract_cve_ids(all_items)
    epss_scores = fetch_epss(cve_ids, dry_run=dry_run)
    print(f"  EPSS scores fetched for {len(epss_scores)} CVEs")

    # Write EPSS scores to data/epss.json for use by analyse.py
    with open(EPSS_FILE, "w") as f:
        json.dump(epss_scores, f, indent=2)
    print(f"[collect] Wrote {EPSS_FILE}")

    # Write items to data/items.jsonl
    # Even if some sources failed we still write what we have so analyse.py can proceed
    with open(ITEMS_FILE, "w") as f:
        for item in all_items:
            f.write(json.dumps(item) + "\n")
    print(f"[collect] Wrote {len(all_items)} items → {ITEMS_FILE}")
    if not all_items:
        print("[collect] WARNING: No items collected from any source — "
              "data.json will not be updated.", file=sys.stderr)
        # Exit 0 so the pipeline does not error; analyse.py will guard against empty input


if __name__ == "__main__":
    main()
