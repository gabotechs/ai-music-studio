---

name: fetch-audio
description: Search and download audio from online sources (YouTube, SoundCloud, Bandcamp, Internet Archive, direct URLs) into a project's reference folder as WAV using yt-dlp, curl, and ffmpeg. Use when acquiring reference tracks, acapellas, stems, or sample packs to chop.
---

# Fetch Audio

Acquire audio from online sources and save it as clean 44.1 kHz WAV inside `projects/<song-slug>/reference/` so it is ready for inspection and chopping. _(If you want original custom loops, vocals, textures, or one-shots rather than existing online audio, use the **`musicgpt`** skill instead.)_

## 1. Search & Preview Candidates (Before Downloading)

Use `yt-dlp --flat-playlist` to inspect search results (title, duration, URL) without downloading anything yet:

```sh
yt-dlp --flat-playlist --print "%(id)s | %(duration_string)s | %(title)s | %(webpage_url)s" \
  "ytsearch5:<artist> <song> <part>"
```
Pick the cleanest match (e.g., isolated bass, instrumental, acapella, or clean one-shot) based on title and duration.

## 2. Download from YouTube, SoundCloud, or Bandcamp (`yt-dlp`)

Download a specific URL (or top search hit) directly as uncompressed WAV:

```sh
mkdir -p projects/<song-slug>/reference
yt-dlp -x --audio-format wav --audio-quality 0 --no-playlist \
  -o "projects/<song-slug>/reference/<name>.%(ext)s" \
  "<url-or-ytsearch1:query>"
```
To download only a short section (faster for long videos) using `--download-sections`:

```sh
yt-dlp -x --audio-format wav --audio-quality 0 --no-playlist \
  --download-sections "*0:00-0:30" \
  -o "projects/<song-slug>/reference/<name>.%(ext)s" \
  "<url>"
```

## 3. Download from Direct Audio URLs (Archive.org, Freesound, etc.)

For direct `.wav`, `.mp3`, `.ogg`, or `.flac` links, fetch with `curl` and normalize to 44.1 kHz WAV with `ffmpeg`:

```sh
mkdir -p projects/<song-slug>/reference
curl -fL "<direct-audio-url>" -o projects/<song-slug>/reference/<name>.tmp
ffmpeg -y -i projects/<song-slug>/reference/<name>.tmp -ar 44100 \
  projects/<song-slug>/reference/<name>.wav
rm projects/<song-slug>/reference/<name>.tmp
```

## 4. Verify the Downloaded File

Confirm duration, sample rate, and channels with `ffprobe`:

```sh
ffprobe -v quiet -print_format json -show_format -show_streams \
  projects/<song-slug>/reference/<name>.wav
```

## 5. Next Step

Once verified in `projects/<song-slug>/reference/<name>.wav`, hand off to the **chop-audio** skill to isolate frequency bands or slice into `projects/<song-slug>/samples/`.
