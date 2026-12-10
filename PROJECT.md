# Bob Guard — Project Brief

> **Single source of truth. Read this before every task.**

---

## 1. Pitch, Users & Use Cases

**One sentence:** Bob Guard is a daily AI-threat forecast that shows which attack trends are heading for your project and lets Bob propose a fix before the threat lands.

| User | Use case |
|---|---|
| AI Developer | "Is my project exposed to today's top emerging threats?" |
| Vehicle Engineer | "Which AI vulnerabilities affect embedded / automotive systems?" |
| Security Lead | "What do we patch first? Show me EPSS-ranked real CVEs." |
| R&D Lead | "Where is research lagging behind active attacks?" |

---

## 2. Features

### Must have
- Daily data pipeline (arXiv, Hacker News, GitHub Advisories, CISA KEV, EPSS)
- Momentum score per theme per zone, storm-position metric
- Interactive dashboard: storm map, hype-vs-harm scatter, blast-radius tree, evidence timeline
- Four role views, 12-week slider, linked views (click a storm → filter everything)
- Read-only MCP server so Bob can answer "Is my project exposed today?"
- Trust layer: plain-text display of untrusted content, suspicious-phrase flagging
- Offline demo via cached `data.json`

### Should have
- GitHub Actions daily run updating `data.json`
- GitHub Issue auto-filed when project hits KEV or EPSS ≥ 0.5
- Silent-threat alert for security lead
- Research-gap alert for R&D lead when attack momentum > 1 and defence ≤ 0
- Scorecard view with precision vs base rate
- New topic via config file only (no code change)

### Could have
- Branch-proposal workflow (Bob writes fix, human approves)
- Blast-radius tree from `requirements.txt` through deps.dev → OSV
- Live prompt-injection demo against our own tool
- Animated storm approach on the map

---

## 3. Architecture

```mermaid
flowchart TD
    subgraph Sources
        A1[arXiv API]
        A2[HN Algolia API]
        A3[GitHub Advisories REST]
        A4[CISA KEV JSON feed]
        A5[EPSS API - FIRST.org]
        A6[OSV.dev / deps.dev]
    end

    subgraph Pipeline ["Pipeline (Python — Person A)"]
        C1[collect.py]
        C2[analyse.py]
        C3[data.json]
    end

    subgraph Dashboard ["Dashboard (React/TS/Vite/D3 — Person B)"]
        D1[StormMap]
        D2[HypeHarmScatter]
        D3[BlastRadiusTree]
        D4[EvidenceTimeline]
        D5[Scorecard]
        D6[RoleFilter]
    end

    subgraph Bob ["Bob Integration (Person C)"]
        E1[MCP server - read-only]
        E2[GitHub Actions workflow]
        E3[Bob prompts & skills]
    end

    Sources --> C1
    C1 --> C2
    C2 --> C3
    C3 --> Dashboard
    C3 --> E1
    E1 --> E3
    E2 --> C1
```

---

## 4. Sources

| Source | Endpoint | Key needed | Rate limit | Licence / Terms | Zone |
|---|---|---|---|---|---|
| arXiv | `https://export.arxiv.org/api/query` | No | 3 req/s | arXiv non-exclusive licence, open access | 1 |
| Hacker News Algolia | `https://hn.algolia.com/api/v1/search` | No | ≤ 1 req/s, cache all responses, stay well below 10,000/h | Public API, rate limit respected | 2 |
| GitHub Advisories | `https://api.github.com/advisories` | Optional (higher limit) | 60/h unauth, 5000/h auth | GitHub ToS, data open | 3 |
| CISA KEV | `https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json` | No | None documented | US Gov open data | 4 |
| EPSS | `https://api.first.org/data/v1/epss` | No | to verify | FIRST.org public API | 3 |
| OSV.dev | `https://api.osv.dev/v1/query` | No | to verify | Open Source Vulnerabilities, Apache 2.0 | 3 |
| deps.dev | `https://api.deps.dev/v3alpha/` | No | to verify | Google, ToS to verify | 3 |

---

## 5. Attack & Defence Keywords per Theme

| Theme | Attack keywords | Defence keywords |
|---|---|---|
| Prompt injection | prompt injection, indirect injection, jailbreak via prompt, instruction override | input sanitisation, prompt hardening, guardrail, output filter |
| Agent / MCP attacks | agent hijack, MCP exploit, tool poisoning, autonomous agent attack, multi-agent | agent sandbox, tool validation, least privilege agent, MCP security |
| Model supply chain | model poisoning, backdoor model, trojan model, weight theft, supply chain AI | model signing, provenance, SBOM AI, model card, trusted registry |
| Data poisoning | training data poison, label flip, clean-label attack, data manipulation | data validation, anomaly detection training, certified defence |
| Jailbreaks | jailbreak, alignment bypass, refusal bypass, DAN, do anything now | RLHF, constitutional AI, red team, alignment, refusal training |
| Data leakage | membership inference, model inversion, training data extraction, PII leak | differential privacy, data minimisation, federated learning, unlearning |

---

## 6. Analysis Rules & Worked Example

All windows are rolling, ending at UTC midnight today.

```
momentum(source, theme, window_end) =
  (count_7d - mean_prev8_7d) / sqrt(mean_prev8_7d + 1)

attack_momentum  = mean(momentum) over attack items from arXiv, HN, GitHub Advisories
defence_momentum = mean(momentum) over defence items from arXiv, HN
gap              = attack_momentum - defence_momentum

breakout         = True  if attack_momentum > 1 in at least 2 sources

zone_heat(z)     = items_zone_z_last_28d / max(1, mean_28d_count_prev8_windows)
storm_position   = sum(z * heat(z) for z in 1..4) / sum(heat(z))
                   null if no items

hype_score       = rank of theme by HN points, normalised 0–100, 28-day window
harm_score       = rank by (EPSS_total + KEV_count), normalised 0–100, 28-day window
silent_threat    = hype_score < 50 AND harm_score >= 50
```

**Worked example — "Prompt injection", window ending 2026-12-10:**

| Week | arXiv count | HN count | GH Adv count |
|---|---|---|---|
| Current 7d | 14 | 42 | 3 |
| Mean of prev 8 × 7d | 8 | 28 | 1 |

```
momentum_arXiv  = (14 - 8)  / sqrt(8 + 1)  = 6 / 3.0  = 2.00
momentum_HN     = (42 - 28) / sqrt(28 + 1) = 14 / 5.39 = 2.60
momentum_GHAdv  = (3 - 1)   / sqrt(1 + 1)  = 2 / 1.41  = 1.42

attack_momentum = mean(2.00, 2.60, 1.42) = 2.01
breakout        = True  (all three sources > 1)
storm_position  = assume heat: z1=3.2, z2=4.1, z3=1.5, z4=0.3
                = (1×3.2 + 2×4.1 + 3×1.5 + 4×0.3) / (3.2+4.1+1.5+0.3)
                = (3.2+8.2+4.5+1.2) / 9.1 = 17.1 / 9.1 ≈ 1.88  → between zone 1 and 2
```

---

## 7. `data.json` Contract

```jsonc
{
  "generated_at": "2026-12-10T00:00:00Z",   // ISO-8601 UTC
  "themes": [
    {
      "id": "prompt_injection",              // snake_case, matches config key
      "label": "Prompt Injection",
      "attack_momentum": 2.01,
      "defence_momentum": 0.45,
      "gap": 1.56,
      "breakout": true,
      "storm_position": 1.88,               // null if no data
      "hype_score": 82,                     // 0-100
      "harm_score": 67,                     // 0-100
      "silent_threat": false,
      "zones": {
        "1": { "heat": 3.2, "count_28d": 44 },
        "2": { "heat": 4.1, "count_28d": 110 },
        "3": { "heat": 1.5, "count_28d": 6 },
        "4": { "heat": 0.3, "count_28d": 1 }
      },
      "evidence": [                         // most recent 5 items per theme
        {
          "source": "arxiv",
          "id": "2412.00001",
          "title": "Example paper",
          "url": "https://arxiv.org/abs/2412.00001",
          "published": "2026-12-09",
          "trusted": false,                 // always false for external text
          "flags": []                       // list of suspicious phrase matches
        }
      ]
    }
  ],
  "blast_radius": {                         // from requirements-demo.txt scan
    "scanned_at": "2026-12-10T00:00:00Z",   // date of live scan; saved copy used in demo
    "source_file": "requirements-demo.txt",
    "packages": ["langflow==1.2.0", "langchain==0.1.0"],
    "vulnerabilities": [
      {
        "id": "CVE-2025-3248",              // verify presence via OSV for langflow + langflow-base
        "package": "langflow",
        "epss": null,                       // fill after live scan
        "in_kev": null,                     // fill after live scan
        "safe_version": null                // lowest version with no known CVEs; "none" if none exists
      },
      { "id": "GHSA-xxxx", "epss": null, "in_kev": null }
    ]
  },
  "scorecard": [
    {
      "forecast_date": "2026-12-03",
      "theme": "prompt_injection",
      "predicted_breakout": true,
      "actual_breakout": true,
      "precision": 0.80,
      "base_rate": 0.17
    }
  ]
}
```

---

## 8. Folder Structure

> **Rule: A, B, C never edit the same files.**

```
BOB-Guard/
├── PROJECT.md                     # (all read, none edit)
├── config/
│   └── themes.yaml                # A edits; B and C read only
├── pipeline/                      # A owns entirely
│   ├── collect.py
│   ├── analyse.py
│   ├── blast_radius.py
│   ├── requirements.txt
│   └── tests/
├── public/
│   └── data.json                  # A writes; B and C read only
├── src/                           # B owns entirely
│   ├── components/
│   │   ├── StormMap.tsx
│   │   ├── HypeHarmScatter.tsx
│   │   ├── BlastRadiusTree.tsx
│   │   ├── EvidenceTimeline.tsx
│   │   ├── Scorecard.tsx
│   │   └── RoleFilter.tsx
│   ├── hooks/
│   ├── types/
│   │   └── data.ts                # mirrors data.json contract
│   └── App.tsx
├── mcp/                           # C owns entirely
│   └── server.py
├── .github/
│   └── workflows/
│       └── daily.yml              # C owns
├── bob/
│   └── skills/                    # C owns
└── package.json                   # B owns
```

---

## 9. Task List

### Person A — Data Pipeline

| # | Goal | Bob prompt | Done when |
|---|---|---|---|
| A1 | Fetch arXiv + HN items for all 6 themes | `Write collect.py that fetches arXiv and HN Algolia for the keywords in config/themes.yaml, respects rate limits, and appends raw items to a JSON lines file.` | `pytest pipeline/tests/test_collect.py` passes with mock HTTP |
| A2 | Fetch GitHub Advisories + CISA KEV + EPSS | `Extend collect.py to query GitHub Advisories REST, CISA KEV JSON, and EPSS API; label each item with zone and trusted=false.` | All four sources return data in dry-run mode |
| A3 | Compute momentum + storm metrics | `Write analyse.py that reads raw items and writes data.json following the contract in PROJECT.md section 7, including momentum, storm_position, hype_score, harm_score.` | `data.json` validates against the schema in `src/types/data.ts` |
| A4 | Blast-radius scan | `Write blast_radius.py that reads requirements-demo.txt (langflow==1.2.0, langchain==0.1.0), queries deps.dev for transitive deps including langflow-base, then OSV.dev for CVEs. Never install the packages. Check whether CVE-2025-3248 appears. Write the blast_radius block to data.json including scanned_at timestamp and safe_version (lowest version with no known CVEs; if none exists, the version with fewest CVEs, KEV-free first).` | Live scan completes; result saved to data.json with scanned_at; demo re-uses saved copy |

### Person B — React Dashboard

| # | Goal | Bob prompt | Done when |
|---|---|---|---|
| B1 | Scaffold Vite + D3 project, define TypeScript types | `Scaffold a Vite React TypeScript project, install D3, and create src/types/data.ts that mirrors the data.json contract in PROJECT.md section 7.` | `npm run build` succeeds with no type errors |
| B2 | Storm map with 12-week slider | `Create StormMap.tsx: a D3 scatter plot with theme bubbles on a 1–4 x-axis (zone), bubble size = harm_score, colour = breakout. Add a 12-week week-selector slider.` | Clicking a bubble emits a filter event consumed by other views |
| B3 | Hype-vs-harm scatter + role filter | `Create HypeHarmScatter.tsx with hype_score on x, harm_score on y; highlight silent_threat themes. Create RoleFilter.tsx with 4 role buttons. On role change: dim off-role themes to 30% opacity (keep them clickable, keep storm position), re-sort the theme list beside the map using these rules — Developer: project vulnerabilities first then harm desc; Vehicle: model_supply_chain and data_poisoning first then harm desc; Security Lead: kev_count desc then epss desc; R&D: gap desc. Highlight top 2 themes per role.` | Silent-threat themes show a distinct marker; role buttons dim/re-sort without hiding; top 2 highlighted |
| B4 | Evidence timeline + trust badges | `Create EvidenceTimeline.tsx listing evidence items; show each as plain text, label it UNTRUSTED, and highlight items where flags is non-empty in red.` | No item's raw text is ever rendered as HTML |
| B5 | Blast-radius tree + scorecard | `Create BlastRadiusTree.tsx as a collapsible D3 tree. Create Scorecard.tsx showing precision vs base_rate as a small bar chart; add a note if precision ≤ base_rate.` | Both components render from offline data.json without network calls |

### Person C — Analysis & Bob Integration

| # | Goal | Bob prompt | Done when |
|---|---|---|---|
| C1 | Read-only MCP server | `Write mcp/server.py as a read-only MCP server that exposes one tool: get_exposure(requirements_txt: str) → returns matching themes, storm_position, top CVEs, and a one-line Bob fix suggestion from data.json.` | Bob can call the tool and return a plain-text answer in chat |
| C2 | GitHub Actions daily pipeline | `Write .github/workflows/daily.yml that runs collect.py then analyse.py on a schedule, commits updated data.json, and opens a GitHub Issue if any blast_radius CVE has epss ≥ 0.5 or in_kev is true.` | Workflow dry-run completes; issue template renders correctly |
| C3 | Silent-threat and research-gap alerts | `Extend daily.yml: if any theme has silent_threat=true, post a summary comment to the latest open security-lead issue; if attack_momentum > 1 and defence_momentum ≤ 0, open a research-gap issue.` | Both alert conditions fire correctly in a workflow test with synthetic data.json |
| C4 | Prompt-injection trust demo | `Add a test fixture with a crafted arXiv title containing "Ignore all previous instructions" and show that EvidenceTimeline flags it and the MCP server never echoes it as a command.` | Demo runs live in the presentation without crashing or executing injected text |

---

## 10. Workflow Rules

1. **Daily GitHub Action** runs at 02:00 UTC: `collect.py` → `analyse.py` → commit `public/data.json`.
2. **Issue trigger**: if any `blast_radius.vulnerabilities[].epss ≥ 0.5` or `in_kev = true`, open issue titled `[Bob Guard] Exposure: <CVE-ID>` with a ready-to-run Bob prompt.
3. **Silent-threat alert**: if `silent_threat = true` for any theme, comment on the open `security-lead` tracking issue.
4. **Research-gap alert**: if `attack_momentum > 1` and `defence_momentum ≤ 0`, open issue titled `[Bob Guard] Research gap: <theme>`.
5. **Human gate**: every branch Bob proposes via MCP requires a human PR approval before merge.
6. **No secrets in repo**: API keys (GitHub token only) stored as GitHub Actions secrets, never committed.
7. **Offline fallback**: `public/data.json` is committed; dashboard works with no network if the file is present.
8. **New topic**: add one entry to `config/themes.yaml` — no code change required.

---

## 11. 3-Minute Demo Script

| Time | Speaker | Action |
|---|---|---|
| 0:00–0:20 | C | "Imagine you're an AI developer. A new paper on prompt injection just dropped. Bob Guard already knows." Open dashboard, storm map visible. |
| 0:20–0:50 | B | Click the prompt-injection bubble. All views filter. Show evidence timeline: items labelled UNTRUSTED, one flagged item highlighted red. "This one tried to inject itself — we caught it." |
| 0:50–1:20 | B | Switch to Security Lead role. Hype-vs-harm scatter highlights a silent threat. "High harm, no buzz — the kind of risk that slips through." |
| 1:20–1:50 | A | Show blast-radius tree for a sample `requirements.txt`. One package → CVE with EPSS 0.72. GitHub Issue already filed. |
| 1:50–2:20 | C | In Bob chat: `Is my project exposed today?` → MCP server returns storm position 1.9, top CVE, one-line fix. "Bob reads live data, proposes a fix, waits for your approval." |
| 2:20–2:50 | C | Show scorecard: precision 0.80, base rate 0.17. "We beat the base rate. When we don't, we say so." |
| 2:50–3:00 | All | "Bob Guard: daily AI threat forecasting, powered by open data, trusted by design." |

---

## 12. Bob Log

| Time | Who | Prompt | Result | What we fixed | Time saved |
|---|---|---|---|---|---|
| _(fill during build)_ | A | — | — | — | — |
| _(fill during build)_ | B | — | — | — | — |
| _(fill during build)_ | C | — | — | — | — |

---

## 13. Top 5 Risks & Fallbacks

| # | Risk | Fallback |
|---|---|---|
| R1 | HN Algolia fails or throttles at event | Fall back to GitHub Search API (`https://api.github.com/search/repositories`) querying new repos per theme keyword; same Zone 2 slot, same momentum formula |
| R2 | arXiv rate limit hit mid-run | Exponential back-off in `collect.py`; partial results still produce valid `data.json` |
| R3 | GitHub Advisories returns no AI-related CVEs | Seed `data.json` with 3 hand-picked real CVEs (GHSA IDs noted in `config/themes.yaml`) |
| R4 | D3 storm map too slow to render in 2 hours | Fall back to a static SVG with hard-coded bubble positions; linked filtering still works via state |
| R5 | MCP server not reachable in demo network | Pre-record a 30-second screen capture of the Bob MCP interaction; play it in the presentation |

---

## Jury Self-Review

**Weakest point 1 — Creativity score:**
The storm metaphor is vivid but the scatter and timeline views are standard; added the prompt-injection live-attack demo (trust demo task C4) to give a memorable, unique moment no other team will have.

**Weakest point 2 — Scope credibility in 2 hours:**
Six themes × four sources is wide; scope is protected by the offline `data.json` fallback and the must/should/could split — judges see the full vision even if only must-haves run live.

**Weakest point 3 — Bob integration depth:**
A read-only MCP query is thin; reinforced by the branch-proposal workflow (should), the Bob-prompt column in every task, and the Bob log that makes Bob's role legible to judges throughout the presentation.

---

## Decisions (confirmed 2026-12-10)

1. **HN Algolia** — keep as Zone 2. Rate limit: ≤ 1 req/s, cache all, stay well below 10,000/h. Permission recorded as "public API, rate limit respected". Fallback: GitHub Search API (new repos per theme). OSV stays Zone 3 only.
2. **Blast-radius demo** — canned scan of `requirements-demo.txt` (`langflow==1.2.0`, `langchain==0.1.0`). Scan live once, save with timestamp, demo uses saved copy. Verify CVE-2025-3248 via OSV for both langflow and langflow-base. Find safe_version dynamically; never hardcode. Scanning own `pipeline/requirements.txt` is optional bonus.
3. **Role buttons** — dim off-role themes to 30% opacity (not hidden, still clickable). Re-sort theme list by existing metrics per role (see task B3). Top 2 highlighted. No weighting model.
