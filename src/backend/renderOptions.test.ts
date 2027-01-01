import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBarRange, parseStemList } from './renderOptions.ts';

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

test('parseStemList splits commas, trims whitespace, and deduplicates case-insensitively', () => {
  assert.deepEqual(
    parseStemList(['axel-jup-lead, hihat-open-808', 'AXEL-JUP-LEAD, orbit:3']),
    ['axel-jup-lead', 'hihat-open-808', 'orbit:3'],
  );
});
