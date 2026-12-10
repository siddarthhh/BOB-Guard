// src/types/data.ts
// Mirrors the data.json contract defined in PROJECT.md §7.
// B owns this file. Do not add fields not in the contract.

export interface SourceStatus {
  name: string;
  ok: boolean;
  items: number;
  last_success: string; // ISO-8601
  permission: string;
}

export interface ZoneEntry {
  heat: number;
  count_28d: number;
}

export interface WeekEntry {
  window_end: string;   // YYYY-MM-DD
  items: number;
  attack_momentum: number;
  defence_momentum: number;
  gap: number;
  storm_position: number | null;
  hype_score: number;   // 0–100
  harm_score: number;   // 0–100
}

export type EvidenceSide = 'attack' | 'defence' | 'unclear';

export interface EvidenceItem {
  source: string;
  id: string;
  title: string;
  url: string;
  published: string;    // YYYY-MM-DD
  zone: number;         // 1–4
  side: EvidenceSide;
  trusted: false;       // always false for external content
  flags: string[];      // suspicious phrase matches
}

export interface Theme {
  id: string;           // snake_case, e.g. "prompt_injection"
  label: string;
  attack_momentum: number;
  defence_momentum: number;
  gap: number;
  breakout: boolean;
  storm_position: number | null;
  hype_score: number;   // 0–100
  harm_score: number;   // 0–100
  kev_count: number;
  max_epss: number | null;
  silent_threat: boolean;
  zones: {
    '1': ZoneEntry;
    '2': ZoneEntry;
    '3': ZoneEntry;
    '4': ZoneEntry;
  };
  weeks: WeekEntry[];   // exactly 12, oldest first
  evidence: EvidenceItem[];  // at most 5
}

export interface BlastPackage {
  name: string;
  version: string;
  parent: string | null;
}

export interface BlastVuln {
  id: string;
  url: string;
  package: string;
  theme_ids: string[];
  epss: number | null;
  in_kev: boolean | null;
  safe_version: string | null;
}

export interface BlastRadius {
  scanned_at: string;   // ISO-8601
  source_file: string;
  packages: BlastPackage[];
  vulnerabilities: BlastVuln[];
}

export interface Scorecard {
  forecasts: number | null;
  hits: number | null;
  precision: number | null;
  base_rate: number | null;
}

export interface DashboardData {
  sample: boolean;
  generated_at: string; // ISO-8601
  sources: SourceStatus[];
  themes: Theme[];
  blast_radius: BlastRadius;
  scorecard: Scorecard;
}

/** Role IDs used by RoleFilter */
export type Role = 'developer' | 'vehicle' | 'security' | 'rnd';
