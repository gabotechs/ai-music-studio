---
name: musicgpt
description: Use the local `musicgpt` CLI within AI Music Studio workflows to generate `.wav` samples, one-shots, loops, vocals, or remixes for Strudel tracks. Defers general CLI installation, flags, models, and daemon usage to the upstream MusicGPT skill.
metadata:
  internal: false
---

# MusicGPT (AI Music Studio Workflow)

AI Music Studio uses the local
**[MusicGPT](https://github.com/gabotechs/MusicGPT)** CLI
([crates.io](https://crates.io/crates/musicgpt)) to generate `.wav` audio from
text, lyrics, or reference audio prompts (and to isolate stems via
`musicgpt extract`).

- **Upstream skill & CLI reference:** Read the
  [upstream `musicgpt` skill](https://github.com/gabotechs/MusicGPT/blob/main/.agents/skills/musicgpt/SKILL.md)
  (or run `musicgpt --help` and `musicgpt models`) for installation
  (`cargo install musicgpt`), GPU features, subcommands, flags, model downloads,
  daemon management, and general CLI gotchas.
- This file only covers **AI Music Studio-specific rules and Strudel sample
  conventions**.

> **Humans judge sound:** Although upstream MusicGPT includes `musicgpt ask`, do
> **not** use `musicgpt ask` to judge whether generated samples, one-shots, or
> mixes sound good. Do quick deterministic prep (trim, tune to `C2`, normalize),
> save to the project working tree, and prompt the human to listen in the Studio
> UI.

## Studio Sample & Loop Conventions

> **Model restriction — ONLY `stable-audio-3` for samples:** When generating
> samples, one-shots, drum hits, or playable instrument notes, **ONLY** use
> `stable-audio-3-medium` (recommended) or `stable-audio-3-small`. Do **not**
> use `magenta-rt2-*`, `ace-music-v1-flash`, or `ace-step-1.5-turbo` for sample
> generation — those models are built for streaming or full-song generation and
> are not valid for short samples (e.g., `ace-step-1.5-turbo` rejects sub-second
> durations and enforces a 5.12s minimum).

```sh
# One-shots, drums, and single instrument notes (recommended: stable-audio-3-medium + --secs 1)
musicgpt "single punchy tight DnB kick drum one-shot hit, dry studio sample, silence after, no other instruments" \
  --model stable-audio-3-medium --secs 1 --seed 101 -o /tmp/kick.wav

# Multi-bar loops, breaks, or sustained pads (only use longer --secs when you genuinely need a loop or long sustain)
musicgpt "solo acoustic jungle breakbeat loop, crisp snare and hi-hats, no bass, no synth, no melody, 174 bpm" \
  --model stable-audio-3-medium --secs 10 --seed 174 -o /tmp/break.wav
```

- **Use `stable-audio-3-medium` with `--secs 1` (or sub-second like
  `--secs 0.8`) for samples**: Between the two valid `stable-audio-3` models,
  `stable-audio-3-medium` produces cleaner, higher-fidelity results than
  `stable-audio-3-small` (keep `stable-audio-3-small` as a faster/lighter
  fallback). Always pass `--secs 1` (or sub-second) explicitly instead of
  relying on the 10-second CLI default — reserve longer durations for multi-bar
  loops, breakbeats, or long evolving pads.
- **Playable pitched instruments (`C2` calibration)**: Prompt vivid,
  instrument-specific articulation and texture near **`C2` or `C3`** (e.g.,
  `"single sharp marcato bowed violin note C3, crisp rosin bow attack, bright woody strings, natural short decay into silence, monophonic single note, no chords"`
  or
  `"single fortissimo brassy orchestral horn and trombone blast on low note C2, metallic bell attack, no strings, no chords"`).
  Avoid sterile phrases like `"pure fundamental pitch"`, which collapse
  different instruments into similar smooth tones, and avoid generating 2+
  octaves above `C2` (heavy `asetrate` downshifts smear attacks and upper
  harmonics). Measure `f0` with **`sample-instrument`**
  (`ai-music-studio wav peaks`) and tune the `.wav` to `C2` (`65.41 Hz`).
- **Trim, normalize, save, then ask the human**: Raw generations often peak at
  `0.0 dBFS` with extra tail. Trim silence/tails, apply short edge fades,
  normalize with `ai-music-studio wav normalize --peak -1.5`, save to the
  project working tree with `ai-music-studio sample save`, and **prompt the
  human to audition it in the Studio UI** before committing or moving on.
- **Slicing tempo-locked loops for Strudel**: `stable-audio-3-medium` tracks
  requested BPM closely, but bar 1 can have a slight pickup — slice an exact
  2-bar window (`(60 / BPM) * 8`) starting on bar 2 for tight `.loopAt(2)`
  playback. Resample 48 kHz outputs (e.g., `sam-audio-*` from
  `musicgpt extract`) to `44.1 kHz` to match AI Music Studio's sample contract.
