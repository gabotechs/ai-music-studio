import fs from 'node:fs/promises';
import path from 'node:path';
import type { Command } from 'commander';
import FFT from 'fft.js';
import wavefilePkg from 'wavefile';

const { WaveFile } = wavefilePkg as typeof import('wavefile');

const C2_HZ = 65.40639132514966;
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

const ENVELOPE_BARS = ' ▁▂▃▄▅▆▇█';
const ENVELOPE_WIDTH = 36;

export type WavStatus = 'PASS' | 'WARN' | 'FAIL';

export interface SpectrumBands {
  sub: number;
  low: number;
  mid: number;
  high: number;
  air: number;
}

export interface WavInfoReport {
  path: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  peakDb: number;
  rmsDb: number;
  crestDb: number;
  startMs: number;
  peakMs: number;
  attack85Ms: number;
  endMs: number;
  envelope: string;
  bands: SpectrumBands;
  centroidHz: number;
  zcrHz: number;
  warnings: string[];
  status: WavStatus;
}

export interface SpectralPeakEntry {
  hz: number;
  note: string;
  midi: number;
  cents: number;
  relDb: number;
  c2Ratio: number;
}

export interface PeakSliceEntry {
  startSec: number;
  endSec: number;
  peaks: SpectralPeakEntry[];
}

export interface WavPeaksReport {
  path: string;
  durationSec: number;
  activeStartSec: number;
  activeEndSec: number;
  sampleRate: number;
  peaks: SpectralPeakEntry[];
  slices: PeakSliceEntry[];
}

export interface WavSliceOptions {
  startSec?: number;
  durSec?: number;
}

export interface WavPeaksOptions extends WavSliceOptions {
  minHz?: number;
  maxHz?: number;
  top?: number;
}

export interface WavNormalizeResult {
  input: string;
  output: string;
  sampleRate: number;
  channels: number;
  beforePeakDb: number;
  afterPeakDb: number;
  gainDb: number;
}

interface DecodedWav {
  mono: Float32Array;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

function toDb(val: number): number {
  return 20 * Math.log10(Math.max(val, 1e-10));
}

function round(val: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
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
    const chArrays = raw as Float32Array[];
    const len = chArrays[0]?.length ?? 0;
    mono = new Float32Array(len);
    for (let ch = 0; ch < chArrays.length; ch++) {
      const chData = chArrays[ch];
      for (let i = 0; i < len; i++) {
        mono[i] += chData[i] / chArrays.length;
      }
    }
  }

  return { mono, sampleRate, channels: numChannels, bitsPerSample };
}

function sliceMono(
  mono: Float32Array,
  sr: number,
  opts: WavSliceOptions,
): Float32Array {
  if (opts.startSec === undefined && opts.durSec === undefined) return mono;
  const sIdx = Math.min(
    mono.length,
    Math.max(0, Math.floor((opts.startSec ?? 0) * sr)),
  );
  const eIdx =
    opts.durSec !== undefined
      ? Math.min(mono.length, sIdx + Math.floor(opts.durSec * sr))
      : mono.length;
  return mono.subarray(sIdx, eIdx);
}

function computeMagnitudeSpectrum(
  samples: Float32Array,
  sr: number,
  targetFftSize = 131072,
): { mags: Float64Array; binHz: number } {
  let nfft = 4096;
  const wanted = Math.min(targetFftSize, Math.max(4096, samples.length));
  while (nfft < wanted && nfft < targetFftSize) {
    nfft <<= 1;
  }
  // Zero-pad short one-shots for crisp frequency resolution when requested.
  if (targetFftSize > nfft) {
    nfft = targetFftSize;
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
    mags[k] = Math.hypot(out[k * 2], out[k * 2 + 1]);
  }
  return { mags, binHz: sr / nfft };
}

function buildAsciiEnvelope(
  samples: Float32Array,
  width = ENVELOPE_WIDTH,
): string {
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

function formatEnvelopeRuler(durationSec: number, width: number): string {
  const startLbl = '0.0s';
  const midLbl = `${(durationSec / 2).toFixed(2).replace(/0$/, '')}s`;
  const endLbl = `${durationSec.toFixed(2).replace(/0$/, '')}s`;
  const inner = Math.max(
    width,
    startLbl.length + midLbl.length + endLbl.length + 2,
  );
  const midStart = Math.max(
    startLbl.length + 1,
    Math.floor((inner - midLbl.length) / 2),
  );
  const gap1 = Math.max(1, midStart - startLbl.length);
  const gap2 = Math.max(
    1,
    inner - startLbl.length - gap1 - midLbl.length - endLbl.length,
  );
  return `${startLbl}${' '.repeat(gap1)}${midLbl}${' '.repeat(gap2)}${endLbl}`;
}

function measureEnvelopeTimestamps(
  samples: Float32Array,
  sr: number,
): { startMs: number; peakMs: number; attack85Ms: number; endMs: number } {
  if (samples.length === 0 || sr <= 0) {
    return { startMs: 0, peakMs: 0, attack85Ms: 0, endMs: 0 };
  }
  const hop = Math.max(1, Math.floor(0.005 * sr));
  const nFrames = Math.ceil(samples.length / hop);
  const framePeaks = new Float64Array(nFrames);
  let maxPeak = 0;
  let peakFrame = 0;

  for (let f = 0; f < nFrames; f++) {
    const start = f * hop;
    const end = Math.min(samples.length, start + hop);
    let pk = 0;
    for (let i = start; i < end; i++) {
      const av = Math.abs(samples[i]);
      if (av > pk) pk = av;
    }
    framePeaks[f] = pk;
    if (pk > maxPeak) {
      maxPeak = pk;
      peakFrame = f;
    }
  }

  if (maxPeak < 1e-9) {
    return {
      startMs: 0,
      peakMs: 0,
      attack85Ms: 0,
      endMs: Math.round((samples.length / sr) * 1000),
    };
  }

  const threshStart = maxPeak * 10 ** (-40 / 20);
  const thresh85 = maxPeak * 0.85;
  const threshEnd = maxPeak * 10 ** (-50 / 20);

  let startFrame = 0;
  for (let f = 0; f < nFrames; f++) {
    if (framePeaks[f] >= threshStart) {
      startFrame = f;
      break;
    }
  }
  let attack85Frame = peakFrame;
  for (let f = startFrame; f <= peakFrame; f++) {
    if (framePeaks[f] >= thresh85) {
      attack85Frame = f;
      break;
    }
  }
  let endFrame = nFrames - 1;
  for (let f = nFrames - 1; f >= 0; f--) {
    if (framePeaks[f] >= threshEnd) {
      endFrame = f;
      break;
    }
  }

  const msPerFrame = (hop / sr) * 1000;
  return {
    startMs: Math.round(startFrame * msPerFrame),
    peakMs: Math.round(peakFrame * msPerFrame),
    attack85Ms: Math.round(attack85Frame * msPerFrame),
    endMs: Math.min(
      Math.round((samples.length / sr) * 1000),
      Math.round((endFrame + 1) * msPerFrame),
    ),
  };
}

export function inspectWavInfoBuffer(
  buf: Uint8Array,
  label: string,
  opts: WavSliceOptions = {},
): WavInfoReport {
  const {
    mono: fullMono,
    sampleRate,
    channels,
    bitsPerSample,
  } = decodeWavBuffer(buf);
  const mono = sliceMono(fullMono, sampleRate, opts);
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
      startMs: 0,
      peakMs: 0,
      attack85Ms: 0,
      endMs: 0,
      envelope: '(empty)',
      bands: { sub: 0, low: 0, mid: 0, high: 0, air: 0 },
      centroidHz: 0,
      zcrHz: 0,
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
    if (i > 0 && v >= 0 !== mono[i - 1] >= 0) zcrCount++;
  }

  const peakDb = toDb(peakLin);
  const rmsDb = toDb(Math.sqrt(sumSq / mono.length));
  const crestDb = peakDb - rmsDb;
  const zcrHz = (zcrCount / mono.length) * (sampleRate / 2);

  const timing = measureEnvelopeTimestamps(mono, sampleRate);
  const { mags, binHz } = computeMagnitudeSpectrum(mono, sampleRate, 65536);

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

  return {
    path: label,
    durationSec: round(durationSec, 3),
    sampleRate,
    channels,
    bitsPerSample,
    peakDb: round(peakDb, 1),
    rmsDb: round(rmsDb, 1),
    crestDb: round(crestDb, 1),
    ...timing,
    envelope: buildAsciiEnvelope(mono),
    bands,
    centroidHz,
    zcrHz: Math.round(zcrHz),
    warnings,
    status,
  };
}

export function formatWavInfo(r: WavInfoReport): string {
  const chLabel =
    r.channels === 1 ? 'mono' : r.channels === 2 ? 'stereo' : `${r.channels}ch`;
  const lines = [
    `=== ${r.path} ===`,
    `Duration: ${r.durationSec.toFixed(3)}s | ${r.sampleRate}Hz ${r.bitsPerSample}-bit ${chLabel}`,
    `Timing:   start(-40dB)=${r.startMs}ms | peak=${r.peakMs}ms (85%=${r.attack85Ms}ms) | end(-50dB)=${r.endMs}ms`,
    `Volume:   Peak ${r.peakDb >= 0 ? '+' : ''}${r.peakDb.toFixed(1)} dBFS | RMS ${r.rmsDb >= 0 ? '+' : ''}${r.rmsDb.toFixed(1)} dBFS | Crest ${r.crestDb.toFixed(1)} dB`,
    `Envelope: |${r.envelope}|`,
  ];
  if (r.durationSec > 0 && r.envelope !== '(empty)') {
    lines.push(
      `           ${formatEnvelopeRuler(r.durationSec, r.envelope.length)}`,
    );
  }
  lines.push(
    `Spectrum: Sub ${r.bands.sub.toFixed(1)}% | Low ${r.bands.low.toFixed(1)}% | Mid ${r.bands.mid.toFixed(1)}% | High ${r.bands.high.toFixed(1)}% | Air ${r.bands.air.toFixed(1)}% | Centroid ${r.centroidHz} Hz | ZCR ${r.zcrHz} Hz`,
  );
  for (const w of r.warnings) {
    lines.push(`Warning:  ${w}`);
  }
  lines.push(`Status:   ${r.status}`);
  return lines.join('\n');
}

function extractDistinctPeaks(
  samples: Float32Array,
  sr: number,
  minHz: number,
  maxHz: number,
  top: number,
  minRelDb = -28,
  fftSize = 131072,
): SpectralPeakEntry[] {
  if (samples.length < 64 || sr <= 0) return [];
  const { mags, binHz } = computeMagnitudeSpectrum(samples, sr, fftSize);
  const loBin = Math.max(2, Math.floor(minHz / binHz));
  const hiBin = Math.min(mags.length - 3, Math.ceil(maxHz / binHz));
  if (hiBin <= loBin) return [];

  let maxMag = 0;
  for (let i = loBin; i <= hiBin; i++) {
    if (mags[i] > maxMag) maxMag = mags[i];
  }
  if (maxMag < 1e-12) return [];

  const minMag = maxMag * 10 ** (minRelDb / 20);
  const raw: { hz: number; mag: number }[] = [];

  for (let i = loBin + 1; i < hiBin; i++) {
    const v = mags[i];
    if (v >= minMag && v > mags[i - 1] && v >= mags[i + 1]) {
      const y1 = Math.log(Math.max(mags[i - 1], 1e-12));
      const y2 = Math.log(Math.max(v, 1e-12));
      const y3 = Math.log(Math.max(mags[i + 1], 1e-12));
      const denom = y1 - 2 * y2 + y3;
      const delta = Math.abs(denom) > 1e-12 ? (0.5 * (y1 - y3)) / denom : 0;
      const clamped = Math.max(-0.5, Math.min(0.5, delta));
      raw.push({ hz: (i + clamped) * binHz, mag: v });
    }
  }

  raw.sort((a, b) => b.mag - a.mag);
  const kept: { hz: number; mag: number }[] = [];
  for (const cand of raw) {
    const minSpacing = Math.max(12, cand.hz * 0.025);
    if (kept.every((p) => Math.abs(p.hz - cand.hz) >= minSpacing)) {
      kept.push(cand);
      if (kept.length >= top) break;
    }
  }

  kept.sort((a, b) => a.hz - b.hz);
  return kept.map((p) => {
    const note = hzToNote(p.hz);
    return {
      hz: round(p.hz, 2),
      note: note.name,
      midi: note.midi,
      cents: round(note.cents, 1),
      relDb: round(toDb(p.mag / maxMag), 1),
      c2Ratio: round(C2_HZ / p.hz, 5),
    };
  });
}

export function inspectWavPeaksBuffer(
  buf: Uint8Array,
  label: string,
  opts: WavPeaksOptions = {},
): WavPeaksReport {
  const minHz = opts.minHz ?? 30;
  const maxHz = opts.maxHz ?? 2000;
  const top = opts.top ?? 10;

  const { mono: fullMono, sampleRate } = decodeWavBuffer(buf);
  const mono = sliceMono(fullMono, sampleRate, opts);
  const durationSec = sampleRate > 0 ? mono.length / sampleRate : 0;

  if (mono.length < 64 || sampleRate <= 0) {
    return {
      path: label,
      durationSec: round(durationSec, 3),
      activeStartSec: 0,
      activeEndSec: 0,
      sampleRate,
      peaks: [],
      slices: [],
    };
  }

  const timing = measureEnvelopeTimestamps(mono, sampleRate);
  const activeStartSec = timing.startMs / 1000;
  const activeEndSec = Math.max(activeStartSec, timing.endMs / 1000);
  const activeDur = activeEndSec - activeStartSec;

  const aStartIdx = Math.floor(activeStartSec * sampleRate);
  const aEndIdx = Math.min(mono.length, Math.ceil(activeEndSec * sampleRate));
  const activeSeg =
    aEndIdx - aStartIdx >= 64 ? mono.subarray(aStartIdx, aEndIdx) : mono;

  const peaks = extractDistinctPeaks(activeSeg, sampleRate, minHz, maxHz, top);

  // Compute 3 equal time slices across the active region when >= 0.3s so pitch drift,
  // dyads, or late resonances are immediately visible without ad-hoc scripts.
  const slices: PeakSliceEntry[] = [];
  if (activeDur >= 0.3) {
    const numSlices = 3;
    const sliceDur = activeDur / numSlices;
    for (let s = 0; s < numSlices; s++) {
      const t0 = activeStartSec + s * sliceDur;
      const t1 = activeStartSec + (s + 1) * sliceDur;
      const i0 = Math.floor(t0 * sampleRate);
      const i1 = Math.min(mono.length, Math.ceil(t1 * sampleRate));
      if (i1 - i0 < 64) continue;
      const slicePeaks = extractDistinctPeaks(
        mono.subarray(i0, i1),
        sampleRate,
        minHz,
        maxHz,
        6,
        -20,
        65536,
      );
      slices.push({
        startSec: round(t0, 2),
        endSec: round(t1, 2),
        peaks: slicePeaks,
      });
    }
  }

  return {
    path: label,
    durationSec: round(durationSec, 3),
    activeStartSec: round(activeStartSec, 3),
    activeEndSec: round(activeEndSec, 3),
    sampleRate,
    peaks,
    slices,
  };
}

export function formatWavPeaks(r: WavPeaksReport): string {
  const lines = [
    `=== ${r.path} (active ${r.activeStartSec.toFixed(2)}s..${r.activeEndSec.toFixed(2)}s) ===`,
  ];
  if (r.peaks.length === 0) {
    lines.push('  (no spectral peaks found)');
    return lines.join('\n');
  }
  lines.push('Peaks:');
  for (const p of r.peaks) {
    const hzStr = p.hz.toFixed(2).padStart(7, ' ');
    const noteStr = p.note.padEnd(3, ' ');
    const centsStr =
      `${p.cents >= 0 ? '+' : ''}${Math.round(p.cents)}c`.padStart(5, ' ');
    const dbStr = `${p.relDb.toFixed(1)} dB`.padStart(8, ' ');
    lines.push(
      `  ${hzStr} Hz | ${noteStr} (${centsStr}) | ${dbStr} | -> C2 ratio=${p.c2Ratio.toFixed(5)}`,
    );
  }
  if (r.slices.length > 0) {
    lines.push('Slices:');
    for (const s of r.slices) {
      const pstr =
        s.peaks.length > 0
          ? s.peaks
              .map(
                (p) =>
                  `${p.hz.toFixed(1)}Hz/${p.note}(${p.relDb >= 0 ? '+' : ''}${Math.round(p.relDb)}dB)`,
              )
              .join(', ')
          : '(quiet)';
      lines.push(
        `  [${s.startSec.toFixed(2)}-${s.endSec.toFixed(2)}s] ${pstr}`,
      );
    }
  }
  return lines.join('\n');
}

export function normalizeWavBuffer(
  buf: Uint8Array,
  targetDb: number,
  forceMono = false,
): {
  buffer: Uint8Array;
  beforePeakDb: number;
  afterPeakDb: number;
  gainDb: number;
  sampleRate: number;
  channels: number;
} {
  const wav = new WaveFile(buf);
  const { sampleRate, numChannels } = wav.fmt as {
    sampleRate: number;
    numChannels: number;
  };
  wav.toBitDepth('32f');
  const raw = wav.getSamples(false, Float32Array) as unknown;

  let chArrays: Float32Array[] =
    numChannels === 1 ? [raw as Float32Array] : (raw as Float32Array[]);

  if (forceMono && chArrays.length > 1) {
    const len = chArrays[0]?.length ?? 0;
    const mono = new Float32Array(len);
    for (const ch of chArrays) {
      for (let i = 0; i < len; i++) {
        mono[i] += ch[i] / chArrays.length;
      }
    }
    chArrays = [mono];
  }

  let maxAbs = 0;
  for (const ch of chArrays) {
    for (let i = 0; i < ch.length; i++) {
      const av = Math.abs(ch[i]);
      if (av > maxAbs) maxAbs = av;
    }
  }

  const beforePeakDb = toDb(maxAbs);
  let gainDb = 0;
  let afterMax = maxAbs;

  if (maxAbs > 1e-9) {
    const targetLin = Math.min(0.999, 10 ** (targetDb / 20));
    const gain = targetLin / maxAbs;
    gainDb = toDb(gain);
    afterMax = 0;
    for (const ch of chArrays) {
      for (let i = 0; i < ch.length; i++) {
        const scaled = Math.max(-0.999, Math.min(0.999, ch[i] * gain));
        ch[i] = scaled;
        if (Math.abs(scaled) > afterMax) afterMax = Math.abs(scaled);
      }
    }
  }

  const outCh = chArrays.length;
  const outWav = new WaveFile();
  outWav.fromScratch(
    outCh,
    sampleRate,
    '32f',
    outCh === 1 ? chArrays[0] : chArrays,
  );
  outWav.toBitDepth('16');

  return {
    buffer: outWav.toBuffer(),
    beforePeakDb: round(beforePeakDb, 1),
    afterPeakDb: round(toDb(afterMax), 1),
    gainDb: round(gainDb, 1),
    sampleRate,
    channels: outCh,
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
    .description('Small deterministic WAV helpers (info, peaks, normalize)');

  wavCmd
    .command('info <files...>')
    .description(
      'Inspect WAV volume, envelope timestamps, and spectral bands (objective facts only)',
    )
    .option('--start <sec>', 'Inspect slice starting at time in seconds')
    .option('--dur <sec>', 'Inspect slice duration in seconds')
    .option('--json', 'Output machine-readable JSON')
    .action(
      async (
        files: string[],
        opts: { start?: string; dur?: string; json?: boolean },
      ) => {
        const startSec =
          opts.start !== undefined
            ? parseNonNegativeFloat(opts.start, '--start')
            : undefined;
        const durSec =
          opts.dur !== undefined
            ? parsePositiveFloat(opts.dur, '--dur')
            : undefined;

        const reports: WavInfoReport[] = [];
        for (const file of files) {
          const bytes = await fs.readFile(path.resolve(file));
          reports.push(
            inspectWavInfoBuffer(new Uint8Array(bytes), file, {
              startSec,
              durSec,
            }),
          );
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
          console.log(reports.map(formatWavInfo).join('\n\n'));
        }

        if (reports.some((r) => r.status === 'FAIL')) {
          process.exitCode = 1;
        }
      },
    );

  wavCmd
    .command('peaks <files...>')
    .description(
      'Print deduplicated FFT spectral peaks (Hz, note, dB, C2 ratio) and time slices',
    )
    .option('--start <sec>', 'Analyze slice starting at time in seconds')
    .option('--dur <sec>', 'Analyze slice duration in seconds')
    .option('--min-hz <hz>', 'Min frequency in Hz', '30')
    .option('--max-hz <hz>', 'Max frequency in Hz', '2000')
    .option('--top <n>', 'Max distinct peaks to report', '10')
    .option('--json', 'Output machine-readable JSON')
    .action(
      async (
        files: string[],
        opts: {
          start?: string;
          dur?: string;
          minHz: string;
          maxHz: string;
          top: string;
          json?: boolean;
        },
      ) => {
        const minHz = parsePositiveFloat(opts.minHz, '--min-hz');
        const maxHz = parsePositiveFloat(opts.maxHz, '--max-hz');
        if (maxHz <= minHz) {
          throw new Error('Error: --max-hz must be greater than --min-hz.');
        }
        const top = Math.max(
          1,
          Math.round(parsePositiveFloat(opts.top, '--top')),
        );
        const startSec =
          opts.start !== undefined
            ? parseNonNegativeFloat(opts.start, '--start')
            : undefined;
        const durSec =
          opts.dur !== undefined
            ? parsePositiveFloat(opts.dur, '--dur')
            : undefined;

        const reports: WavPeaksReport[] = [];
        for (const file of files) {
          const bytes = await fs.readFile(path.resolve(file));
          reports.push(
            inspectWavPeaksBuffer(new Uint8Array(bytes), file, {
              startSec,
              durSec,
              minHz,
              maxHz,
              top,
            }),
          );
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
          console.log(reports.map(formatWavPeaks).join('\n\n'));
        }
      },
    );

  wavCmd
    .command('normalize <input>')
    .description('Exact 1-pass peak normalization of a WAV file to target dBFS')
    .requiredOption('-o, --out <path>', 'Output WAV path')
    .option('--peak <dbfs>', 'Target peak level in dBFS', '-1.5')
    .option('--mono', 'Downmix stereo input to mono')
    .option('--json', 'Output machine-readable JSON')
    .action(
      async (
        input: string,
        opts: { out: string; peak: string; mono?: boolean; json?: boolean },
      ) => {
        const targetDb = parseFiniteFloat(opts.peak, '--peak');
        const resolvedIn = path.resolve(input);
        const resolvedOut = path.resolve(opts.out);
        const bytes = await fs.readFile(resolvedIn);
        const res = normalizeWavBuffer(
          new Uint8Array(bytes),
          targetDb,
          Boolean(opts.mono),
        );
        await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
        await fs.writeFile(resolvedOut, res.buffer);

        const summary: WavNormalizeResult = {
          input,
          output: opts.out,
          sampleRate: res.sampleRate,
          channels: res.channels,
          beforePeakDb: res.beforePeakDb,
          afterPeakDb: res.afterPeakDb,
          gainDb: res.gainDb,
        };
        if (opts.json) {
          console.log(JSON.stringify(summary, null, 2));
        } else {
          const gainStr = `${res.gainDb >= 0 ? '+' : ''}${res.gainDb.toFixed(1)} dB`;
          console.log(
            `Normalized ${input} -> ${opts.out} (${res.beforePeakDb.toFixed(1)} -> ${res.afterPeakDb.toFixed(1)} dBFS, gain ${gainStr})`,
          );
        }
      },
    );
}
