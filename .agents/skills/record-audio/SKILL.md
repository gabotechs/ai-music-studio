---
name: record-audio
description: Prompt the user to record external sounds via the AI Music Studio browser microphone recorder, inspect the resulting .wav + .yaml sample sidecars, and prepare them for use in a Strudel track. Use when capturing vocals, percussion, foley, or live instruments from the user's microphone.
metadata:
  internal: false
---

# Record Audio

Guide the user to record live audio from their microphone directly in the AI
Music Studio UI so it can be sampled, trimmed, or arranged in a `.strudel`
track.

## 1. Ensure the Studio Is Open on the Target Project

Make sure the studio server and browser window are running for the active
project:

```sh
ai-music-studio status
```

If not connected, start it for the project:

```sh
ai-music-studio play <project-slug>
```

## 2. Prompt the User to Record

Ask the user to record the specific sound you need (e.g. a dry hand clap, a
vocal one-shot, a rhythmic phrase, or a foley hit) and give brief recording
instructions:

- Click **Record** in the top bar of AI Music Studio — recording starts
  immediately (the button turns red with a live timer and input level meter).
- Perform the sound (leave ~0.2s of silence before and after for clean
  trimming).
- Click the same red **Record** button again to stop — the take is encoded to
  `.wav`, saved into `~/.ai-music-studio/projects/<song-slug>/samples/rec-N.wav`
  with a `rec-N.yaml` metadata sidecar, and appears at the top of the **Project
  Samples** sidebar on the left.
- They can audition it with the **Play** button in the sidebar, delete bad takes
  with the **Trash** icon, or click the **Pencil** icon to rename/describe it.

Wait for the user to confirm they've recorded the take before proceeding.

## 3. Inspect & Clean Up (Optional)

Before modifying a raw recording, commit the original take (or keep a backup in
Git per **`sample-versioning`**) so it can always be restored cleanly.

Check duration, levels, and trim points with deterministic CLI helpers:

```sh
ai-music-studio wav info ~/.ai-music-studio/projects/<song-slug>/samples/<id>.wav
ai-music-studio wav peaks ~/.ai-music-studio/projects/<song-slug>/samples/<id>.wav  # if pitched
```

If trimming or normalizing:

1. Write the edit to `/tmp/<id>-clean.wav` (normalize with
   `ai-music-studio wav normalize --peak -1.5`).
2. Confirm non-silent and non-clipping with
   `ai-music-studio wav info /tmp/<id>-clean.wav`.
3. Save into the working tree with
   `ai-music-studio sample save <id> /tmp/<id>-clean.wav -p <project> -d "<description>"`.
4. **Prompt the human to audition the cleaned take in the Studio UI** and
   confirm it sounds right before committing with `git`.

## 4. Use in Strudel

The studio server exposes project samples automatically as `s("<id>")`:

```js
s('<id>*4').gain(0.8);
```

For slicing a longer recording into a multi-sample bank, hand off to
**`chop-audio`**. For turning a single pitched note into a playable melodic
instrument, hand off to **`sample-instrument`**.
