/**
 * Wrapper around `@strudel/web` that manages an explicit Web Audio
 * `AudioContext`, auto-refreshes local samples from `/samples/strudel.json`,
 * and exposes `bootStrudel`, `playPatch`, and `stopPlayback`.
 */
import {
  initStrudel,
  evaluate,
  hush,
  initAudio,
  getAudioContext,
  setAudioContext,
  superdough,
  registerSynthSounds,
  samples,
  type StrudelPattern,
  type StrudelRepl,
} from '@strudel/web';
import type { SampleMap } from '../../shared/protocol';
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

/** Returns the current Strudel scheduler time (in cycles), tempo (cps), and active pattern. */
export function getPlaybackSnapshot(): PlaybackSnapshot {
  const scheduler = activeRepl?.scheduler;
  const now = typeof scheduler?.now === 'function' ? Number(scheduler.now()) : 0;
  const cps = typeof scheduler?.cps === 'number' && scheduler.cps > 0 ? scheduler.cps : 0.5;
  const started = Boolean(scheduler?.started ?? activeRepl?.state?.started);
  const pattern = started
    ? (activeRepl?.state?.pattern ?? scheduler?.pattern ?? lastEvaluatedPattern)
    : (lastEvaluatedPattern ?? activeRepl?.state?.pattern ?? scheduler?.pattern ?? null);
  return {
    now: Number.isFinite(now) ? now : 0,
    cps,
    started,
    pattern,
    code: lastEvaluatedCode,
  };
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
export async function bootStrudel(): Promise<{ audioState: string; localSamples: string[] }> {
  if (!booted) {
    audioContext = new AudioContext();
    activeRepl = await initStrudel({
      audioContext,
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
export async function playPatch(code: string): Promise<{ audioState: string; localSamples: string[] }> {
  await ensureAudio();
  const localSamples = await refreshLocalSamples();
  lastEvalError = null;
  const pattern = await evaluate(code, true);
  if (lastEvalError) {
    throw lastEvalError;
  }
  if (pattern) {
    lastEvaluatedPattern = pattern;
    lastEvaluatedCode = code;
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
}

/** Silences active Strudel playback (`hush()`). */
export function stopPlayback(): string {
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
    throw new Error('Evaluated code did not produce a playable Strudel pattern.');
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
