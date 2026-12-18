# AI Music Studio

An AI-driven music studio powered by [Strudel](https://strudel.cc/). AI agents write and live-edit `.strudel` tracks and generate local audio samples while a lightweight browser monitor displays live code diffs and plays audio without manual intervention.

## Architecture

```mermaid
flowchart LR
    subgraph Agent["AI Agent / User"]
        Skills["Skills<br/>(skills/*)"]
        CLI["Studio CLI<br/>(server/cli.ts)"]
    end

    subgraph Disk["Local Workspace"]
        Tracks[".strudel Tracks"]
        Samples["samples/<br/>(.wav, .mp3, .ogg, ...)"]
    end

    subgraph Server["Hono Loopback Server (127.0.0.1:4322)"]
        API["Control API<br/>POST /play, /stop<br/>GET /status"]
        SSE["SSE Stream<br/>GET /events"]
        Ack["Ack Endpoint<br/>POST /ack"]
        SampleSrv["Sample Server<br/>GET /samples/strudel.json<br/>GET /samples/*"]
        Static["Static UI<br/>dist/"]
    end

    subgraph Browser["Chrome App Window (Autoplay Enabled)"]
        UI["React + Tailwind UI<br/>(src/App.tsx)"]
        Editor["CodeMirror 6<br/>Track Editor<br/>(TrackEditor.tsx)"]
        Engine["@strudel/web<br/>(src/lib/strudel.ts)"]
        Audio["Web Audio API<br/>(Speakers)"]
    end

    Skills -.-> CLI
    Tracks --> CLI
    CLI -->|"HTTP JSON"| API
    API -->|"play / stop"| SSE
    SSE -->|"EventSource"| UI
    UI --> Editor
    UI --> Engine
    Samples --> SampleSrv
    SampleSrv -->|"auto-refresh on play"| Engine
    Engine --> Audio
    Engine -->|"eval + audioState"| Ack
    Ack --> API
    Static --> UI
```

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
