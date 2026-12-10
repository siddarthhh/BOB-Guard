export interface Source {
  name: string;
  ok: boolean;
  items: number;
  last_success: string | null;
  permission: string;
}

export interface ZoneData {
  heat: number;
  count_28d: number;
}

export interface WeekEntry {
  window_end: string;
  items: number;
  attack_momentum: number;
  defence_momentum: number;
  gap: number;
  storm_position: number | null;
  hype_score: number;
  harm_score: number;
}

export interface EvidenceItem {
  source: string;
  id: string;
  title: string;
  url: string;
  published: string;
  zone: number;
  side: 'attack' | 'defence' | 'unclear';
  trusted: boolean;
  flags: string[];
}

export interface Theme {
  id: string;
  label: string;
  attack_momentum: number;
  defence_momentum: number;
  gap: number;
  breakout: boolean;
  storm_position: number | null;
  hype_score: number;
  harm_score: number;
  kev_count: number;
  max_epss: number | null;
  silent_threat: boolean;
  zones: Record<string, ZoneData>;
  weeks: WeekEntry[];
  evidence: EvidenceItem[];
}

export interface BlastPackage {
  name: string;
  version: string;
  parent: string | null;
}

export interface BlastVulnerability {
  id: string;
  url: string;
  package: string;
  theme_ids: string[];
  epss: number | null;
  in_kev: boolean | null;
  safe_version: string | null;
}

export interface BlastRadius {
  scanned_at: string;
  source_file: string;
  packages: BlastPackage[];
  vulnerabilities: BlastVulnerability[];
}

export interface Scorecard {
  forecasts: number | null;
  hits: number | null;
  precision: number | null;
  base_rate: number | null;
  note?: string;
}

export interface AppData {
  sample: boolean;
  generated_at: string;
  sources: Source[];
  themes: Theme[];
  blast_radius: BlastRadius;
  scorecard: Scorecard;
}
