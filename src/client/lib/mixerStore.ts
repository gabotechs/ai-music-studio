/**
 * Per-file mixer state (Mute / Solo per timeline lane) exposed as a
 * `useSyncExternalStore`-compatible store and synchronous audio gate for
 * Strudel's `defaultOutput`.
 */
import { getTimelineSnapshot } from './timelineStore';

export interface FileMixerState {
  muted: ReadonlySet<string>;
  soloed: ReadonlySet<string>;
}

export interface MixerSnapshot extends FileMixerState {
  /** Normalized key for the currently active `.strudel` file. */
  activeFileKey: string;
  /** Deterministic cache key for canvas static-layer invalidation. */
  versionKey: string;
}

const DEFAULT_FILE_KEY = '__default__';

const perFileState = new Map<
  string,
  { muted: Set<string>; soloed: Set<string> }
>();
const listeners = new Set<() => void>();

let activeFileKey = DEFAULT_FILE_KEY;
let currentSnapshot: MixerSnapshot = buildSnapshot(activeFileKey);

function normalizeFileKey(file: string | null | undefined): string {
  const trimmed = file?.trim();
  return trimmed ? trimmed : DEFAULT_FILE_KEY;
}

function buildSnapshot(fileKey: string): MixerSnapshot {
  const entry = perFileState.get(fileKey);
  const muted = new Set(entry?.muted ?? []);
  const soloed = new Set(entry?.soloed ?? []);
  const versionKey = `${fileKey}|M:${Array.from(muted).sort().join(',')}|S:${Array.from(soloed).sort().join(',')}`;
  return { activeFileKey: fileKey, muted, soloed, versionKey };
}

function publish(): void {
  currentSnapshot = buildSnapshot(activeFileKey);
  for (const listener of listeners) {
    listener();
  }
}

function getOrCreateEntry(fileKey: string): {
  muted: Set<string>;
  soloed: Set<string>;
} {
  let entry = perFileState.get(fileKey);
  if (!entry) {
    entry = { muted: new Set(), soloed: new Set() };
    perFileState.set(fileKey, entry);
  }
  return entry;
}

/**
 * Returns `true` if `lane` should produce audio given `state`.
 * When `knownLanes` is provided and non-empty, only soloed lanes present in
 * `knownLanes` count as active solos so removing a soloed lane from a track
 * never leaves the remaining lanes silently muted.
 */
export function isLaneAudible(
  lane: string,
  state: Pick<FileMixerState, 'muted' | 'soloed'>,
  knownLanes?: readonly { name: string }[],
): boolean {
  if (state.soloed.size > 0) {
    const hasActiveSolo =
      !knownLanes ||
      knownLanes.length === 0 ||
      knownLanes.some((l) => state.soloed.has(l.name));
    if (hasActiveSolo) {
      return state.soloed.has(lane) && !state.muted.has(lane);
    }
  }
  return !state.muted.has(lane);
}

/** Synchronous check used by Strudel's `defaultOutput` audio gate. */
export function isActiveLaneAudible(lane: string): boolean {
  return isLaneAudible(lane, currentSnapshot, getTimelineSnapshot().lanes);
}

/** Subscribes a listener to mixer snapshot updates (`useSyncExternalStore`). */
export function subscribeMixer(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Returns the latest referentially stable mixer snapshot for the active file. */
export function getMixerSnapshot(): MixerSnapshot {
  return currentSnapshot;
}

/** Switches the active file context, restoring any saved Mute/Solo state for it. */
export function setActiveMixerFile(file: string | null | undefined): void {
  const nextKey = normalizeFileKey(file);
  if (nextKey === activeFileKey) return;
  activeFileKey = nextKey;
  publish();
}

/** Toggles Mute for `lane` in the active file (clears Solo on the same lane). */
export function toggleLaneMute(lane: string): void {
  const entry = getOrCreateEntry(activeFileKey);
  if (entry.muted.has(lane)) {
    entry.muted.delete(lane);
  } else {
    entry.muted.add(lane);
    entry.soloed.delete(lane);
  }
  publish();
}

/** Toggles Solo for `lane` in the active file (clears Mute on the same lane). */
export function toggleLaneSolo(lane: string): void {
  const entry = getOrCreateEntry(activeFileKey);
  if (entry.soloed.has(lane)) {
    entry.soloed.delete(lane);
  } else {
    entry.soloed.add(lane);
    entry.muted.delete(lane);
  }
  publish();
}

/** Clears all Mute and Solo flags for the active file. */
export function resetActiveMixer(): void {
  const entry = perFileState.get(activeFileKey);
  if (!entry || (entry.muted.size === 0 && entry.soloed.size === 0)) return;
  entry.muted.clear();
  entry.soloed.clear();
  publish();
}

/** Clears all stored per-file mixer state (useful in tests). */
export function resetAllMixers(): void {
  perFileState.clear();
  activeFileKey = DEFAULT_FILE_KEY;
  publish();
}
