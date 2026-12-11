import React from 'react';
import { Theme } from '../types/data';

export type Role = 'developer' | 'vehicle' | 'security' | 'rnd';

const ROLES: { id: Role; label: string; description: string }[] = [
  { id: 'developer',  label: '💻 AI Developer',    description: 'Puts themes found in the demo project\'s packages first' },
  { id: 'vehicle',    label: '🚗 Vehicle Engineer', description: 'Highlights supply-chain and data risks' },
  { id: 'security',   label: '🛡 Security Lead',    description: 'Sorts by real CVE impact — KEV then EPSS' },
  { id: 'rnd',        label: '🔬 R&D Lead',         description: 'Sorts by research gap — where defence lags most' },
];

const VEHICLE_PRIORITY = new Set(['model_supply_chain', 'data_poisoning']);

export function sortedThemes(themes: Theme[], role: Role, projectThemes: Set<string>): Theme[] {
  const copy = [...themes];
  switch (role) {
    case 'developer':
      return copy.sort((a, b) => {
        const aP = projectThemes.has(a.id) ? 0 : 1;
        const bP = projectThemes.has(b.id) ? 0 : 1;
        if (aP !== bP) return aP - bP;
        return b.harm_score - a.harm_score;
      });
    case 'vehicle':
      return copy.sort((a, b) => {
        const aP = VEHICLE_PRIORITY.has(a.id) ? 0 : 1;
        const bP = VEHICLE_PRIORITY.has(b.id) ? 0 : 1;
        if (aP !== bP) return aP - bP;
        return b.harm_score - a.harm_score;
      });
    case 'security':
      return copy.sort((a, b) => {
        if (b.kev_count !== a.kev_count) return b.kev_count - a.kev_count;
        return (b.max_epss ?? 0) - (a.max_epss ?? 0);
      });
    case 'rnd':
      return copy.sort((a, b) => b.gap - a.gap);
  }
}

/** Returns the set of theme ids that are dim for a given role (bottom half after sort). */
export function dimmedIds(themes: Theme[], role: Role, projectThemes: Set<string>): Set<string> {
  const sorted = sortedThemes(themes, role, projectThemes);
  // Dim the bottom half (keep top 2 bright regardless of count)
  const cutoff = Math.max(2, Math.ceil(sorted.length / 2));
  return new Set(sorted.slice(cutoff).map(t => t.id));
}

/** Produce a one-sentence advice string from real data for the active role. */
export function roleAdvice(themes: Theme[], role: Role, projectThemes: Set<string>): string {
  const sorted = sortedThemes(themes, role, projectThemes);
  const top = sorted[0];
  if (!top) return '';

  switch (role) {
    case 'developer':
      return projectThemes.has(top.id)
        ? `The demo project's packages have known vulnerabilities in "${top.label}" — harm score ${top.harm_score}.`
        : `No theme matches the demo project's vulnerabilities. Highest harm: "${top.label}" (${top.harm_score}).`;
    case 'vehicle': {
      const sc = themes.find(t => t.id === 'model_supply_chain');
      const dp = themes.find(t => t.id === 'data_poisoning');
      if (sc && sc.kev_count === 0 && sc.max_epss === null) {
        return `No scored vulnerabilities in "${sc.label}" in the last 28 days. Attack activity is ${sc.gap > 0 ? 'growing faster than' : 'not growing faster than'} defence (gap ${sc.gap.toFixed(2)}).`;
      }
      if (sc) return `Model Supply Chain has harm ${sc.harm_score} and ${sc.kev_count} KEV entries in the last 28 days — check embedded model packages first.`;
      if (dp) return `Data Poisoning attack momentum is ${dp.attack_momentum.toFixed(2)} — validate training data inputs.`;
      return `Top embedded-system risk is "${top.label}" — harm score ${top.harm_score}.`;
    }
    case 'security': {
      const kev = top.kev_count > 0 ? top : undefined;
      const epss = [...themes].sort((a, b) => (b.max_epss ?? 0) - (a.max_epss ?? 0))[0];
      if (kev) return `"${kev.label}" has ${kev.kev_count} new KEV entr${kev.kev_count === 1 ? 'y' : 'ies'} in the last 28 days — patch immediately.`;
      if (epss && (epss.max_epss ?? 0) > 0) return `Highest exploitation probability: "${epss.label}" with max EPSS ${epss.max_epss?.toFixed(2)}.`;
      return `No KEV entries in the last 28 days — monitor "${top.label}" (harm ${top.harm_score}).`;
    }
    case 'rnd': {
      const gap = [...themes].sort((a, b) => b.gap - a.gap)[0];
      if (gap && gap.gap > 0) return `Biggest research gap: "${gap.label}" — attack momentum ${gap.attack_momentum.toFixed(2)} vs defence ${gap.defence_momentum.toFixed(2)}.`;
      return `Defence research is keeping up — largest gap theme is "${top.label}" (gap ${top.gap.toFixed(2)}).`;
    }
  }
}

interface Props {
  themes: Theme[];
  role: Role;
  projectThemes: Set<string>;
  onRoleChange: (r: Role) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

export default function RoleFilter({ themes, role, projectThemes, onRoleChange, selectedId, onSelect }: Props) {
  const advice = roleAdvice(themes, role, projectThemes);
  const sorted = sortedThemes(themes, role, projectThemes);
  const dimmed = dimmedIds(themes, role, projectThemes);
  const top2 = new Set(sorted.slice(0, 2).map(t => t.id));

  return (
    <div style={wrap}>
      {/* Role buttons */}
      <div style={btnRow}>
        {ROLES.map(r => (
          <button
            key={r.id}
            onClick={() => onRoleChange(r.id)}
            style={{
              ...btn,
              background: role === r.id ? '#1a3a5c' : '#080f1a',
              borderColor: role === r.id ? '#3b82d4' : '#1e3a5a',
              color: role === r.id ? '#e8f4ff' : '#7ab8e0',
            }}
            title={r.description}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* Advice sentence */}
      <div style={adviceBox}>{advice}</div>

      {/* Sorted theme list with top-2 highlight */}
      <div style={themeList}>
        {sorted.map((t, i) => {
          const isTop = top2.has(t.id);
          return (
            <button
              key={t.id}
              onClick={() => onSelect(selectedId === t.id ? null : t.id)}
              aria-pressed={selectedId === t.id}
              style={{
                ...themeRow,
                outline: selectedId === t.id ? '1px solid #3b82d4' : undefined,
                borderLeft: isTop ? '3px solid #3b82d4' : '3px solid transparent',
                opacity: dimmed.has(t.id) && selectedId !== t.id ? 0.5 : 1,
              }}
            >
              <span style={{ ...rank, color: isTop ? '#3b82d4' : '#3a6a9a' }}>#{i + 1}</span>
              <span style={{ ...themeName, color: isTop ? '#d8eeff' : '#7ab8e0' }}>{t.label}</span>
              {t.silent_threat && <span style={silentPill}>SILENT</span>}
              {t.breakout      && <span style={breakoutPill}>BREAKOUT</span>}
              <span style={metaText}>harm {t.harm_score}</span>
              {t.kev_count > 0 && <span style={kevPill}>KEV {t.kev_count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const wrap: React.CSSProperties     = { padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 };
const btnRow: React.CSSProperties   = { display: 'flex', flexWrap: 'wrap', gap: 8 };
const btn: React.CSSProperties      = { padding: '7px 16px', border: '1px solid', borderRadius: 5, cursor: 'pointer', fontSize: '14px', fontWeight: 700, letterSpacing: '0.03em', transition: 'background 0.15s, border-color 0.15s' };
const adviceBox: React.CSSProperties = { padding: '8px 12px', background: '#0d1e34', border: '1px solid #1e3a5a', borderRadius: 5, fontSize: '15px', color: '#a8d8f8', lineHeight: 1.5 };
const themeList: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 };
const themeRow: React.CSSProperties  = { border: 'none', font: 'inherit', textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, padding: '5px 10px', background: '#080f1a', borderRadius: 4, flexWrap: 'wrap' };
const rank: React.CSSProperties      = { fontSize: '12px', fontWeight: 700, minWidth: 24 };
const themeName: React.CSSProperties = { fontSize: '15px', fontWeight: 600, flex: '1 1 120px' };
const metaText: React.CSSProperties  = { fontSize: '12px', color: '#8ab8d8' };
const silentPill: React.CSSProperties   = { fontSize: '10px', fontWeight: 700, background: '#3d1f00', color: '#ff9944', padding: '1px 6px', borderRadius: 3, border: '1px solid #ff8800' };
const breakoutPill: React.CSSProperties = { fontSize: '10px', fontWeight: 700, background: '#3d0000', color: '#ff4444', padding: '1px 6px', borderRadius: 3, border: '1px solid #ff2200' };
const kevPill: React.CSSProperties      = { fontSize: '10px', fontWeight: 700, background: '#1a0d0d', color: '#ff4444', padding: '1px 6px', borderRadius: 3, border: '1px solid #ff2200' };
