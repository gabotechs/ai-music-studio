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
  samples,
} from '@strudel/web';
import type { SampleMap } from '../../shared/protocol';

let audioContext: AudioContext | null = null;
let audioInitialized = false;
let booted = false;
let lastEvalError: unknown = null;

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
    await initStrudel({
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
  await evaluate(code, true);
  if (lastEvalError) {
    throw lastEvalError;
  }
  return { audioState: getAudioState(), localSamples };
}

/** Silences active Strudel playback (`hush()`). */
export function stopPlayback(): string {
  hush();
  return getAudioState();
}
