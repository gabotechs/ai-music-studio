import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { encodeWavBuffer } from '../../@common/wav.ts';
import {
  formatWavReport,
  inspectWavBuffer,
  parseNoteToHz,
  parseShelfSpec,
  prepWavFile,
} from './wav.ts';

function synthWav(
  partials: [number, number][],
  opts: {
    sr?: number;
    durSec?: number;
    leadSilenceSec?: number;
    trailSilenceSec?: number;
    decay?: number;
    gain?: number;
  } = {},
): Uint8Array {
  const sr = opts.sr ?? 44100;
  const durSec = opts.durSec ?? 0.6;
  const lead = Math.floor((opts.leadSilenceSec ?? 0) * sr);
  const trail = Math.floor((opts.trailSilenceSec ?? 0) * sr);
  const body = Math.floor(durSec * sr);
  const decay = opts.decay ?? 2.2;
  const gain = opts.gain ?? 0.8;

  const samples = new Float32Array(lead + body + trail);
  let maxAbs = 0;
  for (let i = 0; i < body; i++) {
    const t = i / sr;
    const attack = Math.min(1, t / 0.008);
    const env = attack * Math.exp(-decay * t);
    let val = 0;
    for (const [hz, amp] of partials) {
      val += amp * Math.sin(2 * Math.PI * hz * t);
    }
    const s = val * env;
    samples[lead + i] = s;
    if (Math.abs(s) > maxAbs) maxAbs = Math.abs(s);
  }
  if (maxAbs > 1e-9) {
    for (let i = lead; i < lead + body; i++) {
      samples[i] = (samples[i] / maxAbs) * gain;
    }
  }
  return new Uint8Array(encodeWavBuffer(samples, sr));
}

test('parses musical notes and EQ shelf specs', () => {
  const c2 = parseNoteToHz('C2');
  assert.equal(c2.midi, 36);
  assert.equal(c2.name, 'C2');
  assert.ok(Math.abs(c2.hz - 65.406) < 0.02);

  assert.deepEqual(parseShelfSpec('+3.5@2500'), { gainDb: 3.5, freqHz: 2500 });
  assert.throws(() => parseNoteToHz('H2'));
  assert.throws(() => parseShelfSpec('bad'));
});

test('detects true fundamental on bright brass where 3rd harmonic dominates', () => {
  const wav = synthWav([
    [146.83, 0.25],
    [293.66, 0.7],
    [440.49, 1.0],
    [587.32, 0.5],
  ]);

  const report = inspectWavBuffer(wav, 'bright-brass.wav');
  assert.equal(report.f0Note, 'D3');
  assert.equal(report.f0Midi, 50);
  assert.ok(report.f0Hz !== null && Math.abs(report.f0Hz - 146.83) < 1.5);
  assert.equal(report.dyadPeaks.length, 0);
  assert.equal(report.status, 'PASS');
});

test('detects true fundamental on missing-fundamental acoustic cello', () => {
  const wav = synthWav(
    [
      [65.41, 0.04],
      [130.81, 0.9],
      [196.22, 1.0],
      [261.63, 0.8],
      [327.03, 0.6],
    ],
    { durSec: 0.7 },
  );

  const report = inspectWavBuffer(wav, 'cello-c2.wav');
  assert.equal(report.f0Note, 'C2');
  assert.equal(report.f0Midi, 36);
  assert.equal(report.strudelTranspose, 0);
  assert.ok(report.f0Hz !== null && Math.abs(report.f0Hz - 65.41) < 1.5);
  assert.equal(report.status, 'PASS');
});

test('warns on non-harmonic dyads, secondary attacks, and fails on silent audio', () => {
  const dyad = synthWav([
    [220.0, 1.0],
    [440.0, 0.4],
    [293.66, 0.9],
    [587.33, 0.35],
  ]);
  const dyadReport = inspectWavBuffer(dyad, 'dyad.wav');
  assert.equal(dyadReport.status, 'WARN');
  assert.ok(dyadReport.dyadPeaks.length > 0);
  assert.match(dyadReport.warnings.join('\n'), /Non-harmonic \/ dyad/);

  const sr = 44100;
  const twoHits = new Float32Array(sr);
  for (let i = 0; i < sr; i++) {
    const t = i / sr;
    const h1 =
      t < 0.4 ? Math.exp(-12 * t) * Math.sin(2 * Math.PI * 220 * t) : 0;
    const h2 =
      t >= 0.45
        ? Math.exp(-12 * (t - 0.45)) * Math.sin(2 * Math.PI * 220 * (t - 0.45))
        : 0;
    twoHits[i] = (h1 + h2) * 0.75;
  }
  const hitReport = inspectWavBuffer(
    new Uint8Array(encodeWavBuffer(twoHits, sr)),
    'double-hit.wav',
  );
  assert.equal(hitReport.status, 'WARN');
  assert.ok(hitReport.secondaryAttacksSec.length >= 1);
  assert.match(hitReport.warnings.join('\n'), /Multiple attacks/);

  const silent = new Uint8Array(encodeWavBuffer(new Float32Array(4410), sr));
  const silentReport = inspectWavBuffer(silent, 'silent.wav');
  assert.equal(silentReport.status, 'FAIL');
});

test('prepWavFile trims silence, tunes D3 to C2, peak-normalizes, and verifies', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wav-prep-test-'));
  const rawPath = path.join(tmpDir, 'raw-d3.wav');
  const outPath = path.join(tmpDir, 'tuned-c2.wav');

  try {
    const raw = synthWav(
      [
        [146.83, 0.3],
        [293.66, 0.8],
        [440.49, 1.0],
      ],
      { durSec: 0.45, leadSilenceSec: 0.15, trailSilenceSec: 0.25, gain: 0.25 },
    );
    await fs.writeFile(rawPath, raw);

    const result = await prepWavFile(rawPath, {
      outPath,
      trim: true,
      tune: 'C2',
      peakDb: -2.0,
    });

    assert.equal(result.source.f0Note, 'D3');
    assert.equal(result.tuning?.targetNote, 'C2');
    assert.equal(result.output.f0Note, 'C2');
    assert.equal(result.output.strudelTranspose, 0);
    assert.ok(Math.abs(result.output.peakDb - -2.0) <= 0.3);
    assert.equal(result.output.status, 'PASS');

    const text = formatWavReport(result.output);
    assert.match(text, /Pitch:.*C2 \(MIDI 36/);
    assert.match(text, /Status:\s+PASS/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
