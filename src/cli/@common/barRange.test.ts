import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBarRange, parseBarRanges } from './barRange.ts';

test('parseBarRange parses single bar, hyphen range, and dot-dot range', () => {
  assert.deepEqual(parseBarRange('10'), { startBar: 10, endBar: 10 });
  assert.deepEqual(parseBarRange('9-12'), { startBar: 9, endBar: 12 });
  assert.deepEqual(parseBarRange(' 5 .. 8 '), { startBar: 5, endBar: 8 });
});

test('parseBarRange rejects zero, descending, or malformed ranges', () => {
  for (const bad of ['', '0', '0-4', '12-9', '-2', '1.5', 'bar10']) {
    assert.throws(() => parseBarRange(bad), /Invalid --bars/);
  }
});

test('parseBarRanges parses comma-separated bar ranges and rejects malformed items', () => {
  assert.deepEqual(parseBarRanges('1-4, 10, 17..20'), [
    { startBar: 1, endBar: 4 },
    { startBar: 10, endBar: 10 },
    { startBar: 17, endBar: 20 },
  ]);
  for (const bad of ['', ' , ', '1-4,0', '1-4,12-9']) {
    assert.throws(() => parseBarRanges(bad), /Invalid --bars/);
  }
});
