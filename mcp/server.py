"""
mcp/server.py
=============
Read-only MCP server for AI Storm Watch.
Exposes three tools — no external network calls, reads only public/data.json.

Tools:
  get_forecast(role: str)
      Returns sorted theme list per role rules (PROJECT.md §9 B3).
      Flagged evidence text is never included in output.

  explain_storm(theme: str)
      Returns a plain-text narrative of a theme's 12-week trend and top evidence.
      Flagged items are excluded from the narrative.

  check_project()
      Returns blast_radius scan date, source file, packages, and vulnerabilities.
      No external calls; reads cached public/data.json only.

Safety rule: flagged text (flags[] non-empty) NEVER appears in any tool response.

Usage (run as MCP server):
    python mcp/server.py

Requires: mcp  (pip install mcp)
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from mcp.server import Server
from mcp.server.stdio import stdio_server
from mcp.types import TextContent, Tool
import mcp.types as types

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
REPO_ROOT   = Path(__file__).resolve().parent.parent
DATA_FILE   = REPO_ROOT / "public" / "data.json"

# ---------------------------------------------------------------------------
# Data loader (reads from disk each call — file is small, always fresh)
# ---------------------------------------------------------------------------

def load_data() -> dict[str, Any]:
    with open(DATA_FILE) as f:
        return json.load(f)

# ---------------------------------------------------------------------------
# Role sort (mirrors useRoleSortedThemes.ts logic)
# ---------------------------------------------------------------------------

DEVELOPER_FIRST = {"agent_mcp", "prompt_injection"}
VEHICLE_FIRST   = {"model_supply_chain", "data_poisoning"}


def sort_themes(themes: list[dict[str, Any]], role: str) -> list[dict[str, Any]]:
    role = role.lower().strip()
    t = list(themes)
    if role == "developer":
        t.sort(key=lambda x: (0 if x["id"] in DEVELOPER_FIRST else 1, -x["harm_score"]))
    elif role in ("vehicle", "vehicle engineer"):
        t.sort(key=lambda x: (0 if x["id"] in VEHICLE_FIRST else 1, -x["harm_score"]))
    elif role in ("security", "security lead"):
        t.sort(key=lambda x: (-x["kev_count"], -(x["max_epss"] or 0)))
    elif role in ("rnd", "r&d", "r&d lead"):
        t.sort(key=lambda x: -x["gap"])
    return t


# ---------------------------------------------------------------------------
# Safety: strip flagged evidence from any output
# ---------------------------------------------------------------------------

def safe_evidence(evidence: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Return only evidence items with empty flags[]."""
    return [e for e in evidence if not e.get("flags")]


def safe_title(item: dict[str, Any]) -> str:
    """Return title only if item is not flagged."""
    if item.get("flags"):
        return "[REDACTED — flagged content]"
    return item.get("title", "")


# ---------------------------------------------------------------------------
# Tool implementations
# ---------------------------------------------------------------------------

def tool_get_forecast(role: str) -> str:
    data = load_data()
    themes = sort_themes(data["themes"], role)
    top_two = {t["id"] for t in themes[:2]}

    lines = [
        f"AI Storm Watch — forecast for role: {role}",
        f"Generated: {data['generated_at']}",
        f"{'Sample data' if data.get('sample') else 'Live data'}",
        "",
    ]
    for t in themes:
        marker = "⭐ " if t["id"] in top_two else "   "
        silent = " [SILENT THREAT]" if t.get("silent_threat") else ""
        breakout = " [BREAKOUT]" if t.get("breakout") else ""
        lines.append(
            f"{marker}{t['label']}{breakout}{silent}\n"
            f"       atk_momentum={t['attack_momentum']:.2f}  "
            f"gap={t['gap']:.2f}  "
            f"harm={t['harm_score']:.0f}  "
            f"hype={t['hype_score']:.0f}  "
            f"kev={t['kev_count']}  "
            f"max_epss={t['max_epss'] if t['max_epss'] is not None else 'n/a'}  "
            f"storm_pos={t['storm_position'] if t['storm_position'] is not None else 'n/a'}"
        )
    return "\n".join(lines)


def tool_explain_storm(theme_id: str) -> str:
    data = load_data()
    theme = next((t for t in data["themes"] if t["id"] == theme_id.lower().strip()), None)
    if theme is None:
        # Try matching by label substring
        theme = next(
            (t for t in data["themes"] if theme_id.lower() in t["label"].lower()), None
        )
    if theme is None:
        ids = ", ".join(t["id"] for t in data["themes"])
        return f"Theme '{theme_id}' not found. Available IDs: {ids}"

    lines = [
        f"Storm analysis: {theme['label']}",
        f"Generated: {data['generated_at']}",
        "",
        f"Current window:",
        f"  attack_momentum  = {theme['attack_momentum']:.2f}",
        f"  defence_momentum = {theme['defence_momentum']:.2f}",
        f"  gap              = {theme['gap']:.2f}",
        f"  breakout         = {theme['breakout']}",
        f"  storm_position   = {theme['storm_position'] if theme['storm_position'] is not None else 'n/a'}",
        f"  hype_score       = {theme['hype_score']:.0f}",
        f"  harm_score       = {theme['harm_score']:.0f}",
        f"  kev_count        = {theme['kev_count']}",
        f"  max_epss         = {theme['max_epss'] if theme['max_epss'] is not None else 'n/a'}",
        f"  silent_threat    = {theme['silent_threat']}",
        "",
        "12-week trend (oldest → newest):",
    ]

    for w in theme.get("weeks", []):
        trend_char = "↑" if w["attack_momentum"] > 1 else ("→" if w["attack_momentum"] > 0 else "↓")
        lines.append(
            f"  {w['window_end']}  atk={w['attack_momentum']:.2f}  "
            f"gap={w['gap']:.2f}  pos={w['storm_position'] if w['storm_position'] is not None else 'n/a'}  {trend_char}"
        )

    # Top evidence — flagged items excluded
    clean_evidence = safe_evidence(theme.get("evidence", []))
    if clean_evidence:
        lines.append("")
        lines.append("Top evidence (clean items only):")
        for e in clean_evidence[:3]:
            lines.append(f"  [{e['source']}] {e['title']}  ({e['published']})")
            lines.append(f"  {e['url']}")

    # Trend narrative
    weeks = theme.get("weeks", [])
    if weeks:
        last3_atk = [w["attack_momentum"] for w in weeks[-3:]]
        rising = all(last3_atk[i] < last3_atk[i + 1] for i in range(len(last3_atk) - 1))
        falling = all(last3_atk[i] > last3_atk[i + 1] for i in range(len(last3_atk) - 1))
        lines.append("")
        if rising:
            lines.append("Trend: ↑ Attack momentum has been rising for 3 consecutive weeks.")
        elif falling:
            lines.append("Trend: ↓ Attack momentum has been declining for 3 consecutive weeks.")
        else:
            lines.append("Trend: → Attack momentum is fluctuating — no clear direction.")

    if theme.get("silent_threat"):
        lines.append(
            "\n⚠ SILENT THREAT: High harm score but low public attention. "
            "This risk may be underestimated."
        )

    return "\n".join(lines)


def tool_check_project() -> str:
    data = load_data()
    br = data.get("blast_radius", {})
    packages = br.get("packages", [])
    vulns = br.get("vulnerabilities", [])

    lines = [
        "Project blast-radius check",
        f"Source file : {br.get('source_file', 'unknown')}",
        f"Scanned at  : {br.get('scanned_at', 'unknown')}",
        f"Packages    : {len(packages)} (direct + transitive)",
        "",
        "Packages:",
    ]
    for p in packages:
        parent = f"  ← {p['parent']}" if p["parent"] else ""
        lines.append(f"  {p['name']} {p['version']}{parent}")

    lines.append("")
    if not vulns:
        lines.append("No vulnerabilities found.")
    else:
        lines.append(f"Vulnerabilities ({len(vulns)}):")
        for v in vulns:
            kev_flag  = " ⚠ IN KEV"  if v.get("in_kev") else ""
            epss_flag = f" EPSS={v['epss']:.2f}" if v.get("epss") is not None else ""
            safe_ver  = f" safe_version={v['safe_version']}" if v.get("safe_version") else ""
            lines.append(
                f"  {v['id']} ({v['package']}){epss_flag}{kev_flag}{safe_ver}"
            )
            lines.append(f"  → {v['url']}")
        lines.append("")
        # Highlight high-risk vulns
        high_risk = [v for v in vulns if (v.get("epss") or 0) >= 0.5 or v.get("in_kev")]
        if high_risk:
            lines.append("⚠ High-risk (EPSS ≥ 0.5 or in KEV):")
            for v in high_risk:
                lines.append(f"  {v['id']} — recommend upgrading {v['package']} to {v.get('safe_version') or 'latest clean version'}")

    return "\n".join(lines)


# ---------------------------------------------------------------------------
# MCP server wiring
# ---------------------------------------------------------------------------

TOOLS = [
    Tool(
        name="get_forecast",
        description=(
            "Returns the AI threat forecast sorted for a specific role. "
            "role must be one of: developer, vehicle, security, rnd. "
            "No flagged or untrusted text is included in the response."
        ),
        inputSchema={
            "type": "object",
            "properties": {
                "role": {
                    "type": "string",
                    "enum": ["developer", "vehicle", "security", "rnd"],
                    "description": "The user role to filter and sort themes for.",
                }
            },
            "required": ["role"],
        },
    ),
    Tool(
        name="explain_storm",
        description=(
            "Returns a plain-text narrative of a theme's 12-week trend and top clean evidence. "
            "theme must be one of the theme IDs: prompt_injection, agent_mcp, "
            "model_supply_chain, data_poisoning, jailbreaks, data_leakage. "
            "Flagged evidence items are never included."
        ),
        inputSchema={
            "type": "object",
            "properties": {
                "theme": {
                    "type": "string",
                    "description": "Theme ID or label substring to explain.",
                }
            },
            "required": ["theme"],
        },
    ),
    Tool(
        name="check_project",
        description=(
            "Returns the blast-radius scan results: scanned_at timestamp, source file, "
            "all packages (direct + transitive), and known vulnerabilities with EPSS scores "
            "and KEV status. No external network calls are made."
        ),
        inputSchema={
            "type": "object",
            "properties": {},
            "required": [],
        },
    ),
]


async def run_server() -> None:
    server = Server("ai-storm-watch")

    @server.list_tools()
    async def list_tools() -> list[Tool]:
        return TOOLS

    @server.call_tool()
    async def call_tool(name: str, arguments: dict[str, Any]) -> list[types.ContentBlock]:
        if name == "get_forecast":
            role = arguments.get("role", "developer")
            text = tool_get_forecast(role)
        elif name == "explain_storm":
            theme = arguments.get("theme", "")
            text = tool_explain_storm(theme)
        elif name == "check_project":
            text = tool_check_project()
        else:
            text = f"Unknown tool: {name}"

        return [TextContent(type="text", text=text)]

    async with stdio_server() as (read_stream, write_stream):
        await server.run(read_stream, write_stream, server.create_initialization_options())


if __name__ == "__main__":
    import asyncio
    asyncio.run(run_server())
