import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  computeRenderTiming,
  hapOrbit,
  isHapAudibleForFilter,
  RENDER_LEAD_IN_SEC,
} from './render.ts';

test('hapOrbit extracts numeric or string orbit and defaults to 1', () => {
  assert.equal(hapOrbit({}), 1);
  assert.equal(hapOrbit({ orbit: 4 }), 4);
  assert.equal(hapOrbit({ orbit: '3' }), 3);
  assert.equal(hapOrbit({ orbit: Number.NaN }), 1);
});

test('isHapAudibleForFilter enforces lane and orbit solo/mute precedence', () => {
  assert.equal(isHapAudibleForFilter('kick-club', 1), true);
  assert.equal(
    isHapAudibleForFilter('axel-jup-lead', 3, ['axel-jup-lead']),
    true,
  );
  assert.equal(isHapAudibleForFilter('kick-club', 1, ['axel-jup-lead']), false);
  assert.equal(
    isHapAudibleForFilter('axel-jup-lead', 3, ['orbit:3'], ['axel-jup-lead']),
    false,
  );
  assert.equal(
    isHapAudibleForFilter('hihat-open-808', 5, undefined, ['orbit:5']),
    false,
  );
});

test('computeRenderTiming calculates 1-indexed bar cycles and default 1-bar pre-roll', () => {
  // 138 BPM in 4/4 => 138 / 4 / 60 = 0.575 cps (1.73913... s/bar)
  const cps = 138 / 4 / 60;
  const timing = computeRenderTiming({
    bars: { startBar: 9, endBar: 12 },
    cps,
  });

  assert.equal(timing.startCycle, 8);
  assert.equal(timing.endCycle, 12);
  assert.equal(timing.prerollCycles, 1);
  assert.equal(timing.queryStartCycle, 7);
  assert.ok(Math.abs(timing.outputDurationSec - 4 / cps) < 1e-9);
  assert.ok(
    Math.abs(timing.trimStartSec - (RENDER_LEAD_IN_SEC + 1 / cps)) < 1e-9,
  );
  assert.ok(
    Math.abs(timing.totalRenderDurationSec - (RENDER_LEAD_IN_SEC + 5 / cps)) <
      1e-9,
  );
});

test('computeRenderTiming omits pre-roll at bar 1 or when prerollBars is 0', () => {
  const bar1 = computeRenderTiming({
    bars: { startBar: 1, endBar: 4 },
    cps: 0.5,
  });
  assert.equal(bar1.prerollCycles, 0);
  assert.equal(bar1.queryStartCycle, 0);
  assert.equal(bar1.trimStartSec, RENDER_LEAD_IN_SEC);
  assert.equal(bar1.outputDurationSec, 8);

  const noPreroll = computeRenderTiming({
    bars: { startBar: 10, endBar: 10 },
    prerollBars: 0,
    cps: 0.5,
  });
  assert.equal(noPreroll.startCycle, 9);
  assert.equal(noPreroll.prerollCycles, 0);
  assert.equal(noPreroll.outputDurationSec, 2);
});

test('computeRenderTiming rejects bar ranges exceeding max duration', () => {
  assert.throws(
    () =>
      computeRenderTiming({
        bars: { startBar: 1, endBar: 100 },
        cps: 0.5,
      }),
    /exceeds maximum render duration/,
  );
});
