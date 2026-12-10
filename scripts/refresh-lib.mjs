// Refreshes public/data.json: collect -> scan -> analyse -> check.
// Used by `npm run refresh` (refresh.mjs) and by the dashboard's "Refresh now" button (refreshPlugin).
//
// The new file is built in data/next.json and replaces public/data.json only after it passes the
// schema check, so a failed refresh never changes what the dashboard and Bob are reading.

import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const NEXT = 'data/next.json';
const HOUR = 3600_000;

export const STEPS = [
  { label: 'Collecting sources', commands: [['pipeline/collect.py']] },
  // Optional, as in daily.yml: the last saved scan is kept and shown with its own date.
  { label: 'Scanning packages', commands: [['pipeline/blast_radius.py']], optional: 'The package scan failed; the last saved scan is shown.' },
  { label: 'Calculating scores', commands: [['analysis/analyse.py', '--out', NEXT]] },
  {
    label: 'Checking the result',
    commands: [['analysis/scorecard.py', '--data', NEXT], ['-W', 'ignore', '-m', 'jsonschema', '-i', NEXT, 'config/schema.json']],
  },
];

/** Runs the project's Python. Resolves with the exit code. */
function runPython(root, args, onLine, signal) {
  const python = [join(root, '.venv/Scripts/python.exe'), join(root, '.venv/bin/python')].find(existsSync);
  if (!python) throw new Error('Python environment .venv not found. Create it first: see "Refresh the data" in README.md.');
  return new Promise((resolve, reject) => {
    const child = spawn(python, args, {
      cwd: root, signal, windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
    });
    const stop = () => child.kill();
    process.once('exit', stop);
    for (const stream of [child.stdout, child.stderr]) createInterface({ input: stream }).on('line', onLine);
    child.on('error', reject);
    child.on('close', code => { process.off('exit', stop); resolve(code); });
  });
}

/** One refresh at a time, also across terminals: arXiv allows a single connection. */
function lock(root) {
  const file = join(root, 'data/refresh.lock');
  const take = () => writeFileSync(file, String(process.pid), { flag: 'wx' });
  try {
    take();
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    let alive = Date.now() - statSync(file).mtimeMs < 2 * HOUR;
    try { process.kill(Number(readFileSync(file, 'utf8')), 0); } catch (e) { if (e.code !== 'EPERM') alive = false; }
    if (alive) throw new Error('Another refresh is already running.');
    rmSync(file, { force: true }); // left behind by a refresh that was killed
    take();
  }
  return () => rmSync(file, { force: true });
}

async function replaceFile(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (err) { // Windows refuses while another program is reading the file
      if (attempt === 10) throw err;
      await new Promise(r => setTimeout(r, 200));
    }
  }
}

/** collect.py never reuses a response after 12 hours, so daily runs would pile up old ones. */
async function pruneCache(root) {
  const cache = join(root, 'data/cache');
  for (const source of await readdir(cache).catch(() => [])) {
    for (const name of await readdir(join(cache, source)).catch(() => [])) {
      const file = join(cache, source, name);
      if (name.endsWith('.json') && Date.now() - (await stat(file)).mtimeMs > 24 * HOUR) await rm(file, { force: true });
    }
  }
}

async function failedSources(root) {
  const { sources } = JSON.parse(await readFile(join(root, 'data/collect_status.json'), 'utf8'));
  return Object.keys(sources).filter(name => !sources[name].ok);
}

/** Resolves with a list of warnings; rejects if public/data.json was not updated. */
export async function refresh({ root = ROOT, exec = runPython, onProgress = () => {}, onOutput = () => {}, signal } = {}) {
  const release = lock(root);
  const warnings = [];
  try {
    for (const [i, { label, commands, optional }] of STEPS.entries()) {
      onProgress({ step: i + 1, label, detail: null });
      for (const args of commands) {
        let last = '';
        const code = await exec(root, args, line => {
          onOutput(line);
          if (line.trim()) last = line.trim();
          const source = /^\[([a-z_]+)\]/.exec(line); // collect.py: "[arxiv] collecting 60 weeks..."
          if (source) onProgress({ step: i + 1, label, detail: source[1].replace(/_/g, ' ') });
        }, signal);
        if (code === 0) continue;
        if (!optional) throw new Error(`Step ${i + 1} of ${STEPS.length} (${label}) failed: ${last || `exit code ${code}`}`);
        warnings.push(optional);
      }
      if (i === 0) {
        const failed = await failedSources(root);
        if (failed.length) warnings.push(`Could not fetch ${failed.join(', ').replace(/_/g, ' ')}; the last good data is kept.`);
      }
    }
    await replaceFile(join(root, NEXT), join(root, 'public/data.json'));
    await pruneCache(root);
    return warnings;
  } finally {
    await rm(join(root, NEXT), { force: true });
    release();
  }
}

/** Vite plugin, dev server only. GET /api/refresh: status. POST /api/refresh: start. */
export function refreshPlugin({ root = ROOT, run = refresh } = {}) {
  return {
    name: 'bob-guard-refresh',
    apply: 'serve',
    configureServer(server) {
      const state = { running: false, step: 0, total: STEPS.length, label: null, detail: null, finishedAt: null, error: null, warnings: [] };
      const stop = new AbortController();
      server.httpServer?.once('close', () => stop.abort());

      async function start() {
        Object.assign(state, { running: true, step: 0, label: 'Starting', detail: null, error: null, warnings: [] });
        const log = createWriteStream(join(root, 'data/refresh.log'));
        log.on('error', () => {});
        try {
          state.warnings = await run({ root, signal: stop.signal, onProgress: p => Object.assign(state, p), onOutput: line => log.write(`${line}\n`) });
        } catch (err) {
          state.error = err.message;
        } finally {
          log.end();
          Object.assign(state, { running: false, finishedAt: new Date().toISOString() });
        }
      }

      server.middlewares.use('/api/refresh', (req, res, next) => {
        // Only this computer's own dashboard may start a job: other sites cannot send the custom
        // header without permission, and the Host check stops a foreign domain pointed at localhost.
        const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '');
        if (req.method !== 'GET' && req.method !== 'POST') return next();
        if (!local || (req.method === 'POST' && req.headers['x-bob-guard'] !== 'refresh')) {
          res.statusCode = 403;
          return res.end();
        }
        if (req.method === 'POST' && !state.running) void start();
        const file = join(root, 'public/data.json');
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        // dataVersion also changes after `npm run refresh` or a git pull, so an open page follows those too.
        res.end(JSON.stringify({ ...state, dataVersion: existsSync(file) ? statSync(file).mtimeMs : 0 }));
      });
    },
  };
}
