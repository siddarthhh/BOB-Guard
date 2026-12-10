import { EvidenceItem, Theme } from '../types/data';

interface Props {
  themes: Theme[];
  selectedId: string | null;
}

function renderLabel(flags: string[]): { text: string; color: string } {
  if (flags.length === 0) return { text: 'UNTRUSTED', color: '#5588aa' };
  if (flags.includes('injection_test')) return { text: 'FLAGGED — PLANTED TEST', color: '#ff6655' };
  return { text: 'FLAGGED', color: '#ff6600' };
}

export default function EvidenceTimeline({ themes, selectedId }: Props) {
  const toShow: Array<{ theme: Theme; item: EvidenceItem }> = [];

  for (const theme of themes) {
    if (selectedId !== null && theme.id !== selectedId) continue;
    for (const item of theme.evidence) {
      toShow.push({ theme, item });
    }
  }

  toShow.sort((a, b) => b.item.published.localeCompare(a.item.published));

  if (toShow.length === 0) {
    return (
      <div style={emptyStyle}>
        {selectedId ? 'No evidence items for this theme.' : 'No evidence items found.'}
      </div>
    );
  }

  return (
    <ul style={listStyle}>
      {toShow.map(({ theme, item }) => {
        const { text: labelText, color: labelColor } = renderLabel(item.flags);
        return (
          <li
            key={`${theme.id}-${item.source}-${item.id}`}
            style={item.flags.length ? { ...itemStyle, border: '1px solid #ff2200', background: '#2a0d0d' } : itemStyle}
          >
            {/* Badges row */}
            <div style={badgeRowStyle}>
              {item.flags.length > 0 && (
                <span style={{ ...badgeStyle, color: '#8ab8d8', borderColor: '#5588aa', background: '#5588aa22' }}>UNTRUSTED</span>
              )}
              <span style={{ ...badgeStyle, color: labelColor, borderColor: labelColor, background: labelColor + '22' }}>
                {labelText}
              </span>
              <span style={{ ...badgeStyle, color: '#5588aa', borderColor: '#2a4060', background: '#0d1e34' }}>
                {item.source.replace(/_/g, ' ').toUpperCase()}
              </span>
              <span style={{ ...badgeStyle, color: item.side === 'attack' ? '#ff7744' : '#44cc88', borderColor: item.side === 'attack' ? '#ff4422' : '#22aa66', background: item.side === 'attack' ? '#2a0d00' : '#001a0d' }}>
                {item.side.toUpperCase()}
              </span>
              <span style={{ ...badgeStyle, color: '#7ab8e0', borderColor: '#1e3a5a', background: '#0a1a2e' }}>
                Zone {item.zone}
              </span>
              <span style={themePillStyle}>{theme.label}</span>
            </div>

            {/* Title — plain text only, never innerHTML */}
            <div style={titleStyle}>
              {item.title}
            </div>

            {/* Meta row */}
            <div style={metaStyle}>
              <span>{item.published}</span>
              <span>·</span>
              {/* Render URL as a link but title is text-only above */}
              {/^https?:\/\//i.test(item.url) && item.flags.length === 0 ? (
                <a href={item.url} target="_blank" rel="noopener noreferrer" style={linkStyle}>
                  {item.url}
                </a>
              ) : (
                <span>link disabled</span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const listStyle: React.CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

const itemStyle: React.CSSProperties = {
  background: '#0a1620',
  border: '1px solid #1a3050',
  borderRadius: 6,
  padding: '10px 14px',
};

const badgeRowStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 6,
  marginBottom: 7,
};

const badgeStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  padding: '2px 7px',
  borderRadius: 3,
  border: '1px solid',
  letterSpacing: '0.04em',
};

const themePillStyle: React.CSSProperties = {
  fontSize: 11,
  color: '#7ab8e0',
  borderColor: '#1e3a5a',
  background: '#0d1e34',
  border: '1px solid #1e3a5a',
  borderRadius: 3,
  padding: '2px 7px',
};

const titleStyle: React.CSSProperties = {
  fontSize: 16,
  color: '#d8eeff',
  fontWeight: 500,
  lineHeight: 1.4,
  marginBottom: 5,
  // text-only: rendered as text node, never as HTML
};

const metaStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 6,
  fontSize: 13,
  color: '#4a7a9a',
};

const linkStyle: React.CSSProperties = {
  color: '#3b82d4',
  textDecoration: 'none',
  wordBreak: 'break-all',
};

const emptyStyle: React.CSSProperties = {
  padding: '24px',
  color: '#4a7a9a',
  fontSize: 16,
  textAlign: 'center',
};

// Need React import for CSSProperties
import React from 'react';
