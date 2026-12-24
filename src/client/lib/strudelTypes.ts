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
  | 'sine' | 'triangle' | 'sawtooth' | 'square' | 'supersaw'
  | 'white' | 'pink' | 'brown'
  | 'bd' | 'sd' | 'hh' | 'oh' | 'cp' | 'rim' | 'lt' | 'mt' | 'ht' | 'cr' | 'rd' | 'cb'
  | 'gm_piano' | 'gm_epiano1' | 'gm_acoustic_bass' | 'gm_electric_bass_finger'
  | 'gm_synth_bass_1' | 'gm_string_ensemble_1' | 'gm_pad_warm';

type SoundName = LocalSampleName | BuiltinSynth | (string & {});

interface Pattern {
  // --- Sound & Sample Playback ---
  /** Sets the synth or sample name (alias for \`.sound()\`). */
  s(sound: SoundName | Pattern): Pattern;
  /** Sets the synth or sample name. */
  sound(sound: SoundName | Pattern): Pattern;
  /** Sets event pitches using note names (e.g. \`"c3 eb3 g3"\`) or MIDI numbers. */
  note(notes: PatternInput): Pattern;
  /** Selects a sample variation index or scale degree. */
  n(index: PatternInput): Pattern;
  /** Selects a drum machine or instrument bank (e.g. \`"RolandTR808"\`, \`"RolandTR909"\`). */
  bank(name: string | Pattern): Pattern;
  /** Multiplies event duration; \`1\` matches the exact slot length without overlap. */
  clip(factor: number | Pattern): Pattern;
  /** Assigns a choke group so new events cut off previous ones in the same group. */
  cut(group: number | Pattern): Pattern;
  /** Starts sample playback at a normalized position (\`0\` to \`1\`). */
  begin(pos: number | Pattern): Pattern;
  /** Ends sample playback at a normalized position (\`0\` to \`1\`). */
  end(pos: number | Pattern): Pattern;
  /** Changes sample playback speed and pitch (negative plays in reverse). */
  speed(rate: number | Pattern): Pattern;
  /** Time-stretches a sample to fit the given number of cycles. */
  loopAt(cycles: number | Pattern): Pattern;
  /** Slices a sample into \`count\` equal parts and plays them in the given order. */
  slice(count: number, pattern: PatternInput): Pattern;
  /** Like \`.slice()\`, but adjusts playback speed to fit each slice. */
  splice(count: number, pattern: PatternInput): Pattern;
  /** Granularly chops each sample event into \`count\` sequential grains. */
  chop(count: number | Pattern): Pattern;

  // --- Gain & Mixing ---
  /** Controls output volume (typically \`0\` to \`1\`, default \`0.8\`). */
  gain(level: PatternInput): Pattern;
  /** Scales note velocity (multiplies with \`.gain()\`). */
  velocity(amount: number | Pattern): Pattern;
  /** Applies gain after effects processing. */
  postgain(level: number | Pattern): Pattern;
  /** Stereo panning from \`0\` (left) to \`1\` (right), with \`0.5\` centered. */
  pan(pos: number | Pattern): Pattern;
  /** Routes audio to a separate effect bus (prevents shared reverb/delay bleed). */
  orbit(bus: number | Pattern): Pattern;
  /** Sidechain-ducks the target orbit(s) whenever this pattern triggers (e.g. \`2\` or \`"2:3"\`). */
  duck(bus: PatternInput): Pattern;
  /** Sidechain-ducks the target orbit whenever this pattern triggers. */
  duckorbit(bus: PatternInput): Pattern;
  /** Sets the depth (\`0\`–\`1\`) of sidechain ducking on \`.duckorbit()\`. */
  duckdepth(amount: number): Pattern;
  /** Sets the recovery time in seconds for \`.duckorbit()\`. */
  duckattack(seconds: number): Pattern;
  /** Dynamics compressor threshold (or \`"threshold:ratio:knee:attack:release"\` string). */
  compressor(params: number | string | Pattern): Pattern;
  /** Dynamics compressor ratio. */
  compressorRatio(ratio: number | Pattern): Pattern;
  /** Dynamics compressor knee in dB. */
  compressorKnee(knee: number | Pattern): Pattern;
  /** Dynamics compressor attack time in seconds. */
  compressorAttack(seconds: number | Pattern): Pattern;
  /** Dynamics compressor release time in seconds. */
  compressorRelease(seconds: number | Pattern): Pattern;

  // --- Filters ---
  /** Low-pass filter cutoff frequency in Hz. */
  lpf(freq: number | Pattern): Pattern;
  /** High-pass filter cutoff frequency in Hz. */
  hpf(freq: number | Pattern): Pattern;
  /** Band-pass filter center frequency in Hz. */
  bpf(freq: number | Pattern): Pattern;
  /** Low-pass filter resonance (Q factor). */
  lpq(resonance: number | Pattern): Pattern;
  /** High-pass filter resonance (Q factor). */
  hpq(resonance: number | Pattern): Pattern;
  /** Low-pass filter envelope modulation depth (in octaves). */
  lpenv(depth: number | Pattern): Pattern;
  /** Low-pass filter envelope attack time in seconds. */
  lpa(seconds: number | Pattern): Pattern;
  /** Low-pass filter envelope decay time in seconds. */
  lpd(seconds: number | Pattern): Pattern;
  /** Low-pass filter envelope sustain level (\`0\`–\`1\`). */
  lps(level: number | Pattern): Pattern;
  /** Low-pass filter envelope release time in seconds. */
  lpr(seconds: number | Pattern): Pattern;
  /** Applies a formant filter (\`"a"\`, \`"e"\`, \`"i"\`, \`"o"\`, \`"u"\`). */
  vowel(formant: string | Pattern): Pattern;

  // --- Envelopes ---
  /** Amplitude envelope attack time in seconds. */
  attack(seconds: number | Pattern): Pattern;
  /** Amplitude envelope decay time in seconds. */
  decay(seconds: number | Pattern): Pattern;
  /** Amplitude envelope sustain level (\`0\`–\`1\`). */
  sustain(level: number | Pattern): Pattern;
  /** Amplitude envelope release time in seconds. */
  release(seconds: number | Pattern): Pattern;
  /** Shorthand \`"attack:decay:sustain:release"\` amplitude envelope. */
  adsr(env: string | Pattern): Pattern;

  // --- Effects ---
  /** Reverb send level (\`0\`–\`1\`). */
  room(amount: number | Pattern): Pattern;
  /** Reverb room size / decay length. */
  roomsize(size: number | Pattern): Pattern;
  /** Delay send level (\`0\`–\`1\`). */
  delay(amount: number | Pattern): Pattern;
  /** Delay time in seconds (or cycle fraction). */
  delaytime(seconds: number | Pattern): Pattern;
  /** Delay feedback amount (\`0\` to \`< 1\`). */
  delayfeedback(amount: number | Pattern): Pattern;
  /** Applies soft/hard clipping distortion. */
  distort(amount: number | Pattern): Pattern;
  /** Bitcrusher effect (lower values = harsher lo-fi grit, e.g. \`4\`–\`8\`). */
  crush(bits: number | Pattern): Pattern;
  /** Sample-rate reduction factor. */
  coarse(factor: number | Pattern): Pattern;
  /** Phaser effect modulation rate in Hz. */
  phaser(rate: number | Pattern): Pattern;
  /** FM synthesis modulation index. */
  fm(index: number | Pattern): Pattern;
  /** FM synthesis harmonicity ratio (modulator/carrier frequency ratio). */
  fmh(ratio: number | Pattern): Pattern;
  /** Vibrato LFO rate in Hz. */
  vib(rate: number | Pattern): Pattern;

  // --- Time & Pattern Transforms ---
  /** Speeds up a pattern by the given factor. */
  fast(factor: number | Pattern): Pattern;
  /** Slows down a pattern by the given factor. */
  slow(factor: number | Pattern): Pattern;
  /** Shifts a pattern earlier in time by the given fraction of a cycle. */
  early(cycles: number | Pattern): Pattern;
  /** Shifts a pattern later in time by the given fraction of a cycle. */
  late(cycles: number | Pattern): Pattern;
  /** Reverses the order of events within each cycle. */
  rev(): Pattern;
  /** Plays the original pattern on the left channel and \`fn(pattern)\` on the right. */
  jux(fn: (p: Pattern) => Pattern): Pattern;
  /** Like \`.jux()\`, with adjustable stereo width (\`0\` = mono, \`1\` = full stereo). */
  juxBy(width: number, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` to the pattern every \`cycles\` cycles. */
  every(cycles: number, fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` with a 50% probability. */
  sometimes(fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` with a 75% probability. */
  often(fn: (p: Pattern) => Pattern): Pattern;
  /** Applies \`fn\` with a 25% probability. */
  rarely(fn: (p: Pattern) => Pattern): Pattern;
  /** Randomly drops 50% of events. */
  degrade(): Pattern;
  /** Randomly drops events with the given probability (\`0\`–\`1\`). */
  degradeBy(amount: number): Pattern;
  /** Distributes \`pulses\` evenly across \`steps\` using a Euclidean rhythm. */
  euclid(pulses: number, steps: number): Pattern;
  /** Superimposes a time-shifted and transformed copy of the pattern. */
  off(time: number, fn: (p: Pattern) => Pattern): Pattern;
  /** Layers transformed copies of the pattern on top of the original. */
  superimpose(...fns: ((p: Pattern) => Pattern)[]): Pattern;
  /** Applies a boolean rhythmic structure (\`t\` / \`~\`) to the pattern. */
  struct(pattern: PatternInput): Pattern;
  /** Silences events where the mask pattern is \`0\` or \`~\`. */
  mask(pattern: PatternInput): Pattern;
  /** Applies swing timing to every second subdivision. */
  swing(subdivisions: number): Pattern;
  /** Repeats each event \`repeats\` times within its original duration. */
  ply(repeats: number | Pattern): Pattern;

  // --- Harmony & Math ---
  /** Maps scale degrees from \`n()\` to notes in the given scale (e.g. \`"C:minor"\`). */
  scale(name: string | Pattern): Pattern;
  /** Transposes notes by semitones or interval. */
  transpose(semitones: number | string | Pattern): Pattern;
  /** Adds a value (e.g. semitones or scale degrees) to the pattern. */
  add(value: number | Pattern): Pattern;
  /** Subtracts a value from the pattern. */
  sub(value: number | Pattern): Pattern;
  /** Converts \`chord()\` symbols into playable note voicings. */
  voicing(): Pattern;

  // --- Signal Helpers ---
  /** Scales a \`0\`–\`1\` signal linearly to \`[min, max]\`. */
  range(min: number, max: number): Pattern;
  /** Scales a \`0\`–\`1\` signal exponentially to \`[min, max]\` (ideal for filter frequencies). */
  rangex(min: number, max: number): Pattern;
  /** Samples a continuous signal into \`steps\` discrete events per cycle. */
  segment(steps: number): Pattern;

  // --- Tempo & Debug ---
  /** Sets the tempo of this pattern in cycles per minute. */
  cpm(value: number): Pattern;
  /** Sets the tempo of this pattern in cycles per second. */
  cps(value: number): Pattern;
  /** Logs pattern events to the browser console as they trigger. */
  log(): Pattern;
}

// Strudel transpiles double-quoted and template strings into mini-notation Patterns,
// allowing Pattern methods like \`"0.1 0.2".fast(4)\` to be chained directly on strings.
interface String extends Omit<Pattern, 'slice' | 'sub'> {}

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
/** An empty pattern that produces no events. */
declare const silence: Pattern;

// --- Combining & Arrangement ---
/** Plays multiple patterns simultaneously in parallel. */
declare function stack(...patterns: Pattern[]): Pattern;
/** Concatenates patterns sequentially, one per cycle (alias for \`slowcat\`). */
declare function cat(...patterns: Pattern[]): Pattern;
/** Plays patterns sequentially within a single cycle (alias for \`fastcat\`). */
declare function seq(...patterns: PatternInput[]): Pattern;
/** Concatenates patterns so all of them fit into a single cycle. */
declare function fastcat(...patterns: Pattern[]): Pattern;
/** Concatenates patterns so each pattern takes one full cycle. */
declare function slowcat(...patterns: Pattern[]): Pattern;
/** Arranges \`[cycles, pattern]\` sections sequentially into a full song structure. */
declare function arrange(...sections: [number, Pattern][]): Pattern;

// --- Tempo & Playback ---
/** Sets global tempo in cycles per minute (e.g. \`setcpm(120 / 4)\` for 120 BPM in 4/4). */
declare function setcpm(cpm: number): void;
/** Sets global tempo in cycles per second. */
declare function setcps(cps: number): void;
/** Immediately silences all active patterns. */
declare function hush(): void;
/** Loads external or local sample maps into Strudel. */
declare function samples(source: string | Record<string, unknown>): Promise<void>;

// --- Continuous Signals & Randomness ---
/** Continuous sine wave signal oscillating between 0 and 1. */
declare const sine: Pattern;
/** Continuous cosine wave signal oscillating between 0 and 1. */
declare const cosine: Pattern;
/** Continuous sawtooth ramp signal from 0 to 1. */
declare const saw: Pattern;
/** Continuous triangle wave signal oscillating between 0 and 1. */
declare const tri: Pattern;
/** Continuous square wave signal alternating between 0 and 1. */
declare const square: Pattern;
/** Continuous random signal between 0 and 1. */
declare const rand: Pattern;
/** Random integer signal from \`0\` to \`max - 1\`. */
declare function irand(max: number): Pattern;
/** Smooth Perlin noise signal between 0 and 1. */
declare const perlin: Pattern;
/** Randomly picks one of the given values on each event. */
declare function choose(...values: unknown[]): Pattern;
/** Generates a sequence of integers from \`0\` to \`count - 1\` over one cycle. */
declare function run(count: number): Pattern;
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
