# AI Music Studio

An AI-driven music studio powered by [Strudel](https://strudel.cc/). AI agents write and live-edit `.strudel` tracks and generate local audio samples while a lightweight browser monitor displays live code diffs and plays audio without manual intervention.

## Architecture

```
+-------------------------------------------------------------------------+
|  AI Agent / User                                                        |
|  - Skills (skills/*)                                                    |
|  - Studio CLI (src/server/cli.ts): start | play | watch | stop | status |
+-------------------------------+-----------------------------------------+
                                |
                                | HTTP JSON (POST /play, POST /stop, GET /status)
                                v
+-------------------------------------------------------------------------+
|  Hono Loopback Server  (src/server/server.ts  @  127.0.0.1:4322)        |
|                                                                         |
|  - Control API:   POST /play, POST /stop, GET /status                   |
|  - Event Stream:  GET  /events  (SSE: pushes play & stop commands)      |
|  - Ack Endpoint:  POST /ack     (receives eval & AudioContext results)  |
|  - Workspace I/O: GET  /file, POST /save  (reads/writes .strudel files) |
|  - Sample Server: GET  /samples/strudel.json, GET /samples/*            |
|  - Static UI:     serves built React bundle from dist/                  |
+----------+---------------------+----------------------------+-----------+
           |                     |                            ^
           | reads/writes        | SSE (play / stop)          | HTTP
           | .strudel &          | + static UI & samples      | POST /ack
           | samples/*           |                            | GET /file, POST /save
           v                     v                            |
+--------------------+   +------------------------------------+-----------+
|  Local Workspace   |   |  Chrome App Window (Autoplay Enabled)          |
|  - tracks/*.strudel|   |                                                |
|  - samples/*       |   |  - React UI (src/client/App.tsx)               |
+--------------------+   |    * Syncs active file to URL (?file=...)      |
                         |    * Transport, audio state & sample list      |
                         |  - TrackEditor (src/client/components/)        |
                         |    * CodeMirror 6 editor, Cmd+Enter to apply   |
                         |  - Strudel Engine (src/client/lib/strudel.ts)  |
                         |    * @strudel/web + explicit Web AudioContext  |
                         |    * Auto-reloads /samples/strudel.json        |
                         |                         |                      |
                         |                         v                      |
                         |                 Web Audio API -> Speakers      |
                         +------------------------------------------------+
```

### Components & Communication

1. **AI Agent / User & CLI (`src/server/cli.ts`)**:
   - The CLI starts the local server + Chrome (`studio:start`), pushes a `.strudel` file (`studio:play`), watches a file for IDE saves (`studio:watch`), silences playback (`studio:stop`), or queries state (`studio:status`).
   - All commands talk to the Hono server over loopback HTTP JSON (`127.0.0.1:4322`).

2. **Hono Loopback Server (`src/server/server.ts`)**:
   - Acts as the bridge between the CLI/filesystem and the browser audio engine.
   - Holds an open **Server-Sent Events (`GET /events`)** connection to the browser. When `POST /play` or `POST /stop` arrives, the server assigns a command ID, pushes the event over SSE, and waits for the browser to reply on **`POST /ack`** before returning the result to the caller.
   - Dynamically scans `samples/` on every request to **`GET /samples/strudel.json`** and serves audio files under **`GET /samples/*`**.
   - Exposes **`GET /file`** and **`POST /save`** (restricted to the workspace root) so the browser UI can reload the active file on refresh and save manual edits back to disk.

3. **Shared Protocol (`src/shared/protocol.ts`)**:
   - Defines all TypeScript interfaces shared by the server, CLI, and React client (`PlayCommand`, `StopCommand`, `EngineAck`, `StudioStatus`, `FileResponse`, `SaveRequest`, `SampleMap`).

4. **Browser Studio Monitor (`src/client/`)**:
   - Launched by `studio:start` in a dedicated Chrome app window with `--autoplay-policy=no-user-gesture-required` so Web Audio starts without manual clicks.
   - **`App.tsx`** subscribes to `/events`, updates the URL (`/?file=...`) so `Cmd+R` preserves the open track, and reports evaluation/audio status back via `POST /ack`.
   - **`TrackEditor.tsx`** renders an editable CodeMirror 6 view where **Cmd+Enter** evaluates changes live and saves them to disk via `POST /save`.
   - **`lib/strudel.ts`** boots `@strudel/web` with an explicit `AudioContext`, refreshes local samples before every evaluation, and outputs audio through the Web Audio API.

## Quick Start

```sh
# Install dependencies
npm install

# Build the React UI, start the Hono loopback server, and open the Studio Monitor
npm run studio:start

# Play a .strudel track (in another terminal)
npm run studio:play -- tracks/four-on-the-floor.strudel

# Watch a .strudel track and auto-reload on save
npm run studio:watch -- tracks/four-on-the-floor.strudel

# Check engine & Web Audio status
npm run studio:status

# Silence playback
npm run studio:stop
```

## Local Samples

Drop any `.wav`, `.mp3`, `.ogg`, `.flac`, `.m4a`, or `.webm` file into `samples/` (or `samples/<kit>/` for multi-sample banks). The server dynamically generates `http://127.0.0.1:4322/samples/strudel.json` and the browser engine reloads it before every `play`, so newly generated samples can be used immediately in a track:

```js
// Plays samples/ping.wav
s("ping*4").gain(0.45)
```

## Project Structure

- `src/server/server.ts` — Loopback-only Hono server (SSE `/events`, `/play`, `/stop`, `/ack`, `/status`, `/file`, `/save`, `/samples/*`, static `dist/`).
- `src/server/cli.ts` — CLI controller (`start`, `play`, `watch`, `stop`, `status`) and Chrome launcher (`--autoplay-policy=no-user-gesture-required`).
- `src/shared/protocol.ts` — Shared TypeScript types for SSE events and HTTP payloads.
- `src/client/App.tsx` — React studio monitor (transport badges, audio status, local samples list, revision counter, URL-backed `?file=` persistence).
- `src/client/components/TrackEditor.tsx` — Editable CodeMirror 6 view with `Cmd+Enter` live evaluation and save-to-disk.
- `src/client/lib/strudel.ts` — `@strudel/web` wrapper with explicit `AudioContext` and automatic local sample loading.
- `skills/` — Agent skills for setup, composition, arrangement, and live operation.
