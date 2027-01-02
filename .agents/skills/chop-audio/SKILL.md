---
name: chop-audio
description: Fetch, inspect, isolate, and chop audio files into local Strudel sample banks using yt-dlp, ffprobe, and ffmpeg. Use when sampling a track, slicing loops on a beat grid, or creating one-shots in projects/<name>/samples/.
metadata:
  internal: false
---

# Chop Audio

Turn reference audio or local recordings into clean, click-free Strudel samples
and multi-sample banks using standard CLI tools (`yt-dlp`, `ffprobe`, `ffmpeg`).

## How AI Music Studio Resolves Samples

The studio server scans `projects/<song-slug>/samples/` before every `play`:

- **Single file** (`projects/<song-slug>/samples/hit.wav`) -> `s("hit")`
- **Folder bank** (`projects/<song-slug>/samples/vocal/00.wav`, `01.wav`, ...) ->
  `s("vocal:0 vocal:1 ...")`

## 1. Acquire Source Audio (Optional)

Download a reference track (URL or YouTube search query) as WAV into
`projects/<song-slug>/reference/` — or generate a custom loop, breakbeat, pad,
or vocal phrase locally with the **`musicgpt`** skill:

```sh
mkdir -p projects/<song-slug>/reference
yt-dlp -x --audio-format wav --audio-quality 0 --no-playlist \
  -o "projects/<song-slug>/reference/source.%(ext)s" \
  "ytsearch1:artist song title"
```

## 2. Inspect Duration, Sample Rate & Loudness

```sh
ffprobe -v quiet -print_format json -show_format -show_streams \
  projects/<song-slug>/reference/source.wav

ffmpeg -i projects/<song-slug>/reference/source.wav -af volumedetect -f null -
```

Beat/bar math for grid-aligned chops:

- `beat_sec = 60 / BPM` (e.g., at 128 BPM: `0.46875s`)
- `bar_sec = (60 / BPM) * 4` (e.g., at 128 BPM: `1.875s`)

## 3. Isolate a Frequency Band (Optional)

Filter the source before chopping if you only want a specific range:

```sh
# Bass (lowpass @ 220 Hz)
ffmpeg -y -i projects/<song-slug>/reference/source.wav \
  -af "lowpass=f=220,lowpass=f=220" -ar 44100 \
  projects/<song-slug>/reference/bass.wav

# Mids / vocals (220 Hz – 2800 Hz)
ffmpeg -y -i projects/<song-slug>/reference/source.wav \
  -af "highpass=f=220,lowpass=f=2800" -ar 44100 \
  projects/<song-slug>/reference/mid.wav

# Highs / hats (highpass @ 2800 Hz)
ffmpeg -y -i projects/<song-slug>/reference/source.wav \
  -af "highpass=f=2800" -ar 44100 \
  projects/<song-slug>/reference/high.wav
```

## 4. Chop Into a Strudel Sample Bank

### Beat-synced multi-slice bank

Slice a loop into equal chunks (always add a ~5ms fade-in/out to prevent
clicks):

```sh
# Example: 8 slices of 1 beat (0.46875s at 128 BPM) starting at 15.0s -> bank "vocal"
mkdir -p projects/<song-slug>/samples/vocal
ffmpeg -y -ss 15.0 -t 3.75 -i projects/<song-slug>/reference/source.wav \
  -f segment -segment_time 0.46875 -reset_timestamps 1 \
  -af "afade=t=in:st=0:d=0.005,afade=t=out:st=0.46375:d=0.005" -ar 44100 \
  projects/<song-slug>/samples/vocal/%02d.wav
```

### Single one-shot sample

Extract a single hit or phrase with optional loudness normalization
(`loudnorm`):

```sh
ffmpeg -y -ss 30.0 -t 0.46875 -i projects/<song-slug>/reference/source.wav \
  -af "afade=t=in:st=0:d=0.005,afade=t=out:st=0.46375:d=0.005,loudnorm=I=-14:TP=-1.5:LRA=11" \
  -ar 44100 projects/<song-slug>/samples/hook.wav
```

## 5. Use in Strudel & Audition with the Human

Play the chopped bank or one-shot directly in `track.strudel`:

```js
// Sequence slices from a bank
s('vocal:0 vocal:1 vocal:2 vocal:3').gain(0.75);

// Trigger a one-shot
s('~ hook ~ hook').gain(0.7);
```

Save the sample(s) and `track.strudel` (the running studio watches the files and
live-reloads `/samples/strudel.json` automatically), check
`ai-music-studio status` for evaluation errors, and **prompt the human to listen
in the Studio UI** and confirm the chops sound right before committing or
layering more parts.
