/**
 * Pure Strudel pattern-to-timeline model extraction, lane grouping, and loop
 * length detection used by `timelineStore`.
 */
import type { StrudelHap } from '@strudel/web';
import {
  laneNameForValue,
  type StemGroup,
  stemGroupForValue,
  stemGroupRank,
} from '../../@common/lane';

export interface TimelineSourceLocation {
  start: number;
  end: number;
}

export interface TimelineEvent {
  start: number;
  end: number;
  lane: string;
  label: string;
  group?: StemGroup;
  color?: string;
  locations?: TimelineSourceLocation[];
}

export interface TimelineLane {
  name: string;
  color: string;
  group?: StemGroup;
}

const LANE_PALETTE = [
  '#34d399', // emerald-400
  '#38bdf8', // sky-400
  '#fbbf24', // amber-400
  '#a78bfa', // violet-400
  '#fb7185', // rose-400
  '#fb923c', // orange-400
  '#2dd4bf', // teal-400
  '#e879f9', // fuchsia-400
  '#a3e635', // lime-400
  '#60a5fa', // blue-400
  '#f472b6', // pink-400
  '#facc15', // yellow-400
];

function labelForValue(value: Record<string, unknown>, lane: string): string {
  if (typeof value.note === 'string' || typeof value.note === 'number') {
    return String(value.note);
  }
  if (typeof value.s === 'string' && value.s.trim()) {
    if (typeof value.n === 'number') {
      return `${value.s}:${value.n}`;
    }
    return value.s;
  }
  if (typeof value.n === 'number' || typeof value.n === 'string') {
    return String(value.n);
  }
  return lane;
}

/** Converts Strudel `Hap`s returned by `pattern.queryArc(...)` into normalized timeline events. */
export function extractTimelineEvents(
  haps: readonly StrudelHap[],
): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  for (const hap of haps) {
    if (!hap || typeof hap.hasOnset !== 'function' || !hap.hasOnset()) continue;
    const start = Number(hap.whole?.begin);
    const rawEnd = Number(hap.whole?.end);
    const dur = Number(hap.duration);
    const end =
      Number.isFinite(rawEnd) && rawEnd > start
        ? rawEnd
        : Number.isFinite(dur) && dur > 0
          ? start + dur
          : start + 0.125;

    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;

    const value =
      hap.value && typeof hap.value === 'object'
        ? (hap.value as Record<string, unknown>)
        : {};
    const lane = laneNameForValue(value);
    const label = labelForValue(value, lane);
    const group = stemGroupForValue(value);
    const color =
      typeof value.color === 'string' && value.color.trim()
        ? value.color.trim()
        : undefined;
    const rawLocations = hap.context?.locations;
    const locations = Array.isArray(rawLocations)
      ? rawLocations.filter(
          (loc): loc is TimelineSourceLocation =>
            Boolean(loc) &&
            typeof loc.start === 'number' &&
            typeof loc.end === 'number' &&
            Number.isFinite(loc.start) &&
            Number.isFinite(loc.end) &&
            loc.end >= loc.start,
        )
      : [];

    events.push({
      start,
      end,
      lane,
      label,
      ...(group ? { group } : {}),
      color,
      ...(locations.length > 0 ? { locations } : {}),
    });
  }
  return events;
}

/**
 * Returns a deterministic list of lanes with assigned colors, ordered by
 * canonical DAW stem group (`drums → perc → bass → … → vocals → untagged`)
 * while preserving order of first appearance within each group.
 */
export function groupTimelineLanes(
  events: readonly TimelineEvent[],
): TimelineLane[] {
  const seen = new Map<
    string,
    {
      name: string;
      group?: StemGroup;
      explicitColor?: string;
      firstSeenIdx: number;
    }
  >();
  for (const ev of events) {
    const existing = seen.get(ev.lane);
    if (!existing) {
      seen.set(ev.lane, {
        name: ev.lane,
        ...(ev.group ? { group: ev.group } : {}),
        ...(ev.color ? { explicitColor: ev.color } : {}),
        firstSeenIdx: seen.size,
      });
    } else if (!existing.group && ev.group) {
      existing.group = ev.group;
    }
  }

  return Array.from(seen.values())
    .sort((a, b) => {
      const rankDiff = stemGroupRank(a.group) - stemGroupRank(b.group);
      return rankDiff !== 0 ? rankDiff : a.firstSeenIdx - b.firstSeenIdx;
    })
    .map((entry, sortedIdx) => ({
      name: entry.name,
      color:
        entry.explicitColor ?? LANE_PALETTE[sortedIdx % LANE_PALETTE.length],
      ...(entry.group ? { group: entry.group } : {}),
    }));
}

const MAX_DETECT_CYCLES = 128;
const VERIFY_WINDOW_CYCLES = 16;
export const TIMELINE_DETECT_TOTAL_CYCLES =
  MAX_DETECT_CYCLES + VERIFY_WINDOW_CYCLES;

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter++;
  }
  return inter / (a.size + b.size - inter);
}

/**
 * Detects the smallest repeating loop length (in cycles, up to 128) from an
 * already-extracted array of events covering `[0, totalCycles)`.
 * Returns `fallback` if the event list is empty or non-repeating.
 */
export function detectLoopLengthFromEvents(
  allEvents: readonly TimelineEvent[],
  totalCycles = TIMELINE_DETECT_TOTAL_CYCLES,
  fallback = 8,
): number {
  if (allEvents.length === 0) return fallback;

  const buckets: string[][] = Array.from({ length: totalCycles }, () => []);
  const laneSets: Set<string>[] = Array.from(
    { length: totalCycles },
    () => new Set<string>(),
  );
  for (const ev of allEvents) {
    const cycleIdx = Math.floor(ev.start + 1e-6);
    if (cycleIdx < 0 || cycleIdx >= totalCycles) continue;
    const relStart = Math.round((ev.start - cycleIdx) * 1000);
    const relEnd = Math.round((ev.end - cycleIdx) * 1000);
    buckets[cycleIdx].push(`${ev.lane}|${ev.label}|${relStart}|${relEnd}`);
    laneSets[cycleIdx].add(ev.lane);
  }

  const cycleSigs = buckets.map((b) =>
    b.length > 0 ? b.sort().join(';') : '',
  );

  // Pass 1: exact per-cycle event match.
  for (let period = 1; period <= MAX_DETECT_CYCLES; period++) {
    const comparisons = totalCycles - period;
    if (comparisons < Math.min(period, VERIFY_WINDOW_CYCLES)) continue;
    let allMatch = true;
    for (let i = 0; i < comparisons; i++) {
      if (cycleSigs[i] !== cycleSigs[i + period]) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      return period;
    }
  }

  // Pass 2: fuzzy structural match (handles phase-shifted inner loops, sparse
  // accents like crashes/chimes, or tracks with `.sometimesBy()` / `rand`).
  const eventSets = buckets.map((b) => new Set(b));
  let bestPeriod = -1;
  let bestScore = 0;
  for (let period = 1; period <= MAX_DETECT_CYCLES; period++) {
    const comparisons = totalCycles - period;
    if (comparisons < Math.min(period, VERIFY_WINDOW_CYCLES)) continue;
    let allLanesMatch = true;
    let scoreSum = 0;
    for (let i = 0; i < comparisons; i++) {
      const laneSim = jaccard(laneSets[i], laneSets[i + period]);
      if (laneSim < 1) allLanesMatch = false;
      scoreSum += (laneSim + jaccard(eventSets[i], eventSets[i + period])) / 2;
    }
    if (allLanesMatch) {
      return period;
    }
    const score = scoreSum / comparisons;
    if (score > bestScore + 1e-6) {
      bestScore = score;
      bestPeriod = period;
    }
  }

  return bestPeriod > 0 && bestScore >= 0.8 ? bestPeriod : fallback;
}

/**
 * Detects the smallest repeating loop length (in cycles, up to 128) of a
 * Strudel pattern across `144` cycles (128 + 16-bar verification window).
 * Returns `fallback` if the pattern is empty or non-repeating.
 */
export function detectLoopLength(
  queryArc: (begin: number, end: number) => readonly StrudelHap[],
  fallback = 8,
): number {
  let allEvents: TimelineEvent[];
  try {
    allEvents = extractTimelineEvents(
      queryArc(0, TIMELINE_DETECT_TOTAL_CYCLES),
    );
  } catch {
    return fallback;
  }
  return detectLoopLengthFromEvents(
    allEvents,
    TIMELINE_DETECT_TOTAL_CYCLES,
    fallback,
  );
}
