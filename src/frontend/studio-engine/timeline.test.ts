import assert from 'node:assert/strict';
import type { StrudelHap } from '@strudel/web';
import { describe, it } from 'vitest';
import {
  computeTimelineWindow,
  findTimelineEventAtPoint,
  formatTimelineSeconds,
  pickTimelineEventLocation,
} from '../components/timeline/timelineHelpers.ts';
import {
  computeVisibleTimelineRange,
  formatVisibleBarRange,
  stepTimelineViewStart,
} from '../components/timeline/timelineRenderer.ts';
import {
  detectLoopLength,
  extractTimelineEvents,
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

  it('sorts tagged lanes in canonical DAW order while preserving intra-group order and custom colors', () => {
    const events = extractTimelineEvents([
      makeHap(0, 0.5, { s: 'vox', label: 'vocals', activeLabel: 'lead-vox' }),
      makeHap(0, 0.5, {
        s: 'sawtooth',
        note: 'g4',
        label: 'lead',
        activeLabel: 'arp',
        color: '#112233',
      }),
      makeHap(0, 0.5, { s: 'bell' }),
      makeHap(0, 0.5, {
        s: 'sawtooth',
        note: 'c2',
        label: 'bass',
        activeLabel: 'sub-bass',
      }),
      makeHap(0, 0.5, { s: 'sd', label: 'drums' }),
      makeHap(0.25, 0.5, { s: 'bd', label: 'drums' }),
    ]);

    const lanes = groupTimelineLanes(events);
    assert.deepEqual(
      lanes.map((l) => [l.name, l.group]),
      [
        ['sd', 'drums'],
        ['bd', 'drums'],
        ['sub-bass', 'bass'],
        ['arp', 'lead'],
        ['lead-vox', 'vocals'],
        ['bell', undefined],
      ],
    );
    // Lanes within the same group keep distinct colors; explicit .color() overrides palette
    assert.notEqual(lanes[0].color, lanes[1].color);
    assert.equal(lanes[3].color, '#112233');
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
    const arrangeWithSparsePhaseShiftedAccent = (
      begin: number,
      end: number,
    ) => {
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
          haps.push(
            makeHap(c, c + 0.5, { s: 'marimba', note: `m${barInSong}` }),
          );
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

describe('timeline cell hit-testing and source location lookup', () => {
  it('extracts hap.context.locations and prefers the token matching event.label', () => {
    const code = 's("bluebass_one").note("c3 e3 g3")';
    const sampleStart = code.indexOf('bluebass_one');
    const noteStart = code.indexOf('e3');
    const hap: StrudelHap = {
      ...makeHap(0.33, 0.66, { s: 'bluebass_one', note: 'e3' }),
      context: {
        locations: [
          { start: sampleStart, end: sampleStart + 'bluebass_one'.length },
          { start: noteStart, end: noteStart + 2 },
        ],
      },
    };

    const [event] = extractTimelineEvents([hap]);
    const loc = pickTimelineEventLocation(event, code);
    assert.deepEqual(loc, { start: noteStart, end: noteStart + 2 });
    assert.equal(code.slice(loc.start, loc.end), 'e3');
  });

  it('rejects bogus 0-based offsets from single-quoted strings and resolves the real occurrence instead of line 1', () => {
    const code = [
      '// Track title: snare-808 in comment',
      'setcpm(120 / 4)',
      'stack(',
      "  s('kick-club*4'),",
      "  s('~ snare-808 ~ snare-808'),",
      ')',
    ].join('\n');

    // Strudel's miniAllStrings parses single-quoted strings with offset 0,
    // emitting 1-based offsets into the synthetic `"~ snare-808 ~ snare-808"` string.
    const firstSnareHap: StrudelHap = {
      ...makeHap(0.25, 0.5, { s: 'snare-808' }),
      context: { locations: [{ start: 3, end: 12 }] },
    };
    const secondSnareHap: StrudelHap = {
      ...makeHap(0.75, 1.0, { s: 'snare-808' }),
      context: { locations: [{ start: 15, end: 24 }] },
    };

    const [firstEv, secondEv] = extractTimelineEvents([
      firstSnareHap,
      secondSnareHap,
    ]);
    const firstLoc = pickTimelineEventLocation(firstEv, code);
    const secondLoc = pickTimelineEventLocation(secondEv, code);

    const literalStart = code.indexOf("'~ snare-808 ~ snare-808'") + 1;
    assert.deepEqual(firstLoc, {
      start: literalStart + 2,
      end: literalStart + 11,
    });
    assert.deepEqual(secondLoc, {
      start: literalStart + 14,
      end: literalStart + 23,
    });
    assert.equal(code.slice(firstLoc.start, firstLoc.end), 'snare-808');
    assert.equal(code.slice(secondLoc.start, secondLoc.end), 'snare-808');
  });

  it('ignores bogus 0-based locations when a valid double-quoted location is also present', () => {
    const code = [
      '// Drums',
      'setcpm(120 / 4)',
      's(\'snare-808\').struct("~ x ~ x")',
    ].join('\n');

    const xStart = code.indexOf('x');
    const hap: StrudelHap = {
      ...makeHap(0.25, 0.5, { s: 'snare-808' }),
      context: {
        locations: [
          { start: 1, end: 10 }, // bogus 0-based offset from 'snare-808'
          { start: xStart, end: xStart + 1 },
        ],
      },
    };

    const [event] = extractTimelineEvents([hap]);
    const loc = pickTimelineEventLocation(event, code);
    assert.deepEqual(loc, { start: xStart, end: xStart + 1 });
    assert.equal(code.slice(loc.start, loc.end), 'x');
  });

  it('finds the clicked event block and ignores the pinned ruler and empty space', () => {
    const events = [
      { start: 0, end: 0.25, lane: 'bd', label: 'bd' },
      { start: 0.5, end: 0.75, lane: 'bass', label: 'e3' },
    ];
    const lanes = groupTimelineLanes(events);

    // Hit bass event at cycle 0.6 in lane 1 (y = ruler 22 + lane0 50 + 25 = 97)
    const hit = findTimelineEventAtPoint({
      events,
      lanes,
      viewStart: 0,
      viewEnd: 1,
      relX: 600,
      relY: 97,
      scrollTop: 0,
      rulerHeight: 22,
      plotW: 1000,
      plotH: 100,
    });
    assert.equal(hit?.label, 'e3');

    // Empty space in lane 0 at cycle 0.6 -> null
    const miss = findTimelineEventAtPoint({
      events,
      lanes,
      viewStart: 0,
      viewEnd: 1,
      relX: 600,
      relY: 40,
      scrollTop: 0,
      rulerHeight: 22,
      plotW: 1000,
      plotH: 100,
    });
    assert.equal(miss, null);

    // Clicking on the pinned ruler when scrolled down -> null
    const rulerClick = findTimelineEventAtPoint({
      events,
      lanes,
      viewStart: 0,
      viewEnd: 1,
      relX: 600,
      relY: 90,
      scrollTop: 80,
      rulerHeight: 22,
      plotW: 1000,
      plotH: 100,
    });
    assert.equal(rulerClick, null);
  });
});

describe('visible timeline range and chunk navigation', () => {
  it('auto-follows by chunk and keeps a full trailing window on a 56-bar song in 16-bar mode', () => {
    assert.deepEqual(computeVisibleTimelineRange(0, 56, 16, null), {
      viewStart: 0,
      viewEnd: 16,
      viewSpan: 16,
      playheadRatio: 0,
      playheadDirection: null,
    });

    assert.deepEqual(computeVisibleTimelineRange(20, 56, 16, null), {
      viewStart: 16,
      viewEnd: 32,
      viewSpan: 16,
      playheadRatio: 0.25,
      playheadDirection: null,
    });

    // Bar 51 (cycle 50) clamps viewStart to 40 so the last chunk still spans 16 bars (41-56)
    assert.deepEqual(computeVisibleTimelineRange(50, 56, 16, null), {
      viewStart: 40,
      viewEnd: 56,
      viewSpan: 16,
      playheadRatio: 0.625,
      playheadDirection: null,
    });
  });

  it('keeps manual viewport pinned and reports off-screen playhead direction when detached', () => {
    // Viewing bars 1-16 while playhead is at bar 21 (cycle 20)
    assert.deepEqual(computeVisibleTimelineRange(20, 56, 16, 0), {
      viewStart: 0,
      viewEnd: 16,
      viewSpan: 16,
      playheadRatio: null,
      playheadDirection: 'right',
    });

    // Viewing bars 33-48 while playhead is at bar 5 (cycle 4)
    assert.deepEqual(computeVisibleTimelineRange(4, 56, 16, 32), {
      viewStart: 32,
      viewEnd: 48,
      viewSpan: 16,
      playheadRatio: null,
      playheadDirection: 'left',
    });
  });

  it('steps cleanly across 16-bar chunks forward and backward on a 56-bar song', () => {
    assert.equal(stepTimelineViewStart(0, 1, 56, 16), 16);
    assert.equal(stepTimelineViewStart(16, 1, 56, 16), 32);
    assert.equal(stepTimelineViewStart(32, 1, 56, 16), 40);
    assert.equal(stepTimelineViewStart(40, 1, 56, 16), 40);

    // Stepping backward reverses cleanly through 41-56 -> 33-48 -> 17-32 -> 1-16
    assert.equal(stepTimelineViewStart(40, -1, 56, 16), 32);
    assert.equal(stepTimelineViewStart(32, -1, 56, 16), 16);
    assert.equal(stepTimelineViewStart(16, -1, 56, 16), 0);
    assert.equal(stepTimelineViewStart(0, -1, 56, 16), 0);
  });

  it('formats 1-indexed visible bar ranges steadily during fractional panning', () => {
    assert.equal(formatVisibleBarRange(0, 16, 56), '1–16');
    assert.equal(formatVisibleBarRange(16, 32, 56), '17–32');
    assert.equal(formatVisibleBarRange(40, 56, 56), '41–56');
    assert.equal(formatVisibleBarRange(4.3, 20.3, 56), '5–20');
  });
});
