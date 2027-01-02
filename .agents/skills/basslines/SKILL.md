---
name: basslines
description: Write, layer, and mix basslines in Strudel for AI Music Studio. Use when building a track's bass foundation or balancing low-end gain against a melody.
metadata:
  internal: false
---

# Basslines

## Strudel Conventions

- Set tempo as `setcpm(BPM / 4)` (1 cycle = 1 bar of 4/4) and map bar-by-bar
  chord roots in `< ... >`.
- Define bass parts as named `const` layers so they can be soloed or tweaked
  independently.
- For synthesized bass, pair a filtered mid layer (`sawtooth`/`square` +
  `lpf`/`lpq`) with a clean sub layer (`.sub(12).s("sine")`), keeping each layer
  around `gain(0.35–0.55)`.
- For sampled bass (from reference audio or generated locally with the
  **`musicgpt`** skill, e.g., a sustained Reese or 808), use the
  **`sample-instrument`** skill (`.agents/skills/sample-instrument/SKILL.md`) to
  extract a single one-shot `.wav`, measure `f0`, and pitch-tune it to `C2`
  (`65.41 Hz`) before committing.
- Keep sampled bass around `gain(0.5–0.65)` when layered with melodies so the
  low end doesn't mask upper parts.

## Audition with the Human

Save `track.strudel` (the running studio re-evaluates automatically), check
`ai-music-studio status` for evaluation errors, and **prompt the human to
listen** for pocket, low-end balance against the melody, and click-free
attacks/releases before committing.
