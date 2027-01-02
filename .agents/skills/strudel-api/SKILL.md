---
name: strudel-api
description: Comprehensive reference for the Strudel live-coding API, mini-notation, synthesis, sampling, effects, modulation, pattern transforms, tonal functions, arrangement, and safe live-editing verification. Use whenever writing, editing, iterating on, or debugging `.strudel` tracks.
metadata:
  internal: false
---

# Strudel API Reference

## Tempo, Layering & Arrangement

- **Tempo**: Strudel runs in cycles. For 4/4 time where 1 cycle = 1 bar:

  ```js
  setcpm(128 / 4) // 128 BPM
  ```
- **Layering**: Combine simultaneous parts with `stack(...)`. Define parts as
  named `const` variables so they can be arranged, soloed, or silenced
  (`.hush()`).
- **Arrangement**: Sequence multi-bar sections with
  `arrange([bars, pattern], ...)`, or concatenate with `cat(...)` / `seq(...)`:

  ```js
  arrange(
    [4, intro],
    [4, buildup],
    [8, drop]
  )
  ```

## Mini-Notation

Strings in double quotes (`"..."`) or backticks (`` `...` `` for multi-line) are
parsed as mini-notation. Single quotes (`'...'`) are plain strings.

| Syntax         | Meaning                                                   | Example                           |
| -------------- | --------------------------------------------------------- | --------------------------------- |
| `~` or `-`     | Rest (silence)                                            | `"c1 ~ c1 ~"`                     |
| `[a b]`        | Subdivide step evenly                                     | `"c1 [~ c1]"`                     |
| `<a b c d>`    | Alternate one element per cycle (bar-by-bar)              | `"<f1 db1 eb1 c1>"`               |
| `x*n` / `x/n`  | Speed up (`*`) or slow down (`/`) by `n`                  | `"white*16"`, `"[c d e f]/2"`     |
| `x@n`          | Elongate (temporal weight `n`)                            | `"<[g3,b3,e4]@2 [a3,c3,e4]>"`     |
| `x!n`          | Replicate `n` times without speeding up                   | `"c1!4"`                          |
| `[a,b,c]`      | Polyphony / chords simultaneously                         | `"[f3,ab3,c4,eb4]"`               |
| `x?` / `x?0.2` | Degrade (50% or custom chance of removal)                 | `"hh*8?0.2"`                      |
| `a \| b`       | Random choice per event                                   | `"[c3\|eb3\|g3]"`                 |
| `x(b,s,o)`     | Euclidean rhythm (`beats`, `segments`, optional `offset`) | `"bd(3,8)"`, `"bd(3,8,1)"`        |
| `bank:n`       | Sample index `n` (0-based) or secondary FX param          | `s("mykit:0")`, `.lpf("1000:10")` |

## Sound Sources & Synthesis

- **Basic waveforms**: `sine`, `triangle` (default for `note`), `sawtooth`
  (`saw`), `square`, `supersaw`, `pulse`.
- **Noise**: `white`, `pink`, `brown` (hard to soft), plus `crackle` with
  `.density(0.01–0.5)`. Add pink noise to any oscillator with `.noise(0–1)`.
- **Additive synthesis**: `.partials([1, 0, 0.3, ...])` and `.phases([...])`
  (use `.s("user")` for custom waveforms).
- **Vibrato**: `.vib(hz)` / `.vibrato(hz)` and `.vibmod(semitones)` (shorthand
  `.vib("4:12")`).
- **FM synthesis**: `.fm(index)` / `.fmi()`, `.fmh(harmonicity)`, `.fmattack()`,
  `.fmdecay()`, `.fmsustain()`, `.fmenv("lin"|"exp")`. Up to 8 operators (`fm2`,
  `fmh2`, …) and matrix routing (`fm13`).
- **Wavetables**: Any sample prefixed `wt_` auto-loops as a wavetable; scan with
  `.loopBegin()` / `.loopEnd()`.
- **ZZFX**: `.s("z_sawtooth" | "z_sine" | "z_square" | "z_tan" | "z_noise")`
  with `.curve()`, `.slide()`, `.zmod()`, `.zcrush()`, `.zdelay()`,
  `.pitchJump()`, `.tremolo()`.

## Samples & Sampler Effects

- **Local samples**: Drop audio files into `projects/<name>/samples/`
  (project-scoped) or `samples/` (shared) and play with `s("name")` or
  `s("folder:0")`.
- **Default drum abbreviations** (with `.bank("RolandTR808" | "RolandTR909")`):
  `bd`, `sd`, `rim`, `cp`, `hh`, `oh`, `cr`, `rd`, `ht`, `mt`, `lt`, `sh`, `cb`,
  `tb`, `perc`, `misc`, `fx`.
- **Trim & loop**: `.begin(0–1)`, `.end(0–1)`, `.loop(1)`, `.loopBegin(0–1)`,
  `.loopEnd(0–1)`, `.speed(n)` (negative reverses).
- **Choke & duration**: `.cut(group)` (choke group, e.g. `hh` muting `oh`),
  `.clip(factor)` / `.legato(factor)`.
- **Time-fit & slicing**:
  - `.loopAt(cycles)` / `.fit()` — stretch/speed sample to fit cycle or event
    duration.
  - `.chop(n)` — granularly cut sample into `n` parts.
  - `.striate(n)` — progressive granular slices across loops.
  - `.slice(n, pattern)` — slice into `n` parts (or `[0, .25, .5, .75]`) and
    trigger by index pattern.
  - `.splice(n, pattern)` — like `slice`, but stretches each slice to fit its
    step.
  - `.scrub("0.1 0.5:1.5")` — tape-style scrubbing (`position:speed`).

## Signal Chain & Important Gotchas

Effects run in a fixed order per event (`stretch` → `gain`/ADSR → `lpf` → `hpf`
→ `bpf` → `vowel` → `coarse` → `crush` → `shape` → `distort` → `tremolo` →
`compressor` → `pan` → `phaser` → `postgain` → sends: `dry`, `delay`, `room` →
`orbit` → `duck`).

- **Single-use effects**: Calling the same effect twice (e.g.
  `.lpf(200).lpf(800)`) overrides the first rather than stacking.
- **Orbits (`.orbit(n)`) & Reverb Regeneration Trap**: Delay and reverb share
  one node per orbit (default `1`). Put patterns with different sidechain
  targets or reverb/delay settings on distinct orbits (e.g. `.orbit(2)`).
  **Critical:** Never put conflicting `.roomsize()` / `.size()`, `.roomlp()`,
  `.roomfade()`, `.roomdim()`, or `.iresponse()` values on lanes that share the
  same `.orbit(n)` (including omitting `.roomlp()` on one lane while setting it
  on another — the default is `15000`). Every time alternating events on an
  orbit disagree on those parameters, `superdough` synchronously regenerates a
  stereo convolution impulse response on the main thread (`~8–13 ms` + a new
  `OfflineAudioContext` per call), causing UI frame drops, memory churn, and
  audio clicks. Lanes sharing an orbit may safely vary `.room()` (wet send
  level), but must keep reverb shape parameters identical (or move to separate
  orbits).
- **Continuous vs per-event LFOs**: Signals like `.lpf(sine.range(100, 3000))`
  are sampled when each event triggers. For smooth sweeps on long notes, either
  subdivide with `.seg(16)` or use continuous audio-rate modulators (`lpenv`,
  `penv`, `fmenv`, `tremolo`, `phaser`, `vib`, `duckorbit`).

## Audio Effects

- **Filters**:
  - `.lpf(hz)` / `.cutoff()` + `.lpq(0–50)` / `.resonance()` (shorthand
    `.lpf("1000:10")`)
  - `.hpf(hz)` + `.hpq(0–50)`
  - `.bpf(hz)` + `.bpq(q)`
  - `.ftype("12db" | "ladder" | "24db")` — filter slope/character (`ladder` is
    aggressive)
  - `.vowel("a e i o u")` — formant filter
- **Envelopes**:
  - **Amplitude**: `.attack()`, `.decay()`, `.sustain()`, `.release()` (or
    `.adsr("a:d:s:r")`)
  - **Filter**: `.lpenv(octaves)`, `.lpattack()`, `.lpdecay()`, `.lpsustain()`,
    `.lprelease()` (also `hpenv`, `bpenv`)
  - **Pitch**: `.penv(semitones)`, `.pattack()`, `.pdecay()`, `.prelease()`,
    `.pcurve()`, `.panchor()`
- **Dynamics & Panning**: `.gain()`, `.velocity()`, `.postgain()`,
  `.compressor(db)`, `.pan(0–1)`, `.jux(fn)` (apply `fn` to right channel),
  `.juxBy(width, fn)`.
- **Distortion & Lo-fi**: `.distort(amount)` (shorthand `"8:.4:diode"` for
  `amount:postgain:type`), `.shape()`, `.crush(bits)`, `.coarse(factor)`.
- **Modulation FX**:
  - **Tremolo**: `.tremolo(hz)` / `.tremolosync(cycles)`, `.tremolodepth()`,
    `.tremoloshape("sine"|"tri"|"square"|"saw")`, `.tremoloskew()`,
    `.tremolophase()`
  - **Phaser**: `.phaser(speed)`, `.phaserdepth(0–1)`, `.phasercenter(hz)`,
    `.phasersweep(hz)`
- **Global FX (per orbit)**:
  - **Delay**: `.delay(0–1)` (shorthand `"0.5:0.25:0.6"`), `.delaytime(sec)` /
    `.dt()`, `.delayfeedback(0–0.99)` / `.dfb()`
  - **Reverb**: `.room(0–1)` (shorthand `"0.8:4"`), `.roomsize(0–10)` /
    `.size()`, `.roomfade(sec)`, `.roomlp(hz)`, `.roomdim(hz)`,
    `.iresponse(sample)`
  - **Sidechain ducking**: `.duckorbit(2)` / `.duck("2:3")`, `.duckattack(sec)`,
    `.duckdepth(0–1)`

## Pattern Transforms, Signals & Tonal Functions

- **Time modifiers**: `.fast(n)`, `.slow(n)`, `.early(cyc)`, `.late(cyc)`,
  `.rev()`, `.palindrome()`, `.iter(n)`, `.iterBack(n)`, `.ply(n)`,
  `.segment(n)` / `.seg(n)`, `.swing(subdiv)`, `.swingBy(amt, subdiv)`,
  `.linger(frac)`, `.zoom(s, e)`, `.compress(s, e)`, `.fastGap(n)`,
  `.inside(n, fn)`, `.outside(n, fn)`, `.ribbon(offset, cycles)`,
  `.euclid(p, s)`, `.euclidRot(p, s, r)`, `.euclidLegato(p, s)`.
- **Conditional & structural**: `.every(n, fn)`, `.firstOf(n, fn)`,
  `.lastOf(n, fn)`, `.when(binPat, fn)`, `.chunk(n, fn)`, `.struct("x ~ x ~")`,
  `.mask("<1 0>")`, `.arp("0 1 2")`, `.reset(pat)`, `.restart(pat)`, `.hush()`,
  `.invert()`, `.pick(listOrObj)`, `.pickF(pat, fnList)`, `.inhabit(obj)`,
  `.squeeze(pat, list)`.
- **Continuous signals**: `sine`, `cosine`, `tri`, `saw`, `square`, `rand`,
  `perlin` (0..1; append `2` like `sine2` for -1..1), `irand(n)` (0..n-1),
  `brand`, `brandBy(p)`, `time`. Shape with `.range(min, max)`, `.slow(n)`,
  `.fast(n)`, `.segment(n)`.
- **Tonal helpers**:
  - `.scale("F:minor")` / `.scale("C:major:pentatonic")` — maps `n("0 2 4")` to
    scale degrees (no spaces; use `:` instead).
  - `.transpose(semitones)`, `.scaleTranspose(steps)`, `.add(n)`, `.sub(n)`.
  - `.chord("<Fm9 DbMaj7>").voicing()` — turns chord symbols into voiced notes;
    `.rootNotes(octave)` extracts bass roots.

## Common Pure-Synth Recipes

```js
// Punchy synthesized kick
const kick = note('c1 ~ ~ ~ ~ ~ ~ ~ ~ ~ c1 ~ ~ ~ ~ ~')
  .s('sine')
  .penv(36)
  .pdecay(0.04)
  .decay(0.18)
  .sustain(0)
  .gain(0.9);

// Snare (tonal body + filtered noise snap)
const snare = stack(
  note('~ g2 ~ g2')
    .s('triangle')
    .penv(14)
    .pdecay(0.03)
    .decay(0.1)
    .sustain(0)
    .gain(0.45),
  s('~ white ~ white')
    .bpf(2200)
    .bpq(1.2)
    .hpf(500)
    .decay(0.14)
    .sustain(0)
    .gain(0.45),
);

// Sidechained pad (kick ducks orbit 2)
const pad = note('<[f3,ab3,c4,eb4]>')
  .s('triangle')
  .lpf(1200)
  .room(0.5)
  .orbit(2)
  .gain(0.2);
const ducker = kick.duckorbit(2).duckattack(0.15).duckdepth(0.8);
```

## Timeline Stem Ordering (`.label`)

Use Strudel's built-in `.label(...)` control to organize stems in classic DAW
top-to-bottom order on the song timeline (with zero audio side effects):

- **Canonical group order:** `drums` → `perc` → `bass` → `chords` → `keys` →
  `guitar` → `pads` → `lead` → `strings` → `brass` → `fx` → `vocals` → untagged.
  Common aliases work too (e.g. `kit`, `percussion`, `piano`, `gtr`, `melody`,
  `arp`, `vox`, `sfx`).
- **Group a stack of samples:** `.label("drums")` keeps each sample (`bd`, `sd`,
  `hh`) as its own lane while sorting them together under Drums.
- **Group + custom lane name:** `.label("bass:sub-bass")` (Strudel splits `:`
  into `label` + `activeLabel`) sorts under Bass and displays the lane as
  `sub-bass` instead of `sawtooth` (also matching `--solo`/`--mute`/`--stems`).
- **Colors:** Each lane keeps a distinct palette color on the timeline while its
  left accent bar reflects its DAW group; add `.color("#...")` on any lane to
  override its color.

```js
stack(s('bd*4'), s('~ sd ~ sd'), s('hh*8')).label('drums');
note('c2 g1').s('sawtooth').label('bass:sub-bass');
note('c4 e4 g4').s('piano').label('keys:chords');
note('g5 a5').s('sawtooth').label('lead:arp');
```

## Live-Editing & Verification

The studio server (`src/backend/server.ts`) watches the active `.strudel` file
with `fs.watch` and automatically pushes the updated code to the browser over
SSE within ~150ms of every file save (and reloads `/samples/strudel.json` when
samples change).

- **Never run `curl POST /play` or `play` after editing an already-active
  track.** Saving the file reloads live playback automatically. Only call `play`
  to start playback when nothing is playing or to switch to a different
  project/file.
- **Fast iteration for small tweaks:** For simple numeric/parameter adjustments
  (gain, reverb, attack, filter cutoff, etc.) on a track that is already
  playing, just save the edit and let the watcher hot-reload it—do not add extra
  shell commands or verification round-trips.
- **When to verify:** After larger structural edits, new patterns, or
  mini-notation changes that could introduce a syntax/parse error (or if
  playback stops/sounds wrong), run the fast pure-Node checker (validates
  syntax, Strudel transpiler traps, unknown sample IDs, and silent bars in <0.5s
  with no browser) or check live status:

  ```sh
  ai-music-studio check <project-or-file> --bars 1-32   # pure-Node preflight (<0.5s)
  ai-music-studio status                                # live studio status
  ```

  Inspect the `error` field (and `unknownSounds` / `silentBars` from `check`):
  - If `error` is `null` (or `ok: true`), the edit evaluated cleanly.
  - If `error` contains a JS syntax error, `[mini]` parse error, or runtime
    error, fix it and re-check until clean. Do not leave a track in a broken
    state.
