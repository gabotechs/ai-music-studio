---

name: musicgpt
description: Generate local .wav audio from text, lyrics, or reference audio prompts and inspect or ask semantic questions about .wav files using the local `musicgpt` CLI. Use when synthesizing custom loops, vocals, textures, one-shots, or audio-conditioned remixes, or when perceptually analyzing rendered tracks, reference audio, or samples with Audio/Music Flamingo.
---

# MusicGPT

Use the local **`musicgpt`** CLI (assumed pre-installed on `PATH`) to generate `.wav` audio from prompts and run perceptual Q&A (`musicgpt ask`) on `.wav` files.

## 1. Check Models First

```sh
musicgpt models
```

Models live in `~/.musicgpt/models` (`$MUSICGPT_HOME`) and auto-download from Hugging Face on first use (1.3–9.3 GB). Prefer models marked `(installed)` to avoid multi-GB downloads mid-task. Run `musicgpt` calls **sequentially** so GPU/Metal memory isn't contended.

## 2. Generate Audio (`musicgpt "<prompt>"`)

> **Always pass `-o <file.wav>`.** When stdout is not a TTY (agent shells/pipes), omitting `-o` dumps raw WAV bytes to stdout.

```sh
# Fast one-shots (1–3s, ~1–2s runtime): use stable-audio-3-small
musicgpt "single punchy tight DnB kick drum one-shot hit, dry studio sample, silence after, no other instruments" \
  --model stable-audio-3-small --secs 3 --seed 101 -o /tmp/kick.wav

# Loops, breaks, pads, bass, vocal chops (~10s runtime): use stable-audio-3-medium
musicgpt "solo acoustic jungle breakbeat loop, crisp snare and hi-hats, no bass, no synth, no melody, 174 bpm" \
  --model stable-audio-3-medium --secs 10 --seed 174 -o /tmp/break.wav

# Audio-conditioned remix (--strength 0.0=close .. 1.0=free, default 0.5) or cover (ace-step-1.5-turbo)
musicgpt "dusty vinyl boom bap jazz remix" --audio /tmp/render.wav --strength 0.45 --secs 12 -o /tmp/remix.wav

# Singing vocals / full songs (pass --low-mem to cut peak RAM/VRAM)
musicgpt "indie synth pop, airy female vocals, 124 bpm" \
  --model ace-music-v1-flash --lyrics "[verse]\nNeon lights" --secs 20 --low-mem -o /tmp/vocal.wav
```

Key flags: `-m/--model`, `-s/--secs` (default `10`), `-o/--output`, `-a/--audio` (WAV or `-` for stdin), `--strength`, `--lyrics`, `--seed`, `--backend` (`best|cpu|metal|cuda|vulkan`), `--low-mem`, `-v/--verbose`.

### Prompting & Post-Processing Tips (From Practice)

- **Always include negative constraints** (`"no drums, no bass, no other instruments"`, `"acapella voice only"`) so generated stems stay isolated.
- **For playable pitched instruments**, explicitly prompt `"one single monophonic <instrument> note C3, pure fundamental pitch, short decay into silence, no chords"` — without `"monophonic ... no chords"`, models often output a dyad/chord. Verify with **`sample-instrument`** (`ai-music-studio wav peaks`) and tune the `.wav` to `C2` (`65.41 Hz`) before committing.
- **Expect `0.0 dBFS` peaks and extra tail**: trim silence/tails, apply short edge fades, and normalize to `-1.5` to `-3 dBFS`, then verify with **`verify-sample`** before saving via `ai-music-studio sample save ...` and committing with Git.
- **Slicing tempo-locked loops**: `stable-audio-3-medium` tracks requested BPM closely, but bar 1 can have a slight pickup — inspect onsets and slice an exact 2-bar window (`(60 / BPM) * 8`) starting on bar 2 for tight `.loopAt(2)` playback. Resample `magenta-rt2-*` outputs from 48 kHz to 44.1 kHz if needed.

## 3. Ask Questions About Audio (`musicgpt ask`)

Accepts `.wav` files or WAV bytes on stdin (`-`). Prints the answer to stdout.

```sh
# Perceptual mix critique of an offline render (from render-audio)
musicgpt ask /tmp/render-drop.wav \
  "Describe the instruments, mood, and mix balance between drums, bass, chords, and vocals." \
  --max-tokens 160

# Pipe non-WAV audio via ffmpeg
ffmpeg -v error -i clip.mp3 -f wav - | musicgpt ask - "Transcribe the vocals and describe the tone."
```

Key flags: `-m/--model` (`audio-flamingo-next` default, or `music-flamingo-2601`), `--max-tokens`, `--seed`, `--backend`, `-v/--verbose`.

> **Trust DSP over `ask` for hard metrics:** `audio-flamingo-next` is great for perceptual mix balance, bleed checks, and transcription, but it can mislabel genre, tempo, or short isolated one-shots/sub-bass timbres. Always pair `musicgpt ask` with **`verify-sample`** and **`audio-analysis`** (`analyze.py`) for exact BPM, pitch, clipping, and spectral balance.

## 4. Model Quick Reference

| Model                              | Role     | Size          | Notes                                                                    |
| ---------------------------------- | -------- | ------------- | ------------------------------------------------------------------------ |
| `stable-audio-3-small` _(default)_ | Generate | ~1.7 GB       | 44.1 kHz, fastest; ideal for one-shots & quick remixes                   |
| `stable-audio-3-medium`            | Generate | ~3.6 GB       | 44.1 kHz, higher fidelity; best for breaks, bass, pads, vocals           |
| `magenta-rt2-small` / `base`       | Generate | ~1.3 / 3.7 GB | 48 kHz streaming + `--audio`                                             |
| `ace-music-v1-flash`               | Generate | ~4.9 GB       | Streaming vocals (`--lyrics`); use `--low-mem`                           |
| `ace-step-1.5-turbo`               | Generate | ~6.2 GB       | Multilingual vocals (`--lyrics`) + `--audio` cover mode; use `--low-mem` |
| `audio-flamingo-next` _(default)_  | Ask      | ~5.5 GB       | General audio Q&A & transcription (up to 30 min)                         |
| `music-flamingo-2601`              | Ask      | ~9.3 GB       | Music-specialized analysis (up to 20 min)                                |

Change defaults with `musicgpt models default <model-slug>` (persists to `~/.musicgpt/config.json`).
