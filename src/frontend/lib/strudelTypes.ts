/**
 * TypeScript `.d.ts` stubs for Strudel globals, chainable `Pattern` methods,
 * built-in synths/drums, and dynamic local sample names.
 *
 * Loaded into Monaco's JavaScript language service via `addExtraLib` to power
 * full IntelliSense, inline JSDoc hover docs, and signature help.
 */

export const STRUDEL_BASE_DTS = /* ts */ `
type PatternInput = string | number | Pattern;
type BuiltinSynth =
  | 'sine' | 'triangle' | 'sawtooth' | 'square' | 'supersaw' | 'pulse'
  | 'white' | 'pink' | 'brown' | 'crackle'
  | 'bd' | 'sd' | 'hh' | 'oh' | 'cp' | 'rim' | 'lt' | 'mt' | 'ht' | 'cr' | 'rd' | 'cb'
  | 'gm_piano' | 'gm_epiano1' | 'gm_acoustic_bass' | 'gm_electric_bass_finger'
  | 'gm_synth_bass_1' | 'gm_string_ensemble_1' | 'gm_pad_warm';

type SoundName = LocalSampleName | BuiltinSynth | (string & {});

interface Pattern {
  // --- Sound & Sample Playback ---
  /** Sets the synth or sample name (alias for \`.sound()\`). */
  s(sound?: SoundName | Pattern): Pattern;
  /** Sets the synth or sample name. */
  sound(sound?: SoundName | Pattern): Pattern;
  /** Sets event pitches using note names (e.g. \`"c3 eb3 g3"\`) or MIDI numbers. */
  note(notes?: PatternInput): Pattern;
  /** Selects a sample variation index or scale degree. */
  n(index?: PatternInput): Pattern;
  /** Selects a drum machine or instrument bank (e.g. \`"RolandTR808"\`, \`"RolandTR909"\`). */
  bank(name?: PatternInput): Pattern;
  /** Multiplies event duration; \`1\` matches the exact slot length without overlap. */
  clip(factor?: PatternInput): Pattern;
  /** Assigns a choke group so new events cut off previous ones in the same group. */
  cut(group?: PatternInput): Pattern;
  /** Starts sample playback at a normalized position (\`0\` to \`1\`). */
  begin(pos?: PatternInput): Pattern;
  /** Ends sample playback at a normalized position (\`0\` to \`1\`). */
  end(pos?: PatternInput): Pattern;
  /** Changes sample playback speed and pitch (negative plays in reverse). */
  speed(rate?: PatternInput): Pattern;
  /** Time-stretches a sample to fit the given number of cycles. */
  loopAt(cycles: PatternInput): Pattern;
  /** Slices a sample into \`count\` equal parts (or cut points) and plays them in the given order. */
  slice(count: PatternInput | number[], pattern: PatternInput): Pattern;
  /** Like \`.slice()\`, but adjusts playback speed to fit each slice. */
  splice(count: PatternInput | number[], pattern: PatternInput): Pattern;
  /** Granularly chops each sample event into \`count\` sequential grains. */
  chop(count: PatternInput): Pattern;

  // --- Gain & Mixing ---
  /** Controls output volume (typically \`0\` to \`1\`, default \`0.8\`). */
  gain(level?: PatternInput): Pattern;
  /** Scales note velocity (multiplies with \`.gain()\`). */
  velocity(amount?: PatternInput): Pattern;
  /** Applies gain after effects processing. */
  postgain(level?: PatternInput): Pattern;
  /** Stereo panning from \`0\` (left) to \`1\` (right), with \`0.5\` centered. */
  pan(pos?: PatternInput): Pattern;
  /** Routes audio to a separate effect bus (prevents shared reverb/delay bleed). */
  orbit(bus?: PatternInput): Pattern;
  /** Sidechain-ducks the target orbit(s) whenever this pattern triggers (e.g. \`2\` or \`"2:3"\`). */
  duck(bus?: PatternInput): Pattern;
  /** Sidechain-ducks the target orbit(s) whenever this pattern triggers (e.g. \`2\` or \`"2:4"\`). */
  duckorbit(bus?: PatternInput): Pattern;
  /** Sets the depth (\`0\`–\`1\`, or per-orbit \`"0.85:0.92"\`) of sidechain ducking on \`.duckorbit()\`. */
  duckdepth(amount?: PatternInput): Pattern;
  /** Sets the recovery time in seconds (or per-orbit \`"0.22:0.25"\`) for \`.duckorbit()\`. */
  duckattack(seconds?: PatternInput): Pattern;
  /** Sets the onset time in seconds (or per-orbit \`"0:0.005"\`) for \`.duckorbit()\`. */
  duckonset(seconds?: PatternInput): Pattern;
  /** Dynamics compressor threshold (or \`"threshold:ratio:knee:attack:release"\` string). */
  compressor(params?: PatternInput): Pattern;
  /** Dynamics compressor ratio. */
  compressorRatio(ratio?: PatternInput): Pattern;
  /** Dynamics compressor knee in dB. */
  compressorKnee(knee?: PatternInput): Pattern;
  /** Dynamics compressor attack time in seconds. */
  compressorAttack(seconds?: PatternInput): Pattern;
  /** Dynamics compressor release time in seconds. */
  compressorRelease(seconds?: PatternInput): Pattern;

  // --- Filters ---
  /** Low-pass filter cutoff frequency in Hz (or \`"cutoff:resonance"\` shorthand). */
  lpf(freq?: PatternInput): Pattern;
  /** High-pass filter cutoff frequency in Hz (or \`"cutoff:resonance"\` shorthand). */
  hpf(freq?: PatternInput): Pattern;
  /** Band-pass filter center frequency in Hz (or \`"cutoff:resonance"\` shorthand). */
  bpf(freq?: PatternInput): Pattern;
  /** Low-pass filter resonance (Q factor). */
  lpq(resonance?: PatternInput): Pattern;
  /** High-pass filter resonance (Q factor). */
  hpq(resonance?: PatternInput): Pattern;
  /** Band-pass filter resonance (Q factor). */
  bpq(resonance?: PatternInput): Pattern;
  /** Filter slope/type (\`"12db"\`, \`"ladder"\`, or \`"24db"\`). */
  ftype(type?: '12db' | 'ladder' | '24db' | PatternInput): Pattern;
  /** Low-pass filter envelope modulation depth (in octaves). */
  lpenv(depth?: PatternInput): Pattern;
  /** Low-pass filter envelope attack time in seconds. */
  lpa(seconds?: PatternInput): Pattern;
  /** Low-pass filter envelope attack time in seconds (alias for \`.lpa()\`). */
  lpattack(seconds?: PatternInput): Pattern;
  /** Low-pass filter envelope decay time in seconds. */
  lpd(seconds?: PatternInput): Pattern;
  /** Low-pass filter envelope decay time in seconds (alias for \`.lpd()\`). */
  lpdecay(seconds?: PatternInput): Pattern;
  /** Low-pass filter envelope sustain level (\`0\`–\`1\`). */
  lps(level?: PatternInput): Pattern;
  /** Low-pass filter envelope sustain level (\`0\`–\`1\`, alias for \`.lps()\`). */
  lpsustain(level?: PatternInput): Pattern;
  /** Low-pass filter envelope release time in seconds. */
  lpr(seconds?: PatternInput): Pattern;
  /** Low-pass filter envelope release time in seconds (alias for \`.lpr()\`). */
  lprelease(seconds?: PatternInput): Pattern;
  /** Applies a formant filter (\`"a"\`, \`"e"\`, \`"i"\`, \`"o"\`, \`"u"\`). */
  vowel(formant?: PatternInput): Pattern;

  // --- Envelopes ---
  /** Amplitude envelope attack time in seconds. */
  attack(seconds?: PatternInput): Pattern;
  /** Amplitude envelope decay time in seconds. */
  decay(seconds?: PatternInput): Pattern;
  /** Amplitude envelope sustain level (\`0\`–\`1\`). */
  sustain(level?: PatternInput): Pattern;
  /** Amplitude envelope release time in seconds. */
  release(seconds?: PatternInput): Pattern;
  /** Shorthand \`"attack:decay:sustain:release"\` amplitude envelope. */
  adsr(env?: PatternInput): Pattern;
  /** Pitch envelope modulation depth in semitones. */
  penv(semitones?: PatternInput): Pattern;
  /** Pitch envelope attack time in seconds. */
  pattack(seconds?: PatternInput): Pattern;
  /** Pitch envelope decay time in seconds. */
  pdecay(seconds?: PatternInput): Pattern;
  /** Pitch envelope release time in seconds. */
  prelease(seconds?: PatternInput): Pattern;

  // --- Effects ---
  /** Reverb send level (\`0\`–\`1\`, or \`"amount:size"\` shorthand). */
  room(amount?: PatternInput): Pattern;
  /** Reverb room size / decay length. */
  roomsize(size?: PatternInput): Pattern;
  /** Reverb low-pass filter cutoff frequency in Hz. */
  roomlp(freq?: PatternInput): Pattern;
  /** Delay send level (\`0\`–\`1\`, or \`"amount:time:feedback"\` shorthand). */
  delay(amount?: PatternInput): Pattern;
  /** Delay time in seconds (or cycle fraction). */
  delaytime(seconds?: PatternInput): Pattern;
  /** Delay feedback amount (\`0\` to \`< 1\`). */
  delayfeedback(amount?: PatternInput): Pattern;
  /** Applies soft/hard clipping distortion (or \`"amount:postgain:type"\` shorthand). */
  distort(amount?: PatternInput): Pattern;
  /** Applies waveshaping saturation (\`0\`–\`1\`). */
  shape(amount?: PatternInput): Pattern;
  /** Bitcrusher effect (lower values = harsher lo-fi grit, e.g. \`4\`–\`8\`). */
  crush(bits?: PatternInput): Pattern;
  /** Sample-rate reduction factor. */
  coarse(factor?: PatternInput): Pattern;
  /** Phaser effect modulation rate in Hz. */
  phaser(rate?: PatternInput): Pattern;
  /** FM synthesis modulation index. */
  fm(index?: PatternInput): Pattern;
  /** FM synthesis harmonicity ratio (modulator/carrier frequency ratio). */
  fmh(ratio?: PatternInput): Pattern;
  /** FM envelope attack time in seconds. */
  fmattack(seconds?: PatternInput): Pattern;
  /** FM envelope decay time in seconds. */
  fmdecay(seconds?: PatternInput): Pattern;
  /** FM envelope sustain level (\`0\`–\`1\`). */
  fmsustain(level?: PatternInput): Pattern;
  /** Vibrato LFO rate in Hz (or \`"rate:depth"\` shorthand). */
  vib(rate?: PatternInput): Pattern;

  // --- Time & Pattern Transforms ---
  /** Speeds up a pattern by the given factor. */
  fast(factor: PatternInput): Pattern;
  /** Slows down a pattern by the given factor. */
  slow(factor: PatternInput): Pattern;
  /** Shifts a pattern earlier in time by the given fraction of a cycle. */
  early(cycles: PatternInput): Pattern;
  /** Shifts a pattern later in time by the given fraction of a cycle. */
  late(cycles: PatternInput): Pattern;
  /** Reverses the order of events within each cycle. */
  rev(): Pattern;
  /** Plays the original pattern on the left channel and \`fn(pattern)\` on the right. */
  jux(fn: (p: Pattern) => Pattern): Pattern;
  /** Like \`.jux()\`, with adjustable stereo width (\`0\` = mono, \`1\` = full stereo). */
  juxBy(width: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` to the pattern every \`cycles\` cycles. */
  every(cycles: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` on the first of every \`cycles\` cycles. */
  firstOf(cycles: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` on the last of every \`cycles\` cycles. */
  lastOf(cycles: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` whenever \`binary\` pattern evaluates truthy. */
  when(binary: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Divides each cycle into \`count\` chunks and applies \`fn\` to a rotating chunk. */
  chunk(count: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` inside a time-scaled view of the pattern. */
  inside(factor: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` outside a time-scaled view of the pattern. */
  outside(factor: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` with a 50% probability. */
  sometimes(fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` with the given probability (\`0\`–\`1\`). */
  sometimesBy(probability: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` to 50% of cycles. */
  someCycles(fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` to cycles with the given probability (\`0\`–\`1\`). */
  someCyclesBy(probability: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` with a 75% probability. */
  often(fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` with a 25% probability. */
  rarely(fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` with a 90% probability. */
  almostAlways(fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` with a 10% probability. */
  almostNever(fn: (p: Pattern) => Pattern): Pattern;
  /** Randomly drops 50% of events. */
  degrade(): Pattern;
  /** Randomly drops events with the given probability (\`0\`–\`1\`). */
  degradeBy(amount: PatternInput): Pattern;
  /** Distributes \`pulses\` evenly across \`steps\` using a Euclidean rhythm (optional \`rotation\`). */
  euclid(pulses: PatternInput, steps: PatternInput, rotation?: PatternInput): Pattern;
  /** Distributes \`pulses\` across \`steps\` rotated by \`rotation\` steps. */
  euclidRot(pulses: PatternInput, steps: PatternInput, rotation: PatternInput): Pattern;
  /** Superimposes a time-shifted and transformed copy of the pattern. */
  off(time: PatternInput, fn: (p: Pattern) => Pattern): Pattern;
  /** Layers transformed copies of the pattern on top of the original. */
  superimpose(...fns: ((p: Pattern) => Pattern)[]): Pattern;
  /** Applies a boolean rhythmic structure (\`t\` / \`~\`) to the pattern. */
  struct(pattern: PatternInput): Pattern;
  /** Silences events where the mask pattern is \`0\` or \`~\`. */
  mask(pattern: PatternInput): Pattern;
  /** Applies swing timing to every second subdivision. */
  swing(subdivisions: PatternInput): Pattern;
  /** Applies swing by \`amount\` to every second subdivision. */
  swingBy(amount: PatternInput, subdivisions: PatternInput): Pattern;
  /** Repeats each event \`repeats\` times within its original duration. */
  ply(repeats: PatternInput): Pattern;

  // --- Harmony & Math ---
  /** Maps scale degrees from \`n()\` to notes in the given scale (e.g. \`"C:minor"\`). */
  scale(name: PatternInput): Pattern;
  /** Transposes notes by semitones or interval. */
  transpose(semitones: PatternInput): Pattern;
  /** Transposes scale degrees by the given number of steps. */
  scaleTranspose(steps: PatternInput): Pattern;
  /** Adds a value (e.g. semitones or scale degrees) to the pattern. */
  add(value: PatternInput): Pattern;
  /** Subtracts a value from the pattern. */
  sub(value: PatternInput): Pattern;
  /** Converts \`chord()\` symbols into playable note voicings. */
  voicing(): Pattern;

  // --- Signal Helpers ---
  /** Scales a \`0\`–\`1\` signal linearly to \`[min, max]\`. */
  range(min: PatternInput, max: PatternInput): Pattern;
  /** Scales a \`0\`–\`1\` signal exponentially to \`[min, max]\` (ideal for filter frequencies). */
  rangex(min: PatternInput, max: PatternInput): Pattern;
  /** Samples a continuous signal into \`steps\` discrete events per cycle. */
  segment(steps: PatternInput): Pattern;
  /** Samples a continuous signal into \`steps\` discrete events per cycle (alias for \`.segment()\`). */
  seg(steps: PatternInput): Pattern;

  // --- Tempo & Debug ---
  /** Sets the tempo of this pattern in cycles per minute. */
  cpm(value: PatternInput): Pattern;
  /** Sets the tempo of this pattern in cycles per second. */
  cps(value: PatternInput): Pattern;
  /** Silences this pattern (returns \`silence\`). */
  hush(): Pattern;
  /** Logs pattern events to the browser console as they trigger. */
  log(): Pattern;
}

// Strudel transpiles double-quoted and template strings into mini-notation Patterns,
// allowing Pattern methods like \`"0.1 0.2".fast(4)\` to be chained directly on strings.
interface String extends Omit<Pattern, 'anchor' | 'slice' | 'sub'> {}

// --- Core Pattern Constructors ---
/** Creates a pattern of sound/sample names (alias for \`sound\`). */
declare function s(pattern: SoundName | Pattern): Pattern;
/** Creates a pattern of sound/sample names. */
declare function sound(pattern: SoundName | Pattern): Pattern;
/** Creates a pattern of musical notes (e.g. \`"c3 eb3 g3"\` or MIDI numbers). */
declare function note(pattern: PatternInput): Pattern;
/** Selects sample index or scale degree when combined with \`.scale()\`. */
declare function n(pattern: PatternInput): Pattern;
/** Sets oscillator frequency in Hertz. */
declare function freq(pattern: PatternInput): Pattern;
/** Creates a chord symbol pattern to be voiced with \`.voicing()\`. */
declare function chord(pattern: PatternInput): Pattern;
/** Wraps a single value as a constant one-event-per-cycle pattern. */
declare function pure(value: unknown): Pattern;
/** An empty pattern that produces no events. */
declare const silence: Pattern;

// --- Combining & Arrangement ---
/** Plays multiple patterns simultaneously in parallel. */
declare function stack(...patterns: PatternInput[]): Pattern;
/** Concatenates patterns sequentially, one per cycle (alias for \`slowcat\`). */
declare function cat(...patterns: PatternInput[]): Pattern;
/** Plays patterns sequentially within a single cycle (alias for \`fastcat\`). */
declare function seq(...patterns: PatternInput[]): Pattern;
/** Concatenates patterns so all of them fit into a single cycle. */
declare function fastcat(...patterns: PatternInput[]): Pattern;
/** Concatenates patterns so each pattern takes one full cycle. */
declare function slowcat(...patterns: PatternInput[]): Pattern;
/** Arranges \`[cycles, pattern]\` sections sequentially into a full song structure. */
declare function arrange(...sections: [number, PatternInput][]): Pattern;
/** Concatenates \`[weight, pattern]\` sections proportionally within one cycle. */
declare function timeCat(...sections: [number, PatternInput][]): Pattern;
/** Concatenates \`[weight, pattern]\` sections proportionally within one cycle (alias for \`timeCat\`). */
declare function timecat(...sections: [number, PatternInput][]): Pattern;
/** Aligns patterns of different step counts using a shared pulse rate. */
declare function polymeter(...patterns: PatternInput[]): Pattern;
/** Plays patterns simultaneously within the same cycle (alias for \`stack\`). */
declare function polyrhythm(...patterns: PatternInput[]): Pattern;
/** Randomly chooses one of the given patterns each cycle. */
declare function randcat(...patterns: PatternInput[]): Pattern;

// --- Tempo & Playback ---
/** Sets global tempo in cycles per minute (e.g. \`setcpm(120 / 4)\` for 120 BPM in 4/4). */
declare function setcpm(cpm: PatternInput): Pattern;
/** Sets global tempo in cycles per minute (alias for \`setcpm\`). */
declare function setCpm(cpm: PatternInput): Pattern;
/** Sets global tempo in cycles per second. */
declare function setcps(cps: PatternInput): Pattern;
/** Sets global tempo in cycles per second (alias for \`setcps\`). */
declare function setCps(cps: PatternInput): Pattern;
/** Immediately silences all active patterns. */
declare function hush(): void;
/** Applies a transformation function to all active patterns combined. */
declare function all(fn: (p: Pattern) => Pattern): Pattern;
/** Applies a transformation function to each active pattern separately. */
declare function each(fn: (p: Pattern) => Pattern): Pattern;
/** Creates an interactive slider value pattern. */
declare function slider(value: number, min?: number, max?: number, step?: number): Pattern;
/** Registers a custom Pattern method / global transform function. */
declare function register(name: string, fn: (...args: any[]) => Pattern): void;
/** Loads external or local sample maps into Strudel. */
declare function samples(source: string | Record<string, unknown>): Promise<void>;

// --- Continuous Signals & Randomness ---
/** Continuous sine wave signal oscillating between 0 and 1. */
declare const sine: Pattern;
/** Bipolar continuous sine wave signal oscillating between -1 and 1. */
declare const sine2: Pattern;
/** Continuous cosine wave signal oscillating between 0 and 1. */
declare const cosine: Pattern;
/** Bipolar continuous cosine wave signal oscillating between -1 and 1. */
declare const cosine2: Pattern;
/** Continuous sawtooth ramp signal from 0 to 1. */
declare const saw: Pattern;
/** Bipolar continuous sawtooth ramp signal from -1 to 1. */
declare const saw2: Pattern;
/** Inverted sawtooth ramp signal from 1 to 0. */
declare const isaw: Pattern;
/** Bipolar inverted sawtooth ramp signal from 1 to -1. */
declare const isaw2: Pattern;
/** Continuous triangle wave signal oscillating between 0 and 1. */
declare const tri: Pattern;
/** Bipolar continuous triangle wave signal oscillating between -1 and 1. */
declare const tri2: Pattern;
/** Inverted triangle wave signal oscillating between 0 and 1. */
declare const itri: Pattern;
/** Bipolar inverted triangle wave signal oscillating between -1 and 1. */
declare const itri2: Pattern;
/** Continuous square wave signal alternating between 0 and 1. */
declare const square: Pattern;
/** Bipolar continuous square wave signal alternating between -1 and 1. */
declare const square2: Pattern;
/** Continuous random signal between 0 and 1. */
declare const rand: Pattern;
/** Bipolar continuous random signal between -1 and 1. */
declare const rand2: Pattern;
/** Binary random signal (0 or 1 with 50% probability). */
declare const brand: Pattern;
/** Binary random signal returning 1 with the given probability (\`0\`–\`1\`). */
declare function brandBy(probability: PatternInput): Pattern;
/** Random integer signal from \`0\` to \`max - 1\`. */
declare function irand(max: PatternInput): Pattern;
/** Smooth Perlin noise signal between 0 and 1. */
declare const perlin: Pattern;
/** Randomly picks one of the given values on each event. */
declare function choose(...values: unknown[]): Pattern;
/** Randomly picks one of the given values each cycle. */
declare function chooseCycles(...values: unknown[]): Pattern;
/** Randomly picks \`[value, weight]\` pairs weighted by probability on each event. */
declare function wchoose(...pairs: [unknown, number][]): Pattern;
/** Randomly picks \`[value, weight]\` pairs weighted by probability each cycle. */
declare function wchooseCycles(...pairs: [unknown, number][]): Pattern;
/** Generates a sequence of integers from \`0\` to \`count - 1\` over one cycle. */
declare function run(count: PatternInput): Pattern;
`;

/** Builds a dynamic `.d.ts` snippet exposing loaded local/studio sample names. */
export function buildLocalSamplesDts(localSamples: string[]): string {
  if (localSamples.length === 0) {
    return 'type LocalSampleName = never;\n';
  }
  const union = localSamples.map((name) => JSON.stringify(name)).join(' | ');
  return `type LocalSampleName = ${union};\n`;
}

/**
 * Reflects all methods on Strudel's `Pattern.prototype` into a merged
 * `interface Pattern` declaration so every real Strudel method is recognized
 * by Monaco's TypeScript checker while preserving rich JSDoc from `STRUDEL_BASE_DTS`.
 */
export function buildRuntimePatternDts(
  proto: Record<string, unknown> | undefined,
): string {
  if (!proto) return '';

  const documented = new Set<string>();
  for (const match of STRUDEL_BASE_DTS.matchAll(/^\s+([A-Za-z_]\w*)\s*\(/gm)) {
    documented.add(match[1]);
  }

  const extraMethods = Object.getOwnPropertyNames(proto)
    .filter(
      (name) =>
        /^[A-Za-z_$][\w$]*$/.test(name) &&
        name !== 'constructor' &&
        !documented.has(name),
    )
    .sort()
    .map((name) => `  ${name}(...args: any[]): Pattern;`)
    .join('\n');

  return `interface Pattern {\n${extraMethods}\n}\n`;
}

/**
 * Set of Strudel function and `Pattern` method names declared in `STRUDEL_BASE_DTS`.
 * Used to auto-insert `()` and trigger parameter hints when accepting a completion.
 */
export const STRUDEL_CALLABLES: ReadonlySet<string> = (() => {
  const names = new Set<string>();
  for (const match of STRUDEL_BASE_DTS.matchAll(
    /(?:declare function|^\s+)([A-Za-z_]\w*)\s*\(/gm,
  )) {
    names.add(match[1]);
  }
  return names;
})();
