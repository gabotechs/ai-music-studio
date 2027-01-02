---
name: fetch-audio
description: Search and download audio samples, one-shots, stems, or reference tracks from public sample repositories (GitHub CC0 libraries, Strudel dough-samples manifests, Internet Archive, optional Freesound API) and online sources (YouTube, SoundCloud, Bandcamp, direct URLs) as WAV using curl, yt-dlp, and ffmpeg. Use when acquiring instrument one-shots, drum hits, reference tracks, acapellas, stems, or sample packs.
metadata:
  internal: false
---

# Fetch Audio

Acquire audio from public sample repositories or online sources and save it as
clean 44.1 kHz WAV (into `/tmp/` for immediate sample prep or
`~/.ai-music-studio/projects/<song-slug>/reference/` for chopping). _(For
original custom textures, synths, loops, or vocals, use the **`musicgpt`** skill
instead.)_

## 1. Public One-Shot & Instrument Sample Repositories (Zero API Key)

When you need real studio-recorded instruments, orchestral notes, or classic
drum hits, **search these open repositories with `curl` first** — they require
no API key and serve clean `.wav` files directly.

### A. Strudel `dough-samples` JSON Manifests (Fastest — CDN, no rate limit)

Each JSON manifest in
[`felixroos/dough-samples`](https://github.com/felixroos/dough-samples) has a
`"_base"` URL and already URL-encoded relative audio paths:

| Manifest URL (`https://raw.githubusercontent.com/felixroos/dough-samples/main/...`) | Contents                                                                                       |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `vcsl.json`                                                                         | **VCSL** (CC0): orchestral, acoustic, folk, and world instrument `.wav` one-shots & percussion |
| `tidal-drum-machines.json`                                                          | Classic drum machines (TR-808, TR-909, LinnDrum, CR-78, etc.) `.wav` hits                      |
| `Dirt-Samples.json`                                                                 | TidalCycles drum hits, breaks, synths, vocals, and percussion `.wav`s                          |
| `piano.json`                                                                        | Salamander Grand Piano notes (`.mp3` — convert to 44.1 kHz `.wav` with `ffmpeg`)               |
| `EmuSP12.json` / `mridangam.json`                                                   | E-mu SP-12 drum hits / South Indian mridangam percussion                                       |

Example search & download:

```sh
# Cache manifest once and search by keyword (e.g. "timpani", "bassdrum", "909")
curl -sf "https://raw.githubusercontent.com/felixroos/dough-samples/main/vcsl.json" -o /tmp/vcsl.json
grep -iE '"_base"|timpani|bassdrum' /tmp/vcsl.json | head -n 20

# Combine "_base" + relative path to download the raw .wav directly
curl -fL "https://raw.githubusercontent.com/sgossner/VCSL/master/<relative-path>" -o /tmp/raw_hit.wav
```

### B. Curated CC0 / Open Instrument Repos via GitHub Trees API

For rich multi-articulation orchestral and acoustic `.wav` one-shots (already
named by instrument, articulation, and pitch):

- **[`sgossner/VSCO-2-CE`](https://github.com/sgossner/VSCO-2-CE)** (CC0) —
  Chamber orchestra `.wav`s: violins, violas, cellos, French horns, trumpets,
  trombones, timpani, woodwinds, harp, organ (spiccato, pizzicato, sustained,
  etc.).
- **[`nbrosowsky/tonejs-instruments`](https://github.com/nbrosowsky/tonejs-instruments)**
  — Acoustic instruments (`violin`, `cello`, `contrabass`, `french-horn`,
  `trombone`, `trumpet`, `tuba`, `flute`, `clarinet`, `saxophone`, `piano`,
  `organ`, `harp`, `guitar-*`, `bass-electric`, `xylophone`) with `.wav` files
  under `samples/<instrument>/<note>.wav`.

Cache the repo tree JSON in `/tmp` (unauthenticated GitHub API allows 60
req/hr), search paths, and **URL-encode spaces (`%20`) and `#` (`%23`)** before
downloading from `raw.githubusercontent.com`:

```sh
# Cache tree once and search for matching .wav paths (e.g. French horn or violin)
curl -sf "https://api.github.com/repos/sgossner/VSCO-2-CE/git/trees/master?recursive=1" -o /tmp/vsco_tree.json
grep -oiE '"path":"[^"]*Horn[^"]*\.wav"' /tmp/vsco_tree.json | head -n 20

# URL-encode spaces and '#' (common in note names like A#1 / C#3) and download
RAW_PATH="Brass/F Horn/mute/MOHorn_mute_A#1_v1_1.wav"
ENC_PATH=$(printf '%s' "$RAW_PATH" | sed 's/ /%20/g; s/#/%23/g')
curl -fL "https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/${ENC_PATH}" -o /tmp/raw_horn.wav
```

### C. Internet Archive Search & Metadata API (Broad CC0 / Public Domain Audio)

Useful for public-domain sample packs, vintage synths, field recordings, and
vocals:

```sh
# 1. Search items containing WAV audio
curl -sf "https://archive.org/advancedsearch.php?q=violin+sample+AND+mediatype:audio+AND+format:WAVE&fl%5B%5D=identifier,title&rows=10&output=json"

# 2. List .wav files inside a chosen <identifier>
curl -sf "https://archive.org/metadata/<identifier>/files" | grep -oiE '"name":"[^"]+\.wav"' | head -n 20

# 3. Download a file (URL-encode spaces if present)
curl -fL "https://archive.org/download/<identifier>/<url-encoded-filename>" -o /tmp/raw_sample.wav
```

### D. Freesound API v2 (Optional — if `$FREESOUND_API_KEY` is set)

If the environment already has `FREESOUND_API_KEY`, use Freesound's text search
(600k+ tagged one-shots, drums, vocals, and SFX with duration/license filters):

```sh
curl -sf "https://freesound.org/apiv2/search/text/?query=epic+choir+one+shot&filter=duration:%5B0+TO+6%5D&fields=id,name,duration,license,previews&page_size=5&token=${FREESOUND_API_KEY}"
```

Download `previews["preview-hq-mp3"]` (or `preview-hq-ogg`) and convert to 44.1
kHz `.wav` with `ffmpeg`.

## 2. Search & Download from YouTube, SoundCloud, or Bandcamp (`yt-dlp`)

Preview search results (title, duration, URL) before downloading:

```sh
yt-dlp --flat-playlist --print "%(id)s | %(duration_string)s | %(title)s | %(webpage_url)s" \
  "ytsearch5:<artist> <song> <part>"
```

Download a specific URL (or top search hit) directly as uncompressed WAV:

```sh
mkdir -p projects/<song-slug>/reference
yt-dlp -x --audio-format wav --audio-quality 0 --no-playlist \
  -o "projects/<song-slug>/reference/<name>.%(ext)s" \
  "<url-or-ytsearch1:query>"
```

To download only a short section (faster for long videos) using
`--download-sections`:

```sh
yt-dlp -x --audio-format wav --audio-quality 0 --no-playlist \
  --download-sections "*0:00-0:30" \
  -o "projects/<song-slug>/reference/<name>.%(ext)s" \
  "<url>"
```

## 3. Download from Direct Audio URLs

For direct `.wav`, `.mp3`, `.ogg`, or `.flac` links, fetch with `curl` and
convert to 44.1 kHz WAV with `ffmpeg`:

```sh
curl -fL "<direct-audio-url>" -o /tmp/raw_download.tmp
ffmpeg -y -i /tmp/raw_download.tmp -ar 44100 /tmp/raw_download.wav
rm /tmp/raw_download.tmp
```

## 4. Verify & Hand Off

Confirm duration, sample rate, and channels with `ffprobe` (or
`ai-music-studio wav info`):

```sh
ffprobe -v quiet -print_format json -show_format -show_streams /tmp/raw_download.wav
```

- For **single pitched instrument notes**, hand off to **`sample-instrument`**
  to calibrate to `C2`, normalize, save to the working tree, and prompt the
  human to audition.
- For **loops, stems, or reference recordings to slice**, hand off to
  **`chop-audio`**.
