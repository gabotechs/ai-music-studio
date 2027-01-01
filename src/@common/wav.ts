/**
 * Pure PCM/WAV utilities (RIFF/WAVE encoding, mono downmixing, and
 * deterministic loudness/spectral metrics) shared across browser recording,
 * the headless offline renderer, and the CLI.
 */
import FFT from 'fft.js';
import type { AudioSpectrumBands, RenderAudioMetrics } from './protocol.ts';

/** Writes an ASCII string into a DataView at the given byte offset. */
function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/**
 * Encodes mono floating-point PCM samples (`-1..1`) into an uncompressed
 * 16-bit PCM RIFF/WAVE `ArrayBuffer`.
 */
export function encodeWavBuffer(
  samples: Float32Array,
  sampleRate: number,
): ArrayBuffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // RIFF chunk descriptor
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');

  // fmt sub-chunk
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM header size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  // data sub-chunk
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 =
      clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return buffer;
}

/**
 * Mixes an `AudioBuffer` down to a single mono `Float32Array` channel.
 */
export function audioBufferToMono(audioBuffer: AudioBuffer): Float32Array {
  const { numberOfChannels, length } = audioBuffer;
  if (numberOfChannels === 1) {
    return audioBuffer.getChannelData(0);
  }
  const mono = new Float32Array(length);
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const channelData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += channelData[i] / numberOfChannels;
    }
  }
  return mono;
}

function toDb(val: number): number {
  return 20 * Math.log10(Math.max(val, 1e-10));
}

function round(val: number, decimals = 1): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

/**
 * Computes objective loudness and spectral balance metrics from mono floating-point
 * PCM samples (`-1..1`). Zero heuristics — pure sample & FFT math.
 */
export function computeAudioMetrics(
  mono: Float32Array,
  sampleRate: number,
  maxFftSize = 65536,
): RenderAudioMetrics {
  if (mono.length === 0 || sampleRate <= 0) {
    return {
      peakDb: -120,
      rmsDb: -120,
      crestDb: 0,
      clipping: false,
      silent: true,
      centroidHz: 0,
      bands: { sub: 0, low: 0, mid: 0, high: 0, air: 0 },
    };
  }

  let peakLin = 0;
  let sumSq = 0;
  for (let i = 0; i < mono.length; i++) {
    const v = mono[i];
    const av = Math.abs(v);
    if (av > peakLin) peakLin = av;
    sumSq += v * v;
  }

  const peakDb = toDb(peakLin);
  const rmsDb = toDb(Math.sqrt(sumSq / mono.length));
  const crestDb = peakDb - rmsDb;

  // Power-of-two Hann-windowed FFT over the rendered audio (up to maxFftSize).
  let nfft = 4096;
  const target = Math.min(maxFftSize, Math.max(4096, mono.length));
  while (nfft < target && nfft < maxFftSize) {
    nfft <<= 1;
  }

  // Average power spectrum across non-overlapping chunks when mono > nfft so long renders
  // reflect the full duration instead of only the first ~1.5 seconds.
  const fft = new FFT(nfft);
  const out = fft.createComplexArray();
  const half = (nfft >> 1) + 1;
  const accumPower = new Float64Array(half);
  const windowed = new Float64Array(nfft);
  const step = Math.max(1, nfft);
  const chunkCount = Math.max(1, Math.ceil(mono.length / step));

  for (let c = 0; c < chunkCount; c++) {
    const start = c * step;
    const segLen = Math.min(nfft, mono.length - start);
    if (segLen <= 0) break;
    windowed.fill(0);
    const denom = Math.max(1, segLen - 1);
    for (let i = 0; i < segLen; i++) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
      windowed[i] = mono[start + i] * w;
    }
    fft.realTransform(out, windowed);
    for (let k = 0; k < half; k++) {
      const re = out[k * 2];
      const im = out[k * 2 + 1];
      accumPower[k] += re * re + im * im;
    }
  }

  const binHz = sampleRate / nfft;
  let totalPower = 1e-20;
  let weightedFreq = 0;
  let subP = 0;
  let lowP = 0;
  let midP = 0;
  let highP = 0;
  let airP = 0;

  for (let k = 0; k < half; k++) {
    const f = k * binHz;
    const p = accumPower[k];
    totalPower += p;
    weightedFreq += f * p;
    if (f >= 20 && f < 80) subP += p;
    else if (f >= 80 && f < 300) lowP += p;
    else if (f >= 300 && f < 2000) midP += p;
    else if (f >= 2000 && f < 8000) highP += p;
    else if (f >= 8000) airP += p;
  }

  const bands: AudioSpectrumBands = {
    sub: round((100 * subP) / totalPower, 1),
    low: round((100 * lowP) / totalPower, 1),
    mid: round((100 * midP) / totalPower, 1),
    high: round((100 * highP) / totalPower, 1),
    air: round((100 * airP) / totalPower, 1),
  };

  return {
    peakDb: round(peakDb, 1),
    rmsDb: round(rmsDb, 1),
    crestDb: round(crestDb, 1),
    clipping: peakDb >= -0.3,
    silent: peakDb < -45,
    centroidHz: Math.round(weightedFreq / totalPower),
    bands,
  };
}
