---
name: verify-sample
description: Run deterministic sanity checks (silence, clipping, duration, pitch calibration) on new or edited .wav samples, save them to the project working tree, and prompt the human to audition them in the Studio UI before committing.
metadata:
  internal: false
---

# Verify Sample (Human-in-the-Loop)

**Humans judge sound — agents never do.** Agents have no ears and must not run
heuristic scripts or perceptual AI judges to decide whether a sample or mix
"sounds good." Your job is to do fast, deterministic technical prep, save the
candidate into the project working tree, and **prompt the human to listen and
give the green light**.

> **Saving vs. committing:** See the **`sample-versioning`** skill
> (`.agents/skills/sample-versioning/SKILL.md`). Saving with
> `ai-music-studio sample save` writes `<id>.wav` + `<id>.yaml` to the working
> tree and immediately pushes the sample into the Studio UI sidebar without
> creating a Git commit.

---

## Fast Iteration Loop

Keep loops short — prep 1–3 samples at a time and check in with the human right
away instead of silently regenerating and self-grading.

### 1. Deterministic Mechanical Check Only

Run the factual CLI helpers on your temporary processed `.wav` files (both
`wav info` and `wav peaks` accept multiple file paths in one invocation) to
catch broken exports and calibrate pitch:

```sh
ai-music-studio wav info /tmp/candidate.wav [/tmp/candidate2.wav ...]
ai-music-studio wav peaks /tmp/candidate.wav [/tmp/candidate2.wav ...]   # for pitched/melodic instruments
```

Only check hard technical facts:

- **Not empty / not silent**: confirm `durationSec` is sensible and `silent` is
  `false`.
- **Not clipping & sensible headroom**: normalize with
  `ai-music-studio wav normalize /tmp/candidate.wav --peak -1.5 -o /tmp/candidate-norm.wav`
  if peak is too hot (`>= -0.3 dBFS`) or too quiet (`< -18 dBFS`).
- **Pitch-calibrated to `C2` (`65.41 Hz`)** for melodic/bass instruments: use
  the `-> C2 ratio` from `wav peaks` to pitch-shift the `.wav` itself to `C2`
  (see **`sample-instrument`**) rather than using `.transpose(...)` in
  `.strudel`.

**Never write or run custom Python scripts** (no `.py` files or `python3 -c`
one-liners for synthesis, DSP, parsing, or analysis) and do **not** call
`musicgpt ask` to judge timbre, realism, or musical quality. Use only the
project's built-in CLI tools and documented audio utilities (`ffmpeg`,
`ffprobe`, `yt-dlp`, `musicgpt`).

### 2. Save to the Working Tree & Prompt the Human to Listen

Save the prepared `.wav` into the project so it appears live in the Studio UI:

```sh
ai-music-studio sample save <id> /tmp/candidate-norm.wav -p <project> -d "<short description, include C2 if pitched>"
```

Then **stop and ask the human to audition it** in the **Project Samples**
sidebar (or in live playback) and give feedback:

- Tell them which sample ID(s) were saved and what they're meant to be.
- Ask how they sound and whether to keep/commit them, tweak trim/tuning/EQ, or
  regenerate with a different prompt.

### 3. Wait for the Human's Green Light

- **If the human wants changes:** iterate quickly on that specific feedback and
  re-save to the working tree for another quick listen.
- **Only commit with `git` once the human approves the sound** (or explicitly
  asks to commit).
