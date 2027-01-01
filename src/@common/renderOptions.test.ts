import assert from 'node:assert/strict';
import test from 'node:test';
import { parseStemList } from './renderOptions.ts';

test('parseStemList splits commas, trims whitespace, and deduplicates case-insensitively', () => {
  assert.deepEqual(
    parseStemList(['axel-jup-lead, hihat-open-808', 'AXEL-JUP-LEAD, orbit:3']),
    ['axel-jup-lead', 'hihat-open-808', 'orbit:3'],
  );
});
