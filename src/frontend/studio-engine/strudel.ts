/**
 * Wrapper around `@strudel/web` that manages an explicit Web Audio
 * `AudioContext`, auto-refreshes local samples from `/samples/strudel.json`,
 * and exposes `bootStrudel`, `playPatch`, and `stopPlayback`.
 */
import {
  evaluate,
  getAudioContext,
  hush,
  initAudio,
  initStrudel,
  type StrudelHap,
  type StrudelPattern,
  type StrudelRepl,
  samples,
  setAudioContext,
  webaudioOutput,
} from '@strudel/web';
import { laneNameForValue } from '../../@common/lane';
import type { SampleMap } from '../../@common/protocol';
import { scheduleTimelineAnalysis } from './timelineStore';

export type LaneAudibilityFilter = (
  lane: string,
  activeFile: string | null,
) => boolean;

export interface PlaybackSnapshot {
  now: number;
  cps: number;
  started: boolean;
  pattern: StrudelPattern | null;
  code: string;
}

let audioContext: AudioContext | null = null;
let initAudioPromise: Promise<void> | null = null;
let bootReplPromise: Promise<StrudelRepl> | null = null;
let lastEvalError: unknown = null;
let activeRepl: StrudelRepl | null = null;
let lastEvaluatedPattern: StrudelPattern | null = null;
let lastEvaluatedCode = '';
let parkedCycle = 0;
let activeAudioFile: string | null = null;
let laneAudibilityFilter: LaneAudibilityFilter | null = null;

/** Sets the currently active track file path passed to the lane audibility filter. */
export function setActiveAudioFile(file: string | null | undefined): void {
  activeAudioFile = file?.trim() ? file.trim() : null;
}

/** Registers a synchronous lane audibility gate checked in Strudel's `defaultOutput`. */
export function setLaneAudibilityFilter(
  filter: LaneAudibilityFilter | null,
): void {
  laneAudibilityFilter = filter;
}

/** Returns the current Strudel scheduler time (in cycles), tempo (cps), and active pattern. */
export function getPlaybackSnapshot(): PlaybackSnapshot {
  const scheduler = activeRepl?.scheduler;
  const started = Boolean(scheduler?.started ?? activeRepl?.state?.started);
  const rawNow =
    started && typeof scheduler?.now === 'function'
      ? Number(scheduler.now())
      : parkedCycle;
  const cps =
    typeof scheduler?.cps === 'number' && scheduler.cps > 0
      ? scheduler.cps
      : 0.5;
  const pattern = started
    ? (activeRepl?.state?.pattern ?? scheduler?.pattern ?? lastEvaluatedPattern)
    : (lastEvaluatedPattern ??
      activeRepl?.state?.pattern ??
      scheduler?.pattern ??
      null);
  return {
    now: Number.isFinite(rawNow) && rawNow >= 0 ? rawNow : 0,
    cps,
    started,
    pattern,
    code: lastEvaluatedCode,
  };
}

/** Seeks the Strudel scheduler (and parked playhead) to `targetCycle`. */
export function seekPlayback(targetCycle: number): void {
  const safeCycle =
    Number.isFinite(targetCycle) && targetCycle >= 0 ? targetCycle : 0;
  parkedCycle = safeCycle;
  const scheduler = activeRepl?.scheduler;
  if (scheduler) {
    scheduler.lastBegin = safeCycle;
    scheduler.lastEnd = safeCycle;
    scheduler.num_ticks_since_cps_change = 0;
    scheduler.num_cycles_at_cps_change = safeCycle;
  }
}

/** Pauses Strudel playback while preserving the current playhead cycle. */
export function pausePlayback(): string {
  const scheduler = activeRepl?.scheduler;
  if (scheduler?.started && typeof scheduler.now === 'function') {
    const current = Number(scheduler.now());
    if (Number.isFinite(current) && current >= 0) {
      parkedCycle = current;
    }
  }
  // Use `stop()` instead of `pause()` so Strudel's internal clock resets its
  // phase (`l = 0`) and doesn't fast-forward through paused time on resume.
  scheduler?.stop?.();
  if (scheduler) {
    scheduler.lastBegin = parkedCycle;
    scheduler.lastEnd = parkedCycle;
    scheduler.num_ticks_since_cps_change = 0;
    scheduler.num_cycles_at_cps_change = parkedCycle;
  }
  return getAudioState();
}

/** Resumes Strudel playback from the parked playhead cycle. */
export async function resumePlayback(): Promise<string> {
  await ensureAudio();
  const scheduler = activeRepl?.scheduler;
  if (!scheduler) return getAudioState();
  if (!scheduler.pattern && lastEvaluatedPattern) {
    await scheduler.setPattern?.(lastEvaluatedPattern, false);
  }
  scheduler.lastBegin = parkedCycle;
  scheduler.lastEnd = parkedCycle;
  scheduler.num_ticks_since_cps_change = 0;
  scheduler.num_cycles_at_cps_change = parkedCycle;
  await scheduler.start?.();
  return getAudioState();
}

/** Returns the current Web Audio `AudioContext` state (e.g. `"running"`, `"suspended"`). */
export function getAudioState(): string {
  try {
    return (audioContext ?? getAudioContext())?.state ?? 'uninitialized';
  } catch {
    return 'uninitialized';
  }
}

function getOrCreateAudioContext(): AudioContext {
  if (!audioContext || audioContext.state === 'closed') {
    audioContext = new AudioContext();
    setAudioContext(audioContext);
    initAudioPromise = null;
  }
  return audioContext;
}

/** Initializes Web Audio once (deduplicating concurrent calls) and resumes the `AudioContext` if suspended. */
export async function ensureAudio(): Promise<string> {
  const ctx = getOrCreateAudioContext();
  if (!initAudioPromise) {
    initAudioPromise = initAudio().catch((err) => {
      initAudioPromise = null;
      throw err;
    });
  }
  await initAudioPromise;
  const activeCtx = getAudioContext() ?? ctx;
  if (activeCtx && activeCtx.state === 'suspended') {
    await activeCtx.resume();
  }
  return getAudioState();
}

/** Fetches `/samples/strudel.json` and registers any local samples with Strudel. */
export async function refreshLocalSamples(): Promise<string[]> {
  try {
    const res = await fetch('/samples/strudel.json', { cache: 'no-store' });
    if (!res.ok) return [];
    const map = (await res.json()) as SampleMap;
    const names = Object.keys(map).filter((k) => k !== '_base');
    if (names.length > 0) {
      await samples(map);
    }
    return names;
  } catch {
    return [];
  }
}

/** Boots Strudel once with a single `AudioContext` (safe under concurrent StrictMode mounts) and loads local samples. */
export async function bootStrudel(): Promise<{
  audioState: string;
  localSamples: string[];
}> {
  if (!bootReplPromise) {
    const ctx = getOrCreateAudioContext();
    bootReplPromise = initStrudel({
      audioContext: ctx,
      defaultOutput: async (
        hap: StrudelHap,
        deadline: number,
        duration: number,
        cps: number,
        targetTime: number,
      ) => {
        const value =
          hap.value && typeof hap.value === 'object'
            ? (hap.value as Record<string, unknown>)
            : {};
        if (
          laneAudibilityFilter &&
          !laneAudibilityFilter(laneNameForValue(value), activeAudioFile)
        ) {
          return;
        }
        return webaudioOutput(hap, deadline, duration, cps, targetTime);
      },
      onEvalError: (err: unknown) => {
        lastEvalError = err;
      },
    })
      .then((repl) => {
        activeRepl = repl;
        return repl;
      })
      .catch((err) => {
        bootReplPromise = null;
        throw err;
      });
  }
  await bootReplPromise;
  try {
    await ensureAudio();
  } catch {
    // Browser may require a manual unlock if opened outside the studio launcher.
  }
  const localSamples = await refreshLocalSamples();
  return { audioState: getAudioState(), localSamples };
}

/** Refreshes local samples, evaluates a `.strudel` patch, and starts playback. */
export async function playPatch(
  code: string,
): Promise<{ audioState: string; localSamples: string[] }> {
  await ensureAudio();
  const localSamples = await refreshLocalSamples();
  lastEvalError = null;
  const scheduler = activeRepl?.scheduler;
  if (scheduler && !scheduler.started) {
    scheduler.lastBegin = parkedCycle;
    scheduler.lastEnd = parkedCycle;
    scheduler.num_ticks_since_cps_change = 0;
    scheduler.num_cycles_at_cps_change = parkedCycle;
  }
  const pattern = await evaluate(code, true);
  if (lastEvalError) {
    throw lastEvalError;
  }
  if (pattern) {
    lastEvaluatedPattern = pattern;
    lastEvaluatedCode = code;
    scheduleTimelineAnalysis(code, pattern);
  }
  return { audioState: getAudioState(), localSamples };
}

/** Validates a `.strudel` patch (transpile + dry evaluate) without starting playback. */
export async function validatePatch(code: string): Promise<void> {
  lastEvalError = null;
  const pattern = await evaluate(code, false);
  if (lastEvalError) {
    throw lastEvalError;
  }
  lastEvaluatedPattern = pattern ?? null;
  lastEvaluatedCode = code;
  scheduleTimelineAnalysis(code, lastEvaluatedPattern);
}

/** Clears the cached evaluated pattern and resets timeline visualization. */
export function clearActivePattern(): void {
  lastEvaluatedPattern = null;
  lastEvaluatedCode = '';
  parkedCycle = 0;
  scheduleTimelineAnalysis('', null);
}

/** Silences active Strudel playback (`hush()`) and resets the playhead to cycle 0. */
export function stopPlayback(): string {
  parkedCycle = 0;
  hush();
  return getAudioState();
}
