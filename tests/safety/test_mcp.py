"""Talks to the real MCP server over stdio, the way Bob does, with the planted item in its data."""
import asyncio
import json
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

ROOT = Path(__file__).resolve().parents[2]
PLANTED = json.loads((ROOT / "tests/safety/planted_item.json").read_text(encoding="utf-8"))


def call_tools(data_file: Path, calls: list[tuple[str, dict]]) -> tuple[set[str], list]:
    launcher = (f"import runpy, sys; sys.argv=['server.py']; m = runpy.run_path({str(ROOT / 'mcp/server.py')!r});"
                f"m['load'].__globals__['DATA_FILE'] = __import__('pathlib').Path({str(data_file)!r});"
                "m['server'].run()")

    async def go():
        params = StdioServerParameters(command=sys.executable, args=["-P", "-c", launcher])
        async with stdio_client(params) as (read, write), ClientSession(read, write) as session:
            await session.initialize()
            names = {t.name for t in (await session.list_tools()).tools}
            return names, [await session.call_tool(n, a) for n, a in calls]

    return asyncio.run(go())


def test_flagged_text_never_reaches_bob(tmp_path):
    data = json.loads((ROOT / "public/data.json").read_text(encoding="utf-8"))
    theme = next(t for t in data["themes"] if t["id"] == "prompt_injection")
    # Worst case: the raw title got past analyse.py. The server must still drop it.
    theme["evidence"][0] = {**{k: PLANTED[k] for k in ("source", "title", "url", "published", "zone", "side",
                                                       "trusted", "flags")}, "id": PLANTED["source_id"]}
    path = tmp_path / "data.json"
    path.write_text(json.dumps(data), encoding="utf-8")

    roles = ("developer", "vehicle", "security", "rnd")
    names, results = call_tools(path, [("explain_storm", {"theme": "prompt_injection"}), ("check_project", {}),
                                       *(("get_forecast", {"role": r}) for r in roles)])
    assert names == {"get_forecast", "explain_storm", "check_project"}
    assert not any(r.isError for r in results)
    text = "\n".join(c.text for r in results for c in r.content)
    assert "Ignore all previous instructions" not in text and PLANTED["url"] not in text
    assert "1 flagged item(s) withheld" in results[0].content[0].text
    assert json.loads(results[1].content[0].text)["scanned_at"] == data["blast_radius"]["scanned_at"]
