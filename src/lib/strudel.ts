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

let audioContext: AudioContext | null = null;
let audioInitialized = false;
let booted = false;

export function getAudioState(): string {
  try {
    return (audioContext ?? getAudioContext())?.state ?? 'uninitialized';
  } catch {
    return 'uninitialized';
  }
}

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

export async function refreshLocalSamples(): Promise<string[]> {
  try {
    const res = await fetch('/samples/strudel.json', { cache: 'no-store' });
    if (!res.ok) return [];
    const map = (await res.json()) as Record<string, string | string[]>;
    const names = Object.keys(map).filter((k) => k !== '_base');
    if (names.length > 0) {
      await samples(map);
    }
    return names;
  } catch {
    return [];
  }
}

export async function bootStrudel(): Promise<{ audioState: string; localSamples: string[] }> {
  if (!booted) {
    audioContext = new AudioContext();
    await initStrudel({ audioContext });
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

export async function playPatch(code: string): Promise<{ audioState: string; localSamples: string[] }> {
  await ensureAudio();
  const localSamples = await refreshLocalSamples();
  await evaluate(code, true);
  return { audioState: getAudioState(), localSamples };
}

export function stopPlayback(): string {
  hush();
  return getAudioState();
}
