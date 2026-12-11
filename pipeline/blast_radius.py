"""
blast_radius.py — AI Storm Watch blast-radius scanner.

Reads a requirements file, resolves its dependencies through deps.dev, looks every
package up in OSV.dev, and adds EPSS and CISA KEV status. Never installs a package.

Usage:
    python pipeline/blast_radius.py [--requirements PATH] [--out PATH]

Writes the blast_radius object of PROJECT.md §7. If a lookup the result depends on
fails, the script exits with code 1 and leaves the last saved scan untouched.

Each package name appears once, as in a real Python environment: versions pinned in the
requirements file win, then the first version found.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import requests
from packaging.markers import InvalidMarker, Marker
from packaging.requirements import InvalidRequirement, Requirement
from packaging.specifiers import SpecifierSet
from packaging.utils import canonicalize_name
from packaging.version import InvalidVersion, Version

from collect import EPSS_URL, KEV_URL, SourceError, build_matchers, load_themes, vuln_themes

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_REQUIREMENTS = ROOT / "requirements-demo.txt"
OUT_FILE = ROOT / "data" / "blast_radius.json"

DEPS_DEV = "https://api.deps.dev/v3alpha/systems/pypi/packages"
OSV = "https://api.osv.dev/v1"

# Used only when deps.dev cannot resolve a package as a whole: which of its declared
# dependencies we expand further. All declared dependencies are always scanned.
AI_PREFIXES = ("langflow", "langchain", "llama", "openai", "anthropic", "transformers", "torch",
               "vllm", "ollama", "mlflow", "gradio", "mcp", "litellm", "chromadb")


class NotFound(SourceError):
    """The service answered: it does not know this package. Any other failure is temporary."""


def call(url: str, *, params: dict | None = None, body: dict | None = None, retries: int = 3) -> dict:
    problem = ""
    for attempt in range(retries + 1):
        time.sleep(0.1)
        try:
            resp = (requests.post(url, json=body, timeout=60) if body is not None
                    else requests.get(url, params=params, timeout=60))
            if resp.ok:
                return resp.json()
            problem = f"HTTP {resp.status_code}"
            if resp.status_code == 404:
                raise NotFound(f"{problem} from {url}")
            if resp.status_code != 429 and resp.status_code < 500:
                break
        except (requests.RequestException, ValueError) as exc:
            problem = type(exc).__name__
        if attempt < retries:
            time.sleep(2 ** attempt * 2)
    raise SourceError(f"{problem} from {url}")


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------

def parse_requirements(path: Path) -> list[tuple[str, str]]:
    """(name, version) for every pinned line. Unpinned lines are reported and skipped."""
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#")[0].strip()
        if not line or line.startswith("-"):
            continue
        try:
            req = Requirement(line)
        except InvalidRequirement:
            print(f"  [WARN] cannot read requirement: {line}", file=sys.stderr)
            continue
        pins = [s.version for s in req.specifier if s.operator == "=="]
        if pins:
            out.append((canonicalize_name(req.name), pins[0]))
        else:
            print(f"  [WARN] {req.name} is not pinned; skipped", file=sys.stderr)
    return out


_versions: dict[str, list[str]] = {}


def stable_versions(name: str) -> list[str]:
    """Published final releases, oldest first."""
    if name not in _versions:
        found = []
        for v in call(f"{DEPS_DEV}/{name}").get("versions", []):
            try:
                parsed = Version(v["versionKey"]["version"])
            except InvalidVersion:
                continue
            if not parsed.is_prerelease:
                found.append((parsed, v["versionKey"]["version"]))
        _versions[name] = [v for _, v in sorted(found)]
    return _versions[name]


def resolved_graph(name: str, version: str) -> list[tuple[str, str, str]] | None:
    """(name, version, parent) for all transitive dependencies, nearest first.
    None when deps.dev has no resolution for this package."""
    try:
        data = call(f"{DEPS_DEV}/{name}/versions/{version}:dependencies")
    except NotFound:
        return None
    if data.get("error"):
        return None
    nodes = [(n["versionKey"]["name"], n["versionKey"]["version"]) for n in data["nodes"]]
    children: dict[int, list[int]] = {}
    for e in data.get("edges", []):
        children.setdefault(e["fromNode"], []).append(e["toNode"])
    out, queue, seen = [], [0], {0}
    while queue:
        cur = queue.pop(0)
        for child in children.get(cur, []):
            if child not in seen:
                seen.add(child)
                queue.append(child)
                out.append((*nodes[child], nodes[cur][0]))
    return out


def declared_dependencies(name: str, version: str) -> list[tuple[str, str]]:
    """Fallback: declared requirements, each at the newest release that satisfies them."""
    data = call(f"{DEPS_DEV}/{name}/versions/{version}:requirements")
    wanted: dict[str, SpecifierSet] = {}
    for d in data.get("pypi", {}).get("dependencies", []):
        marker = d.get("environmentMarker")
        try:
            if marker and not Marker(marker).evaluate({"extra": ""}):
                continue
        except InvalidMarker:
            pass
        dep = canonicalize_name(d["projectName"])
        wanted[dep] = wanted.get(dep, SpecifierSet()) & SpecifierSet(d.get("versionSpecifier") or "")
    out = []
    for dep, spec in wanted.items():
        try:
            matching = [v for v in stable_versions(dep) if spec.contains(v)]
        except NotFound as exc:  # a temporary failure ends the scan: skipping would hide vulnerabilities
            print(f"  [WARN] {dep}: no version list ({exc}); skipped", file=sys.stderr)
            continue
        if matching:
            out.append((dep, matching[-1]))
        else:
            print(f"  [WARN] {dep}: no release matches '{spec}'; skipped", file=sys.stderr)
    return out


def resolve(direct: list[tuple[str, str]]) -> list[dict]:
    packages = {n: {"name": n, "version": v, "parent": None} for n, v in direct}

    def add(name: str, version: str, parent: str) -> bool:
        name = canonicalize_name(name)
        if name in packages:
            return False
        packages[name] = {"name": name, "version": version, "parent": canonicalize_name(parent)}
        return True

    unresolved = []
    for name, version in direct:
        graph = resolved_graph(name, version)
        if graph is None:
            unresolved.append((name, version))
        for dep in graph or []:
            add(*dep)

    while unresolved:
        name, version = unresolved.pop(0)
        print(f"  deps.dev could not resolve {name}=={version}; using its declared requirements")
        new = [d for d in declared_dependencies(name, version) if add(*d, name)]
        for dep, dep_version in new:
            if dep.startswith(AI_PREFIXES):
                graph = resolved_graph(dep, dep_version)
                if graph is None:
                    unresolved.append((dep, dep_version))
                for sub in graph or []:
                    add(*sub)
    return list(packages.values())


# ---------------------------------------------------------------------------
# Vulnerabilities
# ---------------------------------------------------------------------------

def osv_ids(pairs: list[tuple[str, str]]) -> list[list[str]]:
    """OSV IDs for each (name, version), in order."""
    out: list[list[str]] = []
    for i in range(0, len(pairs), 500):
        queries = [{"version": v, "package": {"name": n, "ecosystem": "PyPI"}} for n, v in pairs[i:i + 500]]
        results: list[list[str]] = [[] for _ in queries]
        pending = list(enumerate(queries))
        while pending:
            answer = call(f"{OSV}/querybatch", body={"queries": [q for _, q in pending]})["results"]
            again = []
            for (idx, query), res in zip(pending, answer):
                results[idx] += [v["id"] for v in res.get("vulns", [])]
                if res.get("next_page_token"):
                    again.append((idx, {**query, "page_token": res["next_page_token"]}))
            pending = again
        out += results
    return out


_details: dict[str, dict] = {}


def osv_detail(vid: str) -> dict:
    if vid not in _details:
        _details[vid] = call(f"{OSV}/vulns/{vid}")
    return _details[vid]


def all_ids(detail: dict) -> list[str]:
    return [detail["id"], *detail.get("aliases", [])]


def canonical_id(detail: dict) -> str:
    """The CVE if there is one, else GHSA, else OSV's own ID."""
    ids = all_ids(detail)
    return next((i for prefix in ("CVE-", "GHSA-") for i in sorted(ids) if i.startswith(prefix)), ids[0])


def safe_version(name: str, current: str, kev: set[str]) -> str:
    """Lowest release above the current one with no known vulnerability. If there is none:
    the one with the fewest, KEV-free first. "none" if nothing improves on the current one."""
    newer = [v for v in stable_versions(name) if Version(v) > Version(current)]
    ids = osv_ids([(name, v) for v in [current, *newer]])
    for version, found in zip(newer, ids[1:]):
        if not found:
            return version

    def badness(found: list[str]) -> tuple[bool, int]:
        details = [osv_detail(i) for i in found]
        return any(i in kev for d in details for i in all_ids(d)), len({canonical_id(d) for d in details})

    ranked = sorted((badness(found), n) for n, found in enumerate(ids[1:]))
    return newer[ranked[0][1]] if ranked and ranked[0][0] < badness(ids[0]) else "none"


def scan(requirements: Path) -> dict:
    direct = parse_requirements(requirements)
    if not direct:
        raise SourceError(f"no pinned packages in {requirements}")
    print(f"Resolving {', '.join(f'{n}=={v}' for n, v in direct)} ...", flush=True)
    packages = resolve(direct)
    print(f"  {len(packages)} packages", flush=True)

    try:
        kev: set[str] | None = {e["cveID"] for e in call(KEV_URL)["vulnerabilities"]}
    except SourceError as exc:
        print(f"  [WARN] KEV unavailable ({exc}); in_kev will be null", file=sys.stderr)
        kev = None

    print("Querying OSV ...", flush=True)
    matchers = build_matchers(load_themes())
    vulns: dict[tuple[str, str], dict] = {}
    for pkg, ids in zip(packages, osv_ids([(p["name"], p["version"]) for p in packages])):
        for vid in ids:
            detail = osv_detail(vid)
            if detail.get("withdrawn"):
                continue
            cid = canonical_id(detail)
            entry = vulns.setdefault((pkg["name"], cid), {
                "id": cid, "url": f"https://osv.dev/vulnerability/{cid}", "package": pkg["name"],
                "theme_ids": [], "epss": None, "in_kev": None, "safe_version": None,
            })
            text = f"{detail.get('summary', '')} {detail.get('details', '')}"
            entry["theme_ids"] = sorted({*entry["theme_ids"], *vuln_themes(text, [pkg["name"]], matchers)})
            if kev is not None:
                entry["in_kev"] = bool(entry["in_kev"]) or any(i in kev for i in all_ids(detail))

    cves = sorted({v["id"] for v in vulns.values() if v["id"].startswith("CVE-")})
    try:
        scores: dict[str, float] = {}
        for i in range(0, len(cves), 100):
            rows = call(EPSS_URL, params={"cve": ",".join(cves[i:i + 100])})["data"]
            scores.update({r["cve"]: float(r["epss"]) for r in rows})
        for v in vulns.values():
            v["epss"] = scores.get(v["id"])
    except SourceError as exc:
        print(f"  [WARN] EPSS unavailable ({exc}); epss will be null", file=sys.stderr)

    installed = {p["name"]: p["version"] for p in packages}
    affected = sorted({v["package"] for v in vulns.values()})
    print(f"Finding safe versions for {len(affected)} packages ...", flush=True)
    for name in affected:
        try:
            safe = safe_version(name, installed[name], kev or set())
        except SourceError as exc:
            print(f"  [WARN] {name}: {exc}", file=sys.stderr)
            continue
        for v in vulns.values():
            if v["package"] == name:
                v["safe_version"] = safe

    return {
        "scanned_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source_file": requirements.name,
        "packages": packages,
        "vulnerabilities": sorted(
            vulns.values(), key=lambda v: (not v["in_kev"], -(v["epss"] or 0), v["id"], v["package"])),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Blast-radius scanner for AI Storm Watch")
    parser.add_argument("--requirements", type=Path, default=DEFAULT_REQUIREMENTS)
    parser.add_argument("--out", type=Path, default=OUT_FILE)
    args = parser.parse_args()
    try:
        result = scan(args.requirements)
    except SourceError as exc:
        print(f"[ERROR] scan failed: {exc}\nThe last saved scan was not changed.", file=sys.stderr)
        return 1

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=2), encoding="utf-8")
    vulns = result["vulnerabilities"]
    print(f"Wrote {args.out}: {len(result['packages'])} packages, {len(vulns)} vulnerabilities, "
          f"{sum(v['in_kev'] is True for v in vulns)} in KEV")
    for v in vulns[:10]:
        print(f"  {v['id']:18s} {v['package']:20s} EPSS={v['epss']} KEV={v['in_kev']} safe={v['safe_version']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
