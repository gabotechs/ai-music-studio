---
name: sample-instrument
description: Turn a single one-shot WAV into a pitch-calibrated, playable MIDI-style Strudel instrument. Use when extracting a pitched note from reference audio, measuring its frequency with FFT, and calibrating its root pitch to C2 for Strudel's superdough sampler.
metadata:
  internal: false
---

# Sample Instrument

Extract **one clean, silence-bounded note** as a single `.wav` file,
pitch-calibrate it to `C2` (`65.41 Hz`), save it into the project, and **let the
human audition it** before committing or building a whole arrangement on top of
it.

## Default Sample Base & Metadata Contract

Before generating or extracting new audio, check the shared default sample base
in `samples/` (grepping `samples/*.yaml`). It provides ready-to-use kicks,
snares, claps, hats, percussion, basses, synths, guitar, breaks, and FX
accessible in any project via `s("<id>")`. Project-local samples in
`~/.ai-music-studio/projects/<song-slug>/samples/` override shared samples with
the same ID.

Whenever you add a sample, follow this contract:

- **Audio file**: `<id>.wav` using lowercase kebab-case (e.g.,
  `bass-moog-c2.wav`, `strings-c2.wav`), click-free, normalized, `44100 Hz` WAV.
- **Metadata sidecar**: `<id>.yaml` next to the `.wav` file with `name` and
  `description`:

```yaml
name: Moog Bass (C2)
description: Rich analog Moog synth bass rooted at C2. Can be pitched across melodies.
```

Include the root pitch (`C2`) in `description` so future edits know it is
already calibrated.

## 1. Acquire & Measure Exact Pitch (`wav info` & `wav peaks`)

If you don't have reference audio to sample from, you have two good options:

- **Real studio-recorded acoustic/orchestral one-shots** (recommended for
  authentic violins, horns, cellos, piano, timpani, etc.): use **`fetch-audio`**
  to search and download clean CC0 `.wav` notes directly from
  `felixroos/dough-samples` (`vcsl.json`, `piano.json`), `sgossner/VSCO-2-CE`,
  or `nbrosowsky/tonejs-instruments` (prefer notes near `C2`–`C3` to minimize
  pitch-shifting).
- **Custom or synthesized one-shots**: generate a single monophonic note near
  **`C2` or `C3`** with the **`musicgpt`** skill using vivid articulation/timbre
  cues (e.g., crisp bow attack, brassy fortissimo blast, woody pluck,
  `"monophonic single note, no chords"`). Avoid sterile
  `"pure fundamental pitch"` wording and avoid generating 2+ octaves above `C2`,
  since heavy `asetrate` downshifts dull attacks and make instruments sound
  alike.
- **Never write custom Python scripts** (e.g., NumPy/SciPy DSP synthesizers or
  custom analysis scripts) to synthesize, process, or analyze samples. Stick
  exclusively to the project's tools (`fetch-audio`, `musicgpt`, `chop-audio`,
  `ffmpeg`, and `ai-music-studio wav`).

Inspect envelope timing and FFT peaks (with exact `-> C2 ratio`) using the
built-in deterministic CLI (both accept multiple files in a single call):

```sh
ai-music-studio wav info /tmp/raw_hit.wav
ai-music-studio wav peaks /tmp/raw_hit.wav
```

- Use `Timing:` (`start`, `peak`, `end`) and `Envelope:` to pick clean `-ss` /
  `-t` trim bounds (`wav info --start <sec> --dur <sec>` probes a slice
  directly).
- Read `Peaks:` to pick the fundamental `f0` (lowest harmonic in the
  `1f, 2f, 3f...` series) and note its `-> C2 ratio`.

## 2. Trim, Pitch-Calibrate to `C2` (`65.41 Hz`), & Normalize

- `superdough` computes `transpose = midi - 36` (`note("c2")` = MIDI 36 =
  `65.41 Hz` plays at `1.0x` speed).
- **Never compensate for an off-pitch sample using `.transpose(...)` in
  `.strudel`.** Always pitch-shift the `.wav` file itself to `C2` (`65.41 Hz`)
  at `44100 Hz`, then normalize peak headroom:

```sh
# Slice, pitch-shift via asetrate using the exact C2 ratio from `wav peaks`, and apply click-free fades
ffmpeg -y -ss <start_sec> -t <dur_sec> -i /tmp/raw_hit.wav \
  -af "asetrate=44100*<ratio>,aresample=44100,afade=t=in:st=0:d=0.005,afade=t=out:st=<out_dur_minus_0.04>:d=0.04" \
  -ar 44100 -ac 1 /tmp/tuned_raw.wav

# Exact 1-pass peak normalization to -1.5 dBFS
ai-music-studio wav normalize /tmp/tuned_raw.wav --peak -1.5 -o /tmp/tuned_c2.wav
```

- Confirm the calibrated file is non-silent, non-clipping, and tuned to `C2`
  (`~65.4 Hz`, `ratio ≈ 1.000`) with `ai-music-studio wav info` and
  `ai-music-studio wav peaks`.

## 3. Save to Project & Ask the Human to Audition

Save the calibrated `.wav` to the working tree (do **not** commit yet):

```sh
ai-music-studio sample save <name> /tmp/tuned_c2.wav -p <project> -d "<Instrument> one-shot tuned to C2"
```

**Prompt the human to play `<name>` in the Studio UI** (or in a quick test
pattern) and confirm the tone, attack, and tuning sound right before committing
or building more parts around it.

In `.strudel`, play the calibrated sample directly with `note(...)` and
`.cut(1)` (no `.transpose(...)`):

```js
const instrument = note('<b3 e4 d4 a3>').s('<name>').cut(1).gain(0.6);
```
