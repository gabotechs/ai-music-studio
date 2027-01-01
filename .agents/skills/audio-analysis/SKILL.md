---

name: audio-analysis
description: Analyze rendered Strudel tracks, isolated melodies, and reference audio using section/BPM/key scanning, reference-vs-render A/B spectral/chroma comparison, time-series pitch/onset tracking, waveform+spectrogram PNG visualization, and multi-stem mix balance & masking reports.
---

# Audio Analysis

Use `.agents/skills/audio-analysis/analyze.py` together with the `render-audio` skill to inspect rendered `.wav` files and compare them accurately against reference audio. For perceptual/semantic questions (instrument identity, vibe, mix clarity, vocal transcription), pair this with the **`musicgpt`** skill (`musicgpt ask`).

---

## 1. Track Structure, BPM & Key Scanner (`structure`)

Scan a reference track or render to estimate **BPM**, **Key**, and a **section-by-section timeline** (RMS, Peak, Crest, Centroid, onset density, top pitch classes). Ideal for locating drops, solo hooks, or clean one-shot regions to sample:

```sh
python3 .agents/skills/audio-analysis/analyze.py structure reference/song.wav --win 2.0
```

---

## 2. Reference vs Render A/B Comparison (`compare`)

Compare a rendered track directly against the matching section of a reference track across **BPM**, **Key**, **12-bin Chromagram similarity**, **9-band relative EQ deltas (dB)**, **Centroid/Rolloff/Flatness**, and **Transient Punch**:

```sh
python3 .agents/skills/audio-analysis/analyze.py compare reference/song.wav /tmp/render.wav --ref-start 14 --render-start 0 --dur 8
```

---

## 3. Time-Series Melody & Pitch Tracker (`melody`)

Verify that an isolated melody or bassline plays the intended notes, in tune, and on the beat:

```sh
python3 .agents/skills/audio-analysis/analyze.py melody /tmp/melody.wav --bpm 138 --start 0 --dur 8
```

Options: `--start`, `--dur`, `--bpm`, `--hop-ms 20`, `--min-db -38`, `--min-dur-ms 55`, `--fmin 65 --fmax 1600`.

---

## 4. Visual Spectrogram + Waveform (`spectrogram`)

Render a waveform + log-frequency spectrogram PNG (with frequency gridlines and 1s time ticks), or stack two files vertically with `--compare` for instant visual A/B inspection (then open with `read`):

```sh
python3 .agents/skills/audio-analysis/analyze.py spectrogram reference/song.wav --start 14 --dur 8 --compare /tmp/render.wav --compare-start 0 -o /tmp/ab-spec.png
```

---

## 5. Multi-Stem Mix Balance & Masking (`mix`)

Compare isolated stems for loudness balance, crest factor, clipping, and low-end frequency masking:

```sh
python3 .agents/skills/audio-analysis/analyze.py mix /tmp/lead.wav /tmp/bass.wav /tmp/drums.wav /tmp/full.wav
```
