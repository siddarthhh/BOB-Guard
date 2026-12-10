import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { exec } from 'child_process'
import { promisify } from 'util'
import type { Plugin } from 'vite'

const execAsync = promisify(exec)

/** Dev-only plugin: POST /api/refresh runs the pipeline and reloads data.json */
function refreshPlugin(): Plugin {
  return {
    name: 'refresh-pipeline',
    configureServer(server) {
      server.middlewares.use('/api/refresh', async (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }

        res.setHeader('Content-Type', 'application/json')

        const venv = '.venv/bin/python'
        const py   = 'python3'

        // Try venv python first, fall back to system python3
        const interpreter = await execAsync(`test -f ${venv} && echo venv || echo sys`)
          .then((r) => r.stdout.trim() === 'venv' ? venv : py)
          .catch(() => py)

        // 300-second cap per step (worst case: arXiv all-fail in quick mode = 3×6×11s ≈ 200s)
        const STEP_TIMEOUT = 300_000
        try {
          console.log('[refresh] Running pipeline (quick mode)...')
          // --quick fetches only the last 12 weeks (3 arXiv chunks × 6 themes ≈ 63s max)
          await execAsync(`${interpreter} pipeline/collect.py --quick`, { cwd: process.cwd(), timeout: STEP_TIMEOUT })
          await execAsync(`${interpreter} pipeline/blast_radius.py`, { cwd: process.cwd(), timeout: STEP_TIMEOUT })
          await execAsync(`${interpreter} analysis/analyse.py`, { cwd: process.cwd(), timeout: STEP_TIMEOUT })
          console.log('[refresh] Pipeline complete — data.json updated')
          res.statusCode = 200
          res.end(JSON.stringify({ ok: true, message: 'Pipeline complete' }))
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err)
          console.error('[refresh] Pipeline failed:', msg)
          // On failure, restore the sample fixture so the dashboard stays usable
          try {
            await execAsync('cp public/data.json.bak public/data.json 2>/dev/null || true', { cwd: process.cwd() })
          } catch { /* ignore */ }
          res.statusCode = 500
          res.end(JSON.stringify({ ok: false, error: msg }))
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), refreshPlugin()],
})
