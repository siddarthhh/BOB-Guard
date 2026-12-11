import { useEffect, useRef } from 'react';
import * as d3 from 'd3';
import { Theme, WeekEntry } from '../types/data';
import { useWidth } from '../useWidth';

interface Props {
  themes: Theme[];
  selectedId: string | null;
}

const H = 390;
const SERIES = [
  { key: 'attack_momentum', label: 'Attack', color: '#e8590c', dash: null },
  { key: 'defence_momentum', label: 'Defence', color: '#3b9dc4', dash: '5 3' },
] as const;

/** One panel per theme on a shared scale; a single large panel when a theme is selected. */
export default function MomentumChart({ themes, selectedId }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [boxRef, W] = useWidth<HTMLDivElement>(480);

  useEffect(() => {
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();
    const shown = selectedId ? themes.filter(t => t.id === selectedId) : themes;
    if (shown.length === 0) return;

    const cols = shown.length === 1 ? 1 : 2;
    const rows = Math.ceil(shown.length / cols);
    const cellW = W / cols;
    const cellH = (H - 32) / rows;
    const m = { top: 22, right: 12, bottom: 18, left: 30 };
    const weeks = shown[0].weeks;
    const values = shown.flatMap(t => t.weeks.flatMap(w => [w.attack_momentum, w.defence_momentum]));
    const x = d3.scaleLinear().domain([0, weeks.length - 1]).range([m.left, cellW - m.right]);
    const y = d3.scaleLinear()
      .domain([Math.min(d3.min(values) ?? 0, 0), Math.max(d3.max(values) ?? 1, 1)]).nice()
      .range([cellH - m.bottom, m.top]);

    svg.attr('width', W).attr('height', H);
    SERIES.forEach((s, i) => {
      svg.append('line').attr('x1', m.left + i * 90).attr('x2', m.left + 20 + i * 90).attr('y1', 14).attr('y2', 14)
        .attr('stroke', s.color).attr('stroke-width', 2.5).attr('stroke-dasharray', s.dash);
      svg.append('text').attr('x', m.left + 26 + i * 90).attr('y', 18)
        .attr('fill', '#c8dff0').attr('font-size', 12).text(s.label);
    });

    shown.forEach((theme, i) => {
      const g = svg.append('g').attr('transform', `translate(${(i % cols) * cellW},${24 + Math.floor(i / cols) * cellH})`);
      g.append('text').attr('x', m.left).attr('y', 14)
        .attr('fill', '#d8eeff').attr('font-size', 12).attr('font-weight', 600).text(theme.label);
      y.ticks(3).forEach(tick => {
        g.append('line').attr('x1', m.left).attr('x2', cellW - m.right).attr('y1', y(tick)).attr('y2', y(tick))
          .attr('stroke', tick === 0 ? '#4a7a9a' : '#1e3a5a');
        g.append('text').attr('x', m.left - 5).attr('y', y(tick) + 4).attr('text-anchor', 'end')
          .attr('fill', '#7aa8c8').attr('font-size', 10).text(tick);
      });
      [0, weeks.length - 1].forEach(w => {
        g.append('text').attr('x', x(w)).attr('y', cellH - 4).attr('text-anchor', w === 0 ? 'start' : 'end')
          .attr('fill', '#7aa8c8').attr('font-size', 10).text(weeks[w].window_end);
      });
      SERIES.forEach(s => {
        g.append('path').attr('fill', 'none')
          .attr('stroke', s.color).attr('stroke-width', 2).attr('stroke-dasharray', s.dash)
          .attr('d', d3.line<WeekEntry>().x((_, n) => x(n)).y(w => y(w[s.key]))(theme.weeks));
      });
    });
  }, [themes, selectedId, W]);

  return <div ref={boxRef} style={{ overflow: 'hidden' }}><svg ref={svgRef} style={{ display: 'block' }} /></div>;
}
