import fs from 'node:fs/promises';
import path from 'node:path';
import midiPkg from '@tonejs/midi';
import type { Command } from 'commander';
import type { BarRange } from '../../@common/protocol.ts';
import { parseBarRange } from '../@common/barRange.ts';

// @tonejs/midi ships CJS (`build/Midi.js`), so default-import preserves Node ESM compatibility.
const { Midi } = midiPkg as typeof import('@tonejs/midi');

const SHARP_NAMES = [
  'c',
  'c#',
  'd',
  'd#',
  'e',
  'f',
  'f#',
  'g',
  'g#',
  'a',
  'a#',
  'b',
] as const;

const FLAT_NAMES = [
  'c',
  'db',
  'd',
  'eb',
  'e',
  'f',
  'gb',
  'g',
  'ab',
  'a',
  'bb',
  'b',
] as const;

// Krumhansl-Kessler tonal pitch-class profiles (C = index 0).
const MAJOR_PROFILE = [
  6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
] as const;
const MINOR_PROFILE = [
  6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
] as const;

// Keys whose diatonic spelling uses flats (pitch-class indices).
const FLAT_MAJOR_PCS = new Set([5, 10, 3, 8, 1, 6]); // F, Bb, Eb, Ab, Db, Gb
const FLAT_MINOR_PCS = new Set([2, 7, 0, 5, 10, 3]); // Dm, Gm, Cm, Fm, Bbm, Ebm

export type VoiceMode = 'all' | 'melody' | 'bass' | 'harmony';

export interface Meter {
  numerator: number;
  denominator: number;
}

export interface TrackSpec {
  index: number;
  voice: VoiceMode;
}

export interface DetectedKey {
  key: string;
  scale: 'major' | 'minor';
  tonicPc: number;
}

export interface StrudelCpmInfo {
  expression: string;
  cpm: number;
  secondsPerBar: number;
}

export interface MidiTrackSummary {
  index: number;
  name: string;
  channel: number;
  instrument: string;
  program: number;
  percussion: boolean;
  noteCount: number;
  polyphonic: boolean;
  pitchRange: { min: string; max: string } | null;
  velocityRange: { min: number; max: number } | null;
  hasSustainPedal: boolean;
  sustainPedalEvents: number;
  startBar: number;
  endBar: number;
}

export interface MidiBarNoteEvent {
  slot: number;
  durationSlots: number;
  sustainSlots: number;
  midi: number;
  name: string;
  velocity: number;
}

export interface MidiBarEntry {
  bar: number;
  meter: Meter;
  subdiv: number;
  pattern: string;
  warnings: string[];
  events: MidiBarNoteEvent[];
}

export interface MidiTrackBars {
  trackIndex: number;
  trackName: string;
  channel: number;
  voice: VoiceMode;
  dominantSubdiv: number;
  bars: MidiBarEntry[];
}

export interface RepeatedPhrase {
  trackIndex: number;
  startBar: number;
  endBar: number;
  matchesStartBar: number;
  matchesEndBar: number;
  transpose: number;
  length: number;
}

export interface MidiInspection {
  name: string;
  ppq: number;
  durationSec: number;
  tempos: { tick: number; bar: number; bpm: number }[];
  timeSignatures: {
    tick: number;
    bar: number;
    numerator: number;
    denominator: number;
  }[];
  keySignatures: { tick: number; bar: number; key: string; scale: string }[];
  detectedKey: DetectedKey | null;
  meter: Meter;
  strudelCpm: StrudelCpmInfo;
  totalBars: number;
  transpose: number;
  usePedal: boolean;
  tracks: MidiTrackSummary[];
  repeats: RepeatedPhrase[];
  trackBars: MidiTrackBars[];
}

export interface MidiInspectOptions {
  fileName?: string;
  trackSpecs?: TrackSpec[];
  barRanges?: BarRange[];
  renderBars?: boolean;
  meter?: Meter;
  subdiv?: number;
  transpose?: number;
  flats?: boolean;
  usePedal?: boolean;
}

interface BarSpan {
  bar: number;
  startTick: number;
  endTick: number;
  ticks: number;
  meter: Meter;
}

interface ControlPoint {
  ticks: number;
  down: boolean;
}

interface PlacedNote {
  bar: number;
  slot: number;
  relTick: number;
  ticks: number;
  durationTicks: number;
  sustainEndTick: number;
  midi: number;
  velocity: number;
  snapErrFrac: number;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function quarterBeatsPerBar(meter: Meter): number {
  return meter.numerator * (4 / meter.denominator);
}

function formatNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

export function computeStrudelCpm(bpm: number, meter: Meter): StrudelCpmInfo {
  const qBeats = quarterBeatsPerBar(meter);
  const cpmRaw = bpm / qBeats;
  const cpm = Math.round(cpmRaw * 100) / 100;
  const secondsPerBar = Math.round((60 / cpmRaw) * 100) / 100;
  const expression =
    qBeats === 1
      ? `setcpm(${formatNum(bpm)})`
      : `setcpm(${formatNum(bpm)} / ${formatNum(qBeats)})`;
  return { expression, cpm, secondsPerBar };
}

export function midiNumberToStrudel(
  midi: number,
  pitchNamesOrUseFlats: readonly string[] | boolean = true,
): string {
  const names =
    typeof pitchNamesOrUseFlats === 'boolean'
      ? pitchNamesOrUseFlats
        ? FLAT_NAMES
        : SHARP_NAMES
      : pitchNamesOrUseFlats;
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${names[pc]}${octave}`;
}

export function parseMeter(raw: string): Meter {
  const match = raw.trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) {
    throw new Error(
      `Invalid --meter "${raw}" (expected format like "4/4" or "6/8").`,
    );
  }
  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  if (
    numerator < 1 ||
    numerator > 32 ||
    ![1, 2, 4, 8, 16].includes(denominator)
  ) {
    throw new Error(`Unsupported --meter "${raw}".`);
  }
  return { numerator, denominator };
}

export function parseBarRanges(raw: string): BarRange[] {
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error(
      `Invalid --bars "${raw}". Expected a bar number or range like "7-22" or "1-10,38-45".`,
    );
  }
  return parts.map((part) => parseBarRange(part));
}

export function parseTrackSpecs(
  raw: string,
  defaultVoice: VoiceMode = 'all',
): TrackSpec[] {
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error(`Invalid --track "${raw}".`);
  }
  return parts.map((part) => {
    const [idxRaw, voiceRaw] = part.split(':').map((s) => s.trim());
    const index = Number(idxRaw);
    if (!Number.isInteger(index) || index < 0) {
      throw new Error(
        `Invalid --track "${raw}". Expected 0-based index like "0", "0,1", or "0:melody,1:bass".`,
      );
    }
    let voice: VoiceMode = defaultVoice;
    if (voiceRaw !== undefined && voiceRaw.length > 0) {
      const lowered = voiceRaw.toLowerCase();
      if (
        lowered === 'all' ||
        lowered === 'melody' ||
        lowered === 'bass' ||
        lowered === 'harmony'
      ) {
        voice = lowered;
      } else {
        throw new Error(
          `Invalid voice filter ":${voiceRaw}" in --track "${raw}". Use :melody, :bass, :harmony, or :all.`,
        );
      }
    }
    return { index, voice };
  });
}

function keyNameToPc(key: string): number {
  const lower = key.trim().toLowerCase();
  const s = SHARP_NAMES.indexOf(lower as (typeof SHARP_NAMES)[number]);
  if (s >= 0) return s;
  const f = FLAT_NAMES.indexOf(lower as (typeof FLAT_NAMES)[number]);
  return f;
}

function pearsonCorrelation(
  weights: readonly number[],
  profile: readonly number[],
  shift: number,
): number {
  let sumW = 0;
  let sumP = 0;
  for (let i = 0; i < 12; i++) {
    sumW += weights[(i + shift) % 12];
    sumP += profile[i];
  }
  const meanW = sumW / 12;
  const meanP = sumP / 12;
  let num = 0;
  let denW = 0;
  let denP = 0;
  for (let i = 0; i < 12; i++) {
    const dw = weights[(i + shift) % 12] - meanW;
    const dp = profile[i] - meanP;
    num += dw * dp;
    denW += dw * dw;
    denP += dp * dp;
  }
  const den = Math.sqrt(denW * denP);
  return den > 0 ? num / den : 0;
}

function detectKeyFromMidi(
  midi: InstanceType<typeof Midi>,
  keySignatures: { key: string; scale: string }[],
  transpose: number,
): DetectedKey | null {
  const weights = new Array<number>(12).fill(0);
  let totalWeight = 0;
  let lastBassPc = -1;
  let lastBassTick = -1;

  for (const track of midi.tracks) {
    if (
      track.notes.length === 0 ||
      track.instrument.percussion ||
      track.channel === 9
    ) {
      continue;
    }
    for (const note of track.notes) {
      const m = note.midi + transpose;
      const pc = ((m % 12) + 12) % 12;
      const dur = Math.max(1, note.durationTicks);
      // Bass notes anchor tonal center slightly more strongly.
      const bassBoost = m < 52 ? 1.35 : 1;
      const w = dur * bassBoost;
      weights[pc] += w;
      totalWeight += w;
      if (m < 55 && note.ticks >= lastBassTick) {
        lastBassTick = note.ticks;
        lastBassPc = pc;
      }
    }
  }

  if (totalWeight === 0) return null;

  const headerBonus = new Set<string>();
  const firstKs = keySignatures.find((ks) => ks.key);
  if (firstKs) {
    const basePc = keyNameToPc(firstKs.key);
    if (basePc >= 0) {
      const pc = (((basePc + transpose) % 12) + 12) % 12;
      const isMin = firstKs.scale.toLowerCase().includes('min');
      if (isMin) {
        headerBonus.add(`${pc}:minor`);
        headerBonus.add(`${(pc + 3) % 12}:major`);
      } else {
        headerBonus.add(`${pc}:major`);
        headerBonus.add(`${(pc + 9) % 12}:minor`);
      }
    }
  }

  let bestScore = Number.NEGATIVE_INFINITY;
  let bestPc = 0;
  let bestScale: 'major' | 'minor' = 'major';

  for (let pc = 0; pc < 12; pc++) {
    for (const scale of ['major', 'minor'] as const) {
      const profile = scale === 'major' ? MAJOR_PROFILE : MINOR_PROFILE;
      let score = pearsonCorrelation(weights, profile, pc);
      if (headerBonus.has(`${pc}:${scale}`)) score += 0.06;
      if (pc === lastBassPc) score += 0.04;
      if (score > bestScore) {
        bestScore = score;
        bestPc = pc;
        bestScale = scale;
      }
    }
  }

  const useFlatKeyName =
    bestScale === 'minor'
      ? FLAT_MINOR_PCS.has(bestPc)
      : FLAT_MAJOR_PCS.has(bestPc);
  const rawName = (useFlatKeyName ? FLAT_NAMES : SHARP_NAMES)[bestPc];
  const key = rawName.charAt(0).toUpperCase() + rawName.slice(1);
  return { key, scale: bestScale, tonicPc: bestPc };
}

export function buildPitchSpellingTable(
  detectedKey: DetectedKey | null,
  flatsOverride?: boolean,
): readonly string[] {
  if (flatsOverride === true) return FLAT_NAMES;
  if (flatsOverride === false) return SHARP_NAMES;
  if (!detectedKey) return FLAT_NAMES;

  const useFlatsBase =
    detectedKey.scale === 'minor'
      ? FLAT_MINOR_PCS.has(detectedKey.tonicPc)
      : FLAT_MAJOR_PCS.has(detectedKey.tonicPc);

  const table: string[] = [...(useFlatsBase ? FLAT_NAMES : SHARP_NAMES)];

  // In minor keys, spell the harmonic-minor raised 7th (leading tone) with a sharp
  // (e.g. C# in D minor, F# in G minor, G# in A minor) while keeping flat diatonics (Bb, Eb).
  if (detectedKey.scale === 'minor') {
    const leadingTonePc = (detectedKey.tonicPc + 11) % 12;
    table[leadingTonePc] = SHARP_NAMES[leadingTonePc];
  }

  return table;
}

function buildBarMap(
  ppq: number,
  maxTick: number,
  timeSignatures: { tick: number; numerator: number; denominator: number }[],
  meterOverride?: Meter,
): BarSpan[] {
  if (maxTick <= 0) return [];

  const changes: { tick: number; meter: Meter }[] = meterOverride
    ? [{ tick: 0, meter: meterOverride }]
    : timeSignatures.length > 0
      ? [...timeSignatures]
          .sort((a, b) => a.tick - b.tick)
          .map((ts) => ({
            tick: ts.tick,
            meter: { numerator: ts.numerator, denominator: ts.denominator },
          }))
      : [{ tick: 0, meter: { numerator: 4, denominator: 4 } }];

  if (changes[0].tick > 0) {
    changes.unshift({ tick: 0, meter: changes[0].meter });
  }

  const bars: BarSpan[] = [];
  let barNum = 1;
  let curTick = 0;
  let changeIdx = 0;

  while (curTick <= maxTick) {
    while (
      changeIdx + 1 < changes.length &&
      changes[changeIdx + 1].tick <= curTick
    ) {
      changeIdx++;
    }
    const meter = changes[changeIdx].meter;
    const barTicks = Math.max(1, Math.round(quarterBeatsPerBar(meter) * ppq));
    const nextChangeTick =
      changeIdx + 1 < changes.length
        ? changes[changeIdx + 1].tick
        : Number.POSITIVE_INFINITY;
    const endTick =
      nextChangeTick > curTick && nextChangeTick < curTick + barTicks
        ? nextChangeTick
        : curTick + barTicks;
    bars.push({
      bar: barNum,
      startTick: curTick,
      endTick,
      ticks: endTick - curTick,
      meter,
    });
    curTick = endTick;
    barNum++;
  }

  return bars;
}

function findBarForTick(barMap: readonly BarSpan[], tick: number): number {
  if (barMap.length === 0) return 1;
  if (tick <= 0) return 1;
  let lo = 0;
  let hi = barMap.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const span = barMap[mid];
    if (tick < span.startTick) {
      hi = mid - 1;
    } else if (tick >= span.endTick) {
      lo = mid + 1;
    } else {
      return span.bar;
    }
  }
  return barMap[barMap.length - 1].bar;
}

function candidateSubdivs(meter: Meter): number[] {
  if (meter.numerator === 6 && meter.denominator === 8) return [6, 12];
  if (meter.numerator === 3 && meter.denominator === 4) return [6, 12];
  if (meter.numerator === 4 && meter.denominator === 4) return [4, 8, 16, 12];
  return [meter.numerator, meter.numerator * 2, meter.numerator * 4];
}

function pickSubdiv(
  relTicks: number[],
  barTicks: number,
  meter: Meter,
  forcedSubdiv?: number,
): number {
  if (forcedSubdiv && forcedSubdiv > 0) return forcedSubdiv;
  if (relTicks.length === 0) return candidateSubdivs(meter)[0];

  const candidates = candidateSubdivs(meter);
  const tolerance = barTicks * 0.025;

  let bestSubdiv = candidates[candidates.length - 1];
  let bestErr = Number.POSITIVE_INFINITY;

  for (const subdiv of candidates) {
    const step = barTicks / subdiv;
    let maxErr = 0;
    for (const t of relTicks) {
      const snapped = Math.round(t / step) * step;
      maxErr = Math.max(maxErr, Math.abs(t - snapped));
    }
    if (maxErr <= tolerance) {
      return subdiv;
    }
    if (maxErr < bestErr) {
      bestErr = maxErr;
      bestSubdiv = subdiv;
    }
  }
  return bestSubdiv;
}

function extractPedalEvents(
  track: InstanceType<typeof Midi>['tracks'][number],
): ControlPoint[] {
  const raw = track.controlChanges[64] ?? [];
  if (raw.length === 0) return [];
  // Preserve original order on equal ticks (so UP then DN at same tick stays UP -> DN).
  return raw
    .map((c, idx) => ({ ticks: c.ticks, down: c.value >= 0.5, idx }))
    .sort((a, b) => a.ticks - b.ticks || a.idx - b.idx)
    .map(({ ticks, down }) => ({ ticks, down }));
}

function computeSustainEndTick(
  noteStartTick: number,
  noteEndTick: number,
  pedalEvents: readonly ControlPoint[],
): number {
  if (pedalEvents.length === 0) return noteEndTick;

  // Determine whether the pedal is down at `noteEndTick`.
  let downAtRelease = false;
  let nextUpAfterStart = Number.POSITIVE_INFINITY;
  for (const ev of pedalEvents) {
    if (ev.ticks <= noteEndTick) {
      downAtRelease = ev.down;
    }
    if (ev.ticks > noteStartTick && !ev.down && ev.ticks < nextUpAfterStart) {
      nextUpAfterStart = ev.ticks;
    }
  }

  if (!downAtRelease) return noteEndTick;
  if (nextUpAfterStart > noteEndTick && Number.isFinite(nextUpAfterStart)) {
    return nextUpAfterStart;
  }
  return noteEndTick;
}

function filterVoiceMidis<T extends { midi: number }>(
  items: T[],
  voice: VoiceMode,
): T[] {
  if (items.length === 0 || voice === 'all') return items;
  if (voice === 'melody') {
    let best = items[0];
    for (const item of items) {
      if (item.midi > best.midi) best = item;
    }
    return [best];
  }
  if (voice === 'bass') {
    let best = items[0];
    for (const item of items) {
      if (item.midi < best.midi) best = item;
    }
    return [best];
  }
  // voice === 'harmony': keep all notes below the top melody note in multi-note chords.
  const maxMidi = Math.max(...items.map((i) => i.midi));
  return items.filter((i) => i.midi < maxMidi);
}

function formatWeightedPattern(
  subdiv: number,
  slotEntries: Map<number, { token: string; weight: number }>,
): string {
  const runs: { token: string; weight: number }[] = [];
  let pos = 0;
  while (pos < subdiv) {
    const entry = slotEntries.get(pos);
    if (entry) {
      const clampedWeight = Math.max(1, Math.min(entry.weight, subdiv - pos));
      runs.push({ token: entry.token, weight: clampedWeight });
      pos += clampedWeight;
    } else {
      let restLen = 0;
      while (pos + restLen < subdiv && !slotEntries.has(pos + restLen)) {
        restLen++;
      }
      runs.push({ token: '~', weight: restLen });
      pos += restLen;
    }
  }

  if (runs.length === 0) return '~';

  const divisor = runs.reduce((acc, r) => gcd(acc, r.weight), runs[0].weight);
  const reduced = runs.map((r) => ({
    token: r.token,
    weight: r.weight / divisor,
  }));

  if (reduced.length === 1) {
    return reduced[0].token;
  }

  return reduced
    .map((r) => (r.weight === 1 ? r.token : `${r.token}@${r.weight}`))
    .join(' ');
}

function quantizeTrackBars(
  track: InstanceType<typeof Midi>['tracks'][number],
  trackIndex: number,
  barMap: readonly BarSpan[],
  requestedBars: number[],
  opts: {
    voice: VoiceMode;
    subdiv?: number;
    transpose: number;
    usePedal: boolean;
    pitchNames: readonly string[];
  },
): MidiTrackBars {
  const pedalEvents = opts.usePedal ? extractPedalEvents(track) : [];
  const totalBars = barMap.length;

  // Group raw notes by bar first, then snap cleanly across barlines so slightly-early
  // humanized downbeats move forward to slot 0 of the next bar instead of clamping backward.
  const notesByBar = new Map<number, typeof track.notes>();
  for (const note of track.notes) {
    const b = findBarForTick(barMap, note.ticks);
    let list = notesByBar.get(b);
    if (!list) {
      list = [];
      notesByBar.set(b, list);
    }
    list.push(note);
  }

  // Determine subdivision per bar across all active bars + requested bars.
  const subdivByBar = new Map<number, number>();
  for (const span of barMap) {
    const notes = notesByBar.get(span.bar) ?? [];
    const relTicks = notes.map((n) => n.ticks - span.startTick);
    subdivByBar.set(
      span.bar,
      pickSubdiv(relTicks, span.ticks, span.meter, opts.subdiv),
    );
  }

  // Place every note into its snapped (bar, slot), handling barline rollover cleanly.
  const placedByBar = new Map<number, PlacedNote[]>();
  for (const note of track.notes) {
    let b = findBarForTick(barMap, note.ticks);
    const span = barMap[b - 1];
    if (!span) continue;

    const subdiv = subdivByBar.get(b) ?? candidateSubdivs(span.meter)[0];
    const step = span.ticks / subdiv;
    const relTick = note.ticks - span.startTick;
    let slot = Math.round(relTick / step);
    const snapErrFrac = Math.abs(relTick - slot * step) / step;

    if (slot >= subdiv) {
      if (b < totalBars) {
        b = b + 1;
        slot = 0;
      } else {
        slot = subdiv - 1;
      }
    }

    const noteEndTick = note.ticks + Math.max(1, note.durationTicks);
    const sustainEndTick = opts.usePedal
      ? computeSustainEndTick(note.ticks, noteEndTick, pedalEvents)
      : noteEndTick;

    let list = placedByBar.get(b);
    if (!list) {
      list = [];
      placedByBar.set(b, list);
    }
    list.push({
      bar: b,
      slot,
      relTick,
      ticks: note.ticks,
      durationTicks: note.durationTicks,
      sustainEndTick,
      midi: note.midi + opts.transpose,
      velocity: Math.round(note.velocity * 127),
      snapErrFrac,
    });
  }

  const bars: MidiBarEntry[] = [];
  const subdivCounts = new Map<number, number>();

  for (const barNum of requestedBars) {
    const span = barMap[barNum - 1];
    if (!span) continue;

    const subdiv = subdivByBar.get(barNum) ?? candidateSubdivs(span.meter)[0];
    subdivCounts.set(subdiv, (subdivCounts.get(subdiv) ?? 0) + 1);
    const step = span.ticks / subdiv;
    const placed = placedByBar.get(barNum) ?? [];

    const slotGroups = new Map<number, PlacedNote[]>();
    for (const p of placed) {
      let group = slotGroups.get(p.slot);
      if (!group) {
        group = [];
        slotGroups.set(p.slot, group);
      }
      group.push(p);
    }

    const warnings: string[] = [];
    let maxSnapErr = 0;
    let droppedCollisions = 0;

    // Filter voices per slot and sort active slots.
    const activeSlots: { slot: number; notes: PlacedNote[] }[] = [];
    const sortedSlotNums = [...slotGroups.keys()].sort((a, b) => a - b);

    for (const slot of sortedSlotNums) {
      const rawGroup = slotGroups.get(slot) ?? [];
      for (const n of rawGroup) {
        if (n.snapErrFrac > maxSnapErr) maxSnapErr = n.snapErrFrac;
      }
      // Deduplicate identical MIDI pitches landing in the same slot.
      const byMidi = new Map<number, PlacedNote>();
      for (const n of rawGroup) {
        const existing = byMidi.get(n.midi);
        if (existing) {
          droppedCollisions++;
          if (n.durationTicks > existing.durationTicks) byMidi.set(n.midi, n);
        } else {
          byMidi.set(n.midi, n);
        }
      }
      const filtered = filterVoiceMidis([...byMidi.values()], opts.voice).sort(
        (a, b) => a.midi - b.midi,
      );
      if (filtered.length > 0) {
        activeSlots.push({ slot, notes: filtered });
      }
    }

    if (maxSnapErr > 0.2) {
      warnings.push(
        `quantization drift up to ${Math.round(maxSnapErr * 100)}% of a slot (try higher --subdiv)`,
      );
    }
    if (droppedCollisions > 0) {
      warnings.push(
        `${droppedCollisions} duplicate pitch(es) merged into same slot`,
      );
    }

    const slotEntries = new Map<number, { token: string; weight: number }>();
    const events: MidiBarNoteEvent[] = [];

    for (let i = 0; i < activeSlots.length; i++) {
      const { slot, notes } = activeSlots[i];
      const nextVoiceSlot =
        i + 1 < activeSlots.length ? activeSlots[i + 1].slot : subdiv;
      // For :harmony, also stop at the next unfiltered track onset so pedal sustain
      // doesn't drone over subsequent solo melody notes (e.g. lower pickup phrases).
      const nextTrackSlot =
        opts.voice === 'harmony'
          ? (sortedSlotNums.find((s) => s > slot) ?? subdiv)
          : subdiv;
      const nextSlot = Math.min(nextVoiceSlot, nextTrackSlot);
      const maxSlotsUntilNext = Math.max(1, nextSlot - slot);

      let slotBestSustain = 1;
      for (const n of notes) {
        const rawSlots = Math.max(1, Math.round(n.durationTicks / step));
        const susTicks = Math.max(n.durationTicks, n.sustainEndTick - n.ticks);
        const susSlots = Math.max(1, Math.round(susTicks / step));
        const effectiveSlots = Math.min(susSlots, maxSlotsUntilNext);
        if (effectiveSlots > slotBestSustain) slotBestSustain = effectiveSlots;

        events.push({
          slot,
          durationSlots: rawSlots,
          sustainSlots: susSlots,
          midi: n.midi,
          name: midiNumberToStrudel(n.midi, opts.pitchNames),
          velocity: n.velocity,
        });
      }

      const token =
        notes.length === 1
          ? midiNumberToStrudel(notes[0].midi, opts.pitchNames)
          : `[${notes.map((n) => midiNumberToStrudel(n.midi, opts.pitchNames)).join(',')}]`;

      slotEntries.set(slot, { token, weight: slotBestSustain });
    }

    bars.push({
      bar: barNum,
      meter: span.meter,
      subdiv,
      pattern: formatWeightedPattern(subdiv, slotEntries),
      warnings,
      events,
    });
  }

  let dominantSubdiv = candidateSubdivs(
    barMap[0]?.meter ?? { numerator: 4, denominator: 4 },
  )[0];
  let bestCount = -1;
  for (const [sub, count] of subdivCounts) {
    if (count > bestCount) {
      bestCount = count;
      dominantSubdiv = sub;
    }
  }

  return {
    trackIndex,
    trackName: track.name.trim() || `Track ${trackIndex}`,
    channel: track.channel,
    voice: opts.voice,
    dominantSubdiv,
    bars,
  };
}

interface BarSignature {
  empty: boolean;
  anchorMidi: number;
  shape: string;
}

function buildTrackBarSignatures(
  track: InstanceType<typeof Midi>['tracks'][number],
  barMap: readonly BarSpan[],
): BarSignature[] {
  const notesByBar = new Map<number, { slot: number; midi: number }[]>();
  for (const note of track.notes) {
    const b = findBarForTick(barMap, note.ticks);
    const span = barMap[b - 1];
    if (!span) continue;
    const subdiv = candidateSubdivs(span.meter)[0] * 2;
    const step = span.ticks / subdiv;
    let slot = Math.round((note.ticks - span.startTick) / step);
    let targetBar = b;
    if (slot >= subdiv) {
      if (b < barMap.length) {
        targetBar = b + 1;
        slot = 0;
      } else {
        slot = subdiv - 1;
      }
    }
    let list = notesByBar.get(targetBar);
    if (!list) {
      list = [];
      notesByBar.set(targetBar, list);
    }
    list.push({ slot, midi: note.midi });
  }

  return barMap.map((span) => {
    const notes = notesByBar.get(span.bar);
    if (!notes || notes.length === 0) {
      return { empty: true, anchorMidi: 0, shape: '' };
    }
    notes.sort((a, b) => a.slot - b.slot || a.midi - b.midi);
    const anchor = notes[0].midi;
    const shape = notes.map((n) => `${n.slot}:${n.midi - anchor}`).join(',');
    return { empty: false, anchorMidi: anchor, shape };
  });
}

function detectRepeatedPhrases(
  midi: InstanceType<typeof Midi>,
  barMap: readonly BarSpan[],
  summaries: readonly MidiTrackSummary[],
): RepeatedPhrase[] {
  const totalBars = barMap.length;
  const minPhraseLen = 4;
  if (totalBars < minPhraseLen * 2) return [];

  const results: RepeatedPhrase[] = [];

  for (const summary of summaries) {
    if (summary.percussion) continue;
    const track = midi.tracks[summary.index];
    if (!track || track.notes.length === 0) continue;

    const sigs = buildTrackBarSignatures(track, barMap);
    const trackRepeats: RepeatedPhrase[] = [];

    let b = minPhraseLen; // 0-indexed bar position
    while (b <= totalBars - minPhraseLen) {
      if (sigs[b].empty) {
        b++;
        continue;
      }

      let bestLen = 0;
      let bestA = -1;
      let bestTranspose = 0;

      for (let a = 0; a < b; a++) {
        if (sigs[a].empty || sigs[a].shape !== sigs[b].shape) continue;
        const delta = sigs[b].anchorMidi - sigs[a].anchorMidi;
        if (Math.abs(delta) > 24) continue;

        let len = 0;
        while (a + len < b && b + len < totalBars) {
          const sa = sigs[a + len];
          const sb = sigs[b + len];
          if (sa.empty && sb.empty) {
            len++;
            continue;
          }
          if (
            !sa.empty &&
            !sb.empty &&
            sa.shape === sb.shape &&
            sb.anchorMidi - sa.anchorMidi === delta
          ) {
            len++;
            continue;
          }
          break;
        }
        // Trim trailing empty bars from match.
        while (len > 0 && sigs[b + len - 1].empty) len--;

        if (len >= minPhraseLen) {
          const isBetter =
            len > bestLen ||
            (len === bestLen && Math.abs(delta) < Math.abs(bestTranspose));
          if (isBetter) {
            bestLen = len;
            bestA = a;
            bestTranspose = delta;
          }
        }
      }

      if (bestLen >= minPhraseLen && bestA >= 0) {
        trackRepeats.push({
          trackIndex: summary.index,
          startBar: b + 1,
          endBar: b + bestLen,
          matchesStartBar: bestA + 1,
          matchesEndBar: bestA + bestLen,
          transpose: bestTranspose,
          length: bestLen,
        });
        b += bestLen;
      } else {
        b++;
      }
    }

    // Keep the most informative repeats (longest first, up to 6 per track, then chronological).
    const top = trackRepeats
      .sort((x, y) => y.length - x.length || x.startBar - y.startBar)
      .slice(0, 6)
      .sort((x, y) => x.startBar - y.startBar);
    results.push(...top);
  }

  return results;
}

function expandBarRanges(
  ranges: readonly BarRange[],
  totalBars: number,
): number[] {
  const seen = new Set<number>();
  const bars: number[] = [];
  for (const r of ranges) {
    const start = Math.max(1, r.startBar);
    const end = Math.min(totalBars, r.endBar);
    for (let b = start; b <= end; b++) {
      if (!seen.has(b)) {
        seen.add(b);
        bars.push(b);
      }
    }
  }
  return bars;
}

function formatBarListCompact(bars: readonly number[]): string {
  if (bars.length === 0) return 'none';
  const parts: string[] = [];
  let start = bars[0];
  let prev = bars[0];
  for (let i = 1; i < bars.length; i++) {
    if (bars[i] === prev + 1) {
      prev = bars[i];
    } else {
      parts.push(start === prev ? String(start) : `${start}-${prev}`);
      start = bars[i];
      prev = bars[i];
    }
  }
  parts.push(start === prev ? String(start) : `${start}-${prev}`);
  return parts.join(',');
}

function toCamelIdentifier(
  name: string,
  fallback: string,
  voice: VoiceMode,
): string {
  const words = name
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (voice !== 'all') words.push(voice);
  if (words.length === 0) return fallback;
  const camel = words
    .map((w, i) =>
      i === 0
        ? w.toLowerCase()
        : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
    )
    .join('');
  return /^[a-zA-Z_$]/.test(camel) ? camel : `track_${camel}`;
}

export function inspectMidiBuffer(
  data: Uint8Array,
  opts: MidiInspectOptions = {},
): MidiInspection {
  const midi = new Midi(data);
  const ppq = midi.header.ppq || 480;
  const transpose = opts.transpose ?? 0;
  const usePedal = opts.usePedal ?? true;

  const rawTimeSignatures = midi.header.timeSignatures.map((ts) => ({
    tick: ts.ticks,
    numerator: ts.timeSignature[0],
    denominator: ts.timeSignature[1],
  }));

  let maxTick = 0;
  for (const track of midi.tracks) {
    for (const note of track.notes) {
      if (note.ticks > maxTick) maxTick = note.ticks;
    }
  }

  const barMap = buildBarMap(ppq, maxTick, rawTimeSignatures, opts.meter);
  const totalBars = barMap.length;
  const meter: Meter =
    opts.meter ??
    (rawTimeSignatures.length > 0
      ? {
          numerator: rawTimeSignatures[0].numerator,
          denominator: rawTimeSignatures[0].denominator,
        }
      : { numerator: 4, denominator: 4 });

  const tempos = midi.header.tempos.map((t) => ({
    tick: t.ticks,
    bar: findBarForTick(barMap, t.ticks),
    bpm: Math.round(t.bpm * 100) / 100,
  }));

  const timeSignatures = rawTimeSignatures.map((ts) => ({
    ...ts,
    bar: findBarForTick(barMap, ts.tick),
  }));

  const keySignatures = midi.header.keySignatures
    .filter((ks) => Boolean(ks.key))
    .map((ks) => ({
      tick: ks.ticks,
      bar: findBarForTick(barMap, ks.ticks),
      key: ks.key,
      scale: ks.scale || 'major',
    }));

  const primaryBpm = tempos.length > 0 ? tempos[0].bpm : 120;
  const strudelCpm = computeStrudelCpm(primaryBpm, meter);

  const detectedKey = detectKeyFromMidi(midi, keySignatures, transpose);
  const pitchNames = buildPitchSpellingTable(detectedKey, opts.flats);

  const tracks: MidiTrackSummary[] = [];
  midi.tracks.forEach((track, index) => {
    if (track.notes.length === 0) return;
    const midis = track.notes.map((n) => n.midi + transpose);
    const minMidi = Math.min(...midis);
    const maxMidi = Math.max(...midis);
    const vels = track.notes.map((n) => Math.round(n.velocity * 127));
    const minVel = Math.min(...vels);
    const maxVel = Math.max(...vels);
    const cc64 = track.controlChanges[64] ?? [];

    // Check polyphony (any two notes sharing the same tick or overlapping meaningfully).
    let polyphonic = false;
    const sortedNotes = [...track.notes].sort((a, b) => a.ticks - b.ticks);
    for (let i = 1; i < sortedNotes.length; i++) {
      const prev = sortedNotes[i - 1];
      const cur = sortedNotes[i];
      if (
        cur.ticks === prev.ticks ||
        cur.ticks < prev.ticks + prev.durationTicks * 0.75
      ) {
        polyphonic = true;
        break;
      }
    }

    const firstTick = sortedNotes[0].ticks;
    const lastTick = sortedNotes[sortedNotes.length - 1].ticks;

    tracks.push({
      index,
      name: track.name.trim() || `Track ${index}`,
      channel: track.channel,
      instrument: track.instrument.name || `program ${track.instrument.number}`,
      program: track.instrument.number,
      percussion: track.instrument.percussion || track.channel === 9,
      noteCount: track.notes.length,
      polyphonic,
      pitchRange: {
        min: midiNumberToStrudel(minMidi, pitchNames),
        max: midiNumberToStrudel(maxMidi, pitchNames),
      },
      velocityRange: { min: minVel, max: maxVel },
      hasSustainPedal: cc64.length > 0,
      sustainPedalEvents: cc64.length,
      startBar: findBarForTick(barMap, firstTick),
      endBar: findBarForTick(barMap, lastTick),
    });
  });

  const shouldRenderBars =
    Boolean(opts.renderBars) ||
    (opts.trackSpecs && opts.trackSpecs.length > 0) ||
    (opts.barRanges && opts.barRanges.length > 0);

  const repeats = shouldRenderBars
    ? []
    : detectRepeatedPhrases(midi, barMap, tracks);

  const trackBars: MidiTrackBars[] = [];
  if (shouldRenderBars && totalBars > 0) {
    const selectedSpecs: TrackSpec[] =
      opts.trackSpecs && opts.trackSpecs.length > 0
        ? opts.trackSpecs
        : tracks
            .filter((t) => !t.percussion)
            .map((t) => ({ index: t.index, voice: 'all' }));

    let requestedBars: number[];
    if (opts.barRanges && opts.barRanges.length > 0) {
      requestedBars = expandBarRanges(opts.barRanges, totalBars);
    } else {
      // No --bars cap: dump all bars from bar 1 through the last active bar of selected tracks.
      const validSummaries = selectedSpecs
        .map((s) => tracks.find((t) => t.index === s.index))
        .filter((t): t is MidiTrackSummary => Boolean(t));
      const minStart =
        selectedSpecs.length > 1
          ? 1
          : validSummaries.length > 0
            ? Math.min(...validSummaries.map((t) => t.startBar))
            : 1;
      const maxEnd =
        validSummaries.length > 0
          ? Math.max(...validSummaries.map((t) => t.endBar))
          : totalBars;
      requestedBars = expandBarRanges(
        [{ startBar: minStart, endBar: maxEnd }],
        totalBars,
      );
    }

    for (const spec of selectedSpecs) {
      const track = midi.tracks[spec.index];
      if (!track || track.notes.length === 0) continue;
      trackBars.push(
        quantizeTrackBars(track, spec.index, barMap, requestedBars, {
          voice: spec.voice,
          subdiv: opts.subdiv,
          transpose,
          usePedal,
          pitchNames,
        }),
      );
    }
  }

  return {
    name: midi.name.trim() || opts.fileName || '(unnamed)',
    ppq,
    durationSec: Math.round(midi.duration * 100) / 100,
    tempos,
    timeSignatures,
    keySignatures,
    detectedKey,
    meter,
    strudelCpm,
    totalBars,
    transpose,
    usePedal,
    tracks,
    repeats,
    trackBars,
  };
}

function formatTrackLabel(
  tb: MidiTrackBars,
  allTrackBars: readonly MidiTrackBars[],
): string {
  const sameIndexCount = allTrackBars.filter(
    (other) => other.trackIndex === tb.trackIndex,
  ).length;
  if (sameIndexCount > 1 || tb.voice !== 'all') {
    return `T${tb.trackIndex}:${tb.voice}`;
  }
  return `T${tb.trackIndex}`;
}

export function formatMidiOverview(info: MidiInspection): string {
  const lines: string[] = [];

  const tsSummary =
    info.timeSignatures.length > 1
      ? info.timeSignatures
          .map((t) => `${t.numerator}/${t.denominator}@bar${t.bar}`)
          .join(', ')
      : `${info.meter.numerator}/${info.meter.denominator}`;

  const tempoSummary =
    info.tempos.length > 1
      ? info.tempos.map((t) => `${t.bpm} BPM (bar ${t.bar})`).join(', ')
      : info.tempos.length === 1
        ? `${info.tempos[0].bpm} BPM`
        : '120 BPM (default)';

  const transposeTag =
    info.transpose !== 0
      ? ` | Transpose: ${info.transpose > 0 ? '+' : ''}${info.transpose}st`
      : '';

  lines.push(
    `MIDI: ${info.name} | ${info.totalBars} bars (${tsSummary}) | ${info.durationSec}s${transposeTag}`,
  );
  lines.push(
    `Tempo: ${tempoSummary} -> ${info.strudelCpm.expression} (${info.strudelCpm.cpm} cpm, ${info.strudelCpm.secondsPerBar}s/bar)`,
  );

  const headerKey =
    info.keySignatures.length > 0
      ? info.keySignatures
          .map((k) =>
            info.keySignatures.length > 1
              ? `${k.key} ${k.scale} (bar ${k.bar})`
              : `${k.key} ${k.scale}`,
          )
          .join(', ')
      : null;

  if (info.detectedKey) {
    const detectedStr = `${info.detectedKey.key} ${info.detectedKey.scale}`;
    const headerNote =
      headerKey && headerKey.toLowerCase() !== detectedStr.toLowerCase()
        ? ` (MIDI header: ${headerKey})`
        : '';
    lines.push(`Key: ${detectedStr}${headerNote}`);
  } else if (headerKey) {
    lines.push(`Key: ${headerKey}`);
  }

  lines.push('');
  lines.push('Tracks:');
  for (const t of info.tracks) {
    const range = t.pitchRange
      ? `${t.pitchRange.min}..${t.pitchRange.max}`
      : '-';
    const vel = t.velocityRange
      ? t.velocityRange.min === t.velocityRange.max
        ? `vel=${t.velocityRange.min}`
        : `vel=${t.velocityRange.min}..${t.velocityRange.max}`
      : '';
    const flags: string[] = [];
    if (t.percussion) flags.push('perc');
    flags.push(t.polyphonic ? 'poly' : 'mono');
    if (t.hasSustainPedal) flags.push('pedal');
    const barSpan =
      t.startBar === t.endBar
        ? `bar ${t.startBar}`
        : `bars ${t.startBar}-${t.endBar}`;
    lines.push(
      `  [${t.index}] "${t.name}" (${t.instrument}, ch=${t.channel}) | ${t.noteCount} notes | ${range} | ${barSpan} | ${vel} | ${flags.join(', ')}`,
    );
  }

  if (info.repeats.length > 0) {
    lines.push('');
    lines.push('Repeated phrases:');
    const byTrack = new Map<number, RepeatedPhrase[]>();
    for (const r of info.repeats) {
      let list = byTrack.get(r.trackIndex);
      if (!list) {
        list = [];
        byTrack.set(r.trackIndex, list);
      }
      list.push(r);
    }
    for (const [trackIdx, phrases] of byTrack) {
      const desc = phrases
        .map((p) => {
          const shift =
            p.transpose === 0
              ? 'exact'
              : `${p.transpose > 0 ? '+' : ''}${p.transpose}st`;
          return `bars ${p.startBar}-${p.endBar} == bars ${p.matchesStartBar}-${p.matchesEndBar} (${shift}, ${p.length} bars)`;
        })
        .join('; ');
      lines.push(`  Track ${trackIdx}: ${desc}`);
    }
  }

  return lines.join('\n');
}

export function formatMidiBarsText(info: MidiInspection): string {
  if (info.trackBars.length === 0) return formatMidiOverview(info);

  const lines: string[] = [];
  const barNums = info.trackBars[0].bars.map((b) => b.bar);
  const barListStr = formatBarListCompact(barNums);
  const meterStr = `${info.meter.numerator}/${info.meter.denominator}`;
  const transposeTag =
    info.transpose !== 0
      ? `, transpose=${info.transpose > 0 ? '+' : ''}${info.transpose}st`
      : '';
  const anyPedal = info.trackBars.some(
    (tb) => info.tracks.find((t) => t.index === tb.trackIndex)?.hasSustainPedal,
  );
  const pedalTag = anyPedal
    ? info.usePedal
      ? ', pedal=on'
      : ', pedal=off'
    : '';

  const allWarnings: string[] = [];

  if (info.trackBars.length === 1) {
    const tb = info.trackBars[0];
    const voiceTag = tb.voice !== 'all' ? ` (${tb.voice})` : '';
    lines.push(
      `Track ${tb.trackIndex}: "${tb.trackName}"${voiceTag} | bars ${barListStr} (${meterStr}, ${info.strudelCpm.expression}, grid=${tb.dominantSubdiv}/bar${pedalTag}${transposeTag})`,
    );
    let prevBar = -1;
    for (const b of tb.bars) {
      if (prevBar !== -1 && b.bar !== prevBar + 1) {
        lines.push('  ...');
      }
      prevBar = b.bar;
      const subdivNote = b.subdiv !== tb.dominantSubdiv ? ` (${b.subdiv})` : '';
      lines.push(
        `  ${String(b.bar).padStart(3, '0')}: ${b.pattern}${subdivNote}`,
      );
      for (const w of b.warnings) {
        allWarnings.push(`Bar ${b.bar} (T${tb.trackIndex}): ${w}`);
      }
    }
  } else {
    // Bar-aligned multi-track view so voices read together vertically.
    const labels = info.trackBars.map((tb) =>
      formatTrackLabel(tb, info.trackBars),
    );
    const maxLabelLen = Math.max(...labels.map((l) => l.length));
    const headerTracks = info.trackBars
      .map((tb, i) => `${labels[i]}="${tb.trackName}"`)
      .join(', ');
    lines.push(
      `Tracks: ${headerTracks} | bars ${barListStr} (${meterStr}, ${info.strudelCpm.expression}${pedalTag}${transposeTag})`,
    );

    let prevBar = -1;
    for (let bi = 0; bi < barNums.length; bi++) {
      const barNum = barNums[bi];
      if (prevBar !== -1 && barNum !== prevBar + 1) {
        lines.push('  ...');
      }
      prevBar = barNum;

      for (let ti = 0; ti < info.trackBars.length; ti++) {
        const tb = info.trackBars[ti];
        const entry = tb.bars[bi];
        if (!entry) continue;
        const barPrefix =
          ti === 0 ? `  ${String(barNum).padStart(3, '0')}` : '     ';
        const labelPad = labels[ti].padEnd(maxLabelLen, ' ');
        const subdivNote =
          entry.subdiv !== tb.dominantSubdiv ? ` (${entry.subdiv})` : '';
        lines.push(`${barPrefix} | ${labelPad}: ${entry.pattern}${subdivNote}`);
        for (const w of entry.warnings) {
          allWarnings.push(`Bar ${barNum} (${labels[ti]}): ${w}`);
        }
      }
    }
  }

  if (allWarnings.length > 0) {
    lines.push('');
    lines.push('Warnings:');
    for (const w of allWarnings.slice(0, 12)) {
      lines.push(`  - ${w}`);
    }
    if (allWarnings.length > 12) {
      lines.push(`  - ... and ${allWarnings.length - 12} more`);
    }
  }

  return lines.join('\n');
}

export function formatMidiStrudel(info: MidiInspection): string {
  if (info.trackBars.length === 0) return formatMidiOverview(info);

  const lines: string[] = [];
  const barNums = info.trackBars[0].bars.map((b) => b.bar);
  const barListStr = formatBarListCompact(barNums);
  const meterStr = `${info.meter.numerator}/${info.meter.denominator}`;
  lines.push(`// ${info.name} | bars ${barListStr} (${meterStr})`);
  lines.push(`${info.strudelCpm.expression};`);

  const usedIds = new Set<string>();
  for (const tb of info.trackBars) {
    let varName = toCamelIdentifier(
      tb.trackName,
      `track${tb.trackIndex}`,
      tb.voice,
    );
    if (usedIds.has(varName)) {
      varName = `${varName}_${tb.trackIndex}`;
    }
    usedIds.add(varName);

    const voiceTag = tb.voice !== 'all' ? ` (${tb.voice})` : '';
    lines.push('');
    lines.push(`// Track ${tb.trackIndex}: "${tb.trackName}"${voiceTag}`);
    lines.push(`const ${varName} = note(cat(`);
    let prevBar = -1;
    for (const b of tb.bars) {
      if (prevBar !== -1 && b.bar !== prevBar + 1) {
        lines.push(`  // --- jump to bar ${b.bar} ---`);
      }
      prevBar = b.bar;
      lines.push(`  "${b.pattern}", // bar ${b.bar}`);
    }
    lines.push('));');
  }

  return lines.join('\n');
}

export function formatMidiInspection(
  info: MidiInspection,
  strudelMode = false,
): string {
  if (info.trackBars.length === 0) return formatMidiOverview(info);
  return strudelMode ? formatMidiStrudel(info) : formatMidiBarsText(info);
}

export function registerMidiCommand(program: Command): void {
  program
    .command('midi <file>')
    .description(
      'Inspect a .mid file (tracks, tempo/setcpm, key, repeats) and dump duration-aware Strudel mini-notation',
    )
    .option(
      '-t, --track <specs>',
      'Track index(es) with optional :melody, :bass, or :harmony filter (e.g. "0", "0,1", "0:melody,1:bass")',
    )
    .option(
      '-b, --bars <ranges>',
      '1-indexed bar range(s) to dump (e.g. "7-22" or "1-10,38-45"; default: all bars)',
    )
    .option(
      '-m, --meter <sig>',
      'Override meter for bar slicing (e.g. "6/8" or "4/4")',
    )
    .option(
      '-s, --subdiv <n>',
      'Force subdivisions per bar (e.g. 6, 8, 12, 16; default auto)',
    )
    .option(
      '--transpose <semitones>',
      'Transpose emitted notes by semitones (e.g. 3 or -2)',
      '0',
    )
    .option('--melody', 'Keep only the highest note at each time slot')
    .option('--bass', 'Keep only the lowest note at each time slot')
    .option(
      '--harmony',
      'Keep inner chord tones (drops top melody note per slot)',
    )
    .option(
      '--strudel',
      'Emit paste-ready Strudel JS (setcpm + note(cat(...)))',
    )
    .option(
      '--no-pedal',
      'Ignore CC64 sustain pedal when computing note lengths',
    )
    .option('--flats', 'Force flat enharmonic spelling (bb, db)')
    .option('--sharps', 'Force sharp enharmonic spelling (a#, c#)')
    .option(
      '--json',
      'Output machine-readable JSON (includes raw per-note durations, sustains, velocities)',
    )
    .option('-o, --out <path>', 'Write output to file instead of stdout')
    .action(
      async (
        filePath: string,
        opts: {
          track?: string;
          bars?: string;
          meter?: string;
          subdiv?: string;
          transpose: string;
          melody?: boolean;
          bass?: boolean;
          harmony?: boolean;
          strudel?: boolean;
          pedal: boolean;
          flats?: boolean;
          sharps?: boolean;
          json?: boolean;
          out?: string;
        },
      ) => {
        const voiceFlags = [opts.melody, opts.bass, opts.harmony].filter(
          Boolean,
        ).length;
        if (voiceFlags > 1) {
          throw new Error(
            'Error: Combine per-track voices with --track 0:melody,1:bass instead of multiple global voice flags.',
          );
        }
        if (opts.flats && opts.sharps) {
          throw new Error('Error: Cannot combine --flats and --sharps.');
        }

        const defaultVoice: VoiceMode = opts.melody
          ? 'melody'
          : opts.bass
            ? 'bass'
            : opts.harmony
              ? 'harmony'
              : 'all';

        const resolvedPath = path.resolve(filePath);
        const raw = await fs.readFile(resolvedPath);
        const trackSpecs = opts.track
          ? parseTrackSpecs(opts.track, defaultVoice)
          : undefined;

        const barRanges = opts.bars ? parseBarRanges(opts.bars) : undefined;
        const meter = opts.meter ? parseMeter(opts.meter) : undefined;

        let subdiv: number | undefined;
        if (opts.subdiv !== undefined) {
          const parsed = Number(opts.subdiv);
          if (!Number.isInteger(parsed) || parsed < 1 || parsed > 64) {
            throw new Error(`Error: Invalid --subdiv "${opts.subdiv}".`);
          }
          subdiv = parsed;
        }

        const transpose = Number(opts.transpose);
        if (!Number.isInteger(transpose) || transpose < -48 || transpose > 48) {
          throw new Error(`Error: Invalid --transpose "${opts.transpose}".`);
        }

        const flats = opts.flats ? true : opts.sharps ? false : undefined;

        const result = inspectMidiBuffer(new Uint8Array(raw), {
          fileName: path.basename(resolvedPath),
          trackSpecs,
          barRanges,
          renderBars: Boolean(opts.strudel),
          meter,
          subdiv,
          transpose,
          flats,
          usePedal: opts.pedal,
        });

        let output: string;
        if (opts.json) {
          const payload =
            result.trackBars.length > 0
              ? {
                  name: result.name,
                  meter: result.meter,
                  strudelCpm: result.strudelCpm,
                  detectedKey: result.detectedKey,
                  totalBars: result.totalBars,
                  transpose: result.transpose,
                  usePedal: result.usePedal,
                  trackBars: result.trackBars,
                }
              : {
                  name: result.name,
                  ppq: result.ppq,
                  durationSec: result.durationSec,
                  tempos: result.tempos,
                  timeSignatures: result.timeSignatures,
                  keySignatures: result.keySignatures,
                  detectedKey: result.detectedKey,
                  meter: result.meter,
                  strudelCpm: result.strudelCpm,
                  totalBars: result.totalBars,
                  transpose: result.transpose,
                  tracks: result.tracks,
                  repeats: result.repeats,
                };
          output = JSON.stringify(payload, null, 2);
        } else {
          output = formatMidiInspection(result, opts.strudel);
        }

        if (opts.out) {
          const outPath = path.resolve(opts.out);
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, `${output}\n`, 'utf8');
          console.log(`Wrote ${outPath}`);
        } else {
          console.log(output);
        }
      },
    );
}
