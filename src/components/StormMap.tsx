import { useEffect, useRef } from 'react';
import * as d3 from 'd3';
import { Theme, WeekEntry } from '../types/data';
import { useWidth } from '../useWidth';

interface StormDatum {
  id: string;
  label: string;
  x: number;
  items: number;
  gap: number;
  breakout: boolean;
}

interface Props {
  themes: Theme[];
  weekIndex: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  dimmedOverride?: (id: string) => boolean;
}

const ZONES = ['Papers', 'Developer buzz', 'Vulnerabilities', 'Attacked for real'];
const ZONES_SHORT = ['Papers', 'Buzz', 'CVEs', 'Attacked'];
const NARROW = 640; // below this, the long zone names do not fit
const H = 440;
const MARGIN = { top: 34, right: 18, bottom: 34, left: 18 };
const LEGEND: [string, number][] = [
  ['Attack far ahead (gap ≥ 2)', 2], ['1 to 2', 1.5], ['0.5 to 1', 0.75], ['Near equal', 0], ['Defence ahead', -0.5],
];
const PLOT_H = H - MARGIN.top - MARGIN.bottom;

function gapColour(gap: number): string {
  if (gap >= 2.0) return '#ff2a00';
  if (gap >= 1.0) return '#ff7700';
  if (gap >= 0.5) return '#ffbb00';
  if (gap >= 0.0) return '#8899aa';
  return '#44aacc';
}

function getThemeDatum(theme: Theme, weekIndex: number): StormDatum | null {
  let pos: number | null;
  let items: number;
  let gap: number;

  if (weekIndex === -1) {
    pos = theme.storm_position;
    items = theme.weeks[theme.weeks.length - 1]?.items ?? 0;
    gap = theme.gap;
  } else {
    const w: WeekEntry = theme.weeks[weekIndex];
    if (!w) return null;
    pos = w.storm_position;
    items = w.items;
    gap = w.gap;
  }

  if (pos === null || pos === undefined) return null;
  return { id: theme.id, label: theme.label, x: pos, items, gap, breakout: theme.breakout && (weekIndex === -1 || weekIndex === theme.weeks.length - 1) };
}

export default function StormMap({ themes, weekIndex, selectedId, onSelect, dimmedOverride }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [boxRef, W] = useWidth<HTMLDivElement>(900);

  useEffect(() => {
    const PLOT_W = W - MARGIN.left - MARGIN.right;
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const g = svg
      .attr('width', W)
      .attr('height', H)
      .append('g')
      .attr('transform', `translate(${MARGIN.left},${MARGIN.top})`);

    const xScale = d3.scaleLinear().domain([0.5, 4.5]).range([0, PLOT_W]);
    const bandW = PLOT_W / 4;
    const zoneColors = ['#0d1e2e', '#0d2211', '#1e1208', '#1e0d0d'];

    for (let i = 0; i < 4; i++) {
      g.append('rect')
        .attr('x', i * bandW).attr('y', 0)
        .attr('width', bandW).attr('height', PLOT_H)
        .attr('fill', zoneColors[i]).attr('opacity', 0.85);
    }

    for (let z = 1; z <= 4; z++) {
      g.append('line')
        .attr('x1', xScale(z)).attr('x2', xScale(z))
        .attr('y1', 0).attr('y2', PLOT_H)
        .attr('stroke', '#2a4060').attr('stroke-width', 1)
        .attr('stroke-dasharray', '4 3');
    }

    (W < NARROW ? ZONES_SHORT : ZONES).forEach((name, i) => {
      const cx = xScale(i + 1);
      g.append('text')
        .attr('x', cx).attr('y', -10)
        .attr('text-anchor', 'middle')
        .attr('fill', '#7ab8e0').attr('font-size', '13px').attr('font-weight', '600')
        .text(name.toUpperCase());
    });

    const data: StormDatum[] = themes
      .map(t => getThemeDatum(t, weekIndex))
      .filter((d): d is StormDatum => d !== null);

    if (data.length === 0) {
      g.append('text')
        .attr('x', PLOT_W / 2).attr('y', PLOT_H / 2)
        .attr('text-anchor', 'middle').attr('fill', '#5588aa').attr('font-size', '16px')
        .text('No storm data for this week');
      return;
    }

    const maxItems = d3.max(data, d => d.items) ?? 1;
    const rScale = d3.scaleSqrt().domain([0, maxItems]).range([9, 27]);

    // One row per theme, in an order that does not change with role or week.
    const yScale = d3.scalePoint<string>().domain(themes.map(t => t.id).sort()).range([36, PLOT_H - 36]);

    data.forEach(d => {
      const cx = xScale(d.x);
      const cy = yScale(d.id) ?? PLOT_H / 2;
      const r = rScale(d.items);
      const fill = gapColour(d.gap);
      const dimmed = dimmedOverride ? dimmedOverride(d.id) : (selectedId !== null && selectedId !== d.id);
      const highlighted = selectedId === d.id;

      if (d.breakout && !dimmed) {
        g.append('circle')
          .attr('cx', cx).attr('cy', cy).attr('r', r + 8)
          .attr('fill', 'none').attr('stroke', '#ff4400')
          .attr('stroke-width', 2).attr('stroke-dasharray', '6 3').attr('opacity', 0.7);
      }

      if (highlighted) {
        g.append('circle')
          .attr('cx', cx).attr('cy', cy).attr('r', r + 14)
          .attr('fill', 'none').attr('stroke', '#ffffff')
          .attr('stroke-width', 2).attr('opacity', 0.5);
      }

      // Clickable group
      const grp = g.append('g')
        .style('cursor', 'pointer')
        .attr('opacity', dimmed ? 0.5 : 1)
        .on('click', () => onSelect(selectedId === d.id ? null : d.id));

      grp.append('circle')
        .attr('cx', cx).attr('cy', cy).attr('r', r)
        .attr('fill', fill).attr('fill-opacity', 0.85)
        .attr('stroke', highlighted ? '#fff' : '#ffffff22')
        .attr('stroke-width', highlighted ? 2 : 1);

      grp.append('circle')
        .attr('cx', cx).attr('cy', cy).attr('r', r * 0.35)
        .attr('fill', 'none').attr('stroke', '#ffffff55').attr('stroke-width', 1);

      {
        const right = cx + r + 14 + Math.max(d.label.length * 8, 130) < PLOT_W; // else there is no room for the label
        const tx = right ? cx + r + 14 : cx - r - 14;
        const anchor = right ? 'start' : 'end';
        grp.append('text')
          .attr('x', tx).attr('y', cy - 2)
          .attr('text-anchor', anchor).attr('fill', '#e8f4ff')
          .attr('font-size', '14px').attr('font-weight', '700')
          .text(d.label);

        const gapSign = d.gap >= 0 ? '+' : '';
        grp.append('text')
          .attr('x', tx).attr('y', cy + 14)
          .attr('text-anchor', anchor).attr('fill', '#ffffffbb')
          .attr('font-size', '12px')
          .text(`gap ${gapSign}${d.gap.toFixed(2)} · ${d.items} items`);
      }
    });

    const axisG = g.append('g').attr('transform', `translate(0,${PLOT_H})`);
    for (let z = 1; z <= 4; z++) {
      axisG.append('line')
        .attr('x1', xScale(z)).attr('x2', xScale(z))
        .attr('y1', 0).attr('y2', 6).attr('stroke', '#5588aa');
      axisG.append('text')
        .attr('x', xScale(z)).attr('y', 22)
        .attr('text-anchor', 'middle').attr('fill', '#5588aa').attr('font-size', '12px')
        .text(`Zone ${z}`);
    }
  }, [themes, weekIndex, selectedId, onSelect, dimmedOverride, W]);

  const absent = themes.filter(t => getThemeDatum(t, weekIndex) === null).map(t => t.label);
  return (
    <>
      <div ref={boxRef} style={{ overflow: 'hidden' }}><svg ref={svgRef} style={{ display: 'block' }} /></div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', padding: '4px 18px 12px', fontSize: 13, color: '#8aaccf' }}>
        {LEGEND.map(([label, gap]) => (
          <span key={label} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: gapColour(gap) }} />
            {label}
          </span>
        ))}
        <span>Bigger circle = more items this week · dashed ring = breakout</span>
      </div>
      {absent.length > 0 && (
        <div style={{ padding: '0 18px 10px', fontSize: 13, color: '#7ab8e0' }}>
          Not on the map (no activity in 28 days): {absent.join(', ')}
        </div>
      )}
    </>
  );
}
