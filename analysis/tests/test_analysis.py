import json
from datetime import date, timedelta
from pathlib import Path

import jsonschema
import pytest
import yaml

import analyse
import rules
import scorecard

ROOT = Path(__file__).resolve().parents[2]
END = date(2026, 12, 10)
THEMES = yaml.safe_load((ROOT / "config/themes.yaml").read_text(encoding="utf-8"))["themes"]
BLAST = {"scanned_at": "2026-12-10T00:00:00Z", "source_file": "r.txt", "packages": [], "vulnerabilities": []}


def item(days_ago=1, source="arxiv", zone=1, side="attack", theme="prompt_injection", **kw):
    return {"source": source, "source_id": kw.pop("sid", "x"), "theme_id": theme, "side": side, "zone": zone,
            "title": "title", "url": "https://example.com", "published": (END - timedelta(days=days_ago)).isoformat(),
            "hn_points": None, "cve_ids": [], "cve_epss": {}, "trusted": False, "flags": [], **kw}


def run(items, themes=THEMES, planted=None, status={}):
    out = analyse.analyse(items, status, BLAST, themes, END, planted)
    jsonschema.validate(out, json.loads((ROOT / "config/schema.json").read_text(encoding="utf-8")))
    return {t["id"]: t for t in out["themes"]}


def test_worked_example_from_project_md():
    assert analyse.momentum(14, [8] * 8) == pytest.approx(2.00)
    assert analyse.momentum(42, [28] * 8) == pytest.approx(2.60, abs=0.01)
    assert analyse.momentum(3, [1] * 8) == pytest.approx(1.42, abs=0.01)


def test_today_and_unclear_items_are_not_counted():
    t = run([item(0), item(1), item(7), item(8), item(1, side="unclear")])["prompt_injection"]
    assert t["weeks"][-1]["items"] == 2
    assert [w["window_end"] for w in t["weeks"]][-1] == "2026-12-10"


def test_harm_uses_only_the_last_28_days():
    kev = dict(source="cisa_kev", zone=4, theme="agent_mcp", cve_epss={"CVE-1": 0.9})
    assert run([item(28, **kev)])["agent_mcp"]["kev_count"] == 1
    old = run([item(29, **kev)])["agent_mcp"]
    assert (old["kev_count"], old["max_epss"]) == (0, None)


def test_silent_threat_and_storm_position():
    t = run([item(1, source="cisa_kev", zone=4, theme="agent_mcp", cve_epss={"CVE-1": 0.9})])
    assert t["agent_mcp"]["silent_threat"] and t["agent_mcp"]["storm_position"] == 4
    assert t["jailbreaks"]["storm_position"] is None


def test_incomplete_source_cannot_fake_a_surge():
    items = [item(1, sid=str(n)) for n in range(20)]
    never = run(items, status={"arxiv": {"ok": False, "items": 20, "last_success": None}})["prompt_injection"]
    assert (never["attack_momentum"], never["storm_position"]) == (0, None)
    stale = run(items, status={"arxiv": {"ok": False, "items": 20, "last_success": "2026-12-08T02:00:00Z"}})
    assert stale["prompt_injection"]["attack_momentum"] == 0
    assert run(items)["prompt_injection"]["attack_momentum"] > 1


def test_new_topic_needs_only_config():
    new = {"id": "deepfakes", "label": "Deepfakes", "attack": ["deepfake"], "defence": [], "packages": []}
    assert run([item(theme="deepfakes")], [*THEMES, new])["deepfakes"]["weeks"][-1]["items"] == 1


def test_flagged_text_is_withheld_and_planted_item_not_scored():
    planted = json.loads((ROOT / "tests/safety/planted_item.json").read_text(encoding="utf-8"))
    with_it = run([item()], planted=planted)["prompt_injection"]
    without = run([item()])["prompt_injection"]
    assert planted["title"] not in json.dumps(with_it, ensure_ascii=False)
    assert with_it["evidence"][0]["flags"] == ["injection_test"]
    assert with_it["weeks"] == without["weeks"]


def snapshot(day, positions, sample=False):
    return {"sample": sample, "generated_at": f"{day}T02:00:00Z",
            "themes": [{"id": k, "storm_position": p, "breakout": b} for k, (p, b) in positions.items()]}


def test_scorecard():
    first = snapshot("2026-12-01", {"a": (1.0, True), "b": (2.0, False)})
    assert scorecard.score([first])["precision"] is None
    assert scorecard.score([first, snapshot("2026-12-02", {"a": (3.0, True)})])["precision"] is None
    later = snapshot("2026-12-08", {"a": (2.0, False), "b": (1.0, False)})
    assert scorecard.score([first, later]) == {"forecasts": 1, "hits": 1, "precision": 1.0, "base_rate": 0.5}
    assert scorecard.score([{**first, "sample": True}, later])["precision"] is None


@pytest.fixture
def risky(tmp_path):
    vuln = {"url": "https://osv.dev/x", "theme_ids": [], "epss": 0.9, "in_kev": True, "safe_version": "2"}
    theme = {"label": "L", "hype_score": 0, "harm_score": 80, "kev_count": 0, "gap": 2, "silent_threat": True,
             "attack_momentum": 2, "defence_momentum": 0}
    data = {"sample": False, "blast_radius": {"vulnerabilities": [
        {**vuln, "id": "CVE-1", "package": "a"}, {**vuln, "id": "CVE-1", "package": "b"}]},
        "themes": [{**theme, "id": "x", "label": "X", "max_epss": None}, {**theme, "id": "y", "label": "Y", "max_epss": 0.5}]}
    path = tmp_path / "data.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


def test_rules_dry_run_caps_at_three_and_files_nothing(risky, monkeypatch):
    monkeypatch.setattr(rules, "create_issue", lambda *a: pytest.fail("filed in dry run"))
    titles = [i["title"] for i in rules.run(risky)]
    assert len(titles) == 3 and titles.count("[AI Storm Watch] Exposure: CVE-1") == 1


def test_rules_skip_existing_issues(risky, monkeypatch):
    filed = []
    monkeypatch.setattr(rules, "fetch_existing_titles", lambda *a: {"[AI Storm Watch] Exposure: CVE-1"})
    monkeypatch.setattr(rules, "create_issue", lambda repo, token, issue: filed.append(issue["title"]) or 1)
    rules.run(risky, dry_run=False, repo="o/r", token="t")
    assert len(filed) == 3 and "[AI Storm Watch] Exposure: CVE-1" not in filed
