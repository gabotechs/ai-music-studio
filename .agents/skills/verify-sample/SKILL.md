---

name: verify-sample
description: Verify edited or recorded audio samples for adequate volume, audibility, intended sound character, and pitch calibration before committing them.
---

# Verify Sample

**Always run this skill after generating (`musicgpt`), processing, or recording any `.wav` sample** (trimming, normalizing, filtering, pitching, or chopping) and **before committing it**. Never assume an `ffmpeg` or `musicgpt` command produced a ready-to-use sample just because it exited with code `0` — raw generations often clip at `0.0 dBFS` with extra tails, and aggressive filters like `silenceremove` can silently truncate a kick or erase a quiet hi-hat.

> **Versioning & metadata:** See the **`sample-versioning`** skill (`.agents/skills/sample-versioning/SKILL.md`) for the source of truth on on-disk layout (`<id>.wav` + `<id>.yaml`), metadata sidecars, saving samples with `ai-music-studio sample save`, and committing/reverting project tracks & samples with Git. Always process edits into a temporary `.wav`, verify it with this skill, and only save/commit once it passes.

---

## Verify a Sample (`ai-music-studio wav inspect`)

Run the built-in CLI WAV inspector on one or more `.wav` files (typically your temporary processed `.wav` before saving/committing, or existing `.wav` files in a project):

```sh
ai-music-studio wav inspect /path/to/processed.wav
```

Or inspect all `.wav` files in a project's samples directory at once:

```sh
ai-music-studio wav inspect ~/.ai-music-studio/projects/<project>/samples/*.wav
```

### What to Check in the Output

1. **Status (`PASS` / `WARN` / `FAIL`)**:
   - `FAIL` if empty, truncated (`< 20 ms`), or effectively silent (`peak < -45 dBFS`). **Do not commit** — discard the temporary `.wav` and retry with gentler parameters (or revert to a previous version per `sample-versioning`).
   - `WARN` if too quiet (`peak < -20 dBFS`) or clipping (`peak >= -0.3 dBFS`).
2. **Volume & Envelope**:
   - Target peak around `-6 dBFS` to `-1 dBFS` for one-shots.
   - Check the ASCII `Envelope` to confirm the attack and decay are intact (not chopped off at the start or end).
3. **Sound Character (`Spectrum` & `Centroid`)**:
   - **Kick / Bass**: Energy concentrated in `Sub` + `Low` (`< 300 Hz`), low centroid.
   - **Hi-hat / Shaker**: Energy concentrated in `High` + `Air` (`> 2 kHz`), high ZCR and centroid.
   - **Clap / Snare**: Balanced `Mid` + `High` with a sharp transient (high crest factor).
   - If the spectrum doesn't match the intended sound, you may have cropped the wrong segment or over-filtered it.
4. **Pitch (`Pitch` & `Peaks` lines)**:
   - For tonal/melodic samples (`Confidence: HIGH (tonal)`), check the detected **MIDI note**, **`C2 offset`**, and any **non-harmonic dyad** or **multiple-attack** warnings. Use `ai-music-studio wav prep` to trim, pitch-calibrate to `C2`, normalize, and verify in one command.
   - **Always pitch-tune the `.wav` file itself to `C2` (MIDI 36, `65.41 Hz`) so `C2 offset: +0st` before committing** — never rely on `.transpose(...)` in `.strudel`, because switching between sample versions in the UI will break tuning if versions don't share the same root pitch.
   - Include the verified root pitch (`C2`) in the sample description (`-d`) and Git commit message when committing.
