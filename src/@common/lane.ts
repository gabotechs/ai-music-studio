/**
 * Canonical DAW stem groups ordered top-to-bottom (rhythm foundation → harmony
 * → melody → FX → vocals), mirroring classic mixing console / timeline layouts.
 */
export const STEM_GROUPS = [
  'drums',
  'perc',
  'bass',
  'chords',
  'keys',
  'guitar',
  'pads',
  'lead',
  'strings',
  'brass',
  'fx',
  'vocals',
] as const;

export type StemGroup = (typeof STEM_GROUPS)[number];

const STEM_GROUP_ORDER = new Map<StemGroup, number>(
  STEM_GROUPS.map((group, idx) => [group, idx]),
);

const STEM_GROUP_ALIASES: Readonly<Record<string, StemGroup>> = {
  drum: 'drums',
  drums: 'drums',
  kit: 'drums',
  perc: 'perc',
  percussion: 'perc',
  bass: 'bass',
  chord: 'chords',
  chords: 'chords',
  harmony: 'chords',
  rhythm: 'chords',
  key: 'keys',
  keys: 'keys',
  piano: 'keys',
  organ: 'keys',
  ep: 'keys',
  rhodes: 'keys',
  guitar: 'guitar',
  guitars: 'guitar',
  gtr: 'guitar',
  pad: 'pads',
  pads: 'pads',
  atmos: 'pads',
  ambient: 'pads',
  texture: 'pads',
  lead: 'lead',
  leads: 'lead',
  melody: 'lead',
  solo: 'lead',
  arp: 'lead',
  synth: 'lead',
  string: 'strings',
  strings: 'strings',
  orch: 'strings',
  orchestra: 'strings',
  brass: 'brass',
  horn: 'brass',
  horns: 'brass',
  winds: 'brass',
  woodwinds: 'brass',
  fx: 'fx',
  sfx: 'fx',
  riser: 'fx',
  sweep: 'fx',
  foley: 'fx',
  vocal: 'vocals',
  vocals: 'vocals',
  vox: 'vocals',
  voice: 'vocals',
  choir: 'vocals',
};

/** Default timeline color per DAW stem group (overridable via `.color(...)`). */
export const STEM_GROUP_COLORS: Readonly<Record<StemGroup, string>> = {
  drums: '#fb7185', // rose-400
  perc: '#fb923c', // orange-400
  bass: '#a78bfa', // violet-400
  chords: '#34d399', // emerald-400
  keys: '#2dd4bf', // teal-400
  guitar: '#a3e635', // lime-400
  pads: '#60a5fa', // blue-400
  lead: '#fbbf24', // amber-400
  strings: '#facc15', // yellow-400
  brass: '#f59e0b', // amber-500
  fx: '#38bdf8', // sky-400
  vocals: '#f472b6', // pink-400
};

function readTrimmedString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Resolves a label token (case-insensitive) to a canonical DAW `StemGroup`. */
export function normalizeStemGroup(raw: string): StemGroup | undefined {
  return STEM_GROUP_ALIASES[raw.trim().toLowerCase()];
}

/** Returns the sort rank for a DAW `StemGroup` (untagged lanes sort last). */
export function stemGroupRank(group: StemGroup | undefined): number {
  if (!group) return STEM_GROUPS.length;
  return STEM_GROUP_ORDER.get(group) ?? STEM_GROUPS.length;
}

/**
 * Extracts the DAW stem group from a Strudel hap's standard `.label(...)` value.
 * Supports both `.label("drums")` and `.label("bass:sub-bass")` (Strudel splits
 * `:` into `value.label` and `value.activeLabel`).
 */
export function stemGroupForValue(
  value: Record<string, unknown>,
): StemGroup | undefined {
  const rawLabel = readTrimmedString(value.label);
  if (!rawLabel) return undefined;
  return normalizeStemGroup(rawLabel);
}

/**
 * Computes the canonical lane name for a Strudel hap's value object.
 * Shared between the frontend timeline UI and the standalone offline renderer
 * so `--solo`, `--mute`, and `--stems` always match timeline lane names.
 *
 * Respects standard Strudel `.label(...)`:
 * - `.label("bass:sub-bass")` → lane `"sub-bass"` (group `"bass"`)
 * - `.label("drums")` → keeps sample/sound name (`bd`, `sd`, …) under group `"drums"`
 * - `.label("my-synth")` → lane `"my-synth"` (custom lane name, untagged group)
 */
export function laneNameForValue(value: Record<string, unknown>): string {
  const activeLabel = readTrimmedString(value.activeLabel);
  if (activeLabel) return activeLabel;

  const rawLabel = readTrimmedString(value.label);
  if (rawLabel && !normalizeStemGroup(rawLabel)) {
    return rawLabel;
  }

  const s = readTrimmedString(value.s);
  const bank = readTrimmedString(value.bank);
  if (bank && s) return `${bank}:${s}`;
  if (s) return s;
  if (value.note !== undefined || value.freq !== undefined) return 'synth';
  if (value.n !== undefined) return 'pattern';
  return 'event';
}
