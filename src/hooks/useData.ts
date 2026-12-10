// src/hooks/useData.ts
// Loads public/data.json. Offline-safe — no network required if the file is committed.
// Exposes refresh() to trigger an on-demand pipeline re-run via the /api/refresh
// endpoint (available when running npm run dev with the Vite proxy, or locally).
// Falls back to a simple data reload if the pipeline endpoint is not available.
import { useEffect, useState, useCallback } from 'react'
import type { DashboardData } from '../types/data'

interface UseDataResult {
  data: DashboardData | null
  loading: boolean
  error: string | null
  refreshing: boolean
  refresh: () => void
}

async function fetchData(): Promise<DashboardData> {
  const r = await fetch('/data.json', { cache: 'no-store' })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json() as Promise<DashboardData>
}

export function useData(): UseDataResult {
  const [data, setData]           = useState<DashboardData | null>(null)
  const [loading, setLoading]     = useState(true)
  const [error, setError]         = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  // Initial load
  useEffect(() => {
    fetchData()
      .then((d) => { setData(d); setLoading(false) })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e))
        setLoading(false)
      })
  }, [])

  // On-demand refresh: calls the local pipeline runner endpoint if available,
  // then reloads data.json. If the endpoint is not reachable (e.g. CI/prod),
  // just reloads data.json directly.
  // A 120-second AbortController timeout prevents the browser from hanging
  // if the pipeline takes longer than expected.
  const refresh = useCallback(() => {
    if (refreshing) return
    setRefreshing(true)
    setError(null)

    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 360_000) // 6 min — covers worst-case pipeline

    const runPipeline = fetch('/api/refresh', { method: 'POST', signal: controller.signal })
      .then((r) => { if (!r.ok) throw new Error(`Pipeline failed (HTTP ${r.status})`) })
      .catch((e: unknown) => {
        if (e instanceof Error && e.name === 'AbortError') {
          throw new Error('Refresh timed out after 6 min — try again')
        }
        // Endpoint not reachable (e.g. prod) — just reload the JSON
      })
      .finally(() => clearTimeout(timeoutId))

    runPipeline
      .then(() => fetchData())
      .then((d) => { setData(d) })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => setRefreshing(false))
  }, [refreshing])

  return { data, loading, error, refreshing, refresh }
}
