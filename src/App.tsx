// src/App.tsx
// Root component. Owns all shared state:
//   - selectedTheme: which bubble was clicked (filters all views)
//   - weekIndex: 0–11 for the 12-week slider
//   - role: active role filter
// B owns this file entirely.
import { useState, useMemo } from 'react'
import { useData } from './hooks/useData'
import { sortThemesByRole, topTwoIds } from './hooks/useRoleSortedThemes'
import { RoleFilter } from './components/RoleFilter'
import { StormMap } from './components/StormMap'
import { HypeHarmScatter } from './components/HypeHarmScatter'
import { EvidenceTimeline } from './components/EvidenceTimeline'
import { BlastRadiusTree } from './components/BlastRadiusTree'
import { Scorecard } from './components/Scorecard'
import type { Role } from './types/data'

export default function App() {
  const { data, loading, error } = useData()
  const [selectedTheme, setSelectedTheme] = useState<string | null>(null)
  const [weekIndex, setWeekIndex] = useState<number>(11)
  const [role, setRole] = useState<Role>('developer')

  const sortedThemes = useMemo(
    () => (data ? sortThemesByRole(data.themes, role) : []),
    [data, role]
  )
  const topTwo = useMemo(() => topTwoIds(sortedThemes), [sortedThemes])

  const activeTheme = useMemo(
    () => data?.themes.find((t) => t.id === selectedTheme) ?? null,
    [data, selectedTheme]
  )

  if (loading) return <div style={{ padding: 32, fontFamily: 'sans-serif' }}>Loading data…</div>
  if (error)   return <div style={{ padding: 32, color: 'red' }}>Error loading data: {error}</div>
  if (!data)   return null

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', padding: '16px 24px' }}>
      {/* Header */}
      <header style={{ marginBottom: 16 }}>
        <h1 style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.01em' }}>
          AI Storm Watch
        </h1>
        <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
          {data.sample && <span style={{ color: '#e67e22', fontWeight: 600 }}>⚠ SAMPLE DATA &nbsp;·&nbsp; </span>}
          Generated {new Date(data.generated_at).toLocaleString()} &nbsp;·&nbsp; {data.sources.length} sources
          {data.sources.some((s) => !s.ok) &&
            <span style={{ color: 'var(--danger)', marginLeft: 6 }}>⚠ Some sources failed</span>}
        </p>
      </header>

      {/* Role filter */}
      <div style={{ marginBottom: 16 }}>
        <RoleFilter selected={role} onChange={(r) => { setRole(r); setSelectedTheme(null) }} />
      </div>

      {/* Top row: Storm Map + Hype/Harm */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
        <StormMap
          themes={sortedThemes}
          weekIndex={weekIndex}
          onWeekChange={setWeekIndex}
          selectedTheme={selectedTheme}
          onSelectTheme={setSelectedTheme}
          role={role}
          topTwo={topTwo}
        />
        <HypeHarmScatter
          themes={sortedThemes}
          selectedTheme={selectedTheme}
          onSelectTheme={setSelectedTheme}
          role={role}
          topTwo={topTwo}
        />
      </div>

      {/* Theme list sidebar + Evidence timeline */}
      <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 16, marginBottom: 16 }}>
        {/* Theme list sorted by role */}
        <div className="card" style={{ alignSelf: 'start' }}>
          <h3>Themes</h3>
          <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {sortedThemes.map((t, i) => {
              const isTop2 = i < 2
              const isSelected = t.id === selectedTheme
              const isVehicleOff = role === 'vehicle' && t.id !== 'model_supply_chain' && t.id !== 'data_poisoning'
              return (
                <li
                  key={t.id}
                  onClick={() => setSelectedTheme(isSelected ? null : t.id)}
                  style={{
                    padding: '5px 8px',
                    borderRadius: 5,
                    cursor: 'pointer',
                    opacity: isVehicleOff ? 0.3 : 1,
                    background: isSelected ? '#e8f0fe' : 'transparent',
                    border: isTop2 ? '1px solid #f39c12' : '1px solid transparent',
                    fontSize: 13,
                  }}
                >
                  <span style={{ marginRight: 5 }}>
                    {t.breakout ? '🔴' : '🔵'}
                    {t.silent_threat ? '◆' : ''}
                  </span>
                  {t.label}
                  <div style={{ fontSize: 10, color: 'var(--muted)' }}>
                    harm {t.harm_score} · gap {t.gap.toFixed(2)}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>

        {/* Evidence timeline */}
        <EvidenceTimeline
          items={activeTheme?.evidence ?? []}
          themeLabel={activeTheme?.label ?? ''}
        />
      </div>

      {/* Bottom row: Blast radius + Scorecard */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 16 }}>
        <BlastRadiusTree blastRadius={data.blast_radius} />
        <Scorecard scorecard={data.scorecard} />
      </div>
    </div>
  )
}
