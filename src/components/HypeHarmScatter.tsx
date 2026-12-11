import { useEffect, useRef } from 'react';
import * as d3 from 'd3';
import { Theme } from '../types/data';
import { useWidth } from '../useWidth';

interface Props {
  themes: Theme[];
  weekIndex: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  dimmedOverride?: (id: string) => boolean;
}

const H = 390;
const M = { top: 30, right: 30, bottom: 74, left: 56 };
const PH = H - M.top - M.bottom;

// Quadrant labels: x=hype, y=harm
// Q1 top-right: high hype, high harm → "Real and loud"
// Q2 top-left:  low hype, high harm  → "Silent threat"
// Q3 bottom-left: low hype, low harm → "Quiet"
// Q4 bottom-right: high hype,low harm→ "Overhyped"
const QUADRANTS = [
  { label: 'REAL AND LOUD',  x: 0.75, y: 0.1, color: '#ff5500' },
  { label: 'SILENT THREAT',  x: 0.25, y: 0.1, color: '#ff8800' },
  { label: 'QUIET',          x: 0.25, y: 0.6, color: '#3a6a9a' },
  { label: 'OVERHYPED',      x: 0.75, y: 0.6, color: '#5588aa' },
];

export default function HypeHarmScatter({ themes, weekIndex, selectedId, onSelect, dimmedOverride }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [boxRef, W] = useWidth<HTMLDivElement>(480);

  useEffect(() => {
    const PW = W - M.left - M.right;
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const g = svg
      .attr('width', W)
      .attr('height', H)
      .append('g')
      .attr('transform', `translate(${M.left},${M.top})`);

    const xScale = d3.scaleLinear().domain([0, 100]).range([0, PW]);
    const yScale = d3.scaleLinear().domain([0, 100]).range([PH, 0]); // harm inverted

    // Background quadrant shading
    const qShades = [
      { x: PW / 2, y: 0,       w: PW / 2, h: PH / 2, fill: '#1e0d0d' },  // top-right
      { x: 0,      y: 0,       w: PW / 2, h: PH / 2, fill: '#1e1808' },  // top-left
      { x: 0,      y: PH / 2,  w: PW / 2, h: PH / 2, fill: '#0d1420' },  // bottom-left
      { x: PW / 2, y: PH / 2,  w: PW / 2, h: PH / 2, fill: '#0d1a10' },  // bottom-right
    ];
    qShades.forEach(q => {
      g.append('rect')
        .attr('x', q.x).attr('y', q.y).attr('width', q.w).attr('height', q.h)
        .attr('fill', q.fill).attr('opacity', 0.7);
    });

    // Midlines
    g.append('line')
      .attr('x1', PW / 2).attr('x2', PW / 2).attr('y1', 0).attr('y2', PH)
      .attr('stroke', '#2a4060').attr('stroke-width', 1).attr('stroke-dasharray', '4 3');
    g.append('line')
      .attr('x1', 0).attr('x2', PW).attr('y1', PH / 2).attr('y2', PH / 2)
      .attr('stroke', '#2a4060').attr('stroke-width', 1).attr('stroke-dasharray', '4 3');

    // Quadrant labels
    QUADRANTS.forEach(q => {
      g.append('text')
        .attr('x', q.x * PW).attr('y', q.y * PH)
        .attr('text-anchor', 'middle').attr('fill', q.color)
        .attr('font-size', '11px').attr('font-weight', '700')
        .attr('opacity', 0.65)
        .text(q.label);
    });

    // Axes
    const xAxis = d3.axisBottom(xScale).ticks(5).tickSize(4);
    const yAxis = d3.axisLeft(yScale).ticks(5).tickSize(4);

    g.append('g').attr('transform', `translate(0,${PH})`).call(xAxis)
      .selectAll('text').attr('fill', '#5588aa').attr('font-size', '12px');
    g.select('.domain').attr('stroke', '#2a4060');
    g.selectAll('.tick line').attr('stroke', '#2a4060');

    g.append('g').call(yAxis)
      .selectAll('text').attr('fill', '#5588aa').attr('font-size', '12px');

    g.append('text')
      .attr('x', PW / 2).attr('y', PH + 36)
      .attr('text-anchor', 'middle').attr('fill', '#5588aa').attr('font-size', '13px')
      .text('Hype Score →');
    g.append('text')
      .attr('transform', 'rotate(-90)')
      .attr('x', -PH / 2).attr('y', -42)
      .attr('text-anchor', 'middle').attr('fill', '#5588aa').attr('font-size', '13px')
      .text('Harm Score →');

    // Data points
    const placed: { x0: number; x1: number; y: number }[] = [];
    themes.forEach(t => {
      const w = t.weeks[weekIndex];
      if (!w) return;
      const cx = xScale(w.hype_score);
      const cy = yScale(w.harm_score);
      const dimmed = dimmedOverride ? dimmedOverride(t.id) : (selectedId !== null && selectedId !== t.id);
      const highlighted = selectedId === t.id;
      const silent = w.hype_score < 50 && w.harm_score >= 50; // same rule as analyse.py, for this week
      const right = cx < PW * 0.65;
      // Rank scores put many themes on one line: move a label up until it is free.
      const textW = t.label.length * 7;
      const x0 = right ? cx + 12 : cx - 12 - textW;
      let labelY = cy > PH - 12 ? cy - 12 : cy + 5; // keep clear of the axis numbers
      while (placed.some(p => Math.abs(p.y - labelY) < 14 && p.x0 < x0 + textW && x0 < p.x1)) labelY -= 14;
      placed.push({ x0, x1: x0 + textW, y: labelY });

      const grp = g.append('g')
        .style('cursor', 'pointer')
        .attr('opacity', dimmed ? 0.5 : 1)
        .on('click', () => onSelect(selectedId === t.id ? null : t.id));

      if (highlighted) {
        grp.append('circle')
          .attr('cx', cx).attr('cy', cy).attr('r', 18)
          .attr('fill', 'none').attr('stroke', '#fff').attr('stroke-width', 1.5)
          .attr('opacity', 0.5);
      }

      // Silent threat marker — diamond shape
      if (silent) {
        const sz = 10;
        grp.append('path')
          .attr('d', `M${cx},${cy - sz} L${cx + sz},${cy} L${cx},${cy + sz} L${cx - sz},${cy} Z`)
          .attr('fill', 'none').attr('stroke', '#ff8800')
          .attr('stroke-width', 2).attr('opacity', 0.8);
      }

      grp.append('circle')
        .attr('cx', cx).attr('cy', cy).attr('r', highlighted ? 10 : 8)
        .attr('fill', silent ? '#ff8800' : t.breakout && weekIndex === t.weeks.length - 1 ? '#ff4400' : '#3b82d4')
        .attr('opacity', 0.9)
        .attr('stroke', '#fff').attr('stroke-width', highlighted ? 2 : 0.5);

      grp.append('text')
        .attr('x', right ? cx + 12 : cx - 12).attr('y', labelY)
        .attr('text-anchor', right ? 'start' : 'end')
        .attr('fill', '#c8dff0').attr('font-size', '12px').attr('font-weight', '600')
        .text(t.label);
    });

    // Legend
    const ly = PH + 60;
    [
      { color: '#ff4400', label: 'Breakout' },
      { color: '#ff8800', label: 'Silent threat' },
      { color: '#3b82d4', label: 'Normal' },
    ].forEach((item, i) => {
      g.append('circle').attr('cx', i * 100 - 30).attr('cy', ly).attr('r', 6).attr('fill', item.color);
      g.append('text').attr('x', i * 100 - 18).attr('y', ly + 5)
        .attr('fill', '#7ab8e0').attr('font-size', '12px').text(item.label);
    });

  }, [themes, weekIndex, selectedId, onSelect, dimmedOverride, W]);

  return (
    <div ref={boxRef} style={{ overflow: 'hidden' }}>
      <svg ref={svgRef} style={{ display: 'block' }} />
    </div>
  );
}
