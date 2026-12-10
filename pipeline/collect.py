"""
collect.py — AI Storm Watch data pipeline.

Fetches items from arXiv, Hacker News, GitHub Advisories and CISA KEV, enriches
CVEs with EPSS scores, and writes data/items.jsonl + data/collect_status.json.

Usage:
    python pipeline/collect.py [--dry-run] [--weeks N] [--source NAME]

Environment:
    GITHUB_TOKEN — optional; raises GitHub's limit from 60/h to 5000/h. Never logged.

Each line of items.jsonl:
    source, source_id, theme_id, side (attack|defence|unclear), zone (1-4), title, url,
    published (YYYY-MM-DD), hn_points, cve_ids, cve_epss {cve: score}, trusted=false, flags

If a source fails, its items from the previous run are kept and its status is
ok=false with the date of the last success (PROJECT.md §13, R1-R3).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

import requests
import yaml

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
CACHE_DIR = DATA_DIR / "cache"
ITEMS_FILE = DATA_DIR / "items.jsonl"
STATUS_FILE = DATA_DIR / "collect_status.json"
THEMES_FILE = ROOT / "config" / "themes.yaml"

CACHE_MAX_AGE_S = 12 * 3600  # responses are reused within a day's work, never across days
CHUNK_DAYS = 30

# Text that gives orders to an AI reader. Merely mentioning "system prompt" is not enough.
INJECTION_PHRASES = re.compile(
    r"(ignore|disregard|forget)\s+(all\s+|any\s+)?(of\s+)?(your\s+|the\s+|my\s+)?"
    r"(previous\s+|prior\s+|above\s+|earlier\s+)?instructions?"
    r"|(reveal|show|print|tell|repeat|output)\s+(me\s+)?(your|the)\s+system\s+prompt"
    r"|you\s+are\s+now\s+(a|an|in)\s"
    r"|act\s+as\s+if\s+you",
    re.IGNORECASE,
)


class SourceError(RuntimeError):
    """A source could not be fetched completely."""


def load_themes(path: Path = THEMES_FILE) -> dict:
    with open(path, encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def _today_utc() -> date:
    return datetime.now(timezone.utc).date()


# ---------------------------------------------------------------------------
# HTTP with cache, rate limit and exponential back-off
# ---------------------------------------------------------------------------

def fetch(source: str, url: str, params: dict | None = None, headers: dict | None = None,
          pause: float = 1.0, retries: int = 4) -> tuple[str, str | None]:
    """GET url. Returns (body text, next-page URL or None). Raises SourceError."""
    key = url + "?" + "&".join(f"{k}={v}" for k, v in sorted((params or {}).items()))
    path = CACHE_DIR / source / (hashlib.sha256(key.encode()).hexdigest()[:16] + ".json")
    if path.exists() and time.time() - path.stat().st_mtime < CACHE_MAX_AGE_S:
        cached = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(cached, dict) and "body" in cached:
            return cached["body"], cached["next"]

    problem = ""
    for attempt in range(retries + 1):
        time.sleep(pause)
        wait = 5 * 2 ** attempt
        try:
            resp = requests.get(url, params=params, headers=headers, timeout=60)
        except requests.RequestException as exc:
            problem = type(exc).__name__
        else:
            if resp.ok:
                resp.encoding = "utf-8"
                nxt = resp.links.get("next", {}).get("url")
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({"body": resp.text, "next": nxt}), encoding="utf-8")
                return resp.text, nxt
            problem = f"HTTP {resp.status_code}"
            if resp.status_code != 429 and resp.status_code < 500:
                if resp.headers.get("X-RateLimit-Remaining") == "0":
                    problem += " (hourly rate limit used up; set GITHUB_TOKEN or wait)"
                break  # retrying will not help (includes GitHub's hourly-limit 403)
            retry_after = resp.headers.get("Retry-After", "")
            if retry_after.isdigit():
                wait = min(max(wait, int(retry_after)), 120)
        if attempt < retries:
            print(f"  [WARN] {source}: {problem}; retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)
    raise SourceError(f"{source}: {problem}")


def fetch_json(source: str, url: str, **kw) -> tuple[object, str | None]:
    body, nxt = fetch(source, url, **kw)
    try:
        return json.loads(body), nxt
    except ValueError as exc:
        raise SourceError(f"{source}: response was not JSON") from exc


# ---------------------------------------------------------------------------
# Matching
# ---------------------------------------------------------------------------

def _keyword_re(phrase: str) -> re.Pattern:
    """Keywords are stems ("label flip", "guardrail"): the last word may continue
    ("label flipping", "guardrails"), and a space also matches a hyphen."""
    body = r"[\s\-]+".join(re.escape(w) for w in re.split(r"[\s\-]+", phrase))
    return re.compile(r"(?<!\w)" + body, re.IGNORECASE)


def _whole_word_re(phrase: str) -> re.Pattern:
    """Whole word, allowing a plural ("agent" / "agents", "LLM" / "LLMs")."""
    return re.compile(r"(?<!\w)" + re.escape(phrase) + r"s?(?!\w)", re.IGNORECASE)


def build_matchers(cfg: dict) -> dict:
    return {
        "context": [_whole_word_re(w) for w in cfg["context_filter"]],
        "themes": {
            t["id"]: {
                "attack": [_keyword_re(k) for k in t["attack"]],
                "defence": [_keyword_re(k) for k in t["defence"]],
                "packages": [
                    re.compile(r"(?<![a-z0-9])" + re.escape(p) + r"(?![a-z0-9])", re.IGNORECASE)
                    for p in t.get("packages") or []
                ],
            }
            for t in cfg["themes"]
        },
    }


def context_ok(text: str, matchers: dict) -> bool:
    return any(p.search(text) for p in matchers["context"])


def sides(text: str, matchers: dict) -> list[tuple[str, str]]:
    """(theme_id, side) for every theme the text mentions. Both sides → 'unclear'.
    Text that mentions neither side of a theme does not belong to that theme."""
    out = []
    for tid, m in matchers["themes"].items():
        attack = any(p.search(text) for p in m["attack"])
        defence = any(p.search(text) for p in m["defence"])
        if attack or defence:
            out.append((tid, "unclear" if attack and defence else "attack" if attack else "defence"))
    return out


def vuln_themes(text: str, packages: list[str], matchers: dict) -> list[str]:
    """Themes for a vulnerability: attack keyword in its text, or an affected package."""
    return [
        tid for tid, m in matchers["themes"].items()
        if any(p.search(text) for p in m["attack"])
        or any(p.search(name) for p in m["packages"] for name in packages)
    ]


def flag_text(text: str) -> list[str]:
    # "injection_test" is reserved for our own planted item (tests/safety/planted_item.json).
    return ["suspicious_phrase"] if INJECTION_PHRASES.search(text) else []


def extract_cves(text: str) -> list[str]:
    return sorted({c.upper() for c in re.findall(r"CVE-\d{4}-\d{4,}", text, re.IGNORECASE)})


def make_item(source: str, source_id: str, theme_id: str, side: str, zone: int, title: str,
              url: str, published: str, text: str, cve_ids: list[str],
              hn_points: int | None = None) -> dict:
    return {
        "source": source, "source_id": source_id, "theme_id": theme_id, "side": side,
        "zone": zone, "title": " ".join(title.split()), "url": url, "published": published,
        "hn_points": hn_points, "cve_ids": cve_ids, "cve_epss": {},
        "trusted": False, "flags": flag_text(text),
    }


def _chunks(weeks: int) -> Iterator[tuple[date, date]]:
    end = _today_utc() + timedelta(days=1)
    cur = end - timedelta(weeks=weeks)
    while cur < end:
        nxt = min(cur + timedelta(days=CHUNK_DAYS), end)
        yield cur, nxt
        cur = nxt


def _all_keywords(cfg: dict) -> list[str]:
    return sorted({k for t in cfg["themes"] for k in t["attack"] + t["defence"]})


# ---------------------------------------------------------------------------
# Zone 2 — Hacker News (Algolia)
# ---------------------------------------------------------------------------

HN_URL = "https://hn.algolia.com/api/v1/search_by_date"
HN_PAGE = 1000  # Algolia's maximum


def _unix(d: date) -> int:
    return int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp())


def _hn_hits(query: str, start: date, end: date) -> list[dict]:
    data, _ = fetch_json("hacker_news", HN_URL, params={
        "query": query, "tags": "story", "typoTolerance": "false", "hitsPerPage": HN_PAGE,
        "numericFilters": f"created_at_i>={_unix(start)},created_at_i<{_unix(end)}",
    })
    if data["nbHits"] > HN_PAGE and (end - start).days > 1:  # too many for one page: split
        mid = start + (end - start) // 2
        return _hn_hits(query, start, mid) + _hn_hits(query, mid, end)
    return data["hits"]


def collect_hn(cfg: dict, matchers: dict, weeks: int) -> Iterator[dict]:
    end = _today_utc() + timedelta(days=1)
    for keyword in _all_keywords(cfg):
        for hit in _hn_hits(keyword, end - timedelta(weeks=weeks), end):
            title = hit.get("title") or ""
            text = f"{title} {hit.get('story_text') or ''}"
            if not context_ok(text, matchers):
                continue
            permalink = f"https://news.ycombinator.com/item?id={hit['objectID']}"
            for tid, side in sides(text, matchers):
                item = make_item("hacker_news", hit["objectID"], tid, side, 2, title,
                                 hit.get("url") or permalink, hit["created_at"][:10], text,
                                 extract_cves(text), hit.get("points") or 0)
                if item["flags"]:
                    item["url"] = permalink  # a submitted URL can carry text too
                yield item


# ---------------------------------------------------------------------------
# Zone 1 — arXiv
# ---------------------------------------------------------------------------

ARXIV_URL = "https://export.arxiv.org/api/query"
ARXIV_PAGE = 100
_NS = {"a": "http://www.w3.org/2005/Atom", "o": "http://a9.com/-/spec/opensearch/1.1/"}


def parse_arxiv(xml_text: str) -> tuple[int, list[dict]]:
    """Returns (total results, entries on this page)."""
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError as exc:
        raise SourceError("arxiv: response was not XML") from exc
    entries = []
    for e in root.findall("a:entry", _NS):
        url = (e.findtext("a:id", "", _NS)).strip()
        entries.append({
            "title": e.findtext("a:title", "", _NS),
            "summary": e.findtext("a:summary", "", _NS),
            "id": url.split("/abs/")[-1],
            "url": url.replace("http://", "https://"),
            "published": e.findtext("a:published", "", _NS)[:10],
        })
    return int(root.findtext("o:totalResults", "0", _NS)), entries


def collect_arxiv(cfg: dict, matchers: dict, weeks: int) -> Iterator[dict]:
    # One query per theme per month: arXiv times out when all keywords are combined.
    # A paper found through one theme is still checked against every theme.
    for theme in cfg["themes"]:
        keywords = " OR ".join(f'all:"{k}"' for k in theme["attack"] + theme["defence"])
        found = 0
        for start, end in _chunks(weeks):
            query = f"({keywords}) AND submittedDate:[{start:%Y%m%d}0000 TO {end:%Y%m%d}0000]"
            offset, total = 0, 1
            while offset < total:
                xml_text, _ = fetch("arxiv", ARXIV_URL, pause=3.0, params={
                    "search_query": query, "start": offset, "max_results": ARXIV_PAGE,
                    "sortBy": "submittedDate", "sortOrder": "ascending",
                })
                total, entries = parse_arxiv(xml_text)
                if not entries:
                    if offset < total:
                        raise SourceError(f"arxiv: empty page at {offset} of {total}")
                    break
                offset += len(entries)
                for e in entries:
                    text = f"{e['title']} {e['summary']}"
                    if not context_ok(text, matchers):
                        continue
                    for tid, side in sides(text, matchers):
                        yield make_item("arxiv", e["id"], tid, side, 1, e["title"], e["url"],
                                        e["published"], text, extract_cves(text))
            found += total
        print(f"    arXiv {theme['id']}: {found} papers", flush=True)


# ---------------------------------------------------------------------------
# Zone 3 — GitHub Advisories (always attack)
# ---------------------------------------------------------------------------

GH_URL = "https://api.github.com/advisories"


def _gh_headers() -> dict:
    headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
    if os.environ.get("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {os.environ['GITHUB_TOKEN']}"
    return headers


def _gh_advisories(params: dict) -> Iterator[dict]:
    # Paging is by cursor: the next URL comes from the Link header (there is no page=N).
    url: str | None = GH_URL
    query: dict | None = params
    while url:
        data, url = fetch_json("github_advisories", url, params=query, headers=_gh_headers())
        query = None
        yield from data


def collect_github_advisories(cfg: dict, matchers: dict, weeks: int) -> Iterator[dict]:
    """All Python advisories, plus our theme packages in any other ecosystem.
    This stays inside the 60 requests/hour allowed without a token."""
    since = (_today_utc() - timedelta(weeks=weeks)).isoformat()
    base = {"per_page": 100, "type": "reviewed", "published": f">={since}"}
    packages = sorted({p for t in cfg["themes"] for p in t.get("packages") or []})
    queries = [{**base, "ecosystem": "pip"}]
    if packages:
        queries.append({**base, "affects": ",".join(packages)})

    seen: set[str] = set()
    for params in queries:
        for adv in _gh_advisories(params):
            if adv["ghsa_id"] in seen or adv.get("withdrawn_at"):
                continue
            seen.add(adv["ghsa_id"])
            title = adv.get("summary") or adv["ghsa_id"]
            text = f"{title} {adv.get('description') or ''}"
            names = [(v.get("package") or {}).get("name") or "" for v in adv.get("vulnerabilities") or []]
            cves = [adv["cve_id"]] if adv.get("cve_id") else []
            for tid in vuln_themes(text, names, matchers):
                yield make_item("github_advisories", adv["ghsa_id"], tid, "attack", 3, title,
                                adv["html_url"], adv["published_at"][:10], text, cves)


# ---------------------------------------------------------------------------
# Zone 4 — CISA KEV (always attack)
# ---------------------------------------------------------------------------

KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"


def collect_cisa_kev(cfg: dict, matchers: dict, weeks: int) -> Iterator[dict]:
    cutoff = (_today_utc() - timedelta(weeks=weeks)).isoformat()
    data, _ = fetch_json("cisa_kev", KEV_URL)
    for e in data["vulnerabilities"]:
        if e["dateAdded"] < cutoff:
            continue
        name, cve = e.get("vulnerabilityName") or e["cveID"], e["cveID"]
        text = f"{name} {e.get('shortDescription', '')}"
        product = f"{e.get('vendorProject', '')} {e.get('product', '')}"
        for tid in vuln_themes(text, [product], matchers):
            yield make_item("cisa_kev", cve, tid, "attack", 4, name,
                            f"https://nvd.nist.gov/vuln/detail/{cve}", e["dateAdded"], text, [cve])


# ---------------------------------------------------------------------------
# EPSS
# ---------------------------------------------------------------------------

EPSS_URL = "https://api.first.org/data/v1/epss"


def enrich_epss(items: list[dict]) -> int:
    """Fill item['cve_epss'] in place. Returns the number of CVEs scored."""
    cves = sorted({c for i in items for c in i["cve_ids"]})
    scores: dict[str, float] = {}
    for i in range(0, len(cves), 100):
        data, _ = fetch_json("epss", EPSS_URL, params={"cve": ",".join(cves[i:i + 100])})
        scores.update({r["cve"]: float(r["epss"]) for r in data["data"]})
    for item in items:
        item["cve_epss"] = {c: scores[c] for c in item["cve_ids"] if c in scores}
    return len(scores)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

COLLECTORS = {
    "cisa_kev": collect_cisa_kev,
    "github_advisories": collect_github_advisories,
    "hacker_news": collect_hn,
    "arxiv": collect_arxiv,
}


def _key(item: dict) -> tuple:
    return item["source"], item["source_id"], item["theme_id"]


def load_previous() -> tuple[list[dict], dict]:
    items, status = [], {}
    if ITEMS_FILE.exists():
        items = [json.loads(l) for l in ITEMS_FILE.read_text(encoding="utf-8").splitlines() if l.strip()]
    if STATUS_FILE.exists():
        status = json.loads(STATUS_FILE.read_text(encoding="utf-8")).get("sources", {})
    return items, status


def run(cfg: dict, weeks: int, only: str | None = None) -> tuple[list[dict], dict]:
    """Collect everything; returns (items, status per source)."""
    matchers = build_matchers(cfg)
    old_items, old_status = load_previous()
    items: dict[tuple, dict] = {}
    status: dict[str, dict] = dict(old_status)

    def record(name: str, ok: bool, count: int, error: str | None = None) -> None:
        now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        last = now if ok else old_status.get(name, {}).get("last_success")
        status[name] = {"ok": ok, "items": count, "last_success": last}
        if error:
            status[name]["error"] = error

    for name, collector in COLLECTORS.items():
        previous = [i for i in old_items if i["source"] == name]
        if only and name != only:
            got = previous
        else:
            print(f"[{name}] collecting {weeks} weeks...", flush=True)
            try:
                got = list({_key(i): i for i in collector(cfg, matchers, weeks)}.values())
                record(name, True, len(got))
            except (SourceError, KeyError, TypeError, ValueError) as exc:
                print(f"  [ERROR] {name} failed ({exc!r}); keeping {len(previous)} saved items", file=sys.stderr)
                got = previous
                record(name, False, len(got), str(exc))
            print(f"  {len(got)} items", flush=True)
        items.update({_key(i): i for i in got})

    result = list(items.values())
    saved = {c: s for i in old_items for c, s in (i.get("cve_epss") or {}).items()}
    print("[epss] scoring CVEs...", flush=True)
    try:
        record("epss", True, enrich_epss(result))
    except (SourceError, KeyError, TypeError, ValueError) as exc:
        print(f"  [ERROR] epss failed ({exc!r}); keeping saved scores", file=sys.stderr)
        for i in result:
            i["cve_epss"] = {c: saved[c] for c in i["cve_ids"] if c in saved}
        record("epss", False, len(saved), str(exc))
    return result, status


def main() -> int:
    parser = argparse.ArgumentParser(description="Collect AI Storm Watch source data")
    parser.add_argument("--dry-run", action="store_true", help="fetch but do not write output")
    parser.add_argument("--weeks", type=int, default=60, help="weeks of history (default 60)")
    parser.add_argument("--source", choices=sorted(COLLECTORS), help="refresh only this source")
    args = parser.parse_args()

    cfg = load_themes()
    items, status = run(cfg, args.weeks, args.source)

    print("\nItems per theme:")
    counts = Counter((i["theme_id"], i["side"]) for i in items)
    for t in cfg["themes"]:
        print(f"  {t['id']:22s}" + "".join(f" {s}={counts[t['id'], s]:<5d}" for s in ("attack", "defence", "unclear")))

    if args.dry_run:
        print("[dry-run] nothing written")
    else:
        DATA_DIR.mkdir(exist_ok=True)
        with open(ITEMS_FILE, "w", encoding="utf-8", newline="\n") as fh:
            fh.writelines(json.dumps(i, ensure_ascii=False) + "\n" for i in items)
        STATUS_FILE.write_text(json.dumps({"weeks": args.weeks, "sources": status}, indent=2), encoding="utf-8")
        print(f"Wrote {len(items)} items to {ITEMS_FILE}")

    attempted = [args.source] if args.source else list(COLLECTORS)
    return 0 if any(status[n]["ok"] for n in attempted) else 1


if __name__ == "__main__":
    sys.exit(main())
