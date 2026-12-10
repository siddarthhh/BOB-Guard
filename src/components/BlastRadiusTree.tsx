// src/components/BlastRadiusTree.tsx
// Collapsible D3 tree rooted at requirements-demo.txt.
// Packages shown with parent links; vulnerabilities as leaf nodes.
// Vuln leaves coloured red if in_kev=true, orange if epss>=0.5, grey otherwise.
// Shows scanned_at date.
import { useEffect, useRef, useState } from 'react'
import * as d3 from 'd3'
import type { BlastRadius, BlastPackage, BlastVuln } from '../types/data'

interface Props {
  blastRadius: BlastRadius
}

interface TreeNode {
  id: string
  label: string
  type: 'root' | 'package' | 'vuln'
  vuln?: BlastVuln
  children?: TreeNode[]
}

function buildTree(br: BlastRadius): TreeNode {
  const pkgMap = new Map<string, BlastPackage>()
  for (const p of br.packages) pkgMap.set(p.name, p)

  // Map package → its vulns
  const vulnsByPkg = new Map<string, BlastVuln[]>()
  for (const v of br.vulnerabilities) {
    const list = vulnsByPkg.get(v.package) ?? []
    list.push(v)
    vulnsByPkg.set(v.package, list)
  }

  function makePackageNode(pkg: BlastPackage): TreeNode {
    const vulnChildren: TreeNode[] = (vulnsByPkg.get(pkg.name) ?? []).map((v) => ({
      id: v.id,
      label: `${v.id}${v.epss !== null ? ` (EPSS ${v.epss.toFixed(2)})` : ''}${v.in_kev ? ' ⚠ KEV' : ''}`,
      type: 'vuln' as const,
      vuln: v,
    }))

    // Children of this package = its transitive deps + vuln leaves
    const depChildren: TreeNode[] = br.packages
      .filter((p) => p.parent === pkg.name)
      .map(makePackageNode)

    return {
      id: pkg.name,
      label: `${pkg.name} ${pkg.version}`,
      type: 'package',
      children: [...depChildren, ...vulnChildren].length > 0
        ? [...depChildren, ...vulnChildren]
        : undefined,
    }
  }

  const rootPackages = br.packages.filter((p) => p.parent === null)
  return {
    id: '__root__',
    label: br.source_file,
    type: 'root',
    children: rootPackages.map(makePackageNode),
  }
}

function vulnColor(v: BlastVuln): string {
  if (v.in_kev === true) return '#c0392b'
  if (v.epss !== null && v.epss >= 0.5) return '#e67e22'
  return '#7f8c8d'
}

const W = 600, H = 400

export function BlastRadiusTree({ blastRadius }: Props) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const treeData = buildTree(blastRadius)

  function toggle(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  useEffect(() => {
    if (!svgRef.current) return
    const svg = d3.select(svgRef.current)
    svg.selectAll('*').remove()

    // Prune collapsed nodes before passing to d3.hierarchy
    function prune(node: TreeNode): TreeNode {
      if (collapsed.has(node.id) || !node.children) return { ...node, children: undefined }
      return { ...node, children: node.children.map(prune) }
    }

    const root = d3.hierarchy(prune(treeData))
    const treeLayout = d3.tree<TreeNode>().size([H - 40, W - 180])
    treeLayout(root)

    const g = svg.append('g').attr('transform', 'translate(90,20)')

    // Links — draw manually to avoid d3 linkHorizontal type complexity
    g.selectAll('path.link')
      .data(root.links())
      .join('path')
      .attr('class', 'link')
      .attr('d', (link) => {
        const s = link.source as d3.HierarchyPointNode<TreeNode>
        const t = link.target as d3.HierarchyPointNode<TreeNode>
        const sx = s.y, sy = s.x, tx = t.y, ty = t.x
        const mx = (sx + tx) / 2
        return `M${sx},${sy} C${mx},${sy} ${mx},${ty} ${tx},${ty}`
      })
      .attr('fill', 'none')
      .attr('stroke', '#e5e7eb')
      .attr('stroke-width', 1.5)

    // Nodes
    const node = g.selectAll('g.node')
      .data(root.descendants())
      .join('g')
      .attr('class', 'node')
      .attr('transform', (d) => `translate(${d.y},${d.x})`)
      .style('cursor', (d) => d.data.children !== undefined || collapsed.has(d.data.id) ? 'pointer' : 'default')
      .on('click', (_, d) => { if (d.data.type !== 'vuln') toggle(d.data.id) })

    // Circle / diamond markers
    node.each(function (d) {
      const el = d3.select(this)
      if (d.data.type === 'vuln') {
        const v = d.data.vuln!
        el.append('circle').attr('r', 7)
          .attr('fill', vulnColor(v)).attr('stroke', '#fff').attr('stroke-width', 1.5)
      } else {
        el.append('circle').attr('r', 7)
          .attr('fill', d.data.type === 'root' ? '#1f2328' : '#3b82d4')
          .attr('stroke', '#fff').attr('stroke-width', 1.5)
      }
    })

    // Labels
    node.append('text')
      .attr('dy', '0.32em')
      .attr('x', (d) => d.children ? -11 : 11)
      .attr('text-anchor', (d) => d.children ? 'end' : 'start')
      .style('font-size', '11px')
      .style('fill', (d) => d.data.type === 'vuln' ? vulnColor(d.data.vuln!) : 'var(--text)')
      .text((d) => d.data.label)

  }, [treeData, collapsed])

  const scanDate = new Date(blastRadius.scanned_at).toLocaleDateString()

  return (
    <div className="card">
      <h2>Blast Radius Tree</h2>
      <p style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 8 }}>
        Scanned {scanDate} from <code>{blastRadius.source_file}</code> &nbsp;·&nbsp;
        <span style={{ color: '#c0392b' }}>●</span> in KEV &nbsp;
        <span style={{ color: '#e67e22' }}>●</span> EPSS ≥ 0.5 &nbsp;
        <span style={{ color: '#7f8c8d' }}>●</span> other CVE &nbsp;·&nbsp; click to collapse
      </p>
      <svg ref={svgRef} width={W} height={H} style={{ overflow: 'visible' }} />
    </div>
  )
}
