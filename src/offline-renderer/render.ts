/**
 * Offline Strudel patch renderer using `OfflineAudioContext` + `superdough`.
 */
import {
  evaluate,
  initAudio,
  initStrudel,
  registerSynthSounds,
  samples,
  setAudioContext,
  superdough,
} from '@strudel/web';
import type { SampleMap } from '../shared/protocol';
import { audioBufferToMono, encodeWavBuffer } from '../shared/wav';

async function loadLocalSamples(): Promise<void> {
  try {
    const res = await fetch('/samples/strudel.json', { cache: 'no-store' });
    if (!res.ok) return;
    const map = (await res.json()) as SampleMap;
    const names = Object.keys(map).filter((k) => k !== '_base');
    if (names.length > 0) {
      await samples(map);
    }
  } catch {
    // Continue rendering with built-in synths if local samples cannot be fetched.
  }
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
  await loadLocalSamples();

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
