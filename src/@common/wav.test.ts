import assert from 'node:assert/strict';
import test from 'node:test';
import { computeAudioMetrics, encodeWavBuffer } from './wav.ts';

function makeSine(
  freqHz: number,
  durationSec: number,
  amplitude = 0.5,
  sampleRate = 44100,
): Float32Array {
  const n = Math.round(durationSec * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

test('encodeWavBuffer writes valid RIFF/WAVE 16-bit mono header and PCM samples', () => {
  const samples = new Float32Array([0, 1, -1, 0.5]);
  const buf = encodeWavBuffer(samples, 44100);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  assert.equal(buf.byteLength, 44 + samples.length * 2);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...bytes.slice(8, 12)), 'WAVE');
  assert.equal(String.fromCharCode(...bytes.slice(12, 16)), 'fmt ');
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // Mono
  assert.equal(view.getUint32(24, true), 44100); // Sample rate
  assert.equal(view.getUint16(34, true), 16); // Bits per sample
  assert.equal(String.fromCharCode(...bytes.slice(36, 40)), 'data');
  assert.equal(view.getUint32(40, true), 8);

  assert.equal(view.getInt16(44, true), 0);
  assert.equal(view.getInt16(46, true), 32767);
  assert.equal(view.getInt16(48, true), -32768);
  assert.equal(view.getInt16(50, true), 16384);
});

test('computeAudioMetrics measures peak, RMS, crest, centroid, and band energy for a pure sine', () => {
  const mono = makeSine(440, 1.0, 0.5, 44100);
  const m = computeAudioMetrics(mono, 44100);

  assert.ok(Math.abs(m.peakDb - -6.0) <= 0.2, `peakDb=${m.peakDb}`);
  assert.ok(Math.abs(m.rmsDb - -9.0) <= 0.2, `rmsDb=${m.rmsDb}`);
  assert.ok(Math.abs(m.crestDb - 3.0) <= 0.2, `crestDb=${m.crestDb}`);
  assert.equal(m.clipping, false);
  assert.equal(m.silent, false);
  assert.ok(Math.abs(m.centroidHz - 440) <= 15, `centroidHz=${m.centroidHz}`);
  assert.ok(m.bands.mid > 95, `bands.mid=${m.bands.mid}`);
});

test('computeAudioMetrics flags clipping, silence, and empty buffers', () => {
  const hot = computeAudioMetrics(makeSine(220, 0.2, 0.99, 44100), 44100);
  assert.equal(hot.clipping, true);
  assert.equal(hot.silent, false);

  const quiet = computeAudioMetrics(new Float32Array(4410), 44100);
  assert.equal(quiet.clipping, false);
  assert.equal(quiet.silent, true);

  const empty = computeAudioMetrics(new Float32Array(0), 44100);
  assert.equal(empty.silent, true);
  assert.equal(empty.peakDb, -120);
});

test('computeAudioMetrics averages spectrum across chunks for multi-second renders', () => {
  const sr = 44100;
  // 2s of 60 Hz sub followed by 2s of 4000 Hz high (> 65536 samples each)
  const first = makeSine(60, 2.0, 0.5, sr);
  const second = makeSine(4000, 2.0, 0.5, sr);
  const combined = new Float32Array(first.length + second.length);
  combined.set(first, 0);
  combined.set(second, first.length);

  const m = computeAudioMetrics(combined, sr);
  assert.ok(m.bands.sub > 30, `expected sub energy > 30%, got ${m.bands.sub}`);
  assert.ok(
    m.bands.high > 30,
    `expected high energy > 30%, got ${m.bands.high}`,
  );
});
