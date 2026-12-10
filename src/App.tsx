// src/App.tsx
import { useState, useMemo, useCallback } from 'react'
import { useData } from './hooks/useData'
import { sortThemesByRole, topTwoIds } from './hooks/useRoleSortedThemes'
import { RoleFilter } from './components/RoleFilter'
import { StormMap } from './components/StormMap'
import type { TimeGranularity } from './components/StormMap'
import { HypeHarmScatter } from './components/HypeHarmScatter'
import { EvidenceTimeline } from './components/EvidenceTimeline'
import { BlastRadiusTree } from './components/BlastRadiusTree'
import { Scorecard } from './components/Scorecard'
import type { Role } from './types/data'

function relativeTime(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime()
  const diffMins = Math.floor(diffMs / 60_000)
  if (diffMins < 1)   return 'just now'
  if (diffMins < 60)  return `${diffMins}m ago`
  const diffHrs = Math.floor(diffMins / 60)
  if (diffHrs < 24)   return `${diffHrs}h ago`
  const diffDays = Math.floor(diffHrs / 24)
  return `${diffDays}d ago`
}

export default function App() {
  const { data, loading, error, refresh, refreshing } = useData()
  const [selectedTheme, setSelectedTheme]         = useState<string | null>(null)
  const [timeGranularity, setTimeGranularity]     = useState<TimeGranularity>('week')
  const [timeIndex, setTimeIndex]                 = useState<number>(11)
  const [role, setRole]                           = useState<Role>('developer')

  const handleTimeChange = useCallback((g: TimeGranularity, idx: number) => {
    setTimeGranularity(g)
    setTimeIndex(idx)
  }, [])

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
      <header style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 16 }}>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.01em' }}>
            BOB Guard
          </h1>
          <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
            {data.sample && <span style={{ color: '#e67e22', fontWeight: 600 }}>⚠ SAMPLE DATA &nbsp;·&nbsp; </span>}
            Generated {new Date(data.generated_at).toLocaleString()} ({relativeTime(data.generated_at)}) &nbsp;·&nbsp; {data.sources.length} sources
            {data.sources.some((s) => !s.ok) &&
              <span style={{ color: 'var(--danger)', marginLeft: 6 }}>⚠ Some sources failed</span>}
          </p>
        </div>

        {/* On-demand refresh button */}
        <button
          onClick={refresh}
          disabled={refreshing}
          title="Re-run pipeline and reload latest data.json"
          style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '7px 16px', borderRadius: 6, cursor: refreshing ? 'wait' : 'pointer',
            border: '1px solid var(--border)',
            background: refreshing ? 'var(--surface)' : 'var(--accent)',
            color: refreshing ? 'var(--muted)' : '#fff',
            fontWeight: 600, fontSize: 13,
            opacity: refreshing ? 0.7 : 1,
          }}
        >
          {refreshing ? (
            <>
              <span style={{ display: 'inline-block', animation: 'spin 1s linear infinite' }}>⟳</span>
              Refreshing…
            </>
          ) : (
            <>⟳ Refresh Data</>
          )}
        </button>
      </header>

      {/* Role filter */}
      <div style={{ marginBottom: 16 }}>
        <RoleFilter selected={role} onChange={(r) => { setRole(r); setSelectedTheme(null) }} />
      </div>

      {/* Top row: Storm Map + Hype/Harm */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
        <StormMap
          themes={sortedThemes}
          timeGranularity={timeGranularity}
          timeIndex={timeIndex}
          onTimeChange={handleTimeChange}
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
        <div className="card" style={{ alignSelf: 'start' }}>
          <h3>Themes</h3>
          <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {sortedThemes.map((t, i) => {
              const isTop2 = i < 2
              const isSelected = t.id === selectedTheme
              const isVehicleOff = role === 'vehicle' && t.id !== 'model_supply_chain' && t.id !== 'data_poisoning'
              return (
                <li key={t.id}
                  onClick={() => setSelectedTheme(isSelected ? null : t.id)}
                  style={{
                    padding: '5px 8px', borderRadius: 5, cursor: 'pointer',
                    opacity: isVehicleOff ? 0.3 : 1,
                    background: isSelected ? '#e8f0fe' : 'transparent',
                    border: isTop2 ? '1px solid #f39c12' : '1px solid transparent',
                    fontSize: 13,
                  }}
                >
                  <span style={{ marginRight: 5 }}>
                    {t.breakout ? '🔴' : '🔵'}{t.silent_threat ? '◆' : ''}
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

      {/* Spin animation for refresh button */}
      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </div>
  )
}
