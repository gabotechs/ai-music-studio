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
  registerSynthSounds,
  type StrudelHap,
  type StrudelPattern,
  type StrudelRepl,
  samples,
  setAudioContext,
  superdough,
  webaudioOutput,
} from '@strudel/web';
import type { SampleMap } from '../../shared/protocol';
import { isActiveLaneAudible } from './mixerStore';
import { laneNameForValue } from './timeline';
import { scheduleTimelineAnalysis } from './timelineStore';
import { audioBufferToMono, encodeWavBuffer } from './wav';

export interface PlaybackSnapshot {
  now: number;
  cps: number;
  started: boolean;
  pattern: StrudelPattern | null;
  code: string;
}

let audioContext: AudioContext | null = null;
let audioInitialized = false;
let booted = false;
let lastEvalError: unknown = null;
let activeRepl: StrudelRepl | null = null;
let lastEvaluatedPattern: StrudelPattern | null = null;
let lastEvaluatedCode = '';
let parkedCycle = 0;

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

/** Initializes Web Audio once and resumes the `AudioContext` if suspended. */
export async function ensureAudio(): Promise<string> {
  if (!audioContext || audioContext.state === 'closed') {
    audioContext = new AudioContext();
  }
  if (!audioInitialized) {
    await initAudio();
    audioInitialized = true;
  }
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    await ctx.resume();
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

/** Boots Strudel with an explicit `AudioContext` and loads local samples. */
export async function bootStrudel(): Promise<{
  audioState: string;
  localSamples: string[];
}> {
  if (!booted) {
    audioContext = new AudioContext();
    activeRepl = await initStrudel({
      audioContext,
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
        if (!isActiveLaneAudible(laneNameForValue(value))) return;
        return webaudioOutput(hap, deadline, duration, cps, targetTime);
      },
      onEvalError: (err: unknown) => {
        lastEvalError = err;
      },
    });
    booted = true;
  }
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

/**
 * Evaluates a `.strudel` patch and renders `durationSec` seconds offline
 * (faster than real-time) using `OfflineAudioContext` + `superdough`,
 * returning a 16-bit mono PCM WAV `ArrayBuffer`.
 */
export async function renderPatchOffline(
  code: string,
  durationSec: number,
  sampleRate = 44100,
): Promise<ArrayBuffer> {
  const totalFrames = Math.max(1, Math.ceil(durationSec * sampleRate));
  const offlineCtx = new OfflineAudioContext(2, totalFrames, sampleRate);

  let evalError: unknown = null;
  const repl = await initStrudel({
    audioContext: offlineCtx as unknown as AudioContext,
    onEvalError: (err: unknown) => {
      evalError = err;
    },
  });

  setAudioContext(offlineCtx as unknown as AudioContext);
  await initAudio();
  registerSynthSounds();
  await refreshLocalSamples();

  const pattern = await evaluate(code, false);

  if (evalError) {
    throw evalError;
  }
  if (!pattern || typeof pattern.queryArc !== 'function') {
    throw new Error(
      'Evaluated code did not produce a playable Strudel pattern.',
    );
  }

  const cps = repl?.scheduler?.cps ?? repl?.state?.scheduler?.cps ?? 0.5;
  const totalCycles = durationSec * cps;
  const haps = pattern.queryArc(0, totalCycles);

  for (const hap of haps) {
    if (!hap.hasOnset()) continue;
    const onsetSec = Number(hap.whole.begin) / cps;
    const hapDurSec = Number(hap.duration) / cps;
    if (onsetSec < 0 || onsetSec >= durationSec) continue;
    await superdough(hap.value, onsetSec, hapDurSec, cps);
  }

  const rendered = await offlineCtx.startRendering();
  const mono = audioBufferToMono(rendered);
  return encodeWavBuffer(mono, sampleRate);
}
