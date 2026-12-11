import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppData } from './types/data';
import StormMap from './components/StormMap';
import SampleBanner from './components/SampleBanner';
import HypeHarmScatter from './components/HypeHarmScatter';
import MomentumChart from './components/MomentumChart';
import BlastRadiusTree from './components/BlastRadiusTree';
import EvidenceTimeline from './components/EvidenceTimeline';
import Scorecard from './components/Scorecard';
import RoleFilter, { Role, sortedThemes, dimmedIds } from './components/RoleFilter';
import SourcesPanel from './components/SourcesPanel';
import RefreshControl from './components/RefreshControl';
import Intro, { DOCS_URL, REPO_URL } from './components/Intro';

const WEEK_COUNT = 12;

function SectionCard({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div style={S.card}>
      <div style={S.cardHead}>
        <h3 style={S.cardTitle}>{title}</h3>
        {hint && <p style={S.cardHint}>{hint}</p>}
      </div>
      <div style={S.cardBody}>{children}</div>
    </div>
  );
}

export default function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [weekIndex, setWeekIndex] = useState<number>(WEEK_COUNT - 1);
  const [playing, setPlaying] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [role, setRole] = useState<Role>('developer');
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadData = useCallback(() => {
    fetch(`${import.meta.env.BASE_URL}data.json`, { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d: AppData) => setData(d))
      .catch(err => setError(String(err)));
  }, []);
  useEffect(loadData, [loadData]);

  useEffect(() => {
    if (playing) {
      intervalRef.current = setInterval(() => {
        setWeekIndex(prev => {
          const next = prev + 1;
          if (next >= WEEK_COUNT) { setPlaying(false); return WEEK_COUNT - 1; }
          return next;
        });
      }, 700);
    } else {
      if (intervalRef.current) clearInterval(intervalRef.current);
    }
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [playing]);

  const handleSelect = useCallback((id: string | null) => setSelectedId(id), []);

  const projectThemes = useMemo(
    () => new Set(data?.blast_radius.vulnerabilities.flatMap(v => v.theme_ids) ?? []),
    [data],
  );

  if (error && !data) {
    return <div style={S.loading}>Could not load data.json ({error}). Run: python analysis/analyse.py</div>;
  }
  if (!data) {
    return <div style={S.loading}>Loading AI Storm Watch…</div>;
  }

  const currentWeekLabel = data.themes[0]?.weeks[weekIndex]?.window_end ?? '';
  const selectedTheme = selectedId ? data.themes.find(t => t.id === selectedId) : null;

  // Role-ordered themes and dimmed set
  const orderedThemes = sortedThemes(data.themes, role, projectThemes);
  const roleDimmed = dimmedIds(data.themes, role, projectThemes);

  // For storm map / scatter: merged dim — role-dimmed unless it's the selected one
  function isDimmed(id: string): boolean {
    if (selectedId !== null) return selectedId !== id;
    return roleDimmed.has(id);
  }

  function handlePlay() {
    if (playing) { setPlaying(false); return; }
    if (weekIndex >= WEEK_COUNT - 1) setWeekIndex(0);
    setPlaying(true);
  }

  return (
    <div style={S.root}>
      {data.sample && <SampleBanner generatedAt={data.generated_at} />}

      <div style={{ paddingTop: data.sample ? 48 : 0 }}>
        {/* ── Header ── */}
        <header style={S.header}>
          <div style={S.headerLeft}>
            <span style={S.radarIcon}>⬡</span>
            <div>
              <h1 style={S.title}>AI Storm Watch</h1>
              <p style={S.subtitle}>AI threat forecast · {new Date(data.generated_at).toDateString()}</p>
            </div>
          </div>
          <div style={S.headerRight}>
            <RefreshControl generatedAt={data.generated_at} onNewData={loadData} />
            {selectedTheme && (
              <div style={S.selectionBar}>
                <span style={S.selLabel}>Filter: <strong>{selectedTheme.label}</strong></span>
                <button style={S.clearBtn} onClick={() => setSelectedId(null)}>✕ Clear</button>
              </div>
            )}
            <div style={S.sourceStatus}>
              {data.sources.map(s => (
                <span key={s.name} style={{ ...S.sourcePill, background: s.ok ? '#1a3d1a' : '#3d1a1a', borderColor: s.ok ? '#2a6a2a' : '#6a2a2a' }}>
                  <span style={{ color: s.ok ? '#5dfc5d' : '#fc5d5d', marginRight: 4 }}>{s.ok ? '●' : '✕'}</span>
                  {s.name.replace(/_/g, ' ')}
                </span>
              ))}
            </div>
          </div>
        </header>

        {/* ── What this is ── */}
        <section style={S.section}>
          <Intro data={data} />
        </section>

        {/* ── Role filter ── */}
        <section style={S.section}>
          <SectionCard title="⬡ ROLE VIEW" hint="Pick a role to put the threats that matter most to it first.">
            <RoleFilter
              themes={data.themes}
              role={role}
              projectThemes={projectThemes}
              selectedId={selectedId}
              onSelect={handleSelect}
              onRoleChange={r => { setRole(r); setSelectedId(null); }}
            />
          </SectionCard>
        </section>

        {/* ── Storm Map ── */}
        <section style={S.section}>
          <SectionCard title="⬡ STORM MAP" hint="Further right is closer to real attacks. Press play to watch the last 12 weeks, or select a storm to filter every view.">
            <div style={S.weekBadgeRow}>
              <span style={S.weekBadge}>Week {weekIndex + 1} of {WEEK_COUNT} · {currentWeekLabel}</span>
            </div>
            <StormMap
              themes={orderedThemes}
              weekIndex={weekIndex}
              selectedId={selectedId}
              onSelect={handleSelect}
              dimmedOverride={id => isDimmed(id)}
            />
            <div style={S.controls}>
              <button
                style={{ ...S.playBtn, background: playing ? '#7c1d1d' : '#1a3a5c' }}
                onClick={handlePlay}
              >
                {playing ? '⏸ PAUSE' : '▶ PLAY'}
              </button>
              <div style={S.sliderWrap}>
                <span style={S.sliderLabel}>Wk 1</span>
                <input
                  type="range" min={0} max={WEEK_COUNT - 1} step={1} value={weekIndex}
                  onChange={e => { setPlaying(false); setWeekIndex(Number(e.target.value)); }}
                  style={S.slider}
                />
                <span style={S.sliderLabel}>Wk {WEEK_COUNT}</span>
              </div>
              <div style={S.weekMarks}>
                {data.themes[0]?.weeks.map((w, i) => (
                  <button
                    key={w.window_end}
                    onClick={() => { setPlaying(false); setWeekIndex(i); }}
                    style={{ ...S.weekMark, background: i === weekIndex ? '#3b82d4' : '#1a2a3a', color: i === weekIndex ? '#fff' : '#7ab8e0' }}
                    title={w.window_end}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>
            </div>
          </SectionCard>
        </section>

        {/* ── Second row: Hype/Harm scatter + Momentum chart ── */}
        <section style={{ ...S.section, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 440px), 1fr))', gap: 16 }}>
          <SectionCard title="⬡ HYPE vs HARM" hint="Top left is the dangerous corner: high harm, little attention. Scores rank the themes against each other.">
            <HypeHarmScatter
              themes={data.themes}
              weekIndex={weekIndex}
              selectedId={selectedId}
              onSelect={handleSelect}
              dimmedOverride={id => isDimmed(id)}
            />
          </SectionCard>

          <SectionCard
            title={selectedTheme ? `⬡ ATTACK vs DEFENCE — ${selectedTheme.label}` : '⬡ ATTACK vs DEFENCE — all themes'}
            hint="Where the orange line is above the blue one, attack activity is growing faster than defence."
          >
            <MomentumChart
              themes={data.themes}
              selectedId={selectedId}
            />
          </SectionCard>
        </section>

        {/* ── Third row: Blast radius + Evidence ── */}
        <section style={{ ...S.section, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 440px), 1fr))', gap: 16 }}>
          <SectionCard title="⬡ BLAST RADIUS — demo project" hint="An example AI assistant with old versions on purpose. Open a package to see what it brings along.">
            <BlastRadiusTree blastRadius={data.blast_radius} selectedId={selectedId} />
          </SectionCard>

          <SectionCard
            title={selectedTheme ? `⬡ EVIDENCE — ${selectedTheme.label}` : '⬡ EVIDENCE — all themes'}
            hint="Text from the internet is never trusted. The red item is a prompt injection we planted to test the filter."
          >
            <div style={S.evidenceScroll}>
              <EvidenceTimeline themes={data.themes} selectedId={selectedId} />
            </div>
          </SectionCard>
        </section>

        {/* ── Theme summary cards ── */}
        <section style={S.section}>
          <div style={S.sectionHead}>
            Themes — Week {weekIndex + 1}
            {selectedId && (
              <button style={S.clearBtn} onClick={() => setSelectedId(null)}>✕ Clear filter</button>
            )}
          </div>
          <div style={S.themeGrid}>
            {orderedThemes.map((t, i) => {
              const w = t.weeks[weekIndex];
              if (!w) return null;
              const dimmed = isDimmed(t.id);
              const isTop2 = i < 2;
              const silent = w.hype_score < 50 && w.harm_score >= 50; // for the week shown; breakout is only known for the latest
              const gapSign = w.gap >= 0 ? '+' : '';
              const gapColor = w.gap > 0.5 ? '#ff8800' : w.gap < -0.2 ? '#44aacc' : '#cccccc';
              return (
                <div
                  key={t.id}
                  onClick={() => handleSelect(selectedId === t.id ? null : t.id)}
                  style={{
                    ...S.themeCard,
                    border: silent ? '1.5px solid #ff8800' : selectedId === t.id ? '1.5px solid #3b82d4' : isTop2 ? '1.5px solid #2a4a7a' : '1px solid #1e3a5a',
                    opacity: dimmed ? 0.5 : 1,
                    cursor: 'pointer',
                  }}
                >
                  <div style={S.themeCardHead}>
                    {isTop2 && <span style={S.topBadge}>#{i + 1}</span>}
                    <span style={S.themeLabel}>{t.label}</span>
                    {silent && <span style={S.silentBadge}>SILENT THREAT</span>}
                    {t.breakout && weekIndex === t.weeks.length - 1 && <span style={S.breakoutBadge}>BREAKOUT</span>}
                  </div>
                  <div style={S.themeStats}>
                    {[
                      ['Gap', `${gapSign}${w.gap.toFixed(2)}`, gapColor],
                      ['Items', String(w.items), '#a8d8f8'],
                      ['Attack', w.attack_momentum.toFixed(2), '#ff8855'],
                      ['Defence', w.defence_momentum.toFixed(2), '#44aacc'],
                      ['Position', w.storm_position?.toFixed(2) ?? '—', '#a8d8f8'],
                      ['Hype', String(w.hype_score), '#a8d8f8'],
                      ['Harm', String(w.harm_score), '#a8d8f8'],
                      ...(t.kev_count > 0 && weekIndex === t.weeks.length - 1 ? [['KEV', String(t.kev_count), '#ff4444']] : []),
                    ].map(([label, val, color]) => (
                      <div key={label} style={S.stat}>
                        <span style={S.statLabel}>{label}</span>
                        <span style={{ ...S.statVal, color: color as string }}>{val}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* ── Scorecard: hidden until there is enough history to score a forecast ── */}
        {data.scorecard.precision !== null && (
          <section style={S.section}>
            <SectionCard title="⬡ FORECAST SCORECARD">
              <Scorecard scorecard={data.scorecard} />
            </SectionCard>
          </section>
        )}

        {/* ── Data sources ── */}
        <section style={S.section}>
          <SectionCard title="⬡ DATA SOURCES">
            <SourcesPanel sources={data.sources} generatedAt={data.generated_at} />
          </SectionCard>
        </section>

        <footer style={S.footer}>
          AI Storm Watch by BOB-Guard ·{' '}
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer" style={S.footerLink}>GitHub</a> ·{' '}
          <a href={DOCS_URL} target="_blank" rel="noopener noreferrer" style={S.footerLink}>How it works</a>
          <br />
          Early-warning signals from public data, not a guarantee of safety.
        </footer>
      </div>
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  root: {
    minHeight: '100vh',
    background: '#060e18',
    color: '#c8dff0',
    fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif',
    fontSize: '16px',
    lineHeight: 1.5,
  },
  loading: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: '#060e18', color: '#7ab8e0', fontSize: '20px' },
  header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, padding: '20px clamp(12px, 2.5vw, 32px) 16px', borderBottom: '1px solid #1e3a5a', background: '#060e18' },
  headerLeft: { display: 'flex', alignItems: 'center', gap: 14 },
  headerRight: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 },
  radarIcon: { fontSize: 44, color: '#3b82d4', lineHeight: 1 },
  title: { margin: 0, fontSize: '28px', fontWeight: 800, color: '#e8f4ff', letterSpacing: '-0.01em' },
  subtitle: { margin: 0, fontSize: '15px', color: '#5588aa' },
  selectionBar: { display: 'flex', alignItems: 'center', gap: 10, background: '#0d2240', border: '1px solid #3b82d4', borderRadius: 6, padding: '6px 14px', fontSize: '15px', color: '#a8d8f8' },
  selLabel: { fontSize: '15px', color: '#a8d8f8' },
  clearBtn: { padding: '5px 14px', border: '1px solid #3b82d4', borderRadius: 4, background: '#0d1e34', color: '#7ab8e0', fontSize: '14px', fontWeight: 700, cursor: 'pointer', letterSpacing: '0.02em' },
  sourceStatus: { display: 'flex', flexWrap: 'wrap', gap: 6 },
  sourcePill: { padding: '4px 10px', borderRadius: 4, border: '1px solid', fontSize: '13px', color: '#a0c0d8' },
  section: { padding: '20px clamp(12px, 2.5vw, 32px) 0' },
  card: { background: '#0a1a2e', border: '1px solid #1e3a5a', borderRadius: 8, overflow: 'hidden' },
  cardHead: { padding: '10px 18px', borderBottom: '1px solid #1e3a5a', background: '#080f1a' },
  cardTitle: { margin: 0, fontSize: '15px', fontWeight: 700, color: '#7ab8e0', letterSpacing: '0.07em' },
  cardHint: { margin: '2px 0 0', fontSize: '14px', color: '#8aaccf' },
  cardBody: { padding: '0' },
  weekBadgeRow: { padding: '8px 18px 0', display: 'flex' },
  weekBadge: { fontSize: '14px', fontWeight: 500, color: '#3b82d4', background: '#0d1e34', padding: '2px 10px', borderRadius: 4, border: '1px solid #1e3a5a' },
  controls: { padding: '12px 24px 14px', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 16, borderTop: '1px solid #1e3a5a', background: '#080f1a' },
  playBtn: { padding: '8px 22px', border: 'none', borderRadius: 5, color: '#e8f4ff', fontSize: '16px', fontWeight: 700, cursor: 'pointer', letterSpacing: '0.06em' },
  sliderWrap: { display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 240px' },
  sliderLabel: { color: '#5588aa', fontSize: '14px', whiteSpace: 'nowrap' },
  slider: { flex: 1, accentColor: '#3b82d4', cursor: 'pointer', height: 4 },
  weekMarks: { display: 'flex', gap: 4, flexWrap: 'wrap' },
  weekMark: { width: 28, height: 28, border: '1px solid #1e3a5a', borderRadius: 4, cursor: 'pointer', fontSize: '13px', fontWeight: 600 },
  sectionHead: { display: 'flex', alignItems: 'center', gap: 16, margin: '0 0 14px', fontSize: '18px', fontWeight: 700, color: '#7ab8e0', letterSpacing: '0.04em' },
  themeGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))', gap: 12 },
  themeCard: { background: '#0a1a2e', borderRadius: 7, padding: '12px 14px', transition: 'opacity 0.2s' },
  themeCardHead: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' },
  topBadge: { fontSize: '11px', fontWeight: 700, background: '#0d2240', color: '#3b82d4', padding: '2px 7px', borderRadius: 3, border: '1px solid #3b82d4' },
  themeLabel: { fontSize: '17px', fontWeight: 700, color: '#d8eeff' },
  silentBadge: { fontSize: '11px', fontWeight: 700, background: '#3d1f00', color: '#ff9944', padding: '2px 7px', borderRadius: 3, border: '1px solid #ff8800' },
  breakoutBadge: { fontSize: '11px', fontWeight: 700, background: '#3d0000', color: '#ff4444', padding: '2px 7px', borderRadius: 3, border: '1px solid #ff2200' },
  themeStats: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px 12px' },
  stat: { display: 'flex', flexDirection: 'column' },
  statLabel: { fontSize: '11px', color: '#7aa0bc', textTransform: 'uppercase', letterSpacing: '0.05em' },
  statVal: { fontSize: '17px', fontWeight: 700 },
  evidenceScroll: { maxHeight: 360, overflowY: 'auto', padding: '12px 14px' },
  footer: { padding: '20px 16px', marginTop: 24, borderTop: '1px solid #1e3a5a', color: '#7aa0bc', fontSize: '14px', textAlign: 'center' },
  footerLink: { color: '#7ab8e0' },
};
