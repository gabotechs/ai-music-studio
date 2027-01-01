---

name: render-audio
description: Render a Strudel track or an isolated snippet (e.g. just a melody or bassline) offline to a local .wav file via headless Chrome + OfflineAudioContext so you can inspect, analyze, or listen to what you are producing without interrupting live playback.
---

# Render Audio (Headless Offline Inspection)

Render any `.strudel` track or isolated snippet (melody, bassline, drums) to a `.wav` file using Strudel's `OfflineAudioContext` in headless Chrome.

- **Faster than real-time** (offline rendering)
- **Non-disruptive** — never stops or interrupts whatever is playing in the studio UI
- **Standalone** — works even if the studio server or browser UI is not running

---

## Usage

```sh
npx tsx src/server/cli.ts render [path] [--code <strudel>] [--duration <seconds>] [--out <file>]
```

### Common Workflows

1. **Isolate and render just a melody:**

   ```sh
   npx tsx src/server/cli.ts render --code 'setcps(0.5); note("c4 e4 g4 b4").s("sawtooth").lpf(1200)' --duration 4 --out /tmp/melody.wav
   ```

2. **Render an isolated snippet using a project's local samples:**
   Pass the project name or track path alongside `--code` so project-local samples in `<project>/samples/` are loaded:

   ```sh
   npx tsx src/server/cli.ts render my-song --code 'note("c4 e4 g4").s("my-synth")' --duration 4
   ```

3. **Render a full track file:**

   ```sh
   npx tsx src/server/cli.ts render my-song --duration 8 --out /tmp/full-mix.wav
   ```

### Options

| Flag                       | Default   | Description                                            |
| -------------------------- | --------- | ------------------------------------------------------ |
| `-c, --code <strudel>`     | —         | Inline Strudel code to render instead of the full file |
| `-d, --duration <seconds>` | `8`       | Recording length in seconds (`0.5`–`60`)               |
| `-o, --out <file>`         | temp file | Output `.wav` path                                     |

The command outputs JSON with the saved file path:

```json
{
  "ok": true,
  "file": "/tmp/melody.wav",
  "bytes": 352844,
  "durationSec": 4
}
```

---

## Troubleshooting & Closing the Loop

Once rendered to `.wav`, you can:

- **Verify volume, clipping, spectrum, and pitch** using the `verify-sample` skill (`verify.py`) or `audio-analysis` (`analyze.py`).
- **Get perceptual feedback or remix a stem** using the **`musicgpt`** skill — run `musicgpt ask /tmp/full-mix.wav "..."` for mix/instrument/mood critique, or feed a render into `musicgpt --audio` for audio-conditioned variations.
- **Listen directly** if using an audio-capable model, or generate a spectrogram/pitch plot to inspect phrasing, timing, and frequency masking.
- **Iterate**: adjust the melody, synth, filter (`lpf`), or gain, re-render the isolated part, and confirm the issue is fixed before merging it back into the full track.
