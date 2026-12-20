---
name: sample-instrument
description: Turn a single one-shot WAV into a pitch-calibrated, playable MIDI-style Strudel instrument. Use when extracting a pitched note from reference audio, measuring its frequency with FFT, and calibrating its root pitch for Strudel's superdough sampler.
---

# Sample Instrument

Extract **one clean, silence-bounded note** as a single `.wav` file and pitch-sequence it with `note(...)` in Strudel like a DAW sampler — rather than chopping a multi-bar progression into separate `.wav` files.

## Default Sample Base & Metadata Contract

Before extracting or downloading new audio, check the shared default sample base in `samples/` (grepping `samples/*.yaml`). It provides a curated set of ready-to-use kicks, snares, claps, hats, percussion, basses, synths, guitar, breaks, and FX accessible in any project via `s("<id>")`. Project-local samples in `projects/<song-slug>/samples/` override shared samples with the same ID.

Whenever you add a sample (shared in `samples/` or project-local in `projects/<song-slug>/samples/`), follow this contract:

- **Audio file**: `<id>.wav` using a descriptive, lowercase kebab-case ID (e.g., `bass-moog-c2.wav`, `synth-pluck-c3.wav`). Keep it clean, click-free, and normalized (`44100 Hz` WAV). Shared `samples/*.wav` files are tracked via Git LFS.
- **Metadata sidecar**: `<id>.yaml` next to the `.wav` file (parsed by `src/shared/sampleMetadata.ts`) with `name` and `description`:

```yaml
name: Moog Bass (C2)
description: Rich analog Moog synth bass rooted at C2. Can be pitched across melodies.
```

Include root pitch (for melodic/bass one-shots) or BPM (for loops) in `description` so agents can discover and calibrate samples without re-probing the audio.

## 1. Extract One Silence-Bounded Note

Inspect the source RMS envelope (e.g., 10 ms windows) or `ffmpeg -af silencedetect` to find a single note with a clean attack and full decay into silence, then extract it with click-free fades and loudness normalization:

```sh
ffmpeg -y -ss <start_sec> -t <dur_sec> -i projects/<song-slug>/reference/<source>.wav \
  -af "afade=t=in:st=0:d=0.002,afade=t=out:st=<dur_minus_0.01>:d=0.010,loudnorm=I=-14:TP=-1.5:LRA=11" \
  -ar 44100 projects/<song-slug>/samples/<name>.wav
```

## 2. Measure Fundamental Pitch (`f0`) via Zero-Padded FFT

Short one-shots need zero-padding (`nfft = 1 << 18`) for accurate frequency resolution. Inspect the top harmonic peaks to identify the true fundamental (and avoid locking onto the 2nd harmonic):

```sh
python3 -c "
import wave, numpy as np
w = wave.open('projects/<song-slug>/samples/<name>.wav', 'rb')
sr, ch = w.getframerate(), w.getnchannels()
x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).reshape(-1, ch).mean(axis=1)
nfft = 1 << 18
spec = np.abs(np.fft.rfft(x * np.hanning(len(x)), n=nfft))
freqs = np.fft.rfftfreq(nfft, 1/sr)
notes = ['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B']
mask = (freqs >= 30) & (freqs <= 2000)
f_sub, s_sub = freqs[mask], spec[mask]
peaks = [i for i in range(1, len(s_sub)-1) if s_sub[i] > s_sub[i-1] and s_sub[i] > s_sub[i+1]]
peaks.sort(key=lambda i: s_sub[i], reverse=True)
for i in peaks[:5]:
    f = f_sub[i]
    m = 69 + 12 * np.log2(f / 440)
    mi = round(m)
    print(f'{f:7.2f} Hz | {notes[mi%12]}{mi//12-1:2d} (MIDI {mi}, {(m-mi)*100:+5.1f}c) | transpose={36 - mi:+d}')
"
```

## 3. Pitch-Calibrate the WAV Itself to Strudel's `C2` (MIDI 36) Root

- `superdough` computes `transpose = midi - 36` (`note("c2")` = MIDI 36 = `65.41 Hz` plays at `1.0x` speed).
- **Never compensate for an off-pitch sample using `.transpose(...)` in `.strudel`.** Doing so breaks sample version switching in the UI — if a user switches between `v1`, `v2`, and `v3`, any version with a different root pitch will play out of tune.
- Instead, **always pitch-shift the `.wav` file itself to `C2` (MIDI 36, `65.41 Hz`) at `44100 Hz` before committing** via `npm run studio -- sample commit`:

```sh
# Ratio = 65.40639 / detected_f0_hz  (e.g. for E4 = 329.63 Hz -> ratio = 0.19842)
ffmpeg -y -i raw_hit.wav \
  -af "asetrate=44100*<ratio>,aresample=44100,loudnorm=I=-14:TP=-1.5:LRA=11" \
  -ar 44100 -ac 1 tuned_c2.wav
```

- Re-verify with `python3 .agents/skills/verify-sample/verify.py tuned_c2.wav` and confirm `Strudel .transpose(+0)` (`C2`, MIDI 36) before committing.
- In `.strudel`, play the sample directly with `note(...)` and `.cut(1)` (no `.transpose(...)`):

```js
const instrument = note("<b3 e4 d4 a3>")
  .s("<name>")
  .cut(1)
  .gain(0.6)
```

## 4. Sample Cache Gotcha

Strudel caches loaded sample banks in memory by name. If you overwrite an existing `.wav` in `projects/<song-slug>/samples/`, use a new filename or reload the browser monitor so the updated audio is fetched.
