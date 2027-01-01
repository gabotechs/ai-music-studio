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

## 3. Discover, Inspect & Verify Recorded Samples

New recordings saved from the browser automatically create an immutable original backup at `projects/<song-slug>/samples/.versions/<id>/v1.wav` and initialize `version: 1` in `<id>.yaml`.

Search sample `.yaml` sidecars to see what is available in the project (or shared `samples/`):

```sh
grep -rn "" projects/<song-slug>/samples/*.yaml samples/*.yaml 2>/dev/null
```

Run the **verify-sample** skill (`ai-music-studio wav info projects/<song-slug>/samples/<id>.wav` and `ai-music-studio wav peaks ...`) to check duration, volume, spectral character, and pitch before making any edits.

## 4. Clean Up, Version & Re-Verify (Optional)

Before running any `ffmpeg` edit, ensure `.versions/<id>/v1.wav` exists (see **verify-sample**). After trimming or normalizing:

1. Run `ai-music-studio wav info projects/<song-slug>/samples/<id>.wav`.
2. If it reports `FAIL` (e.g., over-cropped or silent), restore `.versions/<id>/v1.wav` and retry with a gentler threshold (e.g. `-55dB` or manual `-ss`/`-t` trim).
3. Once it passes, save the edited audio as `.versions/<id>/v2.wav` and update `version` / `versions` in `projects/<song-slug>/samples/<id>.yaml`.

Keep the `.yaml` sidecar (`projects/<song-slug>/samples/<id>.yaml`) up to date so future agents can grep for it:

```yaml
name: Desk Clap
description: Dry percussive hand clap recorded on mic, punchy for 2 & 4 backbeats
version: 1
versions:
  - version: 1
    createdAt: "2026-12-20T00:00:00.000Z"
    note: Original recording
```

## 5. Use in Strudel

The studio server automatically exposes `projects/<song-slug>/samples/<id>.wav` as `s("<id>")` on the next `play`:

```js
s('<id>*4').gain(0.8);
```
For slicing a longer recording into a multi-sample bank, hand off to the **chop-audio** skill. For turning a single pitched note into a playable melodic instrument, hand off to the **sample-instrument** skill.
