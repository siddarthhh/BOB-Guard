import React from 'react';
import { AppData } from '../types/data';

export const REPO_URL = 'https://github.com/siddarthhh/BOB-Guard';
export const DOCS_URL = `${REPO_URL}/blob/HEAD/docs/HOW_IT_WORKS.md`;

/** What a first-time visitor needs: what this is, and the numbers that show why it matters. */
export default function Intro({ data }: { data: AppData }) {
  const { packages, vulnerabilities } = data.blast_radius;
  const direct = packages.filter(p => p.parent === null).length;
  const distinct = new Set(vulnerabilities.map(v => v.id)).size;
  const kevKnown = vulnerabilities.length === 0 || vulnerabilities.some(v => v.in_kev !== null);
  const exploited = new Set(vulnerabilities.filter(v => v.in_kev).map(v => v.id)).size;
  // EPSS scores vulnerabilities that the other sources already count.
  const tracked = data.sources.filter(s => s.name !== 'epss').reduce((sum, s) => sum + s.items, 0);

  const stats: { value: string; label: string; alert?: boolean }[] = [
    { value: tracked.toLocaleString('en-US'), label: 'papers, posts and advisories tracked' },
    { value: packages.length.toLocaleString('en-US'), label: `packages behind ${direct} lines in the demo project` },
    { value: distinct.toLocaleString('en-US'), label: 'known vulnerabilities in those packages' },
    { value: kevKnown ? String(exploited) : '—', label: 'of them already used by attackers', alert: exploited > 0 },
  ];

  return (
    <div style={wrap}>
      <div style={text}>
        <h2 style={headline}>An early-warning radar for attacks on AI systems</h2>
        <p style={para}>
          New attacks often show up in research papers first, then in developer discussions, then as known
          vulnerabilities, and finally in real attacks. Each threat below is a storm, and the map shows how far
          along that path it is.
        </p>
        <div style={links}>
          <a href={DOCS_URL} target="_blank" rel="noopener noreferrer" style={{ ...link, background: '#1a3a5c', color: '#e8f4ff' }}>How it works</a>
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer" style={link}>Code on GitHub</a>
        </div>
      </div>
      <dl style={grid}>
        {stats.map(s => (
          <div key={s.label} style={{ ...tile, borderColor: s.alert ? '#8a2a1a' : '#1e3a5a' }}>
            <dt style={tileLabel}>{s.label}</dt>
            <dd style={{ ...tileValue, color: s.alert ? '#ff7766' : '#e8f4ff' }}>{s.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const wrap: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 440px), 1fr))', gap: 24, alignItems: 'center' };
const text: React.CSSProperties = { maxWidth: 620 };
const headline: React.CSSProperties = { margin: '0 0 10px', fontSize: 'clamp(24px, 3vw, 32px)', lineHeight: 1.2, fontWeight: 800, color: '#e8f4ff', textWrap: 'balance' };
const para: React.CSSProperties = { margin: 0, fontSize: 16, lineHeight: 1.6, color: '#a0c0d8' };
const links: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16 };
const link: React.CSSProperties = { padding: '9px 18px', border: '1px solid #3b82d4', borderRadius: 5, color: '#a8d8f8', fontSize: 15, fontWeight: 700, textDecoration: 'none' };
const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, margin: 0 };
const tile: React.CSSProperties = { display: 'flex', flexDirection: 'column-reverse', justifyContent: 'flex-end', background: '#0a1a2e', border: '1px solid', borderRadius: 8, padding: '12px 16px' };
const tileValue: React.CSSProperties = { margin: 0, fontSize: 'clamp(26px, 3vw, 34px)', lineHeight: 1.2, fontWeight: 800 };
const tileLabel: React.CSSProperties = { fontSize: 14, lineHeight: 1.4, color: '#8ab8d8' };
