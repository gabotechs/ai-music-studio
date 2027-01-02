# AGENTS.md

Guidance for AI agents working in the **ai-music-studio** repository.

## Project Overview

AI Music Studio is a local, Strudel-powered music studio combining:

- A **Hono loopback backend** (`src/backend/server.ts`, default
  `http://127.0.0.1:4322`) that bridges the CLI, filesystem, sample library, and
  browser engine via HTTP JSON + Server-Sent Events (`GET /events`,
  `POST /ack`).
- A **React + Vite studio frontend** (`src/frontend/`) with Monaco Editor
  (`monaco-editor`, `monaco-vim`, `@shikijs/monaco`, `@strudel/web`, Tailwind
  CSS v4, Jotai state, waveform viewer, and sample editor/recorder).
- A standalone **offline renderer** (`src/offline-renderer/`) served at
  `/offline-renderer/` for fast, headless `OfflineAudioContext` WAV rendering
  without loading the studio UI.
- A **CLI** (`src/cli/index.ts`) for scaffolding projects, fast pure-Node track
  checks, rendering offline, inspecting MIDI/WAV files, managing sample
  versions, and controlling playback (`new`, `play`, `stop`, `status`, `check`,
  `render`, `sample`, `midi`, `wav`).
- **Agent skills** (`.agents/skills/*/SKILL.md`) for Strudel composition, audio
  fetching/chopping/recording, and sample verification.

## Commands

```sh
# Development (runs Hono server on :4323 via tsx watch + Vite UI on :5173)
npm run dev
npm run dev:server   # Hono API server only (127.0.0.1:4323)
npm run dev:ui       # Vite dev server only (127.0.0.1:5173, proxies API to :4323)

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

> **Note:** `npm test` explicitly lists each test file in `package.json`. When
> adding a new `*.test.ts` file, add it to the `test` script in `package.json`.

## Repository Structure

```
src/
├── backend/
│   ├── server.ts     # Hono loopback server facade (SSE, watchers, static UI)
│   ├── dev.ts        # Dev server entry point
│   ├── routes/       # Scoped Hono sub-routers (files, git, playback, projects, render, samples)
│   └── @common/      # Low-level backend utilities (audio MIME/extensions, paths/guards, Git primitives)
├── cli/
│   └── index.ts      # Commander CLI + Chrome launcher
├── frontend/
│   ├── index.html    # Studio UI HTML entry
│   ├── @common/      # Frontend-wide shared HTTP helpers, Jotai UI state atoms, and types
│   ├── components/   # Feature UI panels (index.ts, track-editor/, timeline/, sample-editor/, sidebar/, header/, @common/, ProjectGitPanel)
│   └── studio-engine/# Strudel playback runtime (strudel.ts, timeline.ts, timelineStore.ts), StudioContext, and useStudioEngine
├── offline-renderer/
│   ├── index.html    # Standalone headless renderer HTML entry
│   ├── main.ts       # Fetches render job, renders offline, uploads WAV/error
│   ├── api.ts        # Render job HTTP helpers
│   └── render.ts     # OfflineAudioContext + superdough WAV renderer
└── @common/
    ├── protocol.ts       # Shared HTTP/SSE TypeScript interfaces
    ├── lane.ts           # Canonical Strudel hap lane naming (frontend + offline-renderer)
    ├── renderOptions.ts  # Shared render flag/header parsers (CLI + backend)
    ├── wav.ts            # Pure PCM-to-WAV encoder & mono downmixer
    └── types/            # Shared ambient module declarations (strudel-web.d.ts)
scripts/
└── dev.ts            # Unified dev runner (backend + Vite + Chrome)
samples/              # Built-in shared audio samples (.wav + .yaml sidecars)
.agents/skills/       # AI agent skills (SKILL.md + helper scripts)
```

## Data & Sample Paths

User projects and user-level shared samples are stored **outside** the
repository (see `src/backend/paths.ts`):

- Override with `AI_MUSIC_STUDIO_HOME`
- macOS / default Linux: `~/.ai-music-studio/{projects,samples}`
- Linux with XDG: `$XDG_DATA_HOME/ai-music-studio/{projects,samples}`
- Windows: `%APPDATA%\ai-music-studio\{projects,samples}`

Sample resolution merges built-in `samples/`, user shared samples, and active
project `samples/` (project-local overrides shared). Each sample can have a
`.yaml` metadata sidecar (`name`, `description`) managed by
`src/backend/sampleStore.ts`. Each song project directory is a real Git
repository (`src/backend/projectGit.ts`) tracking both `.strudel` tracks and
project-local `samples/`, while shared samples remain untracked.

## Skills

Read the relevant skill before performing music production, sampling, or Strudel
workflows:

- **`.agents/skills/setup-strudel/SKILL.md`** — Check required workstation tools
  (Node, Git, Chrome, `ffmpeg`, `yt-dlp`, `musicgpt`), detect/reuse or spawn the
  studio server in standard or repo dev mode, and diagnose playback/connection
  issues.
- **`.agents/skills/strudel-api/SKILL.md`** — Strudel live-coding API reference
  (mini-notation, synthesis, sampling, effects, modulation, pattern transforms,
  arrangement, and live-editing verification).
- **`.agents/skills/basslines/SKILL.md`** — Write, layer, and mix basslines in
  Strudel and balance low-end gain against melodies.
- **`.agents/skills/recreate-song/SKILL.md`** — Workflow for covering,
  transcribing, or recreating existing songs from verified scores/MIDI/tabs
  instead of guessing from memory.
- **`.agents/skills/fetch-audio/SKILL.md`** — Search and download reference
  audio, stems, or sample packs from online sources as WAV using `yt-dlp`,
  `curl`, and `ffmpeg`.
- **`.agents/skills/chop-audio/SKILL.md`** — Inspect, isolate, and chop audio
  files into local Strudel one-shots and multi-sample banks with `ffprobe` and
  `ffmpeg`.
- **`.agents/skills/sample-instrument/SKILL.md`** — Extract a single one-shot
  WAV, measure its fundamental frequency, and pitch-calibrate it as a playable
  Strudel instrument.
- **`.agents/skills/record-audio/SKILL.md`** — Guide the user to record live
  audio via the browser microphone recorder and prepare the resulting `.wav` +
  `.yaml` sidecars.
- **`.agents/skills/render-audio/SKILL.md`** — Render a Strudel track or
  isolated snippet to `.wav` via `ai-music-studio render` for exporting audio or
  quick non-silent/non-clipping checks.
- **`.agents/skills/musicgpt/SKILL.md`** — Generate local `.wav` audio from
  text, lyrics, or reference audio prompts using the `musicgpt` CLI.
- **`.agents/skills/sample-versioning/SKILL.md`** — Manage Git-backed song
  projects (both `.strudel` tracks and project `samples/`) and plain `<id>.wav` +
  `<id>.yaml` sample sidecars so saving stays separate from committing.
- **`.agents/skills/verify-sample/SKILL.md`** — Run deterministic sanity checks
  (silence, clipping, duration, pitch calibration) on `.wav` samples, save to
  the working tree, and prompt the human to audition them in the Studio UI
  before committing.
- **`.agents/skills/release/SKILL.md`** — Cut and publish a new release of
  `ai-music-studio` to npm and GitHub Releases (pre-flight checks, Git LFS
  sample verification, version bump, `npm pack` audit, interactive npm publish,
  and git tag / GitHub Release).

## Conventions

- **Module system & TypeScript:** Pure ESM (`"type": "module"`), `strict: true`,
  `moduleResolution: "bundler"`. Keep shared request/response and SSE types in
  `src/@common/protocol.ts`.
- **Server:** Loopback-only (`127.0.0.1`, port `STRUDEL_PORT` or `4322` in
  production / `4323` in development). Keep filesystem access restricted to
  allowed workspace/studio directories. The server automatically watches the
  active `.strudel` file (`watchActiveFile`) and pushes saved edits to the
  browser over SSE (~150ms)—do **not** run `play` or `curl POST /play` to reload
  an already-active track.
- **Frontend:** React 19, Tailwind CSS v4, Jotai for editor state, Monaco Editor
  (`monaco-editor`, `monaco-vim`, `@shikijs/monaco`) for `.strudel` editing.
  Keep single-component HTTP calls colocated with their caller and shared
  endpoints in `src/frontend/@common/api.ts` or
  `src/frontend/components/@common/api.ts`.
- **Prefer open-source tooling:** Always prefer established, well-maintained
  open-source libraries and built-in platform capabilities over hand-rolling
  custom implementations (e.g., tokenizers, parsers, themes, or language
  services). Only write custom code when no suitable open-source solution exists
  or when thin glue is needed to integrate one.
- **Testing:** Use `node:test` and `node:assert/strict` (run with `tsx --test`).
  Always run `npm test` and `npx tsc --noEmit` after making code changes.
- **No custom Python scripts — use project tools exclusively:** Agents are
  **strictly prohibited** from writing or running custom Python scripts
  (including `python3 -c` one-liners, `.py` files, NumPy/SciPy DSP synthesizers,
  custom MIDI parsers, or ad-hoc audio/analysis scripts). Agents are exclusively
  restricted to the tools provided by this project and its skills: the
  `ai-music-studio` CLI (`new`, `play`, `stop`, `status`, `render`, `sample`,
  `midi`, `wav`), Strudel synthesis/effects in `.strudel` files, and the
  documented workstation CLI tools (`ffmpeg`, `ffprobe`, `yt-dlp`, `musicgpt`,
  `curl`). If a needed capability is missing from the project's tools, do not
  work around it with Python — stick to the project tools or inform the user.
- **Humans judge sound:** Never use heuristic scripts or AI critics
  (`musicgpt ask`, Python DSP judges) to decide whether a sample or mix sounds
  good. Use deterministic helpers only for mechanical prep (pitch calibration
  via `wav peaks`, peak normalization via `wav normalize`,
  non-silent/non-clipping checks), save to the working tree, and prompt the
  human in short loops to audition and green-light sounds with their own ears
  before committing.
- **CLI:**: Contributions to the CLI should not be exposed through the main
  package.json. The agents should interact with the CLI directly, not via
  `npm run` command prefixes.
