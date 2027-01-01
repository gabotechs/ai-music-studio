# AGENTS.md

Guidance for AI agents working in the **ai-music-studio** repository.

## Project Overview

AI Music Studio is a local, Strudel-powered music studio combining:

- A **Hono loopback backend** (`src/backend/server.ts`, default `http://127.0.0.1:4322`) that bridges the CLI, filesystem, sample library, and browser engine via HTTP JSON + Server-Sent Events (`GET /events`, `POST /ack`).
- A **React + Vite studio frontend** (`src/frontend/`) with Monaco Editor (`monaco-editor`, `monaco-vim`, `@shikijs/monaco`, `@strudel/web`, Tailwind CSS v4, Jotai state, waveform viewer, and sample editor/recorder).
- A standalone **offline renderer** (`src/offline-renderer/`) served at `/offline-renderer/` for fast, headless `OfflineAudioContext` WAV rendering without loading the studio UI.
- A **CLI** (`src/cli/index.ts`) for scaffolding projects, rendering offline, managing sample versions, and controlling playback (`new`, `play`, `stop`, `status`, `render`, `sample`).
- **Agent skills** (`.agents/skills/*/SKILL.md`) for Strudel composition, audio fetching/chopping/recording, and sample verification.

## Commands

```sh
# Development (runs Hono server via tsx watch + Vite UI on :5173)
npm run dev
npm run dev:server   # Hono API server only (127.0.0.1:4322)
npm run dev:ui       # Vite dev server only (127.0.0.1:5173, proxies API to :4322)

# Build & Typecheck
npm run build        # Builds frontend, offline-renderer, backend, CLI, and shared into dist/
npx tsc --noEmit     # Typecheck all TypeScript files

# Tests (Node built-in test runner via tsx)
npm test

# Studio CLI
npm run studio:new -- <project-name>
npm run studio:play -- <project-or-file>
npm run studio:stop
npm run studio:status
```

> **Note:** `npm test` explicitly lists each test file in `package.json`. When adding a new `*.test.ts` file, add it to the `test` script in `package.json`.

## Repository Structure

```
src/
├── backend/
│   ├── server.ts     # Hono loopback server, SSE /events, sample & file endpoints
│   ├── dev.ts        # Dev server entry point
│   ├── chrome.ts     # Chrome/Chromium binary locator
│   ├── paths.ts      # OS-aware studio home/projects/samples path resolution
│   ├── projects.ts   # Project scaffolding (with git init) and listing
│   ├── projectGit.ts # Per-project Git integration (simple-git) for tracks and project samples
│   ├── gitRoutes.ts  # Hono /git/* sub-router mounted by server.ts
│   └── sampleStore.ts# Local sample file (<id>.wav) and metadata (<id>.yaml) helpers
├── cli/
│   └── index.ts      # Commander CLI + Chrome launcher
├── frontend/
│   ├── index.html    # Studio UI HTML entry
│   ├── components/   # React UI (TrackEditor, SampleEditor, WaveformViewer, etc.)
│   ├── context/      # StudioContext
│   ├── hooks/        # useStudioEngine, useAudioRecorder, useSaveShortcut
│   ├── lib/          # strudel.ts, api.ts, diagnostics.ts, timeline.ts
│   └── state/        # Jotai atoms (editorAtoms.ts)
├── offline-renderer/
│   ├── index.html    # Standalone headless renderer HTML entry
│   ├── main.ts       # Fetches render job, renders offline, uploads WAV/error
│   ├── api.ts        # Render job HTTP helpers
│   └── render.ts     # OfflineAudioContext + superdough WAV renderer
└── shared/
    ├── protocol.ts       # Shared HTTP/SSE TypeScript interfaces
    ├── sampleMetadata.ts # YAML sidecar parser/serializer ({ name, description })
    ├── wav.ts            # Pure PCM-to-WAV encoder & mono downmixer
    └── types/            # Shared ambient module declarations (strudel-web.d.ts)
scripts/
└── dev.ts            # Unified dev runner (backend + Vite + Chrome)
samples/              # Built-in shared audio samples (.wav + .yaml sidecars)
.agents/skills/       # AI agent skills (SKILL.md + helper scripts)
```

## Data & Sample Paths

User projects and user-level shared samples are stored **outside** the repository (see `src/backend/paths.ts`):

- Override with `AI_MUSIC_STUDIO_HOME`
- macOS / default Linux: `~/.ai-music-studio/{projects,samples}`
- Linux with XDG: `$XDG_DATA_HOME/ai-music-studio/{projects,samples}`
- Windows: `%APPDATA%\ai-music-studio\{projects,samples}`

Sample resolution merges built-in `samples/`, user shared samples, and active project `samples/` (project-local overrides shared). Each sample can have a `.yaml` metadata sidecar (`name`, `description`) managed by `src/backend/sampleStore.ts`. Each song project directory is a real Git repository (`src/backend/projectGit.ts`) tracking both `.strudel` tracks and project-local `samples/`, while shared samples remain untracked.

## Skills

Read the relevant skill before performing music production, sampling, or Strudel workflows:

- **`.agents/skills/setup-strudel/SKILL.md`** — Set up and verify local Strudel playback, bootstrap a workstation, or diagnose silent playback.
- **`.agents/skills/strudel-api/SKILL.md`** — Strudel live-coding API reference (mini-notation, synthesis, sampling, effects, modulation, pattern transforms, arrangement, and live-editing verification).
- **`.agents/skills/basslines/SKILL.md`** — Write, layer, and mix basslines in Strudel and balance low-end gain against melodies.
- **`.agents/skills/recreate-song/SKILL.md`** — Workflow for covering, transcribing, or recreating existing songs from verified scores/MIDI/tabs instead of guessing from memory.
- **`.agents/skills/fetch-audio/SKILL.md`** — Search and download reference audio, stems, or sample packs from online sources as WAV using `yt-dlp`, `curl`, and `ffmpeg`.
- **`.agents/skills/chop-audio/SKILL.md`** — Inspect, isolate, and chop audio files into local Strudel one-shots and multi-sample banks with `ffprobe` and `ffmpeg`.
- **`.agents/skills/sample-instrument/SKILL.md`** — Extract a single one-shot WAV, measure its fundamental frequency, and pitch-calibrate it as a playable Strudel instrument.
- **`.agents/skills/record-audio/SKILL.md`** — Guide the user to record live audio via the browser microphone recorder and prepare the resulting `.wav` + `.yaml` sidecars.
- **`.agents/skills/render-audio/SKILL.md`** — Render a Strudel track or isolated snippet (e.g. just a melody) to `.wav` via `npm run studio -- render` for audio inspection and troubleshooting.
- **`.agents/skills/audio-analysis/SKILL.md`** — Analyze rendered tracks, isolated melodies, and reference audio (time-series pitch/onset tracking, spectrogram PNGs, and multi-stem mix balance & masking).
- **`.agents/skills/musicgpt/SKILL.md`** — Generate local `.wav` audio from text, lyrics, or reference audio prompts and ask semantic questions about `.wav` files using the `musicgpt` CLI.
- **`.agents/skills/sample-versioning/SKILL.md`** — Manage Git-backed song projects (both `.strudel` tracks and project `samples/`) and plain `<id>.wav` + `<id>.yaml` sample sidecars so saving stays separate from committing.
- **`.agents/skills/verify-sample/SKILL.md`** — Verify edited/recorded `.wav` samples (volume, audibility, sound character, pitch) before committing them.

## Conventions

- **Module system & TypeScript:** Pure ESM (`"type": "module"`), `strict: true`, `moduleResolution: "bundler"`. Keep shared request/response and SSE types in `src/shared/protocol.ts`.
- **Server:** Loopback-only (`127.0.0.1`, port `STRUDEL_PORT` or `4322`). Keep filesystem access restricted to allowed workspace/studio directories. The server automatically watches the active `.strudel` file (`watchActiveFile`) and pushes saved edits to the browser over SSE (~150ms)—do **not** run `play` or `curl POST /play` to reload an already-active track.
- **Frontend:** React 19, Tailwind CSS v4, Jotai for editor state, Monaco Editor (`monaco-editor`, `monaco-vim`, `@shikijs/monaco`) for `.strudel` editing. Do not bypass `src/frontend/lib/api.ts` for server calls.
- **Prefer open-source tooling:** Always prefer established, well-maintained open-source libraries and built-in platform capabilities over hand-rolling custom implementations (e.g., tokenizers, parsers, themes, or language services). Only write custom code when no suitable open-source solution exists or when thin glue is needed to integrate one.
- **Testing:** Use `node:test` and `node:assert/strict` (run with `tsx --test`). Always run `npm test` and `npx tsc --noEmit` after making code changes.
- **CLI:**: Contributions to the CLI should not be exposed through the main
  package.json. The agents should interact with the CLI directly, not via `npm run` command prefixes.
