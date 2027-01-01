---

name: sample-instrument
description: Turn a single one-shot WAV into a pitch-calibrated, playable MIDI-style Strudel instrument. Use when extracting a pitched note from reference audio, measuring its frequency with FFT, and calibrating its root pitch for Strudel's superdough sampler.
---

# Sample Instrument

Extract **one clean, silence-bounded note** as a single `.wav` file and pitch-sequence it with `note(...)` in Strudel like a DAW sampler — rather than chopping a multi-bar progression into separate `.wav` files.

## Default Sample Base & Metadata Contract

Before extracting or downloading new audio, check the shared default sample base in `samples/` (grepping `samples/*.yaml`). It provides a curated set of ready-to-use kicks, snares, claps, hats, percussion, basses, synths, guitar, breaks, and FX accessible in any project via `s("<id>")`. Project-local samples in `projects/<song-slug>/samples/` override shared samples with the same ID.

Whenever you add a sample (shared in `samples/` or project-local in `projects/<song-slug>/samples/`), follow this contract:

- **Audio file**: `<id>.wav` using a descriptive, lowercase kebab-case ID (e.g., `bass-moog-c2.wav`, `synth-pluck-c3.wav`). Keep it clean, click-free, and normalized (`44100 Hz` WAV). Shared `samples/*.wav` files are tracked via Git LFS.
- **Metadata sidecar**: `<id>.yaml` next to the `.wav` file (parsed by `src/shared/sampleMetadata.ts`) with `name` and `description`:

```yaml
name: Moog Bass (C2)
description: Rich analog Moog synth bass rooted at C2. Can be pitched across melodies.
```

Include root pitch (for melodic/bass one-shots) or BPM (for loops) in `description` so agents can discover and calibrate samples without re-probing the audio.

## 1. Acquire & Inspect One Silence-Bounded Note

If you don't have reference audio to sample from, you can generate a clean single monophonic note directly with the **`musicgpt`** skill (prompt for `"one single monophonic <instrument> note C3, pure fundamental pitch, short decay into silence, no chords"`).

Inspect any raw `.wav` with `ai-music-studio wav inspect` first — it reports onset/active bounds, true harmonic fundamental `f0` (without getting fooled by louder 2nd/3rd harmonics on brass or missing-fundamental cellos), and automatically warns on **dyads/non-harmonic bleed** or **multiple attacks/bow strokes**:

```sh
ai-music-studio wav inspect /tmp/raw_hit.wav
```

## 2. Trim, Pitch-Calibrate to `C2` (`65.41 Hz`), Normalize & Verify in One Command

- `superdough` computes `transpose = midi - 36` (`note("c2")` = MIDI 36 = `65.41 Hz` plays at `1.0x` speed).
- **Never compensate for an off-pitch sample using `.transpose(...)` in `.strudel`.** Doing so breaks restoring older sample commits from Git history — if a user restores an earlier commit with a different root pitch, it will play out of tune.
- Instead, **always pitch-shift the `.wav` file itself to `C2` (MIDI 36, `65.41 Hz`) at `44100 Hz` before saving** via `ai-music-studio sample save` and committing with `git`.
- Use `ai-music-studio wav prep` to auto-trim, pitch-calibrate, apply fades/EQ, peak-normalize, and verify the output in one step:

```sh
# Auto-trim silence, tune true f0 -> C2 (65.41 Hz), peak-normalize to -1.5 dBFS, and verify
ai-music-studio wav prep /tmp/raw_hit.wav \
  --trim --tune C2 --peak -1.5 -o /tmp/tuned_c2.wav

# Or slice an explicit single hit from a longer file, add gentle presence EQ, and tune to C2 (or D2 for key-tuned percussion)
ai-music-studio wav prep /tmp/raw_hit.wav \
  --start 0.02 --dur 0.93 --treble +2@1200 --tune C2 --peak -2.0 -o /tmp/tuned_c2.wav
```

- Confirm `Pitch: ~65.4 Hz | C2 (MIDI 36)` (`C2 offset: +0st`) and `Status: PASS` in the output.
- In `.strudel`, play the sample directly with `note(...)` and `.cut(1)` (no `.transpose(...)`):

```js
const instrument = note('<b3 e4 d4 a3>').s('<name>').cut(1).gain(0.6);
```

## 3. Sample Cache Gotcha

Strudel caches loaded sample banks in memory by name. If you overwrite an existing `.wav` in `projects/<song-slug>/samples/`, use a new filename or reload the browser monitor so the updated audio is fetched.
