import assert from 'node:assert/strict';
import test from 'node:test';
import midiPkg from '@tonejs/midi';
import {
  computeStrudelCpm,
  formatMidiInspection,
  inspectMidiBuffer,
  midiNumberToStrudel,
  parseBarRanges,
  parseMeter,
  parseTrackSpecs,
} from './midi.ts';

const { Midi } = midiPkg as typeof import('@tonejs/midi');

interface TestNote {
  midi: number;
  ticks: number;
  durationTicks?: number;
  velocity?: number;
}

interface TestTrack {
  name: string;
  channel?: number;
  notes: TestNote[];
  pedal?: { ticks: number; value: number }[];
}

function buildTestMidi(opts: {
  ppq?: number;
  bpm?: number;
  timeSigs?: { ticks: number; timeSignature: [number, number] }[];
  keySig?: { key: string; scale: 'major' | 'minor' };
  tracks: TestTrack[];
}): Uint8Array {
  const midi = new Midi();
  const ppq = opts.ppq ?? 480;
  const scale = midi.header.ppq / ppq;
  midi.header.tempos.push({ ticks: 0, bpm: opts.bpm ?? 120 });
  for (const ts of opts.timeSigs ?? []) {
    midi.header.timeSignatures.push({
      ticks: Math.round(ts.ticks * scale),
      timeSignature: ts.timeSignature,
    });
  }
  if (opts.keySig) {
    midi.header.keySignatures.push({
      ticks: 0,
      key: opts.keySig.key,
      scale: opts.keySig.scale,
    });
  }
  for (const t of opts.tracks) {
    const track = midi.addTrack();
    track.name = t.name;
    track.channel = t.channel ?? 0;
    for (const n of t.notes) {
      track.addNote({
        midi: n.midi,
        ticks: Math.round(n.ticks * scale),
        durationTicks: Math.round((n.durationTicks ?? 240) * scale),
        velocity: n.velocity ?? 0.85,
      });
    }
    for (const cc of t.pedal ?? []) {
      track.addCC({
        number: 64,
        ticks: Math.round(cc.ticks * scale),
        value: cc.value,
      });
    }
  }
  return midi.toArray();
}

test('CLI argument parsers validate meters, track voice specs, and comma bar ranges', () => {
  assert.deepEqual(parseMeter('6/8'), { numerator: 6, denominator: 8 });
  assert.throws(() => parseMeter('4/5'));

  assert.deepEqual(parseTrackSpecs('0:melody,0:harmony,1:bass'), [
    { index: 0, voice: 'melody' },
    { index: 0, voice: 'harmony' },
    { index: 1, voice: 'bass' },
  ]);
  assert.throws(() => parseTrackSpecs('0:alto'));

  assert.deepEqual(parseBarRanges('1-4, 10, 21..22'), [
    { startBar: 1, endBar: 4 },
    { startBar: 10, endBar: 10 },
    { startBar: 21, endBar: 22 },
  ]);
  assert.throws(() => parseBarRanges('bad'));

  assert.equal(
    computeStrudelCpm(200, { numerator: 6, denominator: 8 }).expression,
    'setcpm(200 / 3)',
  );
  assert.equal(midiNumberToStrudel(70, true), 'bb4');
  assert.equal(midiNumberToStrudel(61, false), 'c#4');
});

test('emits duration-aware @n patterns with GCD reduction and melody/harmony/bass voices', () => {
  // 6/8 at ppq=480 -> bar = 1440 ticks, 1 eighth = 240 ticks.
  const bytes = buildTestMidi({
    bpm: 200,
    timeSigs: [{ ticks: 0, timeSignature: [6, 8] }],
    keySig: { key: 'F', scale: 'major' },
    tracks: [
      {
        name: 'Right Hand',
        notes: [
          // Bar 1: [f3,a3,d4]@2 [f3,a3,d4]@2 [f3,a3,d4] [a3,c4,e4]
          { midi: 53, ticks: 0, durationTicks: 400 },
          { midi: 57, ticks: 0, durationTicks: 400 },
          { midi: 62, ticks: 0, durationTicks: 400 },
          { midi: 53, ticks: 480, durationTicks: 400 },
          { midi: 57, ticks: 480, durationTicks: 400 },
          { midi: 62, ticks: 480, durationTicks: 400 },
          { midi: 53, ticks: 960, durationTicks: 235 },
          { midi: 57, ticks: 960, durationTicks: 235 },
          { midi: 62, ticks: 960, durationTicks: 235 },
          { midi: 57, ticks: 1200, durationTicks: 235 },
          { midi: 60, ticks: 1200, durationTicks: 235 },
          { midi: 64, ticks: 1200, durationTicks: 235 },
          // Bar 2: full-bar held chord (6 eighths -> simplified to single token)
          { midi: 58, ticks: 1440, durationTicks: 1380 },
          { midi: 62, ticks: 1440, durationTicks: 1380 },
          { midi: 65, ticks: 1440, durationTicks: 1380 },
        ],
      },
      {
        name: 'Left Hand',
        channel: 1,
        notes: [
          // Bar 2 only: two dotted quarters -> [d1,d2] [d1,d2]
          { midi: 26, ticks: 1440, durationTicks: 660 },
          { midi: 38, ticks: 1440, durationTicks: 660 },
          { midi: 26, ticks: 2160, durationTicks: 660 },
          { midi: 38, ticks: 2160, durationTicks: 660 },
        ],
      },
    ],
  });

  const result = inspectMidiBuffer(bytes, {
    trackSpecs: [
      { index: 0, voice: 'melody' },
      { index: 0, voice: 'harmony' },
      { index: 1, voice: 'bass' },
    ],
    barRanges: [{ startBar: 1, endBar: 2 }],
    flats: true,
  });

  assert.equal(result.strudelCpm.expression, 'setcpm(200 / 3)');
  assert.equal(result.trackBars[0].bars[0].pattern, 'd4@2 d4@2 d4 e4');
  assert.equal(result.trackBars[0].bars[1].pattern, 'f4');
  assert.equal(
    result.trackBars[1].bars[0].pattern,
    '[f3,a3]@2 [f3,a3]@2 [f3,a3] [a3,c4]',
  );
  assert.equal(result.trackBars[1].bars[1].pattern, '[bb3,d4]');
  // Bar 1 on Track 1 is preserved as `~` so bars stay aligned across tracks.
  assert.equal(result.trackBars[2].bars[0].pattern, '~');
  assert.equal(result.trackBars[2].bars[1].pattern, 'd1 d1');
});

test('extends note sustain using CC64 pedal by default and respects usePedal=false', () => {
  // 6/8 bar = 1440 ticks, 1 eighth = 240 ticks.
  // Short key-down (235 ticks = 1 eighth), pedal held from 0 until tick 720 (3 eighths),
  // rest at slot 3, then pickup notes at slots 4 and 5.
  const bytes = buildTestMidi({
    bpm: 200,
    timeSigs: [{ ticks: 0, timeSignature: [6, 8] }],
    tracks: [
      {
        name: 'Piano',
        notes: [
          { midi: 64, ticks: 0, durationTicks: 235 },
          { midi: 69, ticks: 960, durationTicks: 235 },
          { midi: 72, ticks: 1200, durationTicks: 235 },
        ],
        pedal: [
          { ticks: 0, value: 0 },
          { ticks: 0, value: 1 },
          { ticks: 720, value: 0 },
        ],
      },
    ],
  });

  const withPedal = inspectMidiBuffer(bytes, {
    trackSpecs: [{ index: 0, voice: 'all' }],
    barRanges: [{ startBar: 1, endBar: 1 }],
    usePedal: true,
  });
  assert.equal(withPedal.trackBars[0].bars[0].pattern, 'e4@3 ~ a4 c5');
  assert.equal(withPedal.trackBars[0].bars[0].events[0].durationSlots, 1);
  assert.equal(withPedal.trackBars[0].bars[0].events[0].sustainSlots, 3);

  const withoutPedal = inspectMidiBuffer(bytes, {
    trackSpecs: [{ index: 0, voice: 'all' }],
    barRanges: [{ startBar: 1, endBar: 1 }],
    usePedal: false,
  });
  assert.equal(withoutPedal.trackBars[0].bars[0].pattern, 'e4 ~@3 a4 c5');
});

test('clamps :harmony pedal sustain at subsequent solo melody onsets', () => {
  // Bar 1 (6/8, 1440 ticks): [f4,a4] at slot 0 with pedal held all bar, followed by solo d4 at slot 1.
  const bytes = buildTestMidi({
    bpm: 200,
    timeSigs: [{ ticks: 0, timeSignature: [6, 8] }],
    tracks: [
      {
        name: 'Right Hand',
        notes: [
          { midi: 65, ticks: 0, durationTicks: 235 },
          { midi: 69, ticks: 0, durationTicks: 235 },
          { midi: 62, ticks: 240, durationTicks: 700 },
        ],
        pedal: [
          { ticks: 0, value: 1 },
          { ticks: 1440, value: 0 },
        ],
      },
    ],
  });

  const info = inspectMidiBuffer(bytes, {
    trackSpecs: [{ index: 0, voice: 'harmony' }],
    barRanges: [{ startBar: 1, endBar: 1 }],
    usePedal: true,
  });
  assert.equal(info.trackBars[0].bars[0].pattern, 'f4 ~@5');
});

test('detects relative minor key and spells raised leading tone sharp alongside flats', () => {
  // MIDI tagged F major, but strongly D minor with both Bb (58) and A-C#-E (57,61,64).
  const bytes = buildTestMidi({
    bpm: 180,
    timeSigs: [{ ticks: 0, timeSignature: [4, 4] }],
    keySig: { key: 'F', scale: 'major' },
    tracks: [
      {
        name: 'Strings',
        notes: [
          // Bar 1: Dm -> Bb -> A7 -> Dm
          { midi: 50, ticks: 0, durationTicks: 480 },
          { midi: 53, ticks: 0, durationTicks: 480 },
          { midi: 57, ticks: 0, durationTicks: 480 },
          { midi: 46, ticks: 480, durationTicks: 480 },
          { midi: 50, ticks: 480, durationTicks: 480 },
          { midi: 53, ticks: 480, durationTicks: 480 },
          { midi: 45, ticks: 960, durationTicks: 480 },
          { midi: 49, ticks: 960, durationTicks: 480 },
          { midi: 52, ticks: 960, durationTicks: 480 },
          { midi: 38, ticks: 1440, durationTicks: 480 },
          { midi: 50, ticks: 1440, durationTicks: 480 },
          { midi: 57, ticks: 1440, durationTicks: 480 },
        ],
      },
    ],
  });

  const info = inspectMidiBuffer(bytes, {
    trackSpecs: [{ index: 0, voice: 'all' }],
    barRanges: [{ startBar: 1, endBar: 1 }],
  });

  assert.equal(info.detectedKey?.key, 'D');
  assert.equal(info.detectedKey?.scale, 'minor');
  assert.equal(
    info.trackBars[0].bars[0].pattern,
    '[d3,f3,a3] [bb2,d3,f3] [a2,c#3,e3] [d2,d3,a3]',
  );
});

test('handles mid-song meter changes and snaps slightly-early barline notes forward', () => {
  // Bar 1: 4/4 (0..1920), Bar 2: 2/4 (1920..2880), Bar 3: 4/4 (2880..4800).
  // Put a humanized note at tick 1916 (4 ticks before bar 2) -> should snap to bar 2 beat 1.
  const bytes = buildTestMidi({
    bpm: 120,
    timeSigs: [
      { ticks: 0, timeSignature: [4, 4] },
      { ticks: 1920, timeSignature: [2, 4] },
      { ticks: 2880, timeSignature: [4, 4] },
    ],
    tracks: [
      {
        name: 'Lead',
        notes: [
          { midi: 60, ticks: 0, durationTicks: 960 },
          { midi: 62, ticks: 960, durationTicks: 960 },
          { midi: 64, ticks: 1916, durationTicks: 960 },
          { midi: 67, ticks: 2880, durationTicks: 1920 },
        ],
      },
    ],
  });

  const info = inspectMidiBuffer(bytes, {
    trackSpecs: [{ index: 0, voice: 'all' }],
    barRanges: [{ startBar: 1, endBar: 3 }],
  });

  assert.equal(info.totalBars, 3);
  assert.equal(info.trackBars[0].bars[0].pattern, 'c4 d4');
  assert.deepEqual(info.trackBars[0].bars[1].meter, {
    numerator: 2,
    denominator: 4,
  });
  assert.equal(info.trackBars[0].bars[1].pattern, 'e4');
  assert.equal(info.trackBars[0].bars[2].pattern, 'g4');
});

test('detects transposed repeated phrases in overview and formats paste-ready Strudel output', () => {
  // 8 bars in 4/4: bars 5-8 repeat bars 1-4 transposed +12st.
  const barTicks = 1920;
  const motif = [
    [62, 64, 65, 67],
    [69, 67, 65, 64],
    [62, 65, 69, 65],
    [64, 62, 61, 62],
  ];
  const notes: TestNote[] = [];
  for (let b = 0; b < 4; b++) {
    for (let s = 0; s < 4; s++) {
      notes.push({
        midi: motif[b][s],
        ticks: b * barTicks + s * 480,
        durationTicks: 460,
      });
      notes.push({
        midi: motif[b][s] + 12,
        ticks: (b + 4) * barTicks + s * 480,
        durationTicks: 460,
      });
    }
  }

  const bytes = buildTestMidi({
    bpm: 128,
    timeSigs: [{ ticks: 0, timeSignature: [4, 4] }],
    tracks: [{ name: 'Synth Lead', notes }],
  });

  const overview = inspectMidiBuffer(bytes, { fileName: 'demo.mid' });
  assert.equal(overview.repeats.length, 1);
  assert.deepEqual(overview.repeats[0], {
    trackIndex: 0,
    startBar: 5,
    endBar: 8,
    matchesStartBar: 1,
    matchesEndBar: 4,
    transpose: 12,
    length: 4,
  });
  const overviewText = formatMidiInspection(overview);
  assert.match(overviewText, /setcpm\(128 \/ 4\)/);
  assert.match(overviewText, /bars 5-8 == bars 1-4 \(\+12st, 4 bars\)/);

  const strudel = inspectMidiBuffer(bytes, {
    fileName: 'demo.mid',
    trackSpecs: [{ index: 0, voice: 'melody' }],
    barRanges: [{ startBar: 1, endBar: 2 }],
    transpose: 3,
  });
  const js = formatMidiInspection(strudel, true);
  assert.match(js, /^\/\/ demo\.mid \| bars 1-2 \(4\/4\)\nsetcpm\(128 \/ 4\);/);
  assert.match(js, /const synthLeadMelody = note\(cat\(/);
  assert.match(js, /"f4 g4 ab4 bb4", \/\/ bar 1/);
});
