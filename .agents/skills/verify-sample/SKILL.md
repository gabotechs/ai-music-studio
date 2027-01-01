---

name: verify-sample
description: Verify edited or recorded audio samples for adequate volume, audibility, intended sound character, and pitch calibration before committing them.
---

# Verify Sample

**Always run this skill after generating (`musicgpt`), processing, or recording any `.wav` sample** (trimming, normalizing, filtering, pitching, or chopping) and **before committing it**. Never assume an `ffmpeg` or `musicgpt` command produced a ready-to-use sample just because it exited with code `0` — raw generations often clip at `0.0 dBFS` with extra tails, contain chords/double-hits, or suffer from aggressive filters like `silenceremove` silently truncating an attack.

> **Versioning & metadata:** See the **`sample-versioning`** skill (`.agents/skills/sample-versioning/SKILL.md`) for the source of truth on on-disk layout (`<id>.wav` + `<id>.yaml`), metadata sidecars, saving samples with `ai-music-studio sample save`, and committing/reverting project tracks & samples with Git. Always process edits into a temporary `.wav`, verify it with this skill, and only save/commit once it passes.

---

## Verify a Sample (`ai-music-studio wav info` & `wav peaks`)

Run the built-in deterministic CLI helpers on one or more `.wav` files (typically your temporary processed `.wav` before saving/committing, or existing `.wav` files in a project):

```sh
ai-music-studio wav info /path/to/processed.wav
ai-music-studio wav peaks /path/to/processed.wav   # for pitched/melodic samples
```

Or inspect all `.wav` files in a project's samples directory at once:

```sh
ai-music-studio wav info ~/.ai-music-studio/projects/<project>/samples/*.wav
```

### What to Check in the Output

1. **Status (`PASS` / `WARN` / `FAIL`)** _(objective level/duration checks only)_:
   - `FAIL` if empty, truncated (`< 20 ms`), or effectively silent (`peak < -45 dBFS`). **Do not commit** — discard the temporary `.wav` and retry with gentler parameters (or revert to a previous version per `sample-versioning`).
   - `WARN` if too quiet (`peak < -20 dBFS`) or clipping (`peak >= -0.3 dBFS`). Use `ai-music-studio wav normalize <in> --peak -1.5 -o <out>` for exact 1-pass peak normalization.
2. **Volume, Timing & Envelope**:
   - Target peak around `-6 dBFS` to `-1 dBFS` for one-shots.
   - Check `Timing:` (`start`, `peak`, `85%`, `end`) and the timestamped `Envelope:` to confirm the attack isn't sluggish or clipped and there aren't unwanted secondary hits or long silent tails.
3. **Sound Character (`Spectrum` & `Centroid`)**:
   - **Kick / Bass**: Energy concentrated in `Sub` + `Low` (`< 300 Hz`), low centroid.
   - **Hi-hat / Shaker**: Energy concentrated in `High` + `Air` (`> 2 kHz`), high ZCR and centroid.
   - **Clap / Snare**: Balanced `Mid` + `High` with a sharp transient (high crest factor).
4. **Pitch & Harmonic Purity (`wav peaks`)**:
   - For tonal/melodic samples, inspect the deduplicated harmonic table (`Peaks:`) and time slices (`Slices:`) to confirm a clean single-note harmonic series rooted at **`C2` (`~65.41 Hz`, `-> C2 ratio ≈ 1.000`)** with no clashing non-harmonic dyads.
   - **Always pitch-tune the `.wav` file itself to `C2` (MIDI 36, `65.41 Hz`) before committing** — never rely on `.transpose(...)` in `.strudel`, because switching between sample versions in the UI will break tuning if versions don't share the same root pitch.
   - Include the verified root pitch (`C2`) in the sample description (`-d`) and Git commit message when committing.
