import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Command } from 'commander';
import FFT from 'fft.js';
import { PitchDetector } from 'pitchy';
import wavefilePkg from 'wavefile';

const execFileAsync = promisify(execFile);
const { WaveFile } = wavefilePkg as typeof import('wavefile');

const NOTES = [
  'C',
  'C#',
  'D',
  'Eb',
  'E',
  'F',
  'F#',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
] as const;

const NOTE_OFFSETS: Record<string, number> = {
  c: 0,
  'c#': 1,
  db: 1,
  d: 2,
  'd#': 3,
  eb: 3,
  e: 4,
  f: 5,
  'f#': 6,
  gb: 6,
  g: 7,
  'g#': 8,
  ab: 8,
  a: 9,
  'a#': 10,
  bb: 10,
  b: 11,
};

const ENVELOPE_BARS = ' ▁▂▃▄▅▆▇█';

export interface SpectralPeak {
  hz: number;
  relDb: number;
  ratioToF0: number;
  isHarmonic: boolean;
}

export interface SpectrumBands {
  sub: number;
  low: number;
  mid: number;
  high: number;
  air: number;
}

export type WavStatus = 'PASS' | 'WARN' | 'FAIL';

export interface WavInspectReport {
  path: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  peakDb: number;
  rmsDb: number;
  crestDb: number;
  onsetSec: number;
  activeEndSec: number;
  envelope: string;
  bands: SpectrumBands;
  centroidHz: number;
  zcrHz: number;
  f0Hz: number | null;
  f0Midi: number | null;
  f0Cents: number | null;
  f0Note: string | null;
  strudelTranspose: number | null;
  pitchClarity: number;
  tonality: number;
  peaks: SpectralPeak[];
  dyadPeaks: SpectralPeak[];
  secondaryAttacksSec: number[];
  warnings: string[];
  status: WavStatus;
}

export interface WavInspectOptions {
  minHz?: number;
  maxHz?: number;
}

export interface WavPrepOptions {
  outPath: string;
  trim?: boolean;
  startSec?: number;
  durSec?: number;
  maxDurSec?: number;
  tune?: string;
  sourceHz?: number;
  peakDb?: number;
  noNorm?: boolean;
  fadeInMs?: number;
  fadeOutMs?: number;
  hpfHz?: number;
  lpfHz?: number;
  bassShelf?: string;
  trebleShelf?: string;
  sampleRate?: number;
  stereo?: boolean;
  minHz?: number;
  maxHz?: number;
}

export interface WavPrepResult {
  source: WavInspectReport;
  output: WavInspectReport;
  slice: { startSec: number; durSec: number };
  tuning?: {
    sourceHz: number;
    targetNote: string;
    targetHz: number;
    ratio: number;
  };
}

function toDb(val: number): number {
  return 20 * Math.log10(Math.max(val, 1e-10));
}

function round(val: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

export function parseNoteToHz(noteStr: string): {
  hz: number;
  midi: number;
  name: string;
} {
  const m = noteStr.trim().match(/^([a-gA-G][#b]?)(-?\d+)$/);
  if (!m) {
    throw new Error(
      `Invalid note name "${noteStr}" (expected e.g. C2, D2, F#3, Bb1).`,
    );
  }
  const pcName = m[1].toLowerCase();
  const octave = Number(m[2]);
  const midi = (octave + 1) * 12 + NOTE_OFFSETS[pcName];
  const hz = 440 * 2 ** ((midi - 69) / 12);
  const name = `${NOTES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
  return { hz, midi, name };
}

export function hzToNote(hz: number): {
  midi: number;
  cents: number;
  name: string;
} {
  const midiF = 69 + 12 * Math.log2(Math.max(hz, 1e-6) / 440);
  const midi = Math.round(midiF);
  const cents = (midiF - midi) * 100;
  const name = `${NOTES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
  return { midi, cents, name };
}

export function parseShelfSpec(spec: string): {
  gainDb: number;
  freqHz: number;
} {
  const m = spec.trim().match(/^([+-]?\d+(?:\.\d+)?)\s*@\s*(\d+(?:\.\d+)?)$/);
  if (!m) {
    throw new Error(
      `Invalid shelf spec "${spec}" (expected "<dB>@<Hz>", e.g. "+3@2500").`,
    );
  }
  return { gainDb: Number(m[1]), freqHz: Number(m[2]) };
}

interface DecodedWav {
  mono: Float32Array;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

export function decodeWavBuffer(buf: Uint8Array): DecodedWav {
  const wav = new WaveFile(buf);
  const { sampleRate, numChannels, bitsPerSample } = wav.fmt as {
    sampleRate: number;
    numChannels: number;
    bitsPerSample: number;
  };

  wav.toBitDepth('32f');
  const raw = wav.getSamples(false, Float32Array) as unknown;

  let mono: Float32Array;
  if (numChannels === 1) {
    mono = raw as Float32Array;
  } else {
    const channelArrays = raw as Float32Array[];
    const len = channelArrays[0]?.length ?? 0;
    mono = new Float32Array(len);
    for (let ch = 0; ch < channelArrays.length; ch++) {
      const chData = channelArrays[ch];
      for (let i = 0; i < len; i++) {
        mono[i] += chData[i] / channelArrays.length;
      }
    }
  }

  return { mono, sampleRate, channels: numChannels, bitsPerSample };
}

function buildAsciiEnvelope(samples: Float32Array, width = 36): string {
  if (samples.length === 0) return '(empty)';
  const bins = Math.min(width, samples.length);
  const peaks = new Float64Array(bins);
  let maxPeak = 0;
  for (let b = 0; b < bins; b++) {
    const start = Math.floor((b * samples.length) / bins);
    const end = Math.floor(((b + 1) * samples.length) / bins);
    let pk = 0;
    for (let i = start; i < end; i++) {
      const v = Math.abs(samples[i]);
      if (v > pk) pk = v;
    }
    peaks[b] = pk;
    if (pk > maxPeak) maxPeak = pk;
  }
  if (maxPeak < 1e-9) return ' '.repeat(bins);
  let out = '';
  const maxIdx = ENVELOPE_BARS.length - 1;
  for (let b = 0; b < bins; b++) {
    const idx = Math.min(maxIdx, Math.round((peaks[b] / maxPeak) * maxIdx));
    out += ENVELOPE_BARS[idx];
  }
  return out;
}

function findOnsetAndEnd(
  samples: Float32Array,
  sr: number,
  onsetThreshDb = -30,
  tailThreshDb = -48,
): { onsetSec: number; activeEndSec: number } {
  if (samples.length === 0) return { onsetSec: 0, activeEndSec: 0 };
  const win = Math.max(1, Math.floor(0.005 * sr));
  const hop = Math.max(1, Math.floor(win / 2));
  const nFrames = Math.max(1, Math.floor((samples.length - win) / hop) + 1);
  const rms = new Float64Array(nFrames);
  let maxRms = 0;

  for (let f = 0; f < nFrames; f++) {
    const start = f * hop;
    const end = Math.min(samples.length, start + win);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      sumSq += samples[i] * samples[i];
    }
    const v = Math.sqrt(sumSq / Math.max(1, end - start));
    rms[f] = v;
    if (v > maxRms) maxRms = v;
  }

  if (maxRms < 1e-9) return { onsetSec: 0, activeEndSec: samples.length / sr };

  const onsetLin = maxRms * 10 ** (onsetThreshDb / 20);
  const tailLin = maxRms * 10 ** (tailThreshDb / 20);

  let onsetFrame = 0;
  for (let f = 0; f < nFrames; f++) {
    if (rms[f] >= onsetLin) {
      onsetFrame = f;
      break;
    }
  }
  let endFrame = nFrames - 1;
  for (let f = nFrames - 1; f >= 0; f--) {
    if (rms[f] >= tailLin) {
      endFrame = f;
      break;
    }
  }

  const onsetSec = (onsetFrame * hop) / sr;
  const activeEndSec = Math.min(
    samples.length / sr,
    (endFrame * hop + win) / sr,
  );
  return { onsetSec, activeEndSec };
}

function detectSecondaryAttacks(
  samples: Float32Array,
  sr: number,
  onsetSec: number,
  activeEndSec: number,
): number[] {
  const activeDur = activeEndSec - onsetSec;
  if (activeDur < 0.25) return [];

  const win = Math.max(1, Math.floor(0.015 * sr));
  const hop = Math.max(1, Math.floor(0.005 * sr));
  const startIdx = Math.floor(onsetSec * sr);
  const endIdx = Math.min(samples.length, Math.floor(activeEndSec * sr));
  const segLen = endIdx - startIdx;
  if (segLen < win * 4) return [];

  const nFrames = Math.floor((segLen - win) / hop) + 1;
  const env = new Float64Array(nFrames);
  let maxEnv = 0;
  for (let f = 0; f < nFrames; f++) {
    const s = startIdx + f * hop;
    let sumSq = 0;
    for (let i = 0; i < win; i++) {
      const v = samples[s + i];
      sumSq += v * v;
    }
    const r = Math.sqrt(sumSq / win);
    env[f] = r;
    if (r > maxEnv) maxEnv = r;
  }
  if (maxEnv < 1e-6) return [];

  const dbEnv = new Float64Array(nFrames);
  for (let f = 0; f < nFrames; f++) {
    const a = env[Math.max(0, f - 1)];
    const b = env[f];
    const c = env[Math.min(nFrames - 1, f + 1)];
    dbEnv[f] = toDb((a + b + c) / 3 / maxEnv);
  }

  let peakIdx = 0;
  for (let f = 1; f < nFrames; f++) {
    if (dbEnv[f] > dbEnv[peakIdx]) peakIdx = f;
  }

  const attacks: number[] = [];
  const stepFrames = Math.max(1, Math.floor(0.03 / (hop / sr)));
  const minGapFrames = Math.max(1, Math.floor(0.12 / (hop / sr)));
  let lastAttack = peakIdx;

  for (let f = peakIdx + stepFrames; f < nFrames - stepFrames; f++) {
    if (f - lastAttack < minGapFrames) continue;
    const lookbackStart = Math.max(peakIdx, f - Math.floor(0.12 / (hop / sr)));
    let prevMin = dbEnv[lookbackStart];
    for (let j = lookbackStart + 1; j <= f; j++) {
      if (dbEnv[j] < prevMin) prevMin = dbEnv[j];
    }
    const lookaheadEnd = Math.min(nFrames, f + stepFrames + 1);
    let nextMax = dbEnv[f];
    for (let j = f + 1; j < lookaheadEnd; j++) {
      if (dbEnv[j] > nextMax) nextMax = dbEnv[j];
    }
    const riseDb = nextMax - prevMin;
    if (riseDb >= 5.5 && nextMax >= -18) {
      attacks.push(round(onsetSec + (f * hop) / sr, 3));
      lastAttack = f;
    }
  }

  return attacks;
}

function computeMagnitudeSpectrum(
  samples: Float32Array,
  sr: number,
  maxFftSize = 65536,
): { mags: Float64Array; binHz: number; nfft: number } {
  let nfft = 4096;
  const target = Math.min(maxFftSize, Math.max(4096, samples.length));
  while (nfft < target && nfft < maxFftSize) {
    nfft <<= 1;
  }

  const segLen = Math.min(samples.length, nfft);
  const windowed = new Float64Array(nfft);
  const denom = Math.max(1, segLen - 1);
  for (let i = 0; i < segLen; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
    windowed[i] = samples[i] * w;
  }

  const fft = new FFT(nfft);
  const out = fft.createComplexArray();
  fft.realTransform(out, windowed);

  const half = (nfft >> 1) + 1;
  const mags = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    const re = out[k * 2];
    const im = out[k * 2 + 1];
    mags[k] = Math.hypot(re, im);
  }

  return { mags, binHz: sr / nfft, nfft };
}

function extractSpectralPeaks(
  mags: Float64Array,
  binHz: number,
  minHz: number,
  maxHz: number,
  maxPeaks = 10,
): { peaks: { hz: number; mag: number }[]; maxMag: number; tonality: number } {
  const loBin = Math.max(2, Math.floor(minHz / binHz));
  const hiBin = Math.min(mags.length - 3, Math.ceil(maxHz / binHz));
  if (hiBin <= loBin) return { peaks: [], maxMag: 0, tonality: 0 };

  let maxMag = 0;
  const region: number[] = [];
  for (let i = loBin; i <= hiBin; i++) {
    const v = mags[i];
    if (v > maxMag) maxMag = v;
    region.push(v);
  }
  if (maxMag < 1e-12) return { peaks: [], maxMag: 0, tonality: 0 };

  region.sort((a, b) => a - b);
  const medianMag = region[Math.floor(region.length / 2)] + 1e-12;
  const tonality = maxMag / medianMag;

  const threshold = maxMag * 0.08;
  const localMax: { hz: number; mag: number }[] = [];
  for (let i = loBin + 1; i < hiBin; i++) {
    const v = mags[i];
    if (v >= threshold && v > mags[i - 1] && v >= mags[i + 1]) {
      const y1 = Math.log(Math.max(mags[i - 1], 1e-12));
      const y2 = Math.log(Math.max(v, 1e-12));
      const y3 = Math.log(Math.max(mags[i + 1], 1e-12));
      const denom = y1 - 2 * y2 + y3;
      const delta = Math.abs(denom) > 1e-12 ? (0.5 * (y1 - y3)) / denom : 0;
      const clampedDelta = Math.max(-0.5, Math.min(0.5, delta));
      localMax.push({ hz: (i + clampedDelta) * binHz, mag: v });
    }
  }

  localMax.sort((a, b) => b.mag - a.mag);
  const selected: { hz: number; mag: number }[] = [];
  for (const cand of localMax) {
    if (
      selected.every(
        (p) => Math.abs(p.hz - cand.hz) > Math.max(8, cand.hz * 0.03),
      )
    ) {
      selected.push(cand);
      if (selected.length >= maxPeaks) break;
    }
  }

  return { peaks: selected, maxMag, tonality };
}

function estimatePitchWithPitchy(
  seg: Float32Array,
  sr: number,
  minHz: number,
  maxHz: number,
): { hz: number | null; clarity: number } {
  const winSize = Math.min(
    4096,
    1 << Math.floor(Math.log2(Math.max(512, seg.length))),
  );
  if (seg.length < winSize) return { hz: null, clarity: 0 };

  const detector = PitchDetector.forFloat32Array(winSize);
  detector.minVolumeDecibels = -50;
  const hop = Math.max(512, Math.floor(winSize / 2));
  const candidates: { hz: number; clarity: number }[] = [];

  for (let offset = 0; offset + winSize <= seg.length; offset += hop) {
    const [pitch, clarity] = detector.findPitch(
      seg.subarray(offset, offset + winSize),
      sr,
    );
    if (pitch >= minHz && pitch <= maxHz && clarity >= 0.55) {
      candidates.push({ hz: pitch, clarity });
    }
  }

  if (candidates.length === 0) return { hz: null, clarity: 0 };

  candidates.sort((a, b) => a.hz - b.hz);
  const totalWeight = candidates.reduce((acc, c) => acc + c.clarity, 0);
  let acc = 0;
  let medianHz = candidates[Math.floor(candidates.length / 2)].hz;
  for (const c of candidates) {
    acc += c.clarity;
    if (acc >= totalWeight / 2) {
      medianHz = c.hz;
      break;
    }
  }
  const avgClarity =
    candidates.reduce((s, c) => s + c.clarity, 0) / candidates.length;
  return { hz: medianHz, clarity: avgClarity };
}

function estimateFundamentalAndHarmonics(
  seg: Float32Array,
  sr: number,
  minHz: number,
  maxHz: number,
): {
  f0Hz: number | null;
  clarity: number;
  tonality: number;
  peaks: SpectralPeak[];
  dyadPeaks: SpectralPeak[];
} {
  if (seg.length < 256) {
    return { f0Hz: null, clarity: 0, tonality: 0, peaks: [], dyadPeaks: [] };
  }

  const { mags, binHz } = computeMagnitudeSpectrum(seg, sr);
  const {
    peaks: rawPeaks,
    maxMag,
    tonality,
  } = extractSpectralPeaks(
    mags,
    binHz,
    minHz,
    Math.min(maxHz * 4, sr / 2 - 50),
    10,
  );
  if (rawPeaks.length === 0 || maxMag < 1e-12) {
    return { f0Hz: null, clarity: 0, tonality, peaks: [], dyadPeaks: [] };
  }

  const pitchyEst = estimatePitchWithPitchy(seg, sr, minHz, maxHz);

  const candList: number[] = [];
  if (pitchyEst.hz !== null) {
    candList.push(pitchyEst.hz, pitchyEst.hz / 2, pitchyEst.hz * 2);
  }
  for (const p of rawPeaks.slice(0, 6)) {
    for (let k = 1; k <= 5; k++) {
      candList.push(p.hz / k);
    }
  }

  const interpMag = (hz: number): number => {
    const idx = Math.round(hz / binHz);
    const lo = Math.max(0, idx - 2);
    const hi = Math.min(mags.length - 1, idx + 2);
    let best = 0;
    for (let i = lo; i <= hi; i++) {
      if (mags[i] > best) best = mags[i];
    }
    return best;
  };

  let bestF0 = pitchyEst.hz ?? rawPeaks[0].hz;
  let bestScore = -1;

  for (const cand of candList) {
    if (cand < minHz || cand > maxHz) continue;
    let harmScore = 0;
    let matched = 0;
    for (let k = 1; k <= 8; k++) {
      const target = cand * k;
      if (target >= sr / 2 - 50) break;
      const m = interpMag(target) / maxMag;
      if (m >= 0.08) {
        harmScore += m / Math.sqrt(k);
        matched++;
      }
    }
    const f1 = interpMag(cand) / maxMag;
    if (f1 < 0.06) {
      const f2 = interpMag(cand * 2) / maxMag;
      const f3 = interpMag(cand * 3) / maxMag;
      if (!(f2 >= 0.25 && f3 >= 0.25 && matched >= 3)) continue;
    }

    const pitchyAgree =
      pitchyEst.hz !== null &&
      Math.abs(cand - pitchyEst.hz) / pitchyEst.hz <= 0.03
        ? 0.35 * pitchyEst.clarity
        : 0;

    const score =
      harmScore + pitchyAgree + 0.08 * f1 + 0.02 * Math.log2(cand / minHz);
    if (score > bestScore) {
      bestScore = score;
      bestF0 = cand;
    }
  }

  let num = 0;
  let den = 0;
  for (const p of rawPeaks) {
    const ratio = p.hz / bestF0;
    const k = Math.round(ratio);
    if (k >= 1 && Math.abs(ratio - k) <= 0.045 * Math.max(1, k * 0.5)) {
      const w = p.mag / maxMag;
      num += (p.hz / k) * w;
      den += w;
    }
  }
  if (den > 0) bestF0 = num / den;

  const peaks: SpectralPeak[] = [];
  const dyadPeaks: SpectralPeak[] = [];
  const sortedPeaks = [...rawPeaks].sort((a, b) => a.hz - b.hz);

  for (const p of sortedPeaks) {
    const relDb = toDb(p.mag / maxMag);
    const ratio = p.hz / bestF0;
    const nearestK = Math.max(1, Math.round(ratio));
    const isHarmonic =
      Math.abs(ratio - nearestK) <= 0.055 * Math.max(1, nearestK * 0.35);
    const entry: SpectralPeak = {
      hz: round(p.hz, 2),
      relDb: round(relDb, 1),
      ratioToF0: round(ratio, 2),
      isHarmonic,
    };
    peaks.push(entry);
    if (!isHarmonic && relDb >= -12 && tonality > 15) {
      dyadPeaks.push(entry);
    }
  }

  return {
    f0Hz: round(bestF0, 2),
    clarity: round(pitchyEst.clarity, 3),
    tonality: round(tonality, 1),
    peaks,
    dyadPeaks,
  };
}

export function inspectWavBuffer(
  buf: Uint8Array,
  label: string,
  opts: WavInspectOptions = {},
): WavInspectReport {
  const minHz = opts.minHz ?? 40;
  const maxHz = opts.maxHz ?? 1600;
  const { mono, sampleRate, channels, bitsPerSample } = decodeWavBuffer(buf);
  const durationSec = sampleRate > 0 ? mono.length / sampleRate : 0;

  if (mono.length === 0 || durationSec < 0.005) {
    return {
      path: label,
      durationSec: round(durationSec, 3),
      sampleRate,
      channels,
      bitsPerSample,
      peakDb: -120,
      rmsDb: -120,
      crestDb: 0,
      onsetSec: 0,
      activeEndSec: 0,
      envelope: '(empty)',
      bands: { sub: 0, low: 0, mid: 0, high: 0, air: 0 },
      centroidHz: 0,
      zcrHz: 0,
      f0Hz: null,
      f0Midi: null,
      f0Cents: null,
      f0Note: null,
      strudelTranspose: null,
      pitchClarity: 0,
      tonality: 0,
      peaks: [],
      dyadPeaks: [],
      secondaryAttacksSec: [],
      warnings: ['Audio is empty or severely truncated (< 5 ms)'],
      status: 'FAIL',
    };
  }

  let peakLin = 0;
  let sumSq = 0;
  let zcrCount = 0;
  for (let i = 0; i < mono.length; i++) {
    const v = mono[i];
    const av = Math.abs(v);
    if (av > peakLin) peakLin = av;
    sumSq += v * v;
    if (i > 0 && v >= 0 !== mono[i - 1] >= 0) {
      zcrCount++;
    }
  }

  const peakDb = toDb(peakLin);
  const rmsDb = toDb(Math.sqrt(sumSq / mono.length));
  const crestDb = peakDb - rmsDb;
  const zcrHz = (zcrCount / mono.length) * (sampleRate / 2);

  const { onsetSec, activeEndSec } = findOnsetAndEnd(mono, sampleRate);

  const { mags, binHz } = computeMagnitudeSpectrum(mono, sampleRate);
  let totalPower = 1e-20;
  let weightedFreq = 0;
  let subP = 0;
  let lowP = 0;
  let midP = 0;
  let highP = 0;
  let airP = 0;

  for (let i = 0; i < mags.length; i++) {
    const f = i * binHz;
    const p = mags[i] * mags[i];
    totalPower += p;
    weightedFreq += f * p;
    if (f >= 20 && f < 80) subP += p;
    else if (f >= 80 && f < 300) lowP += p;
    else if (f >= 300 && f < 2000) midP += p;
    else if (f >= 2000 && f < 8000) highP += p;
    else if (f >= 8000) airP += p;
  }

  const bands: SpectrumBands = {
    sub: round((100 * subP) / totalPower, 1),
    low: round((100 * lowP) / totalPower, 1),
    mid: round((100 * midP) / totalPower, 1),
    high: round((100 * highP) / totalPower, 1),
    air: round((100 * airP) / totalPower, 1),
  };
  const centroidHz = Math.round(weightedFreq / totalPower);

  const pStart = Math.floor(onsetSec * sampleRate);
  const pEnd = Math.min(
    mono.length,
    Math.floor(Math.min(activeEndSec, onsetSec + 1.0) * sampleRate),
  );
  const pitchSeg = pEnd - pStart >= 256 ? mono.subarray(pStart, pEnd) : mono;
  const pitch = estimateFundamentalAndHarmonics(
    pitchSeg,
    sampleRate,
    minHz,
    maxHz,
  );

  const isPitched =
    pitch.f0Hz !== null && (pitch.tonality >= 8 || pitch.clarity >= 0.75);
  const f0Hz = isPitched ? pitch.f0Hz : null;
  const noteInfo = f0Hz !== null ? hzToNote(f0Hz) : null;

  const secondaryAttacksSec = detectSecondaryAttacks(
    mono,
    sampleRate,
    onsetSec,
    activeEndSec,
  );

  const warnings: string[] = [];
  let status: WavStatus = 'PASS';

  if (durationSec < 0.02) {
    warnings.push(
      `Very short duration (${Math.round(durationSec * 1000)} ms) — likely over-cropped`,
    );
    status = 'FAIL';
  }
  if (peakDb < -45) {
    warnings.push(`Effectively silent (peak ${peakDb.toFixed(1)} dBFS)`);
    status = 'FAIL';
  } else if (peakDb < -20) {
    warnings.push(
      `Too quiet (peak ${peakDb.toFixed(1)} dBFS) — normalize before use`,
    );
    if (status === 'PASS') status = 'WARN';
  }
  if (peakDb >= -0.3) {
    warnings.push(`Clipping / near-0 dBFS (peak ${peakDb.toFixed(1)} dBFS)`);
    if (status === 'PASS') status = 'WARN';
  }
  if (isPitched && pitch.dyadPeaks.length > 0) {
    const desc = pitch.dyadPeaks
      .map(
        (p) =>
          `${p.hz.toFixed(1)}Hz (${p.ratioToF0.toFixed(2)}x, ${p.relDb >= 0 ? '+' : ''}${p.relDb.toFixed(1)}dB)`,
      )
      .join(', ');
    warnings.push(
      `Non-harmonic / dyad peak(s) detected: ${desc} — may clash when pitched`,
    );
    if (status === 'PASS') status = 'WARN';
  }
  if (secondaryAttacksSec.length > 0) {
    const ts = secondaryAttacksSec
      .slice(0, 4)
      .map((t) => `${t.toFixed(2)}s`)
      .join(', ');
    warnings.push(
      `Multiple attacks detected (re-attack at ${ts}) — use --start/--dur to isolate one hit`,
    );
    if (status === 'PASS') status = 'WARN';
  }

  return {
    path: label,
    durationSec: round(durationSec, 3),
    sampleRate,
    channels,
    bitsPerSample,
    peakDb: round(peakDb, 1),
    rmsDb: round(rmsDb, 1),
    crestDb: round(crestDb, 1),
    onsetSec: round(onsetSec, 3),
    activeEndSec: round(activeEndSec, 3),
    envelope: buildAsciiEnvelope(mono),
    bands,
    centroidHz,
    zcrHz: Math.round(zcrHz),
    f0Hz,
    f0Midi: noteInfo?.midi ?? null,
    f0Cents: noteInfo ? round(noteInfo.cents, 1) : null,
    f0Note: noteInfo?.name ?? null,
    strudelTranspose: noteInfo ? 36 - noteInfo.midi : null,
    pitchClarity: pitch.clarity,
    tonality: pitch.tonality,
    peaks: isPitched ? pitch.peaks : [],
    dyadPeaks: isPitched ? pitch.dyadPeaks : [],
    secondaryAttacksSec,
    warnings,
    status,
  };
}

export async function inspectWavFile(
  filePath: string,
  opts: WavInspectOptions = {},
): Promise<WavInspectReport> {
  const resolved = path.resolve(filePath);
  const bytes = await fs.readFile(resolved);
  return inspectWavBuffer(new Uint8Array(bytes), filePath, opts);
}

export function formatWavReport(r: WavInspectReport): string {
  const lines: string[] = [];
  const chLabel =
    r.channels === 1 ? 'mono' : r.channels === 2 ? 'stereo' : `${r.channels}ch`;
  const activeDur = Math.max(0, r.activeEndSec - r.onsetSec);

  lines.push(`=== ${r.path} ===`);
  lines.push(
    `Duration: ${r.durationSec.toFixed(3)}s (active ${r.onsetSec.toFixed(3)}s..${r.activeEndSec.toFixed(3)}s = ${activeDur.toFixed(3)}s) | ${r.sampleRate}Hz ${r.bitsPerSample}-bit ${chLabel}`,
  );
  lines.push(
    `Volume:   Peak ${r.peakDb >= 0 ? '+' : ''}${r.peakDb.toFixed(1)} dBFS | RMS ${r.rmsDb >= 0 ? '+' : ''}${r.rmsDb.toFixed(1)} dBFS | Crest ${r.crestDb.toFixed(1)} dB`,
  );
  lines.push(`Envelope: |${r.envelope}|`);
  lines.push(
    `Spectrum: Sub ${r.bands.sub.toFixed(1)}% | Low ${r.bands.low.toFixed(1)}% | Mid ${r.bands.mid.toFixed(1)}% | High ${r.bands.high.toFixed(1)}% | Air ${r.bands.air.toFixed(1)}% | Centroid ${r.centroidHz} Hz | ZCR ${r.zcrHz} Hz`,
  );

  if (
    r.f0Hz !== null &&
    r.f0Midi !== null &&
    r.f0Cents !== null &&
    r.f0Note !== null &&
    r.strudelTranspose !== null
  ) {
    const conf =
      r.tonality > 25 || r.pitchClarity >= 0.9
        ? 'HIGH (tonal)'
        : r.tonality > 10 || r.pitchClarity >= 0.75
          ? 'MEDIUM'
          : 'LOW (percussive/noisy)';
    const centsStr = `${r.f0Cents >= 0 ? '+' : ''}${r.f0Cents.toFixed(1)}c`;
    const offsetStr = `${r.strudelTranspose >= 0 ? '+' : ''}${r.strudelTranspose}st`;
    lines.push(
      `Pitch:    ${r.f0Hz.toFixed(2)} Hz | ${r.f0Note} (MIDI ${r.f0Midi}, ${centsStr}) | C2 offset: ${offsetStr} | Confidence: ${conf}`,
    );
    if (r.peaks.length > 0) {
      const harmonicSummary = r.peaks
        .slice(0, 6)
        .map((p) => {
          const tag = p.isHarmonic
            ? `${Math.max(1, Math.round(p.ratioToF0))}f`
            : `NON-HARM(${p.ratioToF0.toFixed(2)}x)`;
          const dbStr = `${p.relDb >= 0 ? '+' : ''}${p.relDb.toFixed(1)}dB`;
          return `${tag}=${p.hz.toFixed(1)}Hz(${dbStr})`;
        })
        .join('  ');
      lines.push(`Peaks:    ${harmonicSummary}`);
    }
  } else {
    lines.push('Pitch:    Unpitched / noisy');
  }

  for (const w of r.warnings) {
    lines.push(`Warning:  ${w}`);
  }
  lines.push(`Status:   ${r.status}`);
  return lines.join('\n');
}

export function peakNormalizeWavBuffer(
  buf: Uint8Array,
  targetDb: number,
): Uint8Array {
  const wav = new WaveFile(buf);
  const { sampleRate, numChannels } = wav.fmt as {
    sampleRate: number;
    numChannels: number;
  };
  wav.toBitDepth('32f');
  const raw = wav.getSamples(false, Float32Array) as unknown;

  const channelArrays: Float32Array[] =
    numChannels === 1 ? [raw as Float32Array] : (raw as Float32Array[]);

  let maxAbs = 0;
  for (const ch of channelArrays) {
    for (let i = 0; i < ch.length; i++) {
      const v = Math.abs(ch[i]);
      if (v > maxAbs) maxAbs = v;
    }
  }

  if (maxAbs > 1e-9) {
    const gain = 10 ** (targetDb / 20) / maxAbs;
    for (const ch of channelArrays) {
      for (let i = 0; i < ch.length; i++) {
        ch[i] = Math.max(-0.999, Math.min(0.999, ch[i] * gain));
      }
    }
  }

  const outWav = new WaveFile();
  outWav.fromScratch(
    numChannels,
    sampleRate,
    '32f',
    numChannels === 1 ? channelArrays[0] : channelArrays,
  );
  outWav.toBitDepth('16');
  return outWav.toBuffer();
}

export async function prepWavFile(
  inputPath: string,
  opts: WavPrepOptions,
): Promise<WavPrepResult> {
  const resolvedIn = path.resolve(inputPath);
  const srcReport = await inspectWavFile(resolvedIn, {
    minHz: opts.minHz,
    maxHz: opts.maxHz,
  });

  const startSec =
    opts.startSec !== undefined
      ? opts.startSec
      : opts.trim
        ? Math.max(0, srcReport.onsetSec - 0.002)
        : 0;

  let durSec =
    opts.durSec !== undefined
      ? opts.durSec
      : opts.trim
        ? Math.max(0.05, srcReport.activeEndSec + 0.02 - startSec)
        : Math.max(0.05, srcReport.durationSec - startSec);

  if (opts.maxDurSec !== undefined) {
    durSec = Math.min(durSec, opts.maxDurSec);
  }

  const targetSr = opts.sampleRate ?? 44100;
  const filters: string[] = [];

  if (opts.hpfHz !== undefined) filters.push(`highpass=f=${opts.hpfHz}`);
  if (opts.lpfHz !== undefined) filters.push(`lowpass=f=${opts.lpfHz}`);
  if (opts.bassShelf) {
    const { gainDb, freqHz } = parseShelfSpec(opts.bassShelf);
    filters.push(`bass=g=${gainDb}:f=${freqHz}`);
  }
  if (opts.trebleShelf) {
    const { gainDb, freqHz } = parseShelfSpec(opts.trebleShelf);
    filters.push(`treble=g=${gainDb}:f=${freqHz}`);
  }

  const fadeInSec = Math.max(0, (opts.fadeInMs ?? 3) / 1000);
  const fadeOutSec = Math.max(0, (opts.fadeOutMs ?? 40) / 1000);
  if (fadeInSec > 0) {
    filters.push(`afade=t=in:st=0:d=${fadeInSec.toFixed(4)}`);
  }
  if (fadeOutSec > 0 && durSec > fadeOutSec + 0.005) {
    filters.push(
      `afade=t=out:st=${Math.max(0, durSec - fadeOutSec).toFixed(4)}:d=${fadeOutSec.toFixed(4)}`,
    );
  }

  let tuning: WavPrepResult['tuning'];
  if (opts.tune) {
    const target = parseNoteToHz(opts.tune);
    const sourceHz = opts.sourceHz ?? srcReport.f0Hz;
    if (sourceHz === null || sourceHz <= 0) {
      throw new Error(
        'Cannot --tune: could not detect fundamental pitch (pass --source-hz manually).',
      );
    }
    const ratio = target.hz / sourceHz;
    tuning = {
      sourceHz: round(sourceHz, 2),
      targetNote: target.name,
      targetHz: round(target.hz, 2),
      ratio: round(ratio, 5),
    };
    filters.push(`asetrate=${srcReport.sampleRate}*${ratio.toFixed(6)}`);
    filters.push(`aresample=${targetSr}`);
  }

  const resolvedOut = path.resolve(opts.outPath);
  await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
  const tmpPath = path.join(
    os.tmpdir(),
    `ai-music-studio-prep-${process.pid}-${Date.now()}.wav`,
  );

  const ffmpegArgs = [
    '-y',
    '-v',
    'error',
    '-ss',
    startSec.toFixed(5),
    '-t',
    durSec.toFixed(5),
    '-i',
    resolvedIn,
  ];
  if (filters.length > 0) {
    ffmpegArgs.push('-af', filters.join(','));
  }
  ffmpegArgs.push(
    '-ar',
    String(targetSr),
    '-ac',
    opts.stereo ? '2' : '1',
    '-sample_fmt',
    's16',
    tmpPath,
  );

  try {
    await execFileAsync('ffmpeg', ffmpegArgs);
    if (opts.noNorm) {
      await fs.copyFile(tmpPath, resolvedOut);
    } else {
      const tmpBytes = await fs.readFile(tmpPath);
      const normalized = peakNormalizeWavBuffer(
        new Uint8Array(tmpBytes),
        opts.peakDb ?? -1.5,
      );
      await fs.writeFile(resolvedOut, normalized);
    }
  } finally {
    await fs.rm(tmpPath, { force: true });
  }

  const outReport = await inspectWavFile(resolvedOut, {
    minHz: opts.minHz,
    maxHz: opts.maxHz,
  });

  return {
    source: srcReport,
    output: outReport,
    slice: { startSec: round(startSec, 3), durSec: round(durSec, 3) },
    ...(tuning ? { tuning } : {}),
  };
}

function parseFiniteFloat(raw: string, flag: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`Error: Invalid ${flag} "${raw}".`);
  }
  return n;
}

function parsePositiveFloat(raw: string, flag: string): number {
  const n = parseFiniteFloat(raw, flag);
  if (n <= 0) {
    throw new Error(`Error: ${flag} must be > 0 (got "${raw}").`);
  }
  return n;
}

function parseNonNegativeFloat(raw: string, flag: string): number {
  const n = parseFiniteFloat(raw, flag);
  if (n < 0) {
    throw new Error(`Error: ${flag} must be >= 0 (got "${raw}").`);
  }
  return n;
}

export function registerWavCommand(program: Command): void {
  const wavCmd = program
    .command('wav')
    .description('General-purpose WAV inspection and preparation tools');

  wavCmd
    .command('inspect <files...>')
    .description(
      'Inspect WAV file(s): volume, envelope, spectrum, true fundamental pitch, dyad & multi-hit warnings',
    )
    .option('--min-hz <hz>', 'Min fundamental search frequency in Hz', '40')
    .option('--max-hz <hz>', 'Max fundamental search frequency in Hz', '1600')
    .option('--json', 'Output machine-readable JSON')
    .action(
      async (
        files: string[],
        opts: { minHz: string; maxHz: string; json?: boolean },
      ) => {
        const minHz = parsePositiveFloat(opts.minHz, '--min-hz');
        const maxHz = parsePositiveFloat(opts.maxHz, '--max-hz');
        if (maxHz <= minHz) {
          throw new Error('Error: --max-hz must be greater than --min-hz.');
        }

        const reports: WavInspectReport[] = [];
        for (const file of files) {
          reports.push(await inspectWavFile(file, { minHz, maxHz }));
        }

        if (opts.json) {
          console.log(
            JSON.stringify(
              reports.length === 1 ? reports[0] : reports,
              null,
              2,
            ),
          );
        } else {
          console.log(reports.map(formatWavReport).join('\n\n'));
        }

        if (reports.some((r) => r.status === 'FAIL')) {
          process.exitCode = 1;
        }
      },
    );

  wavCmd
    .command('prep <input>')
    .description(
      'Trim/slice, EQ, fade, pitch-calibrate (e.g. --tune C2), peak-normalize, and verify a WAV file',
    )
    .requiredOption('-o, --out <path>', 'Output WAV file path')
    .option('--trim', 'Auto-trim leading and trailing silence')
    .option('--start <sec>', 'Explicit slice start time in seconds')
    .option('--dur <sec>', 'Explicit slice duration in seconds')
    .option(
      '--max-dur <sec>',
      'Cap slice duration in seconds (before pitch shift)',
    )
    .option(
      '--tune <note>',
      'Pitch-shift WAV to target note (e.g. C2 for Strudel instruments, D2 for kicks)',
    )
    .option(
      '--source-hz <hz>',
      'Override detected fundamental frequency in Hz when tuning',
    )
    .option('--peak <dbfs>', 'Peak normalize target in dBFS', '-1.5')
    .option('--no-norm', 'Skip peak normalization')
    .option('--fade-in <ms>', 'Fade-in duration in ms', '3')
    .option('--fade-out <ms>', 'Fade-out duration in ms', '40')
    .option('--hpf <hz>', 'Highpass cutoff Hz')
    .option('--lpf <hz>', 'Lowpass cutoff Hz')
    .option('--bass <spec>', 'Low-shelf EQ as "<dB>@<Hz>" (e.g. "+3@90")')
    .option('--treble <spec>', 'High-shelf EQ as "<dB>@<Hz>" (e.g. "+3@2500")')
    .option('--sr <hz>', 'Output sample rate in Hz', '44100')
    .option('--stereo', 'Keep 2 stereo channels instead of mono')
    .option('--min-hz <hz>', 'Min fundamental search frequency in Hz', '40')
    .option('--max-hz <hz>', 'Max fundamental search frequency in Hz', '1600')
    .option('--json', 'Output machine-readable JSON')
    .action(
      async (
        input: string,
        opts: {
          out: string;
          trim?: boolean;
          start?: string;
          dur?: string;
          maxDur?: string;
          tune?: string;
          sourceHz?: string;
          peak: string;
          norm: boolean;
          fadeIn: string;
          fadeOut: string;
          hpf?: string;
          lpf?: string;
          bass?: string;
          treble?: string;
          sr: string;
          stereo?: boolean;
          minHz: string;
          maxHz: string;
          json?: boolean;
        },
      ) => {
        const minHz = parsePositiveFloat(opts.minHz, '--min-hz');
        const maxHz = parsePositiveFloat(opts.maxHz, '--max-hz');
        if (maxHz <= minHz) {
          throw new Error('Error: --max-hz must be greater than --min-hz.');
        }

        const result = await prepWavFile(input, {
          outPath: opts.out,
          trim: opts.trim,
          startSec:
            opts.start !== undefined
              ? parseNonNegativeFloat(opts.start, '--start')
              : undefined,
          durSec:
            opts.dur !== undefined
              ? parsePositiveFloat(opts.dur, '--dur')
              : undefined,
          maxDurSec:
            opts.maxDur !== undefined
              ? parsePositiveFloat(opts.maxDur, '--max-dur')
              : undefined,
          tune: opts.tune,
          sourceHz:
            opts.sourceHz !== undefined
              ? parsePositiveFloat(opts.sourceHz, '--source-hz')
              : undefined,
          peakDb: parseFiniteFloat(opts.peak, '--peak'),
          noNorm: !opts.norm,
          fadeInMs: parseNonNegativeFloat(opts.fadeIn, '--fade-in'),
          fadeOutMs: parseNonNegativeFloat(opts.fadeOut, '--fade-out'),
          hpfHz:
            opts.hpf !== undefined
              ? parsePositiveFloat(opts.hpf, '--hpf')
              : undefined,
          lpfHz:
            opts.lpf !== undefined
              ? parsePositiveFloat(opts.lpf, '--lpf')
              : undefined,
          bassShelf: opts.bass,
          trebleShelf: opts.treble,
          sampleRate: Math.round(parsePositiveFloat(opts.sr, '--sr')),
          stereo: opts.stereo,
          minHz,
          maxHz,
        });

        if (opts.json) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          if (result.tuning) {
            console.log(
              `Tuned:    ${result.tuning.sourceHz.toFixed(2)} Hz -> ${result.tuning.targetNote} (${result.tuning.targetHz.toFixed(2)} Hz) | ratio=${result.tuning.ratio.toFixed(5)} | slice=${result.slice.startSec.toFixed(3)}s +${result.slice.durSec.toFixed(3)}s`,
            );
          } else {
            console.log(
              `Sliced:   start=${result.slice.startSec.toFixed(3)}s dur=${result.slice.durSec.toFixed(3)}s`,
            );
          }
          console.log(formatWavReport(result.output));
        }

        if (result.output.status === 'FAIL') {
          process.exitCode = 1;
        }
      },
    );
}
