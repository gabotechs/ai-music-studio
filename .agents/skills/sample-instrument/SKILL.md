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

## 1. Acquire & Inspect Timing + Spectral Peaks

If you don't have reference audio to sample from, generate a clean single monophonic note directly with the **`musicgpt`** skill (prompt for `"one single monophonic <instrument> note C3, pure fundamental pitch, short decay into silence, no chords"`).

Inspect envelope timing, volume, and deduplicated FFT peaks (including early/mid/late time slices and exact `-> C2 ratio`) with the built-in CLI:

```sh
ai-music-studio wav info /tmp/raw_hit.wav
ai-music-studio wav peaks /tmp/raw_hit.wav
```

- Check `Timing:` (`start`, `peak`, `85%`, `end`) and `Envelope:` to spot sluggish attacks or multiple hits/strokes (`wav info --start <sec> --dur <sec>` probes candidate slices in-place).
- Check `Peaks:` and `Slices:` to identify the **true fundamental `f0`** (harmonic series `1f, 2f, 3f, 4f...` rather than locking onto a louder 2nd/3rd harmonic) and spot any non-harmonic dyads/chords (e.g. a fifth dyad missing `5f`/`7f` or a wolf tone entering mid-decay). If a generated raw sample is a chord or unusable, regenerate it with a tighter prompt before spending time tuning it.

## 2. Slice, Pitch-Calibrate to `C2` (`65.41 Hz`), & Normalize

- `superdough` computes `transpose = midi - 36` (`note("c2")` = MIDI 36 = `65.41 Hz` plays at `1.0x` speed).
- **Never compensate for an off-pitch sample using `.transpose(...)` in `.strudel`.** Doing so breaks restoring older sample commits from Git history — if a user restores an earlier commit with a different root pitch, it will play out of tune.
- Instead, **always pitch-shift the `.wav` file itself to `C2` (MIDI 36, `65.41 Hz`) at `44100 Hz`** using the exact `-> C2 ratio` printed by `ai-music-studio wav peaks`, then peak-normalize cleanly:

```sh
# Slice, optional EQ/notch, pitch-shift via asetrate using the exact C2 ratio from `wav peaks`, and apply click-free fades
ffmpeg -y -ss <start_sec> -t <dur_sec> -i /tmp/raw_hit.wav \
  -af "asetrate=44100*<ratio>,aresample=44100,afade=t=in:st=0:d=0.005,afade=t=out:st=<out_dur_minus_0.04>:d=0.04" \
  -ar 44100 -ac 1 /tmp/tuned_raw.wav

# Exact 1-pass peak normalization to -1.5 dBFS
ai-music-studio wav normalize /tmp/tuned_raw.wav --peak -1.5 -o /tmp/tuned_c2.wav
```

- Re-verify levels and pitch with `ai-music-studio wav info /tmp/tuned_c2.wav` and `ai-music-studio wav peaks /tmp/tuned_c2.wav` (confirm `~65.4 Hz | C2` with `ratio ≈ 1.000`, `Status: PASS`) before saving via `ai-music-studio sample save` and committing with `git`.
- In `.strudel`, play the sample directly with `note(...)` and `.cut(1)` (no `.transpose(...)`):

```js
const instrument = note('<b3 e4 d4 a3>').s('<name>').cut(1).gain(0.6);
```

## 3. Sample Cache Gotcha

Strudel caches loaded sample banks in memory by name. If you overwrite an existing `.wav` in `projects/<song-slug>/samples/`, use a new filename or reload the browser monitor so the updated audio is fetched.
