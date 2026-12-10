// src/components/HypeHarmScatter.tsx
// x = hype_score, y = harm_score.
// Distinct marker (diamond) for silent_threat themes.
// Off-role themes dimmed to 30% opacity. Top 2 outlined.
import { useEffect, useRef } from 'react'
import * as d3 from 'd3'
import type { Theme, Role } from '../types/data'

interface Props {
  themes: Theme[]
  selectedTheme: string | null
  onSelectTheme: (id: string | null) => void
  role: Role
  topTwo: Set<string>
}

const W = 420, H = 300, M = { top: 20, right: 20, bottom: 44, left: 44 }

function isOffRole(id: string, role: Role): boolean {
  if (role === 'vehicle') return id !== 'model_supply_chain' && id !== 'data_poisoning'
  return false
}

// Diamond path generator centred at (cx, cy) with half-size s
function diamond(cx: number, cy: number, s: number): string {
  return `M${cx},${cy - s} L${cx + s},${cy} L${cx},${cy + s} L${cx - s},${cy} Z`
}

export function HypeHarmScatter({ themes, selectedTheme, onSelectTheme, role, topTwo }: Props) {
  const svgRef = useRef<SVGSVGElement>(null)

  useEffect(() => {
    if (!svgRef.current) return
    const svg = d3.select(svgRef.current)
    svg.selectAll('*').remove()

    const w = W - M.left - M.right
    const h = H - M.top - M.bottom
    const g = svg.append('g').attr('transform', `translate(${M.left},${M.top})`)

    const x = d3.scaleLinear().domain([0, 100]).range([0, w])
    const y = d3.scaleLinear().domain([0, 100]).range([h, 0])

    // Axes
    g.append('g').attr('transform', `translate(0,${h})`).call(d3.axisBottom(x).ticks(5))
    g.append('g').call(d3.axisLeft(y).ticks(5))

    // Axis labels
    g.append('text').attr('x', w / 2).attr('y', h + 36)
      .attr('text-anchor', 'middle').style('font-size', '11px').style('fill', '#57606a')
      .text('Hype score (HN buzz) →')
    g.append('text').attr('transform', 'rotate(-90)')
      .attr('y', -32).attr('x', -h / 2)
      .attr('text-anchor', 'middle').style('font-size', '11px').style('fill', '#57606a')
      .text('Harm score (EPSS + KEV) →')

    // Silent-threat quadrant shading (low hype, high harm)
    g.append('rect')
      .attr('x', 0).attr('y', 0)
      .attr('width', x(50)).attr('height', y(50))
      .attr('fill', '#fdf0ff').attr('opacity', 0.5)
    g.append('text')
      .attr('x', x(2)).attr('y', y(52))
      .style('font-size', '10px').style('fill', '#9b59b6')
      .text('Silent threat zone')

    // Threshold lines
    g.append('line').attr('x1', x(50)).attr('x2', x(50)).attr('y1', 0).attr('y2', h)
      .attr('stroke', '#ccc').attr('stroke-dasharray', '4,3')
    g.append('line').attr('x1', 0).attr('x2', w).attr('y1', y(50)).attr('y2', y(50))
      .attr('stroke', '#ccc').attr('stroke-dasharray', '4,3')

    // Points
    themes.forEach((t) => {
      const cx = x(t.hype_score)
      const cy = y(t.harm_score)
      const opacity = selectedTheme && t.id !== selectedTheme ? 0.15
        : isOffRole(t.id, role) ? 0.3 : 1
      const stroke = topTwo.has(t.id) ? '#f39c12' : (t.silent_threat ? '#9b59b6' : '#fff')
      const strokeW = topTwo.has(t.id) ? 3 : (t.silent_threat ? 2 : 1.5)

      if (t.silent_threat) {
        // Diamond marker
        g.append('path')
          .attr('d', diamond(cx, cy, 10))
          .attr('fill', '#9b59b6').attr('opacity', opacity)
          .attr('stroke', stroke).attr('stroke-width', strokeW)
          .style('cursor', 'pointer')
          .on('click', () => onSelectTheme(selectedTheme === t.id ? null : t.id))
      } else {
        g.append('circle')
          .attr('cx', cx).attr('cy', cy).attr('r', 8)
          .attr('fill', '#3b82d4').attr('opacity', opacity)
          .attr('stroke', stroke).attr('stroke-width', strokeW)
          .style('cursor', 'pointer')
          .on('click', () => onSelectTheme(selectedTheme === t.id ? null : t.id))
      }

      // Label
      g.append('text')
        .attr('x', cx).attr('y', cy - 13)
        .attr('text-anchor', 'middle').style('font-size', '10px')
        .style('fill', 'var(--text)').style('pointer-events', 'none')
        .style('opacity', String(opacity))
        .text(t.label)
    })

  }, [themes, selectedTheme, role, topTwo, onSelectTheme])

  return (
    <div className="card">
      <h2>Hype vs Harm</h2>
      <p style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 8 }}>
        <span style={{ color: '#9b59b6' }}>◆</span> Silent threat (high harm, low hype) &nbsp;·&nbsp;
        <span style={{ color: '#3b82d4' }}>●</span> Normal
      </p>
      <svg ref={svgRef} width={W} height={H} />
    </div>
  )
}
