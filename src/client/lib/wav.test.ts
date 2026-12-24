import assert from 'node:assert/strict';
import { test } from 'vitest';
import { encodeWavBuffer, sanitizeSampleName } from './wav.ts';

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

test('sanitizeSampleName normalizes spaces, extensions, and special characters', () => {
  assert.equal(sanitizeSampleName('My Clap.wav'), 'my-clap');
  assert.equal(sanitizeSampleName('  Desk Tap #1! '), 'desk-tap-1');
  assert.equal(sanitizeSampleName('vox_01'), 'vox_01');
  assert.equal(sanitizeSampleName('   ...  '), '');
});
