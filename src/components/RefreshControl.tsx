import React, { useCallback, useEffect, useRef, useState } from 'react';

/** Status from the dev server: refreshPlugin in scripts/refresh-lib.mjs. */
interface Status {
  running: boolean;
  step: number;
  total: number;
  label: string | null;
  detail: string | null;
  finishedAt: string | null;
  error: string | null;
  warnings: string[];
  dataVersion: number;
}

interface Props {
  generatedAt: string;
  onNewData: () => void;
}

const DAILY_KEY = 'bob-guard-update-daily';

const utcDay = (iso: string) => new Date(iso).toISOString().slice(0, 10);

/** Daily update: due when the data is from an earlier UTC day, with one attempt per day. */
export function dailyUpdateDue(generatedAt: string, finishedAt: string | null, now: string): boolean {
  const today = utcDay(now);
  return utcDay(generatedAt) < today && (finishedAt === null || utcDay(finishedAt) < today);
}

export default function RefreshControl({ generatedAt, onNewData }: Props) {
  const [status, setStatus] = useState<Status | null>(null);
  const [daily, setDaily] = useState(() => localStorage.getItem(DAILY_KEY) !== 'off');
  const version = useRef<number | null>(null);

  const call = useCallback(async (method: 'GET' | 'POST') => {
    try {
      const res = await fetch('/api/refresh', { method, headers: { 'X-Bob-Guard': 'refresh' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next: Status = await res.json();
      if (version.current !== null && version.current !== next.dataVersion) onNewData();
      version.current = next.dataVersion;
      setStatus(next);
    } catch {
      setStatus(null); // the dev server was stopped; keep showing the loaded data
    }
  }, [onNewData]);

  const running = status?.running ?? false;

  // A public build has no server that could run the pipeline, so it only shows the date.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    void call('GET');
    const timer = setInterval(() => void call('GET'), running ? 2_000 : 30_000);
    return () => clearInterval(timer);
  }, [call, running]);

  useEffect(() => {
    if (daily && status && !status.running && dailyUpdateDue(generatedAt, status.finishedAt, new Date().toISOString())) {
      void call('POST');
    }
  }, [call, daily, status, generatedAt]);

  const updated = new Date(generatedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  return (
    <div style={wrap}>
      <div style={row}>
        <span>Updated {updated}</span>
        {import.meta.env.DEV && (
          <>
            <button
              onClick={() => void call('POST')}
              disabled={running || !status}
              title="Takes up to 25 minutes. You can keep using the dashboard."
              style={{ ...btn, opacity: running || !status ? 0.5 : 1, cursor: running || !status ? 'default' : 'pointer' }}
            >
              {running ? 'Refreshing…' : '↻ Refresh now'}
            </button>
            <label style={label} title="Refreshes once a day while the dashboard is open">
              <input
                type="checkbox" checked={daily} style={{ accentColor: '#3b82d4' }}
                onChange={e => { setDaily(e.target.checked); localStorage.setItem(DAILY_KEY, e.target.checked ? 'on' : 'off'); }}
              />
              Update daily
            </label>
          </>
        )}
      </div>
      <div role="status" style={{ textAlign: 'right' }}>
        {running && status && (
          <span style={{ color: '#a8d8f8' }}>
            {status.step > 0 && `Step ${status.step} of ${status.total}: `}{status.label}{status.detail && ` · ${status.detail}`}
          </span>
        )}
        {!running && status?.error && <span style={{ color: '#ff7766' }}>{status.error} The previous data is unchanged.</span>}
        {!running && status?.warnings.map(w => <div key={w} style={{ color: '#ffbb00' }}>{w}</div>)}
      </div>
    </div>
  );
}

const wrap: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 560, fontSize: 13, color: '#7ab8e0' };
const row: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 12 };
const btn: React.CSSProperties = { padding: '5px 14px', border: '1px solid #3b82d4', borderRadius: 4, background: '#1a3a5c', color: '#e8f4ff', fontSize: 14, fontWeight: 700 };
const label: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' };
