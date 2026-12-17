# BOB-Guard — AI Storm Watch

> 🥉 **3rd place at the IBM Bobathon hackathon (December 2026)**, AI security and trust topic

A daily AI-threat forecast: which attack trends are heading for your project, and what to fix first.

**[Open the live dashboard](https://siddarthhh.github.io/BOB-Guard/)** ·
[How it works](docs/HOW_IT_WORKS.md) · [Project brief](PROJECT.md)

![React](https://img.shields.io/badge/React-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![D3.js](https://img.shields.io/badge/D3.js-F9A03C?style=flat-square&logo=d3dotjs&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=flat-square&logo=vite&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=flat-square&logo=python&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub%20Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white)

![The AI Storm Watch dashboard](docs/screenshot.png)

## 🏆 Hackathon result

BOB-Guard won **third place** at the **IBM Bobathon** in December 2026, in the AI security and trust topic. We built
it as a team of three: one person on the data pipeline, one on the React dashboard, and one on the analysis and the
Bob integration.

## 💡 The idea

New attacks on AI systems often show up in research papers first, then in developer discussions, then as known
vulnerabilities, and finally in real attacks. AI Storm Watch treats each kind of attack like a storm and tracks how
far along that path it is, using public data for each stage:

| Zone | Source | What it tells us |
|---|---|---|
| 1 | arXiv | Researchers are writing about it |
| 2 | Hacker News | Developers are talking about it |
| 3 | GitHub Advisories | Software has a known vulnerability |
| 4 | CISA KEV | Attackers are using it for real |

It follows six themes: prompt injection, agent / MCP attacks, model supply chain, data poisoning, jailbreaks and
data leakage. It also scans a project's packages for known vulnerabilities, and a read-only MCP server lets an AI
assistant answer *"Is my project exposed today?"*

## ✨ Features

- **Storm map**: every theme placed by how close it is to real attacks, with a 12-week slider
- **Hype vs harm**: spots silent threats, the ones with high harm but little attention
- **Blast radius**: follows a package list through all its dependencies to known CVEs, with EPSS scores and CISA KEV status
- **Evidence timeline**: every item links to its source and is marked UNTRUSTED
- **Role views** for AI developers, vehicle engineers, security leads and R&D leads
- **Ask Bob**: three read-only MCP tools, `check_project`, `get_forecast` and `explain_storm`
- **Runs every day**: GitHub Actions refreshes the data at 02:00 UTC and can open GitHub issues for serious findings
- **Guards itself**: text that looks like a prompt injection is flagged and never reaches Bob, and a planted test proves it

## 🧭 How it works

```text
Public sources           Your package list
      |                         |
 1. collect.py          2. blast_radius.py
      |                         |
      +------------+------------+
                   |
      3. analyse.py + scorecard.py
                   |
            public/data.json
                   |
         +---------+---------+
         |                   |
   4. Dashboard      5. Bob (MCP server)
```

Everything meets in one file, `public/data.json`, so the dashboard and Bob use the same numbers and the dashboard
works without internet. [How it works](docs/HOW_IT_WORKS.md) explains the scores and the safety design.

## 🛠️ Tech stack

| Part | Built with |
|---|---|
| Dashboard | React, TypeScript, D3, Vite, Vitest |
| Pipeline and analysis | Python, pytest |
| AI assistant | Bob, through a read-only MCP server |
| Automation | GitHub Actions, GitHub Pages |
| Data | arXiv, Hacker News (Algolia), GitHub Advisories, CISA KEV, EPSS, OSV.dev, deps.dev |

## 🚀 Run the dashboard yourself

```bash
npm install
npm run dev
```

It reads the saved `public/data.json`, so it needs no API access.

## 🔄 Refresh the data

Set up Python once:

```bash
python -m venv .venv
.venv\Scripts\activate          # macOS / Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
```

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

## 🤖 Ask Bob

`.bob/mcp.json` registers the read-only MCP server, using the virtual environment created above. On macOS or
Linux change `command` to `.venv/bin/python`. If Bob cannot start it, use full paths. Copy `bob/skills/storm-watch` to
`.bob/skills/` to use the skill. Then ask: *Is my project exposed today?*

## 📋 GitHub issues

```bash
python workflows/rules.py   # dry run: prints what would be filed
```

`.github/workflows/daily.yml` runs everything at 02:00 UTC and commits `public/data.json`. It files issues only
if you start it by hand with `dry_run` off, or set the repository variable `ISSUES_LIVE` to `true`.

## 🌐 Website

`.github/workflows/deploy.yml` tests, builds and publishes the dashboard to GitHub Pages after every push to the
default branch and after every daily update. Turn it on once under **Settings > Pages > Source: GitHub Actions**.
If the site moves to another address, change the links in `index.html` and `src/components/Intro.tsx`.

## ➕ Add a topic

Add an entry to `config/themes.yaml` and refresh the data. No code changes.

## 🧪 Tests

```bash
pytest
npm test
```

## ⚠️ Limitations

- It has no track record yet: the scorecard needs snapshots at least 7 days apart.
- Keywords and the injection filter can miss unusual wording, so everything from outside stays marked untrusted
  and Bob's tools can only read.
- The scan finds known vulnerabilities only and does not check whether your code uses the vulnerable part.
