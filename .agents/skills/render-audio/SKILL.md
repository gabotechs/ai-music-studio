---

name: render-audio
description: Render a Strudel track, a specific bar range, soloed/muted lanes or orbits, or an inline snippet offline to a local .wav file via headless Chrome + OfflineAudioContext so you can inspect, analyze, or listen without interrupting live playback.
---

# Render Audio (Headless Offline Inspection)

Render any `.strudel` track, exact bar range, isolated lane/orbit, or inline snippet to `.wav` using Strudel's `OfflineAudioContext` in headless Chrome.

- **Faster than real-time** (offline rendering via standalone `/offline-renderer/`)
- **Bar-accurate** — jump straight to `--bars 9-12` (1-indexed, matching the studio timeline's `Cycle 1.1`) with automatic 1-bar warm-up pre-roll trimmed cleanly so `startBar` begins at `t = 0.000s`
- **Lane/orbit isolation** — `--solo` and `--mute` filter individual lanes or `orbit:<n>` groups using the real track arrangement and master chain
- **Non-disruptive** — never stops or interrupts whatever is playing in the studio UI
- **Standalone** — works even if the studio server or browser UI is not running

---

## Usage

```sh
npx tsx src/cli/index.ts render [path] [--bars <range>] [--duration <seconds>] [--solo <lanes>] [--mute <lanes>] [--preroll <bars>] [--code <strudel>] [--out <file>]
```

### Common Workflows

1. **Render a specific bar or bar range directly (fast!):**

   ```sh
   npx tsx src/cli/index.ts render axel-f --bars 10 --out /tmp/bar10.wav
   npx tsx src/cli/index.ts render axel-f --bars 9-12 --out /tmp/bars9-12.wav
   ```

2. **Solo or mute specific lanes or orbits:**

   ```sh
   npx tsx src/cli/index.ts render axel-f --bars 9-12 --solo axel-jup-lead --out /tmp/lead.wav
   npx tsx src/cli/index.ts render axel-f --bars 9-12 --mute hihat-open-808,maraca-808 --out /tmp/no-hats.wav
   npx tsx src/cli/index.ts render axel-f --bars 9-12 --solo orbit:3 --out /tmp/orbit3.wav
   ```

3. **Render an inline snippet (optionally loading a project's local samples):**

   ```sh
   npx tsx src/cli/index.ts render --code 'setcps(0.5); note("c4 e4 g4 b4").s("sawtooth").lpf(1200)' --duration 4 --out /tmp/melody.wav
   npx tsx src/cli/index.ts render my-song --code 'note("c4 e4 g4").s("my-synth")' --duration 4
   ```

### Options

| Flag                       | Default                           | Description                                                                                                                                            |
| -------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `-b, --bars <range>`       | —                                 | 1-indexed bar or inclusive range (`10`, `9-12`, `9..12`). Cannot be combined with `--duration`.                                                        |
| `--preroll <bars>`         | `1` (if `startBar > 1`), else `0` | Warm-up bars rendered before `startBar` so reverb/pads/tails carry across bar boundaries, then trimmed off so `startBar` starts at `0.000s` (`0`–`4`). |
| `--solo <lanes>`           | —                                 | Comma-separated (or repeatable) lane names or `orbit:<n>` selectors to solo.                                                                           |
| `--mute <lanes>`           | —                                 | Comma-separated (or repeatable) lane names or `orbit:<n>` selectors to mute.                                                                           |
| `-c, --code <strudel>`     | —                                 | Inline Strudel code to render instead of the file on disk.                                                                                             |
| `-d, --duration <seconds>` | `8`                               | Recording length in seconds (`0.5`–`120`) when `--bars` is not set.                                                                                    |
| `-o, --out <file>`         | temp file                         | Output `.wav` file path.                                                                                                                               |

Output JSON:

```json
{
  "ok": true,
  "file": "/tmp/bar10.wav",
  "bytes": 153436,
  "durationSec": 1.73913,
  "bpm": 138,
  "cps": 0.575,
  "bars": { "startBar": 10, "endBar": 10 },
  "prerollBars": 1,
  "activeLanes": [
    "axel-jup-lead",
    "axel-moog-bass",
    "axel-brass-stab",
    "kick-club",
    "clap-808",
    "snare-808",
    "hihat-open-808",
    "hihat-closed-808",
    "maraca-808"
  ]
}
```

---

## Troubleshooting & Closing the Loop

Once rendered to `.wav`, you can:

- **Verify volume, clipping, spectrum, and pitch** using `ai-music-studio wav info` / `wav peaks` or `audio-analysis` (`analyze.py`).
- **Get perceptual feedback or remix a stem** using the **`musicgpt`** skill — run `musicgpt ask /tmp/full-mix.wav "..."` for mix/instrument/mood critique, or feed a render into `musicgpt --audio` for audio-conditioned variations.
- **Listen directly** if using an audio-capable model, or generate a spectrogram/pitch plot to inspect phrasing, timing, and frequency masking.
- **Iterate**: use `activeLanes` from a `--bars` render to isolate suspect layers with `--solo` / `--mute`, verify offline before touching live playback, and confirm the issue is fixed.
