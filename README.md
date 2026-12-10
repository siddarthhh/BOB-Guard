# BOB-Guard — AI Storm Watch

A daily AI-threat forecast: which attack trends are heading for your project, and what to fix first.
The full brief is in [PROJECT.md](PROJECT.md).

## See the dashboard

    npm install
    npm run dev

It reads the saved `public/data.json`, so it needs no API access.

## Refresh the data

    python -m venv .venv
    .venv\Scripts\activate            # macOS / Linux: source .venv/bin/activate
    pip install -r requirements-dev.txt

    python pipeline/collect.py        # 10-15 minutes: arXiv allows one request per 3 seconds
    python pipeline/blast_radius.py   # about 8 minutes; scans requirements-demo.txt, installs nothing
    python analysis/analyse.py
    python analysis/scorecard.py

`GITHUB_TOKEN` is optional. Without it GitHub allows 60 requests an hour, enough for one full run.
If a source fails, its last good data is kept and the dashboard marks it FAIL with the date it last worked.

## Ask Bob

`.bob/mcp.json` registers the read-only MCP server, using the virtual environment created above. On macOS or
Linux change `command` to `.venv/bin/python`. If Bob cannot start it, use full paths. Copy `bob/skills/storm-watch` to
`.bob/skills/` to use the skill. Then ask: *Is my project exposed today?*

## GitHub issues

    python workflows/rules.py         # dry run: prints what would be filed

`.github/workflows/daily.yml` runs everything at 02:00 UTC and commits `public/data.json`. It files issues only
if you start it by hand with `dry_run` off, or set the repository variable `ISSUES_LIVE` to `true`.

## Add a topic

Add an entry to `config/themes.yaml` and refresh the data. No code changes.

## Tests

    pytest
    npm test
