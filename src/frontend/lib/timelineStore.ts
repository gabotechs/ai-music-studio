/**
 * External store that incrementally analyzes the active Strudel pattern in
 * small non-blocking slices and publishes referentially stable snapshots for
 * React (`useSyncExternalStore`).
 */
import type { StrudelPattern } from '@strudel/web';
import {
  detectLoopLengthFromEvents,
  extractTimelineEvents,
  groupTimelineLanes,
  TIMELINE_DETECT_TOTAL_CYCLES,
  type TimelineEvent,
  type TimelineLane,
} from './timeline';

export interface TimelineSnapshot {
  code: string;
  loopCycles: number;
  events: TimelineEvent[];
  lanes: TimelineLane[];
}

const CHUNK_CYCLES = 4;

// Module-level singleton state: matches the single Strudel engine / AudioContext
// per browser tab in `strudel.ts` and gives `useSyncExternalStore` a stable store
// outside the React tree.
let currentSnapshot: TimelineSnapshot = {
  code: '',
  loopCycles: 8,
  events: [],
  lanes: [],
};

let pendingCode: string | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

function cancelPending() {
  if (pendingTimer !== null) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  pendingCode = null;
}

/** Subscribes a listener to timeline snapshot updates (`useSyncExternalStore`). */
export function subscribeTimeline(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Returns the latest referentially stable timeline snapshot. */
export function getTimelineSnapshot(): TimelineSnapshot {
  return currentSnapshot;
}

/**
 * Schedules non-blocking incremental analysis for `pattern` if `code` differs
 * from the currently cached or in-flight analysis.
 */
export function scheduleTimelineAnalysis(
  code: string,
  pattern: StrudelPattern | null,
): void {
  if (code === currentSnapshot.code && pendingCode === null) return;
  if (code === pendingCode) return;

  cancelPending();

  if (!pattern || typeof pattern.queryArc !== 'function') {
    currentSnapshot = { code, loopCycles: 8, events: [], lanes: [] };
    notify();
    return;
  }

  pendingCode = code;
  const queryArc = pattern.queryArc.bind(pattern);
  const totalCycles = TIMELINE_DETECT_TOTAL_CYCLES;
  const allEvents: TimelineEvent[] = [];
  let cursor = 0;

  const processChunk = () => {
    if (pendingCode !== code) return;
    const end = Math.min(totalCycles, cursor + CHUNK_CYCLES);
    try {
      const chunkEvents = extractTimelineEvents(queryArc(cursor, end));
      for (let i = 0; i < chunkEvents.length; i++) {
        allEvents.push(chunkEvents[i]);
      }
    } catch {
      // Ignore transient query errors on partial/invalid patterns
    }
    cursor = end;

    if (cursor < totalCycles) {
      pendingTimer = setTimeout(processChunk, 0);
      return;
    }

    pendingTimer = null;
    pendingCode = null;
    const loopCycles = detectLoopLengthFromEvents(allEvents, totalCycles, 8);
    const loopEvents = allEvents.filter((ev) => ev.start < loopCycles - 1e-6);
    currentSnapshot = {
      code,
      loopCycles,
      events: loopEvents,
      lanes: groupTimelineLanes(loopEvents),
    };
    notify();
  };

  pendingTimer = setTimeout(processChunk, 0);
}
