"""
pipeline/blast_radius.py
=========================
Reads requirements-demo.txt, queries deps.dev for transitive dependencies,
then queries OSV.dev for CVEs. Writes data/blast_radius.json.

NEVER installs any packages. Read-only analysis only.

Usage:
    python pipeline/blast_radius.py [--dry-run] [--requirements requirements-demo.txt]

Output (data/blast_radius.json) follows the blast_radius contract in PROJECT.md §7:
{
  "scanned_at": "...",
  "source_file": "requirements-demo.txt",
  "packages": [{ "name": str, "version": str, "parent": str | null }],
  "vulnerabilities": [
    {
      "id": str,
      "url": str,
      "package": str,
      "theme_ids": [str],
      "epss": float | null,
      "in_kev": bool | null,
      "safe_version": str | null
    }
  ]
}

safe_version logic:
  - Query OSV for all versions of the package.
  - Find the lowest version with zero known CVEs.
  - If none exists, find the version with fewest CVEs, preferring KEV-free versions.
  - If truly none, set "none".
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import requests
from tenacity import retry, stop_after_attempt, wait_exponential

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
REPO_ROOT = Path(__file__).resolve().parent.parent
REQUIREMENTS_DEMO = REPO_ROOT / "requirements-demo.txt"
DATA_DIR = REPO_ROOT / "data"
OUTPUT_FILE = DATA_DIR / "blast_radius.json"

# ---------------------------------------------------------------------------
# API endpoints
# ---------------------------------------------------------------------------
DEPS_DEV_API = "https://api.deps.dev/v3alpha"
OSV_QUERY_API = "https://api.osv.dev/v1/query"
OSV_VULN_API = "https://api.osv.dev/v1/vulns"
EPSS_API = "https://api.first.org/data/v1/epss"
CISA_KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"

# Theme-to-package mapping (mirrors config/themes.yaml packages field)
THEME_PACKAGE_MAP: dict[str, list[str]] = {
    "agent_mcp": ["langflow", "langchain", "llama-index", "mcp", "langflow-base",
                  "langchain-core", "langsmith"],
    "model_supply_chain": ["transformers", "torch", "vllm", "ollama", "mlflow", "gradio"],
}

DELAYS = {"deps_dev": 0.5, "osv": 0.5, "epss": 1.0, "kev": 0.0}


# ---------------------------------------------------------------------------
# HTTP helper
# ---------------------------------------------------------------------------

@retry(stop=stop_after_attempt(4), wait=wait_exponential(multiplier=1, min=2, max=30))
def _get(url: str, params: dict | None = None, timeout: int = 20) -> dict[str, Any]:
    resp = requests.get(url, params=params, timeout=timeout)
    resp.raise_for_status()
    return resp.json()


@retry(stop=stop_after_attempt(4), wait=wait_exponential(multiplier=1, min=2, max=30))
def _post(url: str, payload: dict[str, Any], timeout: int = 20) -> dict[str, Any]:
    resp = requests.post(url, json=payload, timeout=timeout)
    resp.raise_for_status()
    return resp.json()


# ---------------------------------------------------------------------------
# requirements-demo.txt parser
# ---------------------------------------------------------------------------

def parse_requirements(path: Path) -> list[tuple[str, str]]:
    """
    Parse a requirements.txt file into [(name, version)] pairs.
    Only handles exact pin syntax (name==version). Ignores comments and extras.
    Does NOT install anything.
    """
    packages: list[tuple[str, str]] = []
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        m = re.match(r"^([A-Za-z0-9_.\-]+)==([A-Za-z0-9_.\-]+)", line)
        if m:
            packages.append((m.group(1).lower(), m.group(2)))
    return packages


# ---------------------------------------------------------------------------
# deps.dev — transitive dependency resolution
# ---------------------------------------------------------------------------

def _normalize_name(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def fetch_transitive_deps(name: str, version: str,
                          dry_run: bool = False) -> list[dict[str, Any]]:
    """
    Query deps.dev for the dependency tree of name@version (PyPI).
    Returns list of { name, version, parent } dicts.
    Parent is None for direct dependencies.
    """
    if dry_run:
        # Synthetic transitive deps for demo packages
        demo_deps: dict[str, list[dict[str, Any]]] = {
            "langflow": [
                {"name": "langflow-base", "version": version, "parent": "langflow"},
            ],
            "langchain": [
                {"name": "langchain-core", "version": "0.1.3", "parent": "langchain"},
                {"name": "langsmith",      "version": "0.0.75", "parent": "langchain"},
            ],
        }
        return demo_deps.get(name, [])

    # deps.dev v3alpha: GET /systems/pypi/packages/{name}/versions/{version}/dependencies
    url = f"{DEPS_DEV_API}/systems/pypi/packages/{name}/versions/{version}/dependencies"
    try:
        data = _get(url)
    except Exception as exc:
        print(f"[deps.dev] {name}@{version} failed: {exc}", file=sys.stderr)
        return []
    finally:
        time.sleep(DELAYS["deps_dev"])

    nodes = data.get("nodes", [])
    deps: list[dict[str, Any]] = []
    for node in nodes:
        pkg = node.get("versionKey", {})
        dep_name = _normalize_name(pkg.get("name", ""))
        dep_version = pkg.get("version", "")
        # Skip the root package itself
        if dep_name == _normalize_name(name):
            continue
        if dep_name and dep_version:
            deps.append({"name": dep_name, "version": dep_version, "parent": name})

    return deps


# ---------------------------------------------------------------------------
# OSV.dev — CVE lookup
# ---------------------------------------------------------------------------

def fetch_osv_vulns(package_name: str, version: str,
                    dry_run: bool = False) -> list[dict[str, Any]]:
    """
    Query OSV.dev for vulnerabilities affecting package_name@version.
    Returns list of OSV vuln objects (raw).
    """
    if dry_run:
        if package_name in ("langflow", "langflow-base"):
            return [
                {
                    "id": "CVE-2025-3248",
                    "aliases": ["CVE-2025-3248"],
                    "summary": "[DRY-RUN] RCE in langflow via agent endpoint",
                    "affected": [{"package": {"name": "langflow", "ecosystem": "PyPI"}}],
                }
            ]
        return []

    payload = {
        "version": version,
        "package": {"name": package_name, "ecosystem": "PyPI"},
    }
    try:
        data = _post(OSV_QUERY_API, payload)
    except Exception as exc:
        print(f"[OSV] {package_name}@{version} failed: {exc}", file=sys.stderr)
        return []
    finally:
        time.sleep(DELAYS["osv"])

    return data.get("vulns", [])


def fetch_all_versions_osv(package_name: str,
                           dry_run: bool = False) -> dict[str, list[str]]:
    """
    Returns { version_string: [vuln_id, ...] } for all known versions on PyPI via OSV.
    Used to find safe_version.
    """
    if dry_run:
        return {}

    # OSV doesn't have a "list all vulnerable versions" endpoint directly.
    # We use the deps.dev package endpoint to get all versions, then
    # check OSV for a sample of recent versions to find the safe one.
    url = f"{DEPS_DEV_API}/systems/pypi/packages/{package_name}"
    try:
        data = _get(url)
    except Exception as exc:
        print(f"[deps.dev versions] {package_name} failed: {exc}", file=sys.stderr)
        return {}
    finally:
        time.sleep(DELAYS["deps_dev"])

    versions = [
        v.get("versionKey", {}).get("version", "")
        for v in data.get("versions", [])
        if v.get("versionKey", {}).get("version")
    ]

    version_vulns: dict[str, list[str]] = {}
    for ver in versions[-30:]:  # check last 30 versions to bound API calls
        vulns = fetch_osv_vulns(package_name, ver, dry_run=False)
        version_vulns[ver] = [v.get("id", "") for v in vulns]

    return version_vulns


# ---------------------------------------------------------------------------
# EPSS scores
# ---------------------------------------------------------------------------

def fetch_epss_scores(cve_ids: list[str], dry_run: bool = False) -> dict[str, float]:
    if not cve_ids:
        return {}
    if dry_run:
        return {c: 0.72 for c in cve_ids if c.startswith("CVE-2025-3248")}

    scores: dict[str, float] = {}
    batch_size = 100
    for i in range(0, len(cve_ids), batch_size):
        batch = cve_ids[i:i + batch_size]
        params = {"cve": ",".join(batch)}
        try:
            data = _get(EPSS_API, params=params)
            for entry in data.get("data", []):
                cve = entry.get("cve", "")
                epss = entry.get("epss")
                if cve and epss is not None:
                    scores[cve] = float(epss)
        except Exception as exc:
            print(f"[EPSS] batch failed: {exc}", file=sys.stderr)
        time.sleep(DELAYS["epss"])

    return scores


# ---------------------------------------------------------------------------
# CISA KEV lookup
# ---------------------------------------------------------------------------

def fetch_kev_set(dry_run: bool = False) -> set[str]:
    """Return set of CVE IDs present in CISA KEV."""
    if dry_run:
        return set()
    try:
        data = _get(CISA_KEV_URL)
        return {v.get("cveID", "").upper() for v in data.get("vulnerabilities", [])}
    except Exception as exc:
        print(f"[CISA KEV] fetch failed: {exc}", file=sys.stderr)
        return set()


# ---------------------------------------------------------------------------
# safe_version determination
# ---------------------------------------------------------------------------

def _parse_version_tuple(ver: str) -> tuple[int, ...]:
    """Parse a semver-like string to a tuple for ordering."""
    parts = re.split(r"[.\-]", ver)
    result = []
    for p in parts:
        try:
            result.append(int(p))
        except ValueError:
            break  # stop at non-numeric suffix
    return tuple(result) if result else (0,)


def find_safe_version(package_name: str, kev_set: set[str],
                      dry_run: bool = False) -> str | None:
    """
    Find the lowest version of package_name with no known CVEs.
    If none, return version with fewest CVEs, KEV-free first.
    Returns "none" if no such version can be determined.
    """
    version_vulns = fetch_all_versions_osv(package_name, dry_run=dry_run)
    if not version_vulns:
        return None  # could not determine

    # Prefer versions with zero vulns
    clean_versions = [v for v, ids in version_vulns.items() if not ids]
    if clean_versions:
        # Return lowest by version tuple
        return min(clean_versions, key=_parse_version_tuple)

    # No clean version — find version with fewest CVEs, KEV-free first
    def sort_key(ver: str) -> tuple[int, int, tuple[int, ...]]:
        ids = version_vulns[ver]
        in_kev = any(i.upper() in kev_set for i in ids)
        return (1 if in_kev else 0, len(ids), _parse_version_tuple(ver))

    candidates = sorted(version_vulns.keys(), key=sort_key)
    return candidates[0] if candidates else "none"


# ---------------------------------------------------------------------------
# Theme assignment for a vuln
# ---------------------------------------------------------------------------

def _assign_theme_ids(package_name: str) -> list[str]:
    name_norm = _normalize_name(package_name)
    return [
        theme_id
        for theme_id, pkgs in THEME_PACKAGE_MAP.items()
        if any(_normalize_name(p) == name_norm for p in pkgs)
    ]


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(description="Blast-radius scanner — no package installs.")
    parser.add_argument("--dry-run", action="store_true",
                        help="Use synthetic data; no real HTTP calls.")
    parser.add_argument("--requirements", default=str(REQUIREMENTS_DEMO),
                        help="Path to requirements file to scan.")
    args = parser.parse_args()

    dry_run: bool = args.dry_run
    req_path = Path(args.requirements)

    DATA_DIR.mkdir(parents=True, exist_ok=True)

    print(f"[blast_radius] Reading {req_path}...")
    direct_packages = parse_requirements(req_path)
    print(f"[blast_radius] Direct packages: {direct_packages}")

    # Build the full package list (direct + transitive)
    all_packages: list[dict[str, Any]] = []
    for name, version in direct_packages:
        all_packages.append({"name": name, "version": version, "parent": None})
        transitive = fetch_transitive_deps(name, version, dry_run=dry_run)
        for dep in transitive:
            # Avoid duplicates
            if not any(p["name"] == dep["name"] for p in all_packages):
                all_packages.append(dep)

    print(f"[blast_radius] Total packages (incl. transitive): {len(all_packages)}")

    # Fetch CISA KEV set once
    print("[blast_radius] Fetching CISA KEV...")
    kev_set = fetch_kev_set(dry_run=dry_run)

    # Collect vulns per package
    all_vulns: list[dict[str, Any]] = []
    seen_vuln_ids: set[str] = set()

    for pkg in all_packages:
        pkg_name = pkg["name"]
        pkg_version = pkg["version"]
        print(f"[blast_radius] Scanning {pkg_name}@{pkg_version} via OSV...")
        raw_vulns = fetch_osv_vulns(pkg_name, pkg_version, dry_run=dry_run)

        for vuln in raw_vulns:
            vuln_id = vuln.get("id", "")
            # Prefer CVE alias if available
            aliases = vuln.get("aliases", [])
            cve_id = next((a for a in aliases if a.upper().startswith("CVE-")), None)
            canonical_id = cve_id if cve_id else vuln_id

            if canonical_id in seen_vuln_ids:
                continue
            seen_vuln_ids.add(canonical_id)

            theme_ids = _assign_theme_ids(pkg_name)
            osv_url = f"https://osv.dev/vulnerability/{canonical_id}"
            all_vulns.append({
                "id": canonical_id,
                "url": osv_url,
                "package": pkg_name,
                "theme_ids": theme_ids,
                "epss": None,       # filled below
                "in_kev": None,     # filled below
                "safe_version": None,  # filled below
            })

    # Fill EPSS scores
    cve_ids_only = [v["id"] for v in all_vulns if v["id"].upper().startswith("CVE-")]
    print(f"[blast_radius] Fetching EPSS for {len(cve_ids_only)} CVEs...")
    epss_scores = fetch_epss_scores(cve_ids_only, dry_run=dry_run)

    # Fill in_kev and epss on each vuln; determine safe_version
    safe_version_cache: dict[str, str | None] = {}
    for vuln in all_vulns:
        vid = vuln["id"].upper()
        vuln["epss"] = epss_scores.get(vid, None)
        vuln["in_kev"] = (vid in kev_set)

        pkg_name = vuln["package"]
        if pkg_name not in safe_version_cache:
            print(f"[blast_radius] Finding safe_version for {pkg_name}...")
            safe_version_cache[pkg_name] = find_safe_version(pkg_name, kev_set, dry_run=dry_run)
        vuln["safe_version"] = safe_version_cache[pkg_name]

    # Verify CVE-2025-3248 presence
    cve_2025_3248 = next((v for v in all_vulns if "CVE-2025-3248" in v["id"].upper()), None)
    if cve_2025_3248:
        print("[blast_radius] ✓ CVE-2025-3248 confirmed in scan results.")
    else:
        print("[blast_radius] ✗ CVE-2025-3248 NOT found — may not affect this package version.")

    output = {
        "scanned_at": datetime.now(tz=timezone.utc).isoformat().replace("+00:00", "Z"),
        "source_file": req_path.name,
        "packages": all_packages,
        "vulnerabilities": all_vulns,
    }

    with open(OUTPUT_FILE, "w") as f:
        json.dump(output, f, indent=2)

    print(f"[blast_radius] Wrote {len(all_packages)} packages, "
          f"{len(all_vulns)} vulnerabilities → {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
