import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { BlastRadius, BlastVulnerability } from '../types/data';

interface Props {
  blastRadius: BlastRadius;
  selectedId: string | null;
}

interface TreeNode {
  key: string;
  name: string;
  kind: 'root' | 'package' | 'vuln';
  vuln?: BlastVulnerability;
  total: number; // vulnerabilities at or below this node
  kev: number;
  children: TreeNode[];
}

const ROW = 22;
const INDENT = 22;

const hasFix = (v: BlastVulnerability) => v.safe_version !== null && v.safe_version !== 'none';

function buildTree(blast: BlastRadius, vulns: BlastVulnerability[]): TreeNode {
  const byPackage = d3.group(vulns, v => v.package);
  const byParent = d3.group(blast.packages, p => p.parent);

  function build(name: string, version: string): TreeNode {
    const packages = (byParent.get(name) ?? [])
      .map(p => build(p.name, p.version))
      .filter(n => n.total > 0); // clean packages are counted in the header, not drawn
    const own = (byPackage.get(name) ?? []).map((v): TreeNode => ({
      key: `${name}/${v.id}`, name: v.id, kind: 'vuln', vuln: v, total: 1, kev: v.in_kev ? 1 : 0, children: [],
    }));
    packages.sort((a, b) => b.kev - a.kev || b.total - a.total);
    const children = [...own, ...packages];
    return {
      key: name, name: `${name} ${version}`, kind: 'package',
      total: d3.sum(children, c => c.total), kev: d3.sum(children, c => c.kev), children,
    };
  }

  const children = (byParent.get(null) ?? []).map(p => build(p.name, p.version));
  return {
    key: '', name: blast.source_file, kind: 'root',
    total: d3.sum(children, c => c.total), kev: d3.sum(children, c => c.kev), children,
  };
}

function nodeColour(n: TreeNode): string {
  if (n.kind === 'root') return '#3b82d4';
  if (n.kind === 'package') return '#44aacc';
  if (n.vuln?.in_kev) return '#ff2200';
  return (n.vuln?.epss ?? 0) >= 0.5 ? '#ff8800' : '#ffbb00';
}

function nodeLabel(n: TreeNode, open: boolean, emptyNote: string): string {
  if (n.vuln) {
    const epss = n.vuln.epss === null ? '' : ` · EPSS ${n.vuln.epss.toFixed(2)}`;
    return `${n.name}${n.vuln.in_kev ? ' · KEV' : ''}${epss}`;
  }
  if (n.total === 0) return `${n.name} · ${emptyNote}`;
  return `${open ? '▾' : '▸'} ${n.name} (${n.total})`;
}

export default function BlastRadiusTree({ blastRadius, selectedId }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [upgraded, setUpgraded] = useState(false);
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(['', blastRadius.vulnerabilities.find(v => v.in_kev)?.package ?? '']), // start with a package under attack
  );

  const inTheme = useMemo(
    () => blastRadius.vulnerabilities.filter(v => selectedId === null || v.theme_ids.includes(selectedId)),
    [blastRadius, selectedId],
  );
  const fixable = inTheme.filter(hasFix).length;
  const kevCves = new Set(inTheme.filter(v => v.in_kev).map(v => v.id)).size;
  // An empty branch may only be empty because of a filter, so say which one.
  const emptyNote = upgraded ? 'nothing left after upgrade' : selectedId ? 'none in this theme' : 'no known vulnerabilities';
  const tree = useMemo(
    () => buildTree(blastRadius, upgraded ? inTheme.filter(v => !hasFix(v)) : inTheme),
    [blastRadius, inTheme, upgraded],
  );

  useEffect(() => {
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const root = d3.hierarchy<TreeNode>(tree, n => (open.has(n.key) && n.children.length ? n.children : null));
    // One row per node, children below their parent: a clicked node never moves.
    const layout = root as d3.HierarchyPointNode<TreeNode>;
    const nodes: d3.HierarchyPointNode<TreeNode>[] = [];
    layout.eachBefore(n => { n.x = nodes.length * ROW; n.y = n.depth * INDENT; nodes.push(n); });
    svg.attr('width', root.height * INDENT + 420).attr('height', (nodes.length + 1) * ROW);
    const g = svg.append('g').attr('transform', `translate(14,${ROW})`);

    g.selectAll('path')
      .data(layout.links())
      .join('path')
      .attr('fill', 'none').attr('stroke', '#2a4060').attr('stroke-width', 1.5)
      .attr('d', l => `M${l.source.y},${l.source.x}V${l.target.x}H${l.target.y}`);

    const node = g.selectAll<SVGGElement, d3.HierarchyPointNode<TreeNode>>('g')
      .data(nodes)
      .join('g')
      .attr('transform', d => `translate(${d.y},${d.x})`);

    const activate = (n: TreeNode) => setOpen(prev => {
      const next = new Set(prev);
      if (!next.delete(n.key)) next.add(n.key);
      return next;
    });
    node.filter(d => d.data.children.length > 0)
      .style('cursor', 'pointer')
      .attr('role', 'button').attr('tabindex', 0)
      .attr('aria-expanded', d => String(open.has(d.data.key)))
      .on('click', (_, d) => activate(d.data))
      .on('keydown', (e: KeyboardEvent, d) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(d.data); }
      });

    node.append('circle').attr('r', 5).attr('fill', d => nodeColour(d.data));
    node.append('text')
      .attr('x', 10).attr('dy', '0.32em').attr('font-size', 12)
      .attr('fill', d => (d.data.kev > 0 ? '#ff7766' : d.data.vuln ? '#ffcc44' : '#c8dff0'))
      .attr('paint-order', 'stroke').attr('stroke', '#0a1a2e').attr('stroke-width', 4)
      .text(d => nodeLabel(d.data, open.has(d.data.key), emptyNote));
    node.append('title').text(d => {
      const v = d.data.vuln;
      if (!v) return `${d.data.total} findings, ${d.data.kev} in KEV`;
      return hasFix(v) ? `Suggested upgrade: ${v.package} ${v.safe_version}` : 'No safer release known';
    });
  }, [tree, open, emptyNote]);

  return (
    <div>
      <div style={toggleRow}>
        <label style={toggleLabel}>
          <input
            type="checkbox" checked={upgraded} onChange={e => setUpgraded(e.target.checked)}
            style={{ accentColor: '#3b82d4', cursor: 'pointer', width: 16, height: 16 }}
          />
          What-if: upgrade to suggested versions <span style={estimateTag}>ESTIMATE</span>
        </label>
        <span style={{ fontSize: 13, color: upgraded ? '#66dd66' : '#a8d8f8' }}>
          {upgraded
            ? `${fixable} of ${inTheme.length} addressed by an upgrade`
            : `${blastRadius.packages.length} packages · ${inTheme.length} findings · ${kevCves} CVEs in KEV`}
        </span>
      </div>

      <div style={{ height: 330, overflow: 'auto' }}>
        <svg ref={svgRef} style={{ display: 'block' }} />
      </div>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', padding: '6px 14px' }}>
        {[['#44aacc', 'Package (click to open)'], ['#ffbb00', 'CVE'], ['#ff8800', 'EPSS ≥ 0.5'], ['#ff2200', 'In KEV']].map(([color, label]) => (
          <span key={label} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: '#7ab8e0' }}>
            <span style={{ width: 10, height: 10, borderRadius: '50%', background: color }} />
            {label}
          </span>
        ))}
      </div>
      <div style={{ padding: '0 14px 10px', fontSize: 12, color: '#6a9aba' }}>
        Scanned {new Date(blastRadius.scanned_at).toUTCString()} · {blastRadius.source_file}
      </div>
    </div>
  );
}

const toggleRow: React.CSSProperties = {
  display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12,
  padding: '10px 14px', borderBottom: '1px solid #1e3a5a', background: '#080f1a',
};
const toggleLabel: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 14, color: '#a8d8f8',
};
const estimateTag: React.CSSProperties = {
  fontSize: 10, fontWeight: 700, background: '#1a3010', color: '#66dd66',
  padding: '1px 6px', borderRadius: 3, border: '1px solid #2a6020',
};
