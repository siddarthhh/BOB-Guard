// src/hooks/useData.ts
// Loads public/data.json once at startup. Offline-safe — no network required
// if the file is committed.
import { useEffect, useState } from 'react'
import type { DashboardData } from '../types/data'

interface UseDataResult {
  data: DashboardData | null
  loading: boolean
  error: string | null
}

export function useData(): UseDataResult {
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/data.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json() as Promise<DashboardData>
      })
      .then((d) => { setData(d); setLoading(false) })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e))
        setLoading(false)
      })
  }, [])

  return { data, loading, error }
}
