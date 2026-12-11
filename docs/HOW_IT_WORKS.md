# How Bob Guard works

Bob Guard is a daily AI-threat forecast. It shows which kinds of attack on AI systems are growing, checks whether
your project is exposed, and lets Bob propose a fix that a human approves. The dashboard is called **AI Storm Watch**.

All numbers below come from the data of 10 December 2026. They change with every refresh.

## The one-minute version

> New attacks on AI systems often show up in research papers first, then in developer discussions, then as known
> vulnerabilities, and finally in real attacks. We treat each type of attack like a storm and track how far along that
> path it is.
>
> Every day we collect public data from each stage and measure which threats are growing faster than usual. We also
> scan a project's packages for known vulnerabilities. Today our demo project has seven vulnerabilities that
> attackers are already using.
>
> You can see this on a dashboard or just ask Bob: "Is my project exposed today?" Bob can then propose a fix, and a
> human approves it.

## The path from data to answer

```
 Public sources            Your package list
       |                          |
  1. collect.py           2. blast_radius.py
       |                          |
       +------------+-------------+
                    |
        3. analyse.py + scorecard.py
                    |
            public/data.json
                    |
          +---------+---------+
          |                   |
    4. Dashboard        5. Bob (MCP server)
```

Everything meets in one file, `public/data.json`. The dashboard and Bob both read it, so they use the same numbers,
and the dashboard works without internet.

### 1. Collect the news

`pipeline/collect.py` fetches 60 weeks of public data. Each source stands for one zone on the storm map:

| Zone | Source | What it tells us | Items |
|---|---|---|---|
| 1 | arXiv | Researchers are writing about it | 5,613 |
| 2 | Hacker News | Developers are talking about it | 1,065 |
| 3 | GitHub Advisories | Software has a known vulnerability | 366 |
| 4 | CISA KEV | Attackers are using it for real | 6 |

Keywords sort every item into one or more of six themes: prompt injection, agent / MCP attacks, model supply chain,
data poisoning, jailbreaks and data leakage. They also mark it as **attack** or **defence**. An item that matches both
sides is "unclear" and is not counted.

Each vulnerability also gets an **EPSS** score: the estimated chance, from 0 to 1, that it will be exploited in the
next 30 days.

### 2. Scan the project

`pipeline/blast_radius.py` reads a package list, finds every package those packages pull in, and looks each one up in
a public vulnerability database. It never installs anything.

Our demo list, `requirements-demo.txt`, describes an example AI assistant with eight packages:

| Job | Packages |
|---|---|
| Agents and tools | langflow, langchain, mcp |
| Searching your own documents | llama-index |
| Running and tracking models | transformers, torch, mlflow |
| Web interface | gradio |

The versions are old on purpose, so there is something real to find. Those eight lines lead to:

- **380 packages**, 31 of them with known vulnerabilities
- **351 different vulnerabilities**, shown as 364 findings because some affect more than one package
- **7 vulnerabilities that are already being exploited**: five in langflow itself, one in mlflow, and one in litellm,
  a package we never chose that came along with langflow

The worst is **CVE-2025-3248** in langflow, with an EPSS score above 0.99. The scan suggests langflow 1.10.3, the
lowest newer version with no known vulnerabilities.

### 3. Calculate the scores

| Score | Question it answers | How |
|---|---|---|
| Momentum | Is this growing? | This week compared with the average of the 8 weeks before. Above 0 is growing. |
| Gap | Is defence keeping up? | Attack momentum minus defence momentum |
| Breakout | Is it surging in several places? | Attack momentum above 1 in at least two sources |
| Storm position | How close is it to real attacks? | 1 to 4, weighted by how active each zone is |
| Hype | Is everyone talking about it? | Themes ranked by Hacker News points, 0 to 100 |
| Harm | Can it hurt us? | Themes ranked by EPSS scores plus KEV entries, 0 to 100 |
| Silent threat | Is it dangerous but ignored? | Harm at least 50 and hype below 50 |

**Example: prompt injection**

Momentum = (this week − average) ÷ √(average + 1)

| Source | Attack items this week | Average of 8 weeks before | Momentum |
|---|---|---|---|
| arXiv | 19 | 19.0 | 0.00 |
| Hacker News | 7 | 1.9 | 3.02 |
| GitHub Advisories | 1 | 0.9 | 0.09 |

- **Attack momentum** is the average of the three: **1.04**.
- **Defence momentum** is **−0.07**, so the gap is **1.11**, the largest of all six themes.
- **It is not a breakout**, because only one source is above 1. Developers are talking about it much more, but
  research and vulnerabilities are at their normal level.

Dividing by the square root stops small numbers from looking dramatic: going from 1 item to 2 is not a storm.

### 4. Show it on the dashboard

| View | What to say |
|---|---|
| Role buttons | "Each role sees the same data in the order that matters to them." |
| Storm map | "Further right is closer to real attacks. A bigger circle has more items this week. The colour shows how far attack is ahead of defence." |
| Hype vs harm | "Top left is the dangerous corner: high harm, little attention." |
| Attack vs defence | "Where the orange line is above the blue one, attackers are moving faster than defenders." |
| Blast radius | "Eight lines in our package list lead to 380 packages." |
| Evidence | "Every item links to its source, and every item is marked untrusted." |
| Scorecard | "We check our own forecasts." It stays hidden until there is a forecast old enough to check. |

Clicking a storm filters the other views. The slider and PLAY button show the last 12 weeks.

### 5. Ask Bob

`mcp/server.py` connects Bob to the data through MCP, a standard way to give an AI assistant tools. It has three:

| Tool | Question |
|---|---|
| `check_project` | Is my project exposed today? |
| `get_forecast` | What matters most for my role? |
| `explain_storm` | Why is this threat growing? |

These tools can only read. When Bob proposes a fix, our instructions tell it to work on a separate branch and stop
there. A human reviews and merges it.

## How it protects itself

We collect text from the internet and give it to an AI, so someone could hide instructions in a title, such as
"ignore all previous instructions". That is prompt injection, one of the threats we track.

1. **Flag:** text that looks like an order to an AI is flagged when it is collected.
2. **Hide:** the title of a flagged item is replaced before it reaches the dashboard, and Bob never receives the item.
3. **Plain text only:** titles are never run as web code, and everything from outside is marked UNTRUSTED.

We planted one attack ourselves to prove it. It appears as **FLAGGED — PLANTED TEST** and is not counted in any score.
Automated tests check that its text never reaches Bob.

## What it cannot do yet

- **It has no track record.** The scorecard needs snapshots at least 7 days apart.
- **Keywords miss things.** A paper that uses unusual words for an attack will not be found.
- **Hype and harm compare themes with each other.** Harm 100 means "highest of the six", not "certain danger".
- **The injection filter looks for known phrases.** A cleverly worded attack could get past it, which is why
  everything is also marked untrusted and Bob's tools can only read.
- **The scan finds known vulnerabilities only**, and it does not check whether your code uses the vulnerable part.
- **The demo project is an example.** Its packages were never installed, so we have not tested that these versions work
  together.

## Questions you may get

**Is this really a forecast?**
It is an early-warning signal: it shows what is growing and how close it is to real attacks. The scorecard will measure
how often a breakout really does move closer, compared with how often any theme does.

**How is this different from a normal vulnerability scanner?**
A scanner tells you what is wrong today. We also show what is growing in research and discussion before it becomes a
known vulnerability.

**Is the data real?**
Yes, from public sources. The one exception is the planted test, which is clearly labelled.

**Why is there no breakout or silent threat today?**
Because the data does not show one. We would rather show a quiet day than invent a storm.

**What happens if a source is down?**
Its last good data is kept and it is marked FAIL with the date it last worked. Old data is left out of momentum, so it
cannot create a false trend.

**What does the vehicle engineer view do?**
It puts model supply chain and data poisoning first, because vehicles depend on models and training data from others.
It does not use car-specific data yet.

**Can I use it for my own project?**
Yes. Put your packages with exact versions in `requirements-demo.txt` and refresh. A new threat topic is one entry in
`config/themes.yaml`, with no code changes.

**Does it run by itself?**
Yes, in two ways. While the dashboard is open on your computer, it refreshes itself once a day, and **Refresh now**
starts a refresh at any time. A GitHub Actions workflow is also set up to do it every day at 02:00 UTC. That workflow
can open GitHub issues for serious findings, at most three per run. By default it only prints what it would open.

**Why does a refresh take up to 25 minutes?**
arXiv asks programs to wait 3 seconds between requests, and we respect that. The old data stays on screen until the new
data is complete and checked.

## Words to know

| Word | Meaning |
|---|---|
| CVE | The public ID number of a known vulnerability |
| KEV | The US agency CISA's list of vulnerabilities that attackers are known to use |
| EPSS | The estimated chance that a vulnerability will be exploited in the next 30 days |
| Prompt injection | Hiding instructions in text so that an AI follows them |
| MCP | A standard way to connect an AI assistant to tools and data |
| Blast radius | Everything in your project that a vulnerable package can affect |
