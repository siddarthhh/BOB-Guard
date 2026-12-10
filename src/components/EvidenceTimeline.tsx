// src/components/EvidenceTimeline.tsx
// Lists evidence items for the selected theme as PLAIN TEXT only.
// Every item gets an UNTRUSTED badge.
// Items with non-empty flags[] get:
//   FLAGGED — PLANTED TEST  if flags includes "injection_test"
//   FLAGGED                 otherwise
//
// SAFETY RULE: external text is NEVER rendered as HTML.
// All title text goes into DOM via textContent (React's default string rendering).
import type { EvidenceItem } from '../types/data'

interface Props {
  items: EvidenceItem[]
  themeLabel: string
}

function FlagBadge({ flags }: { flags: string[] }) {
  if (flags.length === 0) return null
  const isPlanted = flags.includes('injection_test')
  return (
    <span className={`badge ${isPlanted ? 'badge-planted' : 'badge-flagged'}`}>
      {isPlanted ? 'FLAGGED — PLANTED TEST' : 'FLAGGED'}
    </span>
  )
}

const SOURCE_LABEL: Record<string, string> = {
  arxiv: 'arXiv',
  hacker_news: 'Hacker News',
  github_advisories: 'GH Advisory',
  cisa_kev: 'CISA KEV',
  epss: 'EPSS',
}

const SIDE_COLOR: Record<string, string> = {
  attack: '#e74c3c',
  defence: '#27ae60',
  unclear: '#95a5a6',
}

export function EvidenceTimeline({ items, themeLabel }: Props) {
  if (items.length === 0) {
    return (
      <div className="card">
        <h2>Evidence Timeline</h2>
        <p style={{ color: 'var(--muted)', fontSize: 13 }}>
          {themeLabel ? `No evidence items for "${themeLabel}".` : 'Select a theme to see evidence.'}
        </p>
      </div>
    )
  }

  return (
    <div className="card">
      <h2>Evidence Timeline — {themeLabel}</h2>
      <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {items.map((item) => (
          <li
            key={item.id}
            style={{
              borderLeft: `3px solid ${item.flags.length > 0 ? 'var(--danger)' : SIDE_COLOR[item.side] ?? '#ccc'}`,
              paddingLeft: 10,
              background: item.flags.length > 0 ? '#fef2f2' : 'transparent',
              borderRadius: 4,
              padding: '6px 8px 6px 10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 2 }}>
              <span className="badge badge-untrusted">UNTRUSTED</span>
              <FlagBadge flags={item.flags} />
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                {SOURCE_LABEL[item.source] ?? item.source} · Zone {item.zone} · {item.side} · {item.published}
              </span>
            </div>
            {/* Title rendered as plain text — React never sets innerHTML here */}
            <p style={{ fontSize: 13, margin: 0 }}>{item.title}</p>
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontSize: 11, color: 'var(--accent)' }}
            >
              {item.url}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}
