# BOB-Guard — AI Storm Watch

A daily AI-threat forecast: which attack trends are heading for your project, and what to fix first.
The full brief is in [PROJECT.md](PROJECT.md).

## See the dashboard

    npm install
    npm run dev

It reads the saved `public/data.json`, so it needs no API access.

## Refresh the data

Set up Python once:

    python -m venv .venv
    .venv\Scripts\activate            # macOS / Linux: source .venv/bin/activate
    pip install -r requirements-dev.txt

Then any of these refreshes the data. A full refresh takes up to 25 minutes, because arXiv allows one request
per 3 seconds.

- **Refresh now**, the button at the top of the dashboard (with `npm run dev`). Its output goes to `data/refresh.log`.
- **Update daily**, the checkbox beside it, on by default: the open dashboard refreshes itself once per UTC day.
- `npm run refresh` in a terminal.
- `.github/workflows/daily.yml` on GitHub, every day at 02:00 UTC, once it is on the default branch.

On your computer, the new data replaces the old only after it passes the schema check, so a failed refresh changes
nothing on the dashboard. The button and checkbox need the local server and are not part of the public build.
To run one step alone: `pipeline/collect.py`, `pipeline/blast_radius.py`, `analysis/analyse.py`, `analysis/scorecard.py`.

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
