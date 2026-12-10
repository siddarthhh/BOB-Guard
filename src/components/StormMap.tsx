// src/components/StormMap.tsx
// D3 scatter plot: x = storm_position (zone 1–4), bubble size = harm_score,
// colour = breakout (red) vs not (blue).
// 12-week slider replaces current-window values with weeks[] entries.
// Clicking a bubble emits selectedTheme to parent.
import { useEffect, useRef } from 'react'
import * as d3 from 'd3'
import type { Theme, WeekEntry } from '../types/data'
import type { Role } from '../types/data'

interface Props {
  themes: Theme[]
  weekIndex: number          // 0–11; 11 = current window
  onWeekChange: (idx: number) => void
  selectedTheme: string | null
  onSelectTheme: (id: string | null) => void
  role: Role
  topTwo: Set<string>
}

/** Returns the data point to plot for a theme at a given week index. */
function getPoint(theme: Theme, weekIndex: number): { storm_position: number | null; harm_score: number; hype_score: number; breakout: boolean } {
  if (weekIndex === 11) {
    return {
      storm_position: theme.storm_position,
      harm_score: theme.harm_score,
      hype_score: theme.hype_score,
      breakout: theme.breakout,
    }
  }
  const w: WeekEntry = theme.weeks[weekIndex]!
  return {
    storm_position: w.storm_position,
    harm_score: w.harm_score,
    hype_score: w.hype_score,
    breakout: w.attack_momentum > 1,
  }
}

/** Returns opacity for a theme bubble based on role. */
function themeOpacity(theme: Theme, role: Role, selectedTheme: string | null): number {
  if (selectedTheme && theme.id !== selectedTheme) return 0.2
  const dim = isOffRole(theme.id, role)
  return dim ? 0.3 : 1
}

function isOffRole(id: string, role: Role): boolean {
  if (role === 'vehicle') return id !== 'model_supply_chain' && id !== 'data_poisoning'
  return false
}

const W = 480, H = 300, MARGIN = { top: 20, right: 20, bottom: 40, left: 40 }

export function StormMap({ themes, weekIndex, onWeekChange, selectedTheme, onSelectTheme, role, topTwo }: Props) {
  const svgRef = useRef<SVGSVGElement>(null)

  useEffect(() => {
    if (!svgRef.current) return
    const svg = d3.select(svgRef.current)
    svg.selectAll('*').remove()

    const width  = W - MARGIN.left - MARGIN.right
    const height = H - MARGIN.top  - MARGIN.bottom

    const g = svg.append('g').attr('transform', `translate(${MARGIN.left},${MARGIN.top})`)

    // Scales
    const xScale = d3.scaleLinear().domain([1, 4]).range([0, width])
    const rScale = d3.scaleSqrt().domain([0, 100]).range([4, 24])

    // Axes
    g.append('g').attr('transform', `translate(0,${height})`)
      .call(d3.axisBottom(xScale).ticks(3).tickValues([1, 2, 3, 4])
        .tickFormat((d) => `Zone ${d}`))
      .selectAll('text').style('font-size', '11px')

    g.append('text')
      .attr('x', width / 2).attr('y', height + 36)
      .attr('text-anchor', 'middle').style('font-size', '11px').style('fill', '#57606a')
      .text('← Research (Zone 1)   Active Exploit (Zone 4) →')

    // Zone background bands
    const zoneColors = ['#f0f9ff', '#e8f4fd', '#fef9ec', '#fef2f2']
    for (let z = 1; z <= 4; z++) {
      g.append('rect')
        .attr('x', xScale(z - 0.5)).attr('y', 0)
        .attr('width', xScale(z + 0.5) - xScale(z - 0.5))
        .attr('height', height)
        .attr('fill', zoneColors[z - 1] ?? '#f7f8fa')
        .attr('opacity', 0.5)
    }

    // Bubbles
    const points = themes.map((t) => ({ theme: t, ...getPoint(t, weekIndex) }))
      .filter((p) => p.storm_position !== null)

    g.selectAll('circle')
      .data(points)
      .join('circle')
      .attr('cx', (d) => xScale(d.storm_position!))
      .attr('cy', height / 2)
      .attr('r', (d) => rScale(d.harm_score))
      .attr('fill', (d) => d.breakout ? '#e74c3c' : '#3b82d4')
      .attr('opacity', (d) => themeOpacity(d.theme, role, selectedTheme))
      .attr('stroke', (d) => topTwo.has(d.theme.id) ? '#f39c12' : '#fff')
      .attr('stroke-width', (d) => topTwo.has(d.theme.id) ? 3 : 1.5)
      .style('cursor', 'pointer')
      .on('click', (_, d) => {
        onSelectTheme(selectedTheme === d.theme.id ? null : d.theme.id)
      })

    // Labels
    g.selectAll('text.label')
      .data(points)
      .join('text')
      .attr('class', 'label')
      .attr('x', (d) => xScale(d.storm_position!))
      .attr('y', (d) => height / 2 - rScale(d.harm_score) - 4)
      .attr('text-anchor', 'middle')
      .style('font-size', '10px')
      .style('fill', 'var(--text)')
      .style('pointer-events', 'none')
      .style('opacity', (d) => themeOpacity(d.theme, role, selectedTheme))
      .text((d) => d.theme.label)

  }, [themes, weekIndex, selectedTheme, role, topTwo, onSelectTheme])

  const weekLabel = weekIndex === 11
    ? 'Current week'
    : `Week ending ${themes[0]?.weeks[weekIndex]?.window_end ?? ''}`

  return (
    <div className="card">
      <h2>Storm Map</h2>
      <p style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 8 }}>
        Bubble size = harm score &nbsp;·&nbsp; <span style={{ color: '#e74c3c' }}>●</span> Breakout &nbsp;·&nbsp; <span style={{ color: '#3b82d4' }}>●</span> No breakout &nbsp;·&nbsp; <span style={{ color: '#f39c12' }}>◯</span> Top 2 for role
      </p>
      <svg ref={svgRef} width={W} height={H} />
      <div style={{ marginTop: 12 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)' }}>
          12-week slider: <strong>{weekLabel}</strong>
        </label>
        <input
          type="range" min={0} max={11} value={weekIndex}
          onChange={(e) => onWeekChange(Number(e.target.value))}
          style={{ width: '100%', marginTop: 4 }}
        />
      </div>
    </div>
  )
}
