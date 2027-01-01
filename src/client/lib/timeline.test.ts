import assert from 'node:assert/strict';
import type { StrudelHap } from '@strudel/web';
import { describe, it } from 'vitest';
import {
  computeTimelineWindow,
  detectLoopLength,
  extractTimelineEvents,
  formatTimelineSeconds,
  groupTimelineLanes,
} from './timeline.ts';

function makeHap(
  begin: number,
  end: number,
  value: Record<string, unknown>,
  onset = true,
): StrudelHap {
  return {
    hasOnset: () => onset,
    whole: {
      begin: { valueOf: () => begin },
      end: { valueOf: () => end },
    },
    duration: { valueOf: () => end - begin },
    value,
  };
}

describe('extractTimelineEvents', () => {
  it('filters out haps without onset and normalizes lane + label', () => {
    const haps = [
      makeHap(0, 0.5, { s: 'bd' }, true),
      makeHap(0.25, 0.5, { s: 'bd' }, false),
      makeHap(0.5, 1.0, { note: 'c3', s: 'sawtooth' }, true),
      makeHap(1.0, 1.25, { note: 'e4' }, true),
    ];

    const events = extractTimelineEvents(haps);
    assert.equal(events.length, 3);
    assert.deepEqual(events[0], {
      start: 0,
      end: 0.5,
      lane: 'bd',
      label: 'bd',
      color: undefined,
    });
    assert.deepEqual(events[1], {
      start: 0.5,
      end: 1.0,
      lane: 'sawtooth',
      label: 'c3',
      color: undefined,
    });
    assert.deepEqual(events[2], {
      start: 1.0,
      end: 1.25,
      lane: 'synth',
      label: 'e4',
      color: undefined,
    });
  });
});

describe('groupTimelineLanes', () => {
  it('preserves first-seen order and assigns distinct colors', () => {
    const lanes = groupTimelineLanes([
      { start: 0, end: 0.5, lane: 'bd', label: 'bd' },
      { start: 0.5, end: 1, lane: 'sd', label: 'sd' },
      { start: 1, end: 1.5, lane: 'bd', label: 'bd' },
    ]);
    assert.equal(lanes.length, 2);
    assert.equal(lanes[0].name, 'bd');
    assert.equal(lanes[1].name, 'sd');
    assert.notEqual(lanes[0].color, lanes[1].color);
  });
});

describe('computeTimelineWindow', () => {
  it('wraps playback position within the loop window', () => {
    assert.deepEqual(computeTimelineWindow(0, 8), {
      start: 0,
      end: 8,
      loopPos: 0,
      playheadRatio: 0,
    });
    assert.deepEqual(computeTimelineWindow(2, 8), {
      start: 0,
      end: 8,
      loopPos: 2,
      playheadRatio: 0.25,
    });
    assert.deepEqual(computeTimelineWindow(10, 8), {
      start: 0,
      end: 8,
      loopPos: 2,
      playheadRatio: 0.25,
    });
  });
});

describe('detectLoopLength', () => {
  it('detects 1-cycle, 4-cycle, and 8-cycle repeating patterns', () => {
    const oneCycle = (begin: number, end: number) => {
      const haps: StrudelHap[] = [];
      for (let c = Math.floor(begin); c < Math.ceil(end); c++) {
        haps.push(makeHap(c, c + 0.5, { s: 'bd' }));
      }
      return haps;
    };
    assert.equal(detectLoopLength(oneCycle), 1);

    const eightCycle = (begin: number, end: number) => {
      const haps: StrudelHap[] = [];
      for (let c = Math.floor(begin); c < Math.ceil(end); c++) {
        // Bar 8 (index 7 mod 8) has a variation like axel-f's bass
        const note = c % 8 === 7 ? 'a1' : 'd2';
        haps.push(makeHap(c, c + 0.5, { s: 'sawtooth', note }));
      }
      return haps;
    };
    assert.equal(detectLoopLength(eightCycle), 8);

    const sixteenCycle = (begin: number, end: number) => {
      const haps: StrudelHap[] = [];
      for (let c = Math.floor(begin); c < Math.ceil(end); c++) {
        // Multi-section song (e.g. 16-bar arrangement) should not cap at 8 bars
        const note = c % 16 === 15 ? 'g2' : 'c2';
        haps.push(makeHap(c, c + 0.5, { s: 'sawtooth', note }));
      }
      return haps;
    };
    assert.equal(detectLoopLength(sixteenCycle), 16);

    const sixtyEightCycle = (begin: number, end: number) => {
      const haps: StrudelHap[] = [];
      for (let c = Math.floor(begin); c < Math.ceil(end); c++) {
        // Non-power-of-two full-song arrangement (e.g. 68 bars)
        const note = c % 68 === 67 ? 'f2' : 'g2';
        haps.push(makeHap(c, c + 0.5, { s: 'bluebass_one', note }));
      }
      return haps;
    };
    assert.equal(detectLoopLength(sixtyEightCycle), 68);

    // Arrangement of 68 bars containing an 8-bar inner bass pattern (LCM = 136 > 128)
    const arrangeWithPhaseShift = (begin: number, end: number) => {
      const haps: StrudelHap[] = [];
      for (let c = Math.floor(begin); c < Math.ceil(end); c++) {
        const barInSong = c % 68;
        // Intro (0..7): lead only; Verse+ (8..67): lead + bass (whose note depends on c % 8)
        haps.push(makeHap(c, c + 0.5, { s: 'blue-lead', note: `n${c % 8}` }));
        if (barInSong >= 8) {
          haps.push(
            makeHap(c, c + 0.5, { s: 'bluebass_one', note: `b${c % 8}` }),
          );
        }
      }
      return haps;
    };
    assert.equal(detectLoopLength(arrangeWithPhaseShift), 68);

    // 80-bar arrangement where a sparse accent lane (e.g. crash/chime) phase-shifts
    // across >10% of verification bars while all core section lanes repeat every 80 bars
    const arrangeWithSparsePhaseShiftedAccent = (begin: number, end: number) => {
      const haps: StrudelHap[] = [];
      for (let c = Math.floor(begin); c < Math.ceil(end); c++) {
        const barInSong = c % 80;
        haps.push(makeHap(c, c + 0.5, { s: 'kick-club' }));
        haps.push(makeHap(c, c + 0.5, { s: 'bass', note: `b${c % 4}` }));
        if (barInSong < 16) {
          haps.push(makeHap(c, c + 0.5, { s: 'lead', note: `l${barInSong}` }));
        } else if (barInSong < 40) {
          haps.push(makeHap(c, c + 0.5, { s: 'stabs', note: `s${barInSong}` }));
        } else if (barInSong < 64) {
          haps.push(makeHap(c, c + 0.5, { s: 'marimba', note: `m${barInSong}` }));
          haps.push(makeHap(c, c + 0.5, { s: 'flute', note: `f${barInSong}` }));
        } else {
          haps.push(makeHap(c, c + 0.5, { s: 'lead', note: `l${barInSong}` }));
          haps.push(makeHap(c, c + 0.5, { s: 'arp', note: `a${barInSong}` }));
        }
        // Sparse accent whose phase (mod 6) does not divide 80 -> mismatches on ~1/3 of bars
        if (c % 6 === 0) {
          haps.push(makeHap(c, c + 0.5, { s: 'crash-classic' }));
        }
      }
      return haps;
    };
    assert.equal(detectLoopLength(arrangeWithSparsePhaseShiftedAccent), 80);
  });

  it('falls back when pattern never repeats', () => {
    const nonRepeating = (begin: number, end: number) => {
      const haps: StrudelHap[] = [];
      for (let c = Math.floor(begin); c < Math.ceil(end); c++) {
        haps.push(makeHap(c, c + 0.5, { s: `lane${c}`, note: `n${c}` }));
      }
      return haps;
    };
    assert.equal(detectLoopLength(nonRepeating, 8), 8);
  });
});

describe('formatTimelineSeconds', () => {
  it('formats cycles and cps into MM:SS.d', () => {
    assert.equal(formatTimelineSeconds(0, 0.5), '00:00.0');
    assert.equal(formatTimelineSeconds(4, 0.5), '00:08.0');
    assert.equal(formatTimelineSeconds(32.5, 0.5), '01:05.0');
  });
});
