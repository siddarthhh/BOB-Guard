// src/components/Scorecard.tsx
// Shows precision vs base_rate as a small bar chart.
// Shows bars whenever both values are non-null (even if precision ≤ base_rate).
// Only hides chart and shows "Insufficient data" when both values are null.
import { useEffect, useRef } from 'react'
import * as d3 from 'd3'
import type { Scorecard as ScorecardData } from '../types/data'

interface Props {
  scorecard: ScorecardData
}

const W = 320, H = 170, M = { top: 20, right: 20, bottom: 36, left: 100 }

const INSUFFICIENT = 'Insufficient data — forecast performance not yet established'

export function Scorecard({ scorecard }: Props) {
  const svgRef = useRef<SVGSVGElement>(null)

  // Show chart whenever we have both values (not just when precision beats base_rate)
  const hasData = scorecard.precision !== null && scorecard.base_rate !== null
  const beatsBaseline = hasData && scorecard.precision! > scorecard.base_rate!

  useEffect(() => {
    if (!svgRef.current || !hasData) return
    const svg = d3.select(svgRef.current)
    svg.selectAll('*').remove()

    const w = W - M.left - M.right
    const h = H - M.top - M.bottom
    const g = svg.append('g').attr('transform', `translate(${M.left},${M.top})`)

    const bars = [
      { label: 'Precision',  value: scorecard.precision!,  color: beatsBaseline ? '#27ae60' : '#e67e22' },
      { label: 'Base rate',  value: scorecard.base_rate!,   color: '#95a5a6' },
    ]

    const y = d3.scaleBand().domain(bars.map((b) => b.label)).range([0, h]).padding(0.3)
    const x = d3.scaleLinear().domain([0, 1]).range([0, w])

    g.append('g').call(d3.axisLeft(y)).selectAll('text').style('font-size', '12px')
    g.append('g').attr('transform', `translate(0,${h})`).call(d3.axisBottom(x).ticks(5).tickFormat(d3.format('.0%')))

    g.selectAll('rect')
      .data(bars)
      .join('rect')
      .attr('y', (d) => y(d.label)!)
      .attr('height', y.bandwidth())
      .attr('x', 0)
      .attr('width', (d) => x(d.value))
      .attr('fill', (d) => d.color)
      .attr('rx', 3)

    g.selectAll('text.val')
      .data(bars)
      .join('text')
      .attr('class', 'val')
      .attr('x', (d) => x(d.value) + 5)
      .attr('y', (d) => y(d.label)! + y.bandwidth() / 2)
      .attr('dy', '0.35em')
      .style('font-size', '12px')
      .style('fill', 'var(--text)')
      .text((d) => `${(d.value * 100).toFixed(0)}%`)

  }, [scorecard, hasData, beatsBaseline])

  return (
    <div className="card">
      <h2>Forecast Scorecard</h2>
      {hasData ? (
        <>
          <p style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 4 }}>
            {scorecard.forecasts} forecasts · {scorecard.hits} hits
          </p>
          {!beatsBaseline && (
            <p style={{ fontSize: 11, color: '#e67e22', marginBottom: 6 }}>
              ⚠ Precision does not yet beat base rate — more history needed.
            </p>
          )}
          <svg ref={svgRef} width={W} height={H} />
        </>
      ) : (
        <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 8 }}>{INSUFFICIENT}</p>
      )}
    </div>
  )
}
