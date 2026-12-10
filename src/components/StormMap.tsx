// src/components/StormMap.tsx
// D3 scatter plot: x = storm_position (zone 1–4), y = harm_score (spread),
// bubble size = harm_score, colour = breakout.
// Hierarchical time filter: Day / Week / Month / Year.
// Clicking a bubble emits selectedTheme to parent.
import { useEffect, useRef } from 'react'
import * as d3 from 'd3'
import type { Theme, WeekEntry } from '../types/data'
import type { Role } from '../types/data'

export type TimeGranularity = 'day' | 'week' | 'month' | 'year'

interface Props {
  themes: Theme[]
  timeGranularity: TimeGranularity
  timeIndex: number
  onTimeChange: (granularity: TimeGranularity, index: number) => void
  selectedTheme: string | null
  onSelectTheme: (id: string | null) => void
  role: Role
  topTwo: Set<string>
}

/** For a given granularity, how many steps back does week index map to? */
function getWeekIndex(granularity: TimeGranularity, index: number): number {
  // weeks[] has 12 entries (index 0=oldest, 11=current)
  switch (granularity) {
    case 'day':
      // 7 day slots within the current week (index 11)
      return 11
    case 'week':
      // index 0–11 directly maps to weeks[]
      return Math.min(index, 11)
    case 'month':
      // 3 months back: each month ≈ 4 weeks; index 0=current month, 1=1mo, 2=2mo
      return Math.max(0, 11 - index * 4)
    case 'year':
      // Single "year" view = current window
      return 11
  }
}

/** Returns the data point to plot for a theme at a given week index. */
function getPoint(theme: Theme, weekIdx: number): { storm_position: number | null; harm_score: number; hype_score: number; breakout: boolean } {
  if (weekIdx >= 11) {
    return { storm_position: theme.storm_position, harm_score: theme.harm_score, hype_score: theme.hype_score, breakout: theme.breakout }
  }
  const w: WeekEntry = theme.weeks[weekIdx]!
  return { storm_position: w.storm_position, harm_score: w.harm_score, hype_score: w.hype_score, breakout: w.attack_momentum > 1 }
}

function themeOpacity(theme: Theme, role: Role, selectedTheme: string | null): number {
  if (selectedTheme && theme.id !== selectedTheme) return 0.2
  if (role === 'vehicle' && theme.id !== 'model_supply_chain' && theme.id !== 'data_poisoning') return 0.3
  return 1
}

/** Build time steps labels for a given granularity */
function getTimeSteps(granularity: TimeGranularity, themes: Theme[]): string[] {
  const weeks = themes[0]?.weeks ?? []
  switch (granularity) {
    case 'day':
      return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    case 'week':
      return weeks.map((w) => w.window_end)
    case 'month': {
      // Group last 12 weeks into 3 months (4 weeks each)
      const months: string[] = []
      for (let m = 0; m < 3; m++) {
        const idx = Math.max(0, 11 - m * 4)
        const w = weeks[idx]
        months.unshift(w ? w.window_end.slice(0, 7) : `Month ${m + 1}`)
      }
      return months
    }
    case 'year':
      return ['Last 12 weeks']
  }
}

const W = 640, H = 340, MARGIN = { top: 24, right: 24, bottom: 50, left: 48 }

const GRANULARITIES: { id: TimeGranularity; label: string }[] = [
  { id: 'day',   label: 'Day'   },
  { id: 'week',  label: 'Week'  },
  { id: 'month', label: 'Month' },
  { id: 'year',  label: 'Year'  },
]

export function StormMap({ themes, timeGranularity, timeIndex, onTimeChange, selectedTheme, onSelectTheme, role, topTwo }: Props) {
  const svgRef    = useRef<SVGSVGElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)

  const weekIdx   = getWeekIndex(timeGranularity, timeIndex)
  const timeSteps = getTimeSteps(timeGranularity, themes)
  const maxIndex  = timeSteps.length - 1

  useEffect(() => {
    if (!svgRef.current) return
    const svg = d3.select(svgRef.current)
    svg.selectAll('*').remove()

    const width  = W - MARGIN.left - MARGIN.right
    const height = H - MARGIN.top  - MARGIN.bottom
    const g = svg.append('g').attr('transform', `translate(${MARGIN.left},${MARGIN.top})`)

    // Scales
    const xScale = d3.scaleLinear().domain([0.8, 4.2]).range([0, width])
    const yScale = d3.scaleLinear().domain([0, 105]).range([height, 0])
    const rScale = d3.scaleSqrt().domain([0, 100]).range([6, 26])

    // Zone background bands
    const zoneColors = ['#f0f9ff', '#e8f4fd', '#fef9ec', '#fef2f2']
    const zoneLabels = ['Zone 1\nResearch', 'Zone 2\nCommunity', 'Zone 3\nAdvisory', 'Zone 4\nActive exploit']
    for (let z = 1; z <= 4; z++) {
      const x0 = xScale(z - 0.5), x1 = xScale(z + 0.5)
      g.append('rect')
        .attr('x', x0).attr('y', 0)
        .attr('width', x1 - x0).attr('height', height)
        .attr('fill', zoneColors[z - 1] ?? '#f7f8fa').attr('opacity', 0.6)
      g.append('text')
        .attr('x', (x0 + x1) / 2).attr('y', height + 28)
        .attr('text-anchor', 'middle').style('font-size', '10px').style('fill', '#57606a')
        .text(zoneLabels[z - 1] ?? '')
    }

    // Axes
    g.append('g').call(d3.axisLeft(yScale).ticks(5).tickFormat((d) => `${d}`))
      .selectAll('text').style('font-size', '10px')
    g.append('text')
      .attr('transform', 'rotate(-90)')
      .attr('x', -height / 2).attr('y', -36)
      .attr('text-anchor', 'middle').style('font-size', '10px').style('fill', '#57606a')
      .text('Harm score →')

    // Data points
    const points = themes
      .map((t) => ({ theme: t, ...getPoint(t, weekIdx) }))
      .filter((p) => p.storm_position !== null)

    // Bubbles
    g.selectAll('circle.bubble')
      .data(points)
      .join('circle')
      .attr('class', 'bubble')
      .attr('cx', (d) => xScale(d.storm_position!))
      .attr('cy', (d) => yScale(d.harm_score))
      .attr('r',  (d) => rScale(d.harm_score))
      .attr('fill', (d) => d.breakout ? '#e74c3c' : '#3b82d4')
      .attr('opacity', (d) => themeOpacity(d.theme, role, selectedTheme))
      .attr('stroke', (d) => topTwo.has(d.theme.id) ? '#f39c12' : '#fff')
      .attr('stroke-width', (d) => topTwo.has(d.theme.id) ? 3 : 1.5)
      .style('cursor', 'pointer')
      .on('mouseover', (event, d) => {
        if (!tooltipRef.current) return
        const rect = svgRef.current!.getBoundingClientRect()
        tooltipRef.current.style.display = 'block'
        tooltipRef.current.style.left = `${event.clientX - rect.left + 12}px`
        tooltipRef.current.style.top  = `${event.clientY - rect.top  - 10}px`
        tooltipRef.current.innerHTML =
          `<strong>${d.theme.label}</strong><br/>` +
          `harm ${d.harm_score} · hype ${d.hype_score}<br/>` +
          `${d.breakout ? '🔴 Breakout' : '🔵 No breakout'}<br/>` +
          `zone pos ${d.storm_position?.toFixed(2)}`
      })
      .on('mouseout', () => {
        if (tooltipRef.current) tooltipRef.current.style.display = 'none'
      })
      .on('click', (_, d) => {
        onSelectTheme(selectedTheme === d.theme.id ? null : d.theme.id)
      })

    // Labels — offset to avoid bubble overlap
    g.selectAll('text.label')
      .data(points)
      .join('text')
      .attr('class', 'label')
      .attr('x', (d) => xScale(d.storm_position!))
      .attr('y', (d) => yScale(d.harm_score) - rScale(d.harm_score) - 5)
      .attr('text-anchor', 'middle')
      .style('font-size', '10px')
      .style('font-weight', (d) => topTwo.has(d.theme.id) ? '600' : '400')
      .style('fill', 'var(--text)')
      .style('pointer-events', 'none')
      .style('opacity', (d) => String(themeOpacity(d.theme, role, selectedTheme)))
      .text((d) => d.theme.label)

  }, [themes, weekIdx, selectedTheme, role, topTwo, onSelectTheme])

  const currentLabel = timeGranularity === 'year'
    ? 'Full year view (12 weeks)'
    : timeGranularity === 'day'
    ? `Day view — ${timeSteps[timeIndex] ?? ''} of current week`
    : timeSteps[timeIndex] ?? ''

  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <h2 style={{ margin: 0 }}>Storm Map</h2>
        {/* Granularity tabs */}
        <div style={{ display: 'flex', gap: 4 }}>
          {GRANULARITIES.map((g) => (
            <button key={g.id}
              onClick={() => onTimeChange(g.id, g.id === 'year' ? 0 : maxIndex)}
              style={{
                padding: '3px 10px', borderRadius: 4, fontSize: 12, cursor: 'pointer',
                border: '1px solid var(--border)',
                background: timeGranularity === g.id ? 'var(--accent)' : 'var(--surface)',
                color: timeGranularity === g.id ? '#fff' : 'var(--text)',
                fontWeight: timeGranularity === g.id ? 600 : 400,
              }}
            >{g.label}</button>
          ))}
        </div>
      </div>

      <p style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 8 }}>
        Size = harm score &nbsp;·&nbsp;
        <span style={{ color: '#e74c3c' }}>●</span> Breakout &nbsp;·&nbsp;
        <span style={{ color: '#3b82d4' }}>●</span> No breakout &nbsp;·&nbsp;
        <span style={{ color: '#f39c12' }}>◯</span> Top 2 for role
      </p>

      {/* SVG + tooltip wrapper */}
      <div style={{ position: 'relative', display: 'inline-block' }}>
        <svg ref={svgRef} width={W} height={H} />
        <div ref={tooltipRef} style={{
          display: 'none', position: 'absolute', pointerEvents: 'none',
          background: '#fff', border: '1px solid var(--border)', borderRadius: 6,
          padding: '6px 10px', fontSize: 12, lineHeight: 1.5,
          boxShadow: '0 2px 8px rgba(0,0,0,0.12)', zIndex: 10,
          whiteSpace: 'nowrap',
        }} />
      </div>

      {/* Time slider */}
      {timeGranularity !== 'year' && (
        <div style={{ marginTop: 8 }}>
          <label style={{ fontSize: 12, color: 'var(--muted)' }}>
            {timeGranularity === 'day' ? 'Day' : timeGranularity === 'week' ? 'Week' : 'Month'}:
            &nbsp;<strong>{currentLabel}</strong>
          </label>
          <input
            type="range" min={0} max={maxIndex} value={timeIndex}
            onChange={(e) => onTimeChange(timeGranularity, Number(e.target.value))}
            style={{ width: '100%', marginTop: 4 }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--muted)', marginTop: 2 }}>
            <span>{timeSteps[0]}</span>
            <span>{timeSteps[timeSteps.length - 1]}</span>
          </div>
        </div>
      )}
    </div>
  )
}
