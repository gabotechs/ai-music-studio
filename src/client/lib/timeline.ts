/**
 * Pure data helpers for the Strudel timeline visualizer.
 */
import type { StrudelHap } from '@strudel/web';

export interface TimelineSourceLocation {
  start: number;
  end: number;
}

export interface TimelineEvent {
  start: number;
  end: number;
  lane: string;
  label: string;
  color?: string;
  locations?: TimelineSourceLocation[];
}

export interface TimelineLane {
  name: string;
  color: string;
}

export interface TimelineWindow {
  start: number;
  end: number;
  loopPos: number;
  playheadRatio: number;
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

/** Computes the canonical timeline lane name for a Strudel hap's value object. */
export function laneNameForValue(value: Record<string, unknown>): string {
  const s =
    typeof value.s === 'string' && value.s.trim() ? value.s.trim() : null;
  const bank =
    typeof value.bank === 'string' && value.bank.trim()
      ? value.bank.trim()
      : null;
  if (bank && s) return `${bank}:${s}`;
  if (s) return s;
  if (value.note !== undefined || value.freq !== undefined) return 'synth';
  if (value.n !== undefined) return 'pattern';
  return 'event';
}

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
      color,
      ...(locations.length > 0 ? { locations } : {}),
    });
  }
  return events;
}

interface StringLiteralSpan {
  /** Index of the first character inside the opening quote. */
  start: number;
  /** Index of the closing quote (exclusive end of string content). */
  end: number;
  quote: '"' | "'" | '`';
}

const MINI_TOKEN_CHAR = /[a-zA-Z0-9_-]/;

/**
 * Scans JS/Strudel source code for string and template literal content spans,
 * skipping `//` and `/* *\/` comments and respecting backslash escapes.
 */
function findStringLiteralSpans(code: string): StringLiteralSpan[] {
  const spans: StringLiteralSpan[] = [];
  let i = 0;
  const len = code.length;

  while (i < len) {
    const ch = code[i];

    if (ch === '/' && code[i + 1] === '/') {
      i += 2;
      while (i < len && code[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && code[i + 1] === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      const contentStart = i + 1;
      i++;
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          spans.push({ start: contentStart, end: i, quote });
          i++;
          break;
        }
        if (quote !== '`' && code[i] === '\n') {
          break;
        }
        i++;
      }
      continue;
    }

    i++;
  }

  return spans;
}

function isTokenBounded(
  code: string,
  start: number,
  end: number,
  span: StringLiteralSpan,
): boolean {
  if (start < span.start || end > span.end || end <= start) return false;
  const before = start > span.start ? code[start - 1] : '';
  const after = end < span.end ? code[end] : '';
  return !MINI_TOKEN_CHAR.test(before) && !MINI_TOKEN_CHAR.test(after);
}

function findTokenInSpans(
  code: string,
  spans: readonly StringLiteralSpan[],
  token: string,
): TimelineSourceLocation | null {
  const needle = token.trim().toLowerCase();
  if (!needle) return null;

  for (const span of spans) {
    const content = code.slice(span.start, span.end).toLowerCase();
    let searchFrom = 0;
    while (searchFrom <= content.length - needle.length) {
      const idx = content.indexOf(needle, searchFrom);
      if (idx < 0) break;
      const start = span.start + idx;
      const end = start + needle.length;
      if (isTokenBounded(code, start, end, span)) {
        return { start, end };
      }
      searchFrom = idx + 1;
    }
  }

  return null;
}

/**
 * Chooses the most relevant verified source code location for a timeline event.
 *
 * Filters out bogus 0-based offsets produced when Strudel evaluates single-quoted
 * or dynamic strings at runtime via `miniAllStrings()` (which otherwise point to
 * line 1), prefers the token matching `event.label` or `event.lane`, and recovers
 * exact occurrences inside single-quoted string literals when needed.
 */
export function pickTimelineEventLocation(
  event: Pick<TimelineEvent, 'label' | 'locations'> & { lane?: string },
  code: string,
): TimelineSourceLocation | null {
  const rawLocations = event.locations ?? [];
  if (!code) {
    return rawLocations[0] ?? null;
  }

  const spans = findStringLiteralSpans(code);
  const transpiledSpans = spans.filter(
    (s) => s.quote === '"' || s.quote === '`',
  );
  const singleQuotedSpans = spans.filter((s) => s.quote === "'");

  const normalizedLabel = event.label.trim().toLowerCase();
  const normalizedLane = event.lane?.trim().toLowerCase() ?? '';

  // 1. Keep only locations that land on a token boundary inside a transpiled
  // double-quoted or backtick literal (rejecting bogus 0-based offsets from
  // runtime `mini()` / single-quoted strings).
  const validLocations = rawLocations.filter((loc) => {
    if (loc.end <= loc.start || loc.start < 0 || loc.end > code.length) {
      return false;
    }
    const containing = transpiledSpans.find(
      (span) => loc.start >= span.start && loc.end <= span.end,
    );
    if (!containing) return false;
    if (!isTokenBounded(code, loc.start, loc.end, containing)) return false;
    return code.slice(loc.start, loc.end).trim().length > 0;
  });

  if (validLocations.length > 0) {
    if (normalizedLabel) {
      const exactLabel = validLocations.find(
        (loc) =>
          code.slice(loc.start, loc.end).trim().toLowerCase() ===
          normalizedLabel,
      );
      if (exactLabel) return exactLabel;
    }
    if (normalizedLane && normalizedLane !== normalizedLabel) {
      const exactLane = validLocations.find(
        (loc) =>
          code.slice(loc.start, loc.end).trim().toLowerCase() ===
          normalizedLane,
      );
      if (exactLane) return exactLane;
    }
    return validLocations[0];
  }

  // 2. Recover exact beat occurrences inside single-quoted strings using the
  // relative offset emitted by `mini()` (which wraps `"${str}"` with offset 0).
  const targets = [normalizedLabel, normalizedLane].filter(Boolean);
  for (const loc of rawLocations) {
    const relStart = loc.start - 1;
    const relEnd = loc.end - 1;
    if (relStart < 0 || relEnd <= relStart) continue;

    for (const span of singleQuotedSpans) {
      const start = span.start + relStart;
      const end = span.start + relEnd;
      if (!isTokenBounded(code, start, end, span)) continue;
      const slice = code.slice(start, end).trim().toLowerCase();
      if (targets.includes(slice)) {
        return { start, end };
      }
    }
  }

  // 3. General fallback: find the label or lane token inside any string literal.
  for (const target of targets) {
    const match = findTokenInSpans(code, spans, target);
    if (match) return match;
  }

  return null;
}

export interface TimelineHitTestParams {
  events: readonly TimelineEvent[];
  lanes: readonly TimelineLane[];
  viewStart: number;
  viewEnd: number;
  relX: number;
  relY: number;
  scrollTop: number;
  rulerHeight: number;
  plotW: number;
  plotH: number;
}

/**
 * Finds the timeline event block under canvas-local coordinates `(relX, relY)`,
 * or returns `null` when clicking the pinned ruler or empty space.
 */
export function findTimelineEventAtPoint({
  events,
  lanes,
  viewStart,
  viewEnd,
  relX,
  relY,
  scrollTop,
  rulerHeight,
  plotW,
  plotH,
}: TimelineHitTestParams): TimelineEvent | null {
  if (lanes.length === 0 || plotW <= 0 || plotH <= 0) return null;
  if (relX < 0 || relX > plotW) return null;
  // Ignore clicks on the pinned top ruler (even when scrolled down).
  if (relY < scrollTop + rulerHeight || relY < rulerHeight) return null;
  if (relY >= rulerHeight + plotH) return null;

  const laneH = plotH / lanes.length;
  const laneIdx = Math.floor((relY - rulerHeight) / laneH);
  if (laneIdx < 0 || laneIdx >= lanes.length) return null;

  const laneName = lanes[laneIdx].name;
  const viewSpan = Math.max(1, viewEnd - viewStart);
  const cycle = viewStart + (relX / plotW) * viewSpan;
  const minHitCycles = (4 / plotW) * viewSpan;

  let exactMatch: TimelineEvent | null = null;
  let exactSpan = Number.POSITIVE_INFINITY;
  let nearMatch: TimelineEvent | null = null;
  let nearDist = Number.POSITIVE_INFINITY;

  for (const ev of events) {
    if (ev.lane !== laneName) continue;
    if (ev.end <= viewStart || ev.start >= viewEnd) continue;

    if (cycle >= ev.start && cycle <= ev.end) {
      const span = ev.end - ev.start;
      if (span < exactSpan) {
        exactMatch = ev;
        exactSpan = span;
      }
      continue;
    }

    const visualEnd = Math.max(ev.end, ev.start + minHitCycles);
    if (cycle >= ev.start - minHitCycles / 2 && cycle <= visualEnd) {
      const dist = Math.abs(cycle - ev.start);
      if (dist < nearDist) {
        nearMatch = ev;
        nearDist = dist;
      }
    }
  }

  return exactMatch ?? nearMatch;
}

/** Returns a deterministic list of lanes with assigned colors in order of first appearance. */
export function groupTimelineLanes(
  events: readonly TimelineEvent[],
): TimelineLane[] {
  const seen = new Map<string, TimelineLane>();
  for (const ev of events) {
    if (!seen.has(ev.lane)) {
      const idx = seen.size;
      seen.set(ev.lane, {
        name: ev.lane,
        color: ev.color ?? LANE_PALETTE[idx % LANE_PALETTE.length],
      });
    }
  }
  return Array.from(seen.values());
}

/**
 * Computes the loop window `[0, windowCycles]` in cycles, the wrapped
 * playback position `loopPos`, and the normalized playhead ratio (`0..1`).
 */
export function computeTimelineWindow(
  now: number,
  windowCycles: number,
): TimelineWindow {
  const safeWindow = Math.max(1, windowCycles);
  const safeNow = Number.isFinite(now) && now >= 0 ? now : 0;
  const loopPos = safeNow % safeWindow;
  const playheadRatio = Math.min(1, Math.max(0, loopPos / safeWindow));
  return { start: 0, end: safeWindow, loopPos, playheadRatio };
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

/** Formats a cycle position at `cps` cycles/sec as `MM:SS.d`. */
export function formatTimelineSeconds(cycles: number, cps: number): string {
  const safeCps = cps > 0 ? cps : 0.5;
  const totalSec = Math.max(0, cycles / safeCps);
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${secs}`;
}
