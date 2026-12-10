import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { refresh } from '../scripts/refresh-lib.mjs';
import { dailyUpdateDue } from '../src/components/RefreshControl';

let root: string;
const live = () => readFileSync(join(root, 'public/data.json'), 'utf8');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bob-guard-'));
  for (const dir of ['data/cache/arxiv', 'public']) mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, 'public/data.json'), 'old');
  writeFileSync(join(root, 'data/collect_status.json'), '{"sources":{"arxiv":{"ok":true}}}');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Stands in for Python: analyse.py writes the new file, `failing` exits with 1. */
const python = (failing = '') => async (_root: string, args: string[], onLine: (line: string) => void) => {
  if (args[0] === 'analysis/analyse.py') writeFileSync(join(root, 'data/next.json'), 'new');
  if (failing && args.includes(failing)) { onLine('it broke'); return 1; }
  return 0;
};

test('a successful refresh replaces the data and cleans up', async () => {
  const old = join(root, 'data/cache/arxiv/old.json');
  writeFileSync(old, '');
  utimesSync(old, new Date(0), new Date(0));
  writeFileSync(join(root, 'data/cache/arxiv/today.json'), '');
  expect(await refresh({ root, exec: python() })).toEqual([]);
  expect(live()).toBe('new');
  expect(['data/next.json', 'data/refresh.lock', 'data/cache/arxiv/old.json', 'data/cache/arxiv/today.json']
    .map(f => existsSync(join(root, f)))).toEqual([false, false, false, true]);
});

test.each(['pipeline/collect.py', 'analysis/analyse.py', 'jsonschema'])('if %s fails, the old data stays', async failing => {
  await expect(refresh({ root, exec: python(failing) })).rejects.toThrow('it broke');
  expect(live()).toBe('old');
  expect(existsSync(join(root, 'data/refresh.lock'))).toBe(false);
});

test('a failed scan or source is a warning, not a failure', async () => {
  writeFileSync(join(root, 'data/collect_status.json'), '{"sources":{"arxiv":{"ok":false}}}');
  const warnings = await refresh({ root, exec: python('pipeline/blast_radius.py') });
  expect(warnings).toHaveLength(2);
  expect(live()).toBe('new');
});

test('only one refresh runs at a time, and a dead one does not block', async () => {
  writeFileSync(join(root, 'data/refresh.lock'), String(process.pid));
  await expect(refresh({ root, exec: python() })).rejects.toThrow('already running');
  expect(existsSync(join(root, 'data/refresh.lock'))).toBe(true);
  writeFileSync(join(root, 'data/refresh.lock'), '999999999');
  await refresh({ root, exec: python() });
  expect(live()).toBe('new');
});

test('the daily update runs once per UTC day', () => {
  const now = '2026-12-11T08:00:00Z';
  expect(dailyUpdateDue('2026-12-11T02:00:00Z', null, now)).toBe(false);
  expect(dailyUpdateDue('2026-12-10T14:53:51Z', null, now)).toBe(true);
  expect(dailyUpdateDue('2026-12-10T14:53:51Z', '2026-12-10T15:00:00Z', now)).toBe(true);
  expect(dailyUpdateDue('2026-12-10T14:53:51Z', '2026-12-11T07:00:00Z', now)).toBe(false); // failed today
});
