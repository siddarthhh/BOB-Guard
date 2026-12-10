import { Scorecard as ScorecardData } from '../types/data';

export default function Scorecard({ scorecard }: { scorecard: ScorecardData }) {
  const { forecasts, hits, precision, base_rate, note } = scorecard;
  const established = precision !== null && base_rate !== null && precision > base_rate;

  return (
    <div style={{ padding: '14px 18px', fontSize: 15 }}>
      {!established && (
        <div style={{ color: '#ffcc66' }}>Insufficient data — forecast performance not yet established</div>
      )}
      {note && <div style={{ color: '#7ab8e0', fontSize: 13, marginTop: 4 }}>{note}</div>}
      {precision !== null && base_rate !== null && (
        <div style={{ marginTop: 10, display: 'grid', gridTemplateColumns: 'auto 1fr auto', gap: '8px 12px', alignItems: 'center', maxWidth: 560 }}>
          {([['Precision', precision, '#3b82d4'], ['Base rate', base_rate, '#6a7f95']] as const).map(([label, value, color]) => (
            <div key={label} style={{ display: 'contents' }}>
              <span>{label}</span>
              <span style={{ background: '#10233a', borderRadius: 3 }}>
                <span style={{ display: 'block', height: 14, width: `${value * 100}%`, background: color, borderRadius: 3 }} />
              </span>
              <span>{(value * 100).toFixed(0)}%</span>
            </div>
          ))}
          <span style={{ gridColumn: '1 / -1', fontSize: 13, color: '#7ab8e0' }}>{hits} of {forecasts} breakout forecasts came true</span>
        </div>
      )}
    </div>
  );
}
