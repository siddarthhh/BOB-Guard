import React from 'react';
import { Source } from '../types/data';

interface Props {
  sources: Source[];
  generatedAt: string;
}

export default function SourcesPanel({ sources, generatedAt }: Props) {
  return (
    <div style={wrap}>
      <div style={metaRow}>
        <span style={metaLabel}>Last generated:</span>
        <span style={metaVal}>{new Date(generatedAt).toUTCString()}</span>
      </div>
      <div style={grid}>
        {sources.map(s => (
          <div key={s.name} style={{ ...sourceCard, borderColor: s.ok ? '#1e4a1e' : '#4a1e1e' }}>
            <div style={cardHead}>
              <span style={{ ...statusDot, background: s.ok ? '#3dcc3d' : '#cc3d3d' }} />
              <span style={sourceName}>{s.name.replace(/_/g, ' ')}</span>
              <span style={{ ...statusLabel, color: s.ok ? '#3dcc3d' : '#cc3d3d' }}>
                {s.ok ? 'OK' : 'FAIL'}
              </span>
            </div>
            <div style={detailRow}>
              <span style={detailKey}>Items</span>
              <span style={detailVal}>{s.items.toLocaleString()}</span>
            </div>
            <div style={detailRow}>
              <span style={detailKey}>Last success</span>
              <span style={detailVal}>{formatTime(s.last_success)}</span>
            </div>
            <div style={{ ...detailRow, alignItems: 'flex-start' }}>
              <span style={detailKey}>Licence</span>
              <span style={{ ...detailVal, fontSize: 11, lineHeight: 1.4, flex: 1 }}>{s.permission}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function formatTime(ts: string | null): string {
  return ts ? new Date(ts).toUTCString() : 'never';
}

const wrap: React.CSSProperties = { padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 };
const metaRow: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: '#5588aa' };
const metaLabel: React.CSSProperties = { fontWeight: 600 };
const metaVal: React.CSSProperties = { color: '#7ab8e0' };
const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 };
const sourceCard: React.CSSProperties = { background: '#080f1a', border: '1px solid', borderRadius: 6, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 5 };
const cardHead: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 };
const statusDot: React.CSSProperties = { width: 8, height: 8, borderRadius: '50%', flexShrink: 0 };
const sourceName: React.CSSProperties = { flex: 1, fontSize: 14, fontWeight: 700, color: '#d8eeff', textTransform: 'capitalize' };
const statusLabel: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: '0.05em' };
const detailRow: React.CSSProperties = { display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 };
const detailKey: React.CSSProperties = { color: '#4a7a9a', minWidth: 72, flexShrink: 0 };
const detailVal: React.CSSProperties = { color: '#8ab8d8' };
