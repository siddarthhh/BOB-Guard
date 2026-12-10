// src/components/RoleFilter.tsx
// 4 role buttons. On role change: dims off-role themes to 30% opacity,
// re-sorts theme list per role rules (PROJECT.md §9 B3).
import type { Role } from '../types/data'

interface Props {
  selected: Role
  onChange: (role: Role) => void
}

const ROLES: { id: Role; label: string }[] = [
  { id: 'developer',  label: 'AI Developer' },
  { id: 'vehicle',    label: 'Vehicle Engineer' },
  { id: 'security',   label: 'Security Lead' },
  { id: 'rnd',        label: 'R&D Lead' },
]

export function RoleFilter({ selected, onChange }: Props) {
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      {ROLES.map((r) => (
        <button
          key={r.id}
          onClick={() => onChange(r.id)}
          style={{
            padding: '5px 14px',
            borderRadius: 6,
            border: '1px solid var(--border)',
            background: selected === r.id ? 'var(--accent)' : 'var(--surface)',
            color: selected === r.id ? '#fff' : 'var(--text)',
            fontWeight: selected === r.id ? 600 : 400,
            cursor: 'pointer',
            fontSize: 13,
          }}
        >
          {r.label}
        </button>
      ))}
    </div>
  )
}
