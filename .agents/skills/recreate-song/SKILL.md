---

name: recreate-song
description: Guidelines and workflow for recreating existing songs accurately in Strudel. Use whenever asked to cover, transcribe, arrange, or recreate a real song. Enforces looking up verified partitures, MIDI, MusicXML, ABC notation, tabs, or chord/melody charts online instead of inventing notes from memory.
---

# Recreate Song

## Core Rule: Never Invent or Rely on Memory

When asked to recreate an existing song, **never** guess the melody, chords, bassline, key, tempo, or rhythm from memory. Always retrieve and verify an authoritative musical source (partiture, MIDI, MusicXML, ABC notation, tab, or verified transcription) before writing notes into `projects/<song-slug>/track.strudel`.

If no reliable score or transcription can be found online, do **not** fabricate the song—fall back to audio analysis (via the `fetch-audio` skill) or ask the user to provide a score, MIDI file, or reference link.

## 1. Reliable Sources for Partitures & Scores

Prefer **machine-readable formats** (`.mid`, `.xml`/`.mxl`, `.abc`, `.ly`) first because they provide exact pitches, octaves, durations, tempo, and time signatures without transcription errors.

### Machine-Readable Scores (Best)

- **BitMidi (`bitmidi.com`)** — Free direct `.mid` downloads for pop, rock, film, and game music.
- **VGMusic (`vgmusic.com`)** — Extensive archive of multi-track `.mid` files for video game soundtracks.
- **MidiWorld (`midiworld.com`)** — Classic pop, rock, jazz, and classical `.mid` files.
- **Mutopia Project (`mutopiaproject.org`)** — Public-domain classical scores with direct `.mid`, LilyPond (`.ly`), and PDF downloads.
- **The Session (`thesession.org`) & ABC Notation (`abcnotation.com`)** — Folk and traditional tunes in plain-text **ABC notation** (directly readable without binary parsing).
- **KernScores (`kern.humdrum.org`) & ChoralWiki (`cpdl.org`)** — Classical and vocal partitures in Humdrum, MusicXML, and MIDI.

### Sheet Music, Chords & Tabs

- **Hooktheory Theorytab (`hooktheory.com/theorytab`)** — Verified key, BPM, Roman numeral chord progressions, and melody intervals for pop, electronic, and game songs.
- **MuseScore (`musescore.com`)** — Largest community catalog of sheet music across all genres (pop, film, anime, jazz, classical); useful for verifying key, tempo, time signature, instrumentation, and score arrangements.
- **IMSLP (`imslp.org`)** — Authoritative public-domain classical partitures (PDFs, plus some MIDI/MusicXML).
- **Songsterr (`songsterr.com`)** — Multi-track tabs (guitar, bass, drums, keys) with exact rhythms and tempos.
- **Ultimate Guitar (`ultimate-guitar.com`)** — Chord charts, tabs, and Guitar Pro files for popular music.

### Metadata Cross-Checks

- **Tunebat (`tunebat.com`)** or **SongBPM (`songbpm.com`)** — Cross-check exact BPM, key, and mode.

## 2. Workflow

### Step 1: Search & Acquire the Partiture

Search specifically for machine-readable scores first:

- `"<artist> <song>" midi` (check BitMidi, MidiWorld, VGMusic, GitHub)
- `"<artist> <song>" musicxml OR abc notation`
- `"<artist> <song>" theorytab`
- `"<artist> <song>" sheet music OR tab key bpm`

Save any downloaded `.mid`, `.xml`, `.abc`, or reference text into `projects/<song-slug>/reference/` so the source is preserved alongside the project.

### Step 2: Extract Exact Musical Data

- **For `.mid` files**: Always inspect with the built-in CLI command (powered by `@tonejs/midi` — no custom Python MIDI parser needed!):

  ```sh
  # 1. Inspect tracks, setcpm(), detected key, velocity, pedal usage, and repeated phrases
  ai-music-studio midi projects/<song-slug>/reference/<song>.mid

  # 2. Dump bar-aligned, duration-aware (@n) Strudel mini-notation with per-track voice filters
  ai-music-studio midi projects/<song-slug>/reference/<song>.mid --track 0:melody,0:harmony,1:bass --bars 7-22
  ai-music-studio midi projects/<song-slug>/reference/<song>.mid --track 0,1 --bars 1-10,38-45

  # 3. Emit paste-ready Strudel JS (setcpm + note(cat(...))); use -o <file> on long songs to avoid stdout truncation
  ai-music-studio midi projects/<song-slug>/reference/<song>.mid --track 0:melody,1:bass --bars 7-22 --strudel
  ai-music-studio midi projects/<song-slug>/reference/<song>.mid --track 20 --bars 10-13 --transpose 3 --strudel -o /tmp/part.js
  ```

  - Durations and CC64 sustain pedal holds are converted into Strudel `@n` weights automatically (pass `--no-pedal` for raw key-down lengths, or `--json` for exact per-note durations, sustains, and velocities).

- **For `.xml` / `.mxl`**: Inspect tracks, tempo, time signature, key, and bar-by-bar note events programmatically rather than eyeballing.
- **For ABC notation / tabs / Theorytab**: Extract exact BPM, time signature, key/scale, bar-by-bar chord progression, bassline, and melody notes with their rhythmic subdivisions.
- Record the verified facts (source URL, BPM, time signature, key, song form, chord progression, and track list) in `projects/<song-slug>/notes.md`.

### Step 3: Translate Faithfully into Strudel

- Set tempo accurately with `setcpm(quarterBpm / quarterBeatsPerBar)` (e.g. `setcpm(120 / 4)` for 120 BPM in 4/4, `setcpm(90 / 3)` for 90 BPM in 3/4, `setcpm(200 / 3)` for 200 quarter-BPM in 6/8; `ai-music-studio midi` prints the exact `setcpm(...)` expression).
- Separate each partiture voice (melody, harmony/chords, bass, drums) into its own named `const` layer.
- Preserve the exact pitches, octaves, chord voicings, rests, and syncopations from the score. Do not simplify signature riffs unless the user asks for a simplified version.
- Match the original instrumentation using Strudel synths or samples (use `fetch-audio` + `sample-instrument` when a signature sound is needed).

### Step 4: Verify & Audition

- If feel, swing, drum groove, or octave placement is ambiguous in the score, cross-check against a reference clip using the `fetch-audio` skill.
- Save `projects/<song-slug>/track.strudel`. If it is already active in the running studio, saving reloads playback automatically (do not re-run `play` or `curl POST /play`). Otherwise start/switch to it with `ai-music-studio play projects/<song-slug>` (or `npx tsx src/cli/index.ts play projects/<song-slug>`), and confirm clean evaluation via `status` if needed.

## 3. Fallback Policy

If online search yields no reliable partiture, MIDI, or transcription:

1. Download a reference recording with the `fetch-audio` skill and extract BPM, key, and pitch content programmatically.
2. If neither a score nor reference audio is available, inform the user clearly and ask for a MIDI file, sheet music, tab, or audio link instead of guessing.
