---

name: musicgpt
description: Generate local .wav audio from text, lyrics, or reference audio prompts using the local `musicgpt` CLI. Use when synthesizing custom loops, vocals, textures, one-shots, or audio-conditioned remixes.
---

# MusicGPT

Use the local **`musicgpt`** CLI (assumed pre-installed on `PATH`) to generate `.wav` audio from text, lyrics, or reference audio prompts.

> **Humans judge sound:** Do **not** use `musicgpt ask` to judge whether generated samples, one-shots, or mixes sound good. Do quick deterministic prep (trim, tune to `C2`, normalize), save to the project working tree, and prompt the human to listen in the Studio UI.

## 1. Check Models First

```sh
musicgpt models
```

Models live in `~/.musicgpt/models` (`$MUSICGPT_HOME`) and auto-download from Hugging Face on first use (1.3–9.3 GB). Prefer models marked `(installed)` to avoid multi-GB downloads mid-task. Run `musicgpt` calls **sequentially** so GPU/Metal memory isn't contended.

## 2. Generate Audio (`musicgpt "<prompt>"`)

> **Always pass `-o <file.wav>`.** When stdout is not a TTY (agent shells/pipes), omitting `-o` dumps raw WAV bytes to stdout.

```sh
# One-shots, drums, and single instrument notes (recommended default: stable-audio-3-medium + --secs 1)
musicgpt "single punchy tight DnB kick drum one-shot hit, dry studio sample, silence after, no other instruments" \
  --model stable-audio-3-medium --secs 1 --seed 101 -o /tmp/kick.wav

# Multi-bar loops, breaks, or sustained pads (only use longer --secs when you genuinely need a loop or long sustain)
musicgpt "solo acoustic jungle breakbeat loop, crisp snare and hi-hats, no bass, no synth, no melody, 174 bpm" \
  --model stable-audio-3-medium --secs 10 --seed 174 -o /tmp/break.wav

# Audio-conditioned remix (--strength 0.0=close .. 1.0=free, default 0.5) or cover (ace-step-1.5-turbo)
musicgpt "dusty vinyl boom bap jazz remix" --audio /tmp/render.wav --strength 0.45 --secs 12 -o /tmp/remix.wav

# Singing vocals / full songs (pass --low-mem to cut peak RAM/VRAM)
musicgpt "indie synth pop, airy female vocals, 124 bpm" \
  --model ace-music-v1-flash --lyrics "[verse]\nNeon lights" --secs 20 --low-mem -o /tmp/vocal.wav
```

Key flags: `-m/--model`, `-s/--secs` (CLI default `10` — pass `--secs 1` for samples/one-shots), `-o/--output`, `-a/--audio` (WAV or `-` for stdin), `--strength`, `--lyrics`, `--seed`, `--backend` (`best|cpu|metal|cuda|vulkan`), `--low-mem`, `-v/--verbose`.

### Prompting & Fast Human-in-the-Loop Workflow

- **Use `stable-audio-3-medium` with `--secs 1` for samples**: For single drum hits, percussion, stabs, and playable instrument notes, `1` second is more than enough and produces cleaner, more scoped results than `stable-audio-3-small` or longer clips. Always pass `--secs 1` explicitly instead of relying on the 10-second CLI default — full 10-second samples are rarely needed (reserve longer durations for multi-bar loops, breakbeats, or long evolving pads).
- **Include negative constraints** (`"no drums, no bass, no other instruments"`, `"acapella voice only"`) so generated stems stay isolated.
- **For playable pitched instruments**, prompt vivid, instrument-specific articulation and texture near **`C2` or `C3`** (e.g., `"single sharp marcato bowed violin note C3, crisp rosin bow attack, bright woody strings, natural short decay into silence, monophonic single note, no chords"` or `"single fortissimo brassy orchestral horn and trombone blast on low note C2, metallic bell attack, no strings, no chords"`). Avoid sterile phrases like `"pure fundamental pitch"`, which collapse different instruments into similar smooth tones, and avoid generating 2+ octaves above `C2` (heavy `asetrate` downshifts smear attacks and upper harmonics). Measure `f0` with **`sample-instrument`** (`ai-music-studio wav peaks`) and tune the `.wav` to `C2` (`65.41 Hz`).
- **Trim, normalize, save, then ask the human**: raw generations often peak at `0.0 dBFS` with extra tail. Trim silence/tails, apply short edge fades, normalize with `ai-music-studio wav normalize --peak -1.5`, save to the project working tree with `ai-music-studio sample save`, and **prompt the human to audition it in the Studio UI** before committing or moving on.
- **Slicing tempo-locked loops**: `stable-audio-3-medium` tracks requested BPM closely, but bar 1 can have a slight pickup — slice an exact 2-bar window (`(60 / BPM) * 8`) starting on bar 2 for tight `.loopAt(2)` playback. Resample `magenta-rt2-*` outputs from 48 kHz to 44.1 kHz if needed.

## 3. Model Quick Reference

| Model                                  | Role     | Size          | Notes                                                                                             |
| -------------------------------------- | -------- | ------------- | ------------------------------------------------------------------------------------------------- |
| `stable-audio-3-medium` _(recommended)_ | Generate | ~3.6 GB       | 44.1 kHz, best quality; use with `--secs 1` for scoped one-shots/notes, or longer for loops/pads  |
| `stable-audio-3-small` _(CLI default)_ | Generate | ~1.7 GB       | 44.1 kHz, fastest/smallest; lightweight fallback for quick drafts or remixes                      |
| `magenta-rt2-small` / `base`           | Generate | ~1.3 / 3.7 GB | 48 kHz streaming + `--audio`                                                                      |
| `ace-music-v1-flash`                   | Generate | ~4.9 GB       | Streaming vocals (`--lyrics`); use `--low-mem`                                                    |
| `ace-step-1.5-turbo`                   | Generate | ~6.2 GB       | Multilingual vocals (`--lyrics`) + `--audio` cover mode; use `--low-mem`                          |

Change defaults with `musicgpt models default <model-slug>` (persists to `~/.musicgpt/config.json`).
