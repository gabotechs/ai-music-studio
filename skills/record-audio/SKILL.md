---
name: record-audio
description: Prompt the user to record external sounds via the AI Music Studio browser microphone recorder, inspect and describe the resulting .wav + .yaml sample sidecars, and prepare them for use in a Strudel track. Use when capturing vocals, percussion, foley, or live instruments from the user's microphone.
---

# Record Audio

Guide the user to record live audio from their microphone directly in the AI Music Studio UI so it can be sampled, trimmed, or arranged in a `.strudel` track.

## 1. Ensure the Studio Is Open on the Target Project

Make sure the studio server and browser window are running for the active project:
```sh
npm run studio:status
```
If not connected, start it for the project:
```sh
npm run studio:play -- projects/<song-slug>
```

## 2. Prompt the User to Record

Ask the user to record the specific sound you need (e.g. a dry hand clap, a vocal one-shot, a rhythmic phrase, or a foley hit) and give brief recording instructions:
- Click **Record** in the top bar of AI Music Studio — recording starts immediately (the button turns red with a live timer and input level meter).
- Perform the sound (leave ~0.2s of silence before and after for clean trimming).
- Click the same red **Record** button again to stop — the take is automatically encoded to `.wav`, saved into `projects/<song-slug>/samples/rec-N.wav` with a `rec-N.yaml` metadata sidecar, and appears at the top of the **Project Samples** sidebar on the left.
- They can audition it with the **Play** button in the sidebar, delete bad takes with the **Trash** icon, or click the **Pencil** icon to give it a friendly name and description.

Wait for the user to confirm they've recorded the take before proceeding.

## 3. Discover & Inspect Recorded Samples

Search sample `.yaml` sidecars to see what is available in the project (or shared `samples/`):
```sh
grep -rn "" projects/<song-slug>/samples/*.yaml samples/*.yaml 2>/dev/null
```

Verify the recorded `.wav` duration, sample rate, and loudness with `ffprobe` / `ffmpeg`:
```sh
ffprobe -v quiet -print_format json -show_format -show_streams \
  projects/<song-slug>/samples/<id>.wav

ffmpeg -i projects/<song-slug>/samples/<id>.wav -af volumedetect -f null -
```

## 4. Clean Up & Document Metadata (Optional)

If the recording has leading/trailing silence or needs level normalization, trim and normalize in place with `ffmpeg`:
```sh
ffmpeg -y -i projects/<song-slug>/samples/<id>.wav \
  -af "silenceremove=start_periods=1:start_threshold=-40dB:stop_periods=1:stop_threshold=-40dB,loudnorm=I=-16:TP=-1.5:LRA=11" \
  -ar 44100 projects/<song-slug>/samples/<id>.clean.wav
mv projects/<song-slug>/samples/<id>.clean.wav projects/<song-slug>/samples/<id>.wav
```

Keep the `.yaml` sidecar (`projects/<song-slug>/samples/<id>.yaml`) up to date so future agents can grep for it:
```yaml
name: Desk Clap
description: Dry percussive hand clap recorded on mic, punchy for 2 & 4 backbeats
```

## 5. Use in Strudel

The studio server automatically exposes `projects/<song-slug>/samples/<id>.wav` as `s("<id>")` on the next `play`:
```js
s("<id>*4").gain(0.8)
```
For slicing a longer recording into a multi-sample bank, hand off to the **chop-audio** skill. For turning a single pitched note into a playable melodic instrument, hand off to the **sample-instrument** skill.
