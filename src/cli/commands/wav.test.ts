import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWavBuffer } from '../../@common/wav.ts';
import {
  formatWavInfo,
  formatWavPeaks,
  hzToNote,
  inspectWavInfoBuffer,
  inspectWavPeaksBuffer,
  normalizeWavBuffer,
} from './wav.ts';

function synthWav(
  partials: [number, number][],
  opts: {
    sr?: number;
    durSec?: number;
    leadSilenceSec?: number;
    trailSilenceSec?: number;
    gain?: number;
  } = {},
): Uint8Array {
  const sr = opts.sr ?? 44100;
  const durSec = opts.durSec ?? 0.6;
  const lead = Math.floor((opts.leadSilenceSec ?? 0) * sr);
  const trail = Math.floor((opts.trailSilenceSec ?? 0) * sr);
  const body = Math.floor(durSec * sr);
  const gain = opts.gain ?? 0.8;

  const samples = new Float32Array(lead + body + trail);
  let maxAbs = 0;
  for (let i = 0; i < body; i++) {
    const t = i / sr;
    const env = Math.min(1, t / 0.01) * Math.exp(-1.8 * t);
    let v = 0;
    for (const [hz, amp] of partials) {
      v += amp * Math.sin(2 * Math.PI * hz * t);
    }
    samples[lead + i] = v * env;
    if (Math.abs(samples[lead + i]) > maxAbs)
      maxAbs = Math.abs(samples[lead + i]);
  }
  if (maxAbs > 1e-9) {
    for (let i = lead; i < lead + body; i++) {
      samples[i] = (samples[i] / maxAbs) * gain;
    }
  }
  return new Uint8Array(encodeWavBuffer(samples, sr));
}

test('hzToNote converts frequencies to standard note names and cents', () => {
  const a4 = hzToNote(440);
  assert.equal(a4.name, 'A4');
  assert.equal(a4.midi, 69);
  assert.ok(Math.abs(a4.cents) < 0.1);

  const c2 = hzToNote(65.4064);
  assert.equal(c2.name, 'C2');
  assert.equal(c2.midi, 36);
});

test('inspectWavInfoBuffer reports objective volume, timing, bands, and level flags', () => {
  const clean = synthWav([[130.81, 1.0]], {
    durSec: 0.5,
    leadSilenceSec: 0.1,
    trailSilenceSec: 0.2,
    gain: 0.7,
  });
  const info = inspectWavInfoBuffer(clean, 'clean.wav');
  assert.equal(info.clipping, false);
  assert.equal(info.silent, false);
  assert.equal(info.sampleRate, 44100);
  assert.ok(info.startMs >= 90 && info.startMs <= 115);
  assert.ok(info.bands.low > 90);
  assert.match(formatWavInfo(info), /Timing:\s+start\(-40dB\)=/);

  const sliced = inspectWavInfoBuffer(clean, 'sliced.wav', {
    startSec: 0.1,
    durSec: 0.25,
  });
  assert.ok(Math.abs(sliced.durationSec - 0.25) < 0.01);

  const clipping = synthWav([[220, 1.0]], { gain: 0.995 });
  const clipInfo = inspectWavInfoBuffer(clipping, 'clip.wav');
  assert.equal(clipInfo.clipping, true);
  assert.equal(clipInfo.silent, false);

  const silent = new Uint8Array(encodeWavBuffer(new Float32Array(4410), 44100));
  const silentInfo = inspectWavInfoBuffer(silent, 'silent.wav');
  assert.equal(silentInfo.silent, true);
  assert.equal(silentInfo.clipping, false);
});

test('inspectWavPeaksBuffer returns deduplicated peaks, C2 ratios, and 3 time slices', () => {
  // C3 harmonic series (130.81, 261.63, 392.44 Hz) where 3rd harmonic is loudest.
  const brass = synthWav(
    [
      [130.81, 0.5],
      [261.63, 0.7],
      [392.44, 1.0],
    ],
    { durSec: 0.9 },
  );

  const report = inspectWavPeaksBuffer(brass, 'brass.wav');
  assert.equal(report.peaks.length, 3);
  assert.equal(report.peaks[0].note, 'C3');
  assert.ok(Math.abs(report.peaks[0].hz - 130.81) < 1.0);
  assert.ok(Math.abs(report.peaks[0].c2Ratio - 0.5) < 0.005);
  assert.equal(report.peaks[2].note, 'G4');
  assert.equal(report.peaks[2].relDb, 0);
  assert.equal(report.slices.length, 3);

  const text = formatWavPeaks(report);
  assert.match(text, /-> C2 ratio=0\.50/);
  assert.match(text, /Slices:/);
});

test('normalizeWavBuffer scales peak accurately to target dBFS', () => {
  const quiet = synthWav([[220, 1.0]], { durSec: 0.3, gain: 0.2 });
  const before = inspectWavInfoBuffer(quiet, 'quiet.wav');
  assert.ok(before.peakDb < -13);

  const norm = normalizeWavBuffer(quiet, -1.5, true);
  assert.ok(Math.abs(norm.afterPeakDb - -1.5) <= 0.2);

  const after = inspectWavInfoBuffer(norm.buffer, 'norm.wav');
  assert.ok(Math.abs(after.peakDb - -1.5) <= 0.2);
  assert.equal(after.clipping, false);
  assert.equal(after.silent, false);
});
