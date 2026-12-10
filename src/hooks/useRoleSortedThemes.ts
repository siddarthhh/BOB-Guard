// src/hooks/useRoleSortedThemes.ts
// Sorts and identifies top-2 themes for a given role.
// Sort rules (PROJECT.md §9 B3):
//   Developer  : project-vuln themes first (agent_mcp, prompt_injection) → harm_score desc
//   Vehicle    : model_supply_chain + data_poisoning first → harm_score desc
//   Security   : kev_count desc → max_epss desc
//   R&D        : gap desc
import type { Theme, Role } from '../types/data'

const DEVELOPER_FIRST = new Set(['agent_mcp', 'prompt_injection'])
const VEHICLE_FIRST   = new Set(['model_supply_chain', 'data_poisoning'])

export function sortThemesByRole(themes: Theme[], role: Role): Theme[] {
  const sorted = [...themes]

  switch (role) {
    case 'developer':
      sorted.sort((a, b) => {
        const aFirst = DEVELOPER_FIRST.has(a.id) ? 0 : 1
        const bFirst = DEVELOPER_FIRST.has(b.id) ? 0 : 1
        if (aFirst !== bFirst) return aFirst - bFirst
        return b.harm_score - a.harm_score
      })
      break
    case 'vehicle':
      sorted.sort((a, b) => {
        const aFirst = VEHICLE_FIRST.has(a.id) ? 0 : 1
        const bFirst = VEHICLE_FIRST.has(b.id) ? 0 : 1
        if (aFirst !== bFirst) return aFirst - bFirst
        return b.harm_score - a.harm_score
      })
      break
    case 'security':
      sorted.sort((a, b) => {
        if (b.kev_count !== a.kev_count) return b.kev_count - a.kev_count
        return (b.max_epss ?? 0) - (a.max_epss ?? 0)
      })
      break
    case 'rnd':
      sorted.sort((a, b) => b.gap - a.gap)
      break
  }

  return sorted
}

export function topTwoIds(sortedThemes: Theme[]): Set<string> {
  return new Set(sortedThemes.slice(0, 2).map((t) => t.id))
}
