---
name: setup-strudel
description: Check required system tools, start or connect to the AI Music Studio server (standard or repo dev mode), verify live Strudel playback status, and diagnose connection or silence issues. Use at the start of a studio session, when launching or inspecting the server process, or when tools/playback are broken.
metadata:
  internal: false
---

# Studio Server & Environment Setup

Workflow for verifying required workstation tools and managing the AI Music
Studio server process across standard and development sessions.

## 1. Check Expected System Tools

Run one quick check to see what is installed on `PATH`:

```sh
for cmd in node npm git ffmpeg ffprobe yt-dlp musicgpt ai-music-studio; do
  printf "%-16s %s\n" "$cmd" "$(command -v "$cmd" || echo MISSING)"
done
```

Also verify a Chromium browser (Google Chrome or Chromium) is available for the
studio window and offline rendering.

### Tool requirements & installation

Only block on tools needed for the current task (e.g., pure synthesis tracks do
not need `yt-dlp` or `musicgpt`). **Never write or run custom Python scripts**
(`python3 -c` or `.py` files) — agents are restricted exclusively to the
project's `ai-music-studio` CLI, Strudel, and the documented tools below. When a
needed tool is missing, guide the user or install with the appropriate package
manager:

| Tool                      | Required for                                             | Install (macOS / Linux / Windows)                                                                                                                                                                                                                                                        |
| ------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Node.js 20+** & **npm** | Studio CLI & server                                      | macOS: `brew install node` (or `nvm`/`fnm`) · Linux: `nvm`/`fnm` or distro package · Windows: `winget install OpenJS.NodeJS.LTS`                                                                                                                                                         |
| **Git**                   | Project & sample versioning                              | macOS: `xcode-select --install` or `brew install git` · Linux: `sudo apt install git` · Windows: `winget install Git.Git`                                                                                                                                                                |
| **Chrome / Chromium**     | Studio UI window & offline rendering                     | macOS: `brew install --cask google-chrome` · Linux: `sudo apt install chromium-browser` · Windows: `winget install Google.Chrome`                                                                                                                                                        |
| **`ai-music-studio`**     | Studio CLI (standard mode)                               | `npm install -g ai-music-studio` _(not needed when running from the source repo)_                                                                                                                                                                                                        |
| **`ffmpeg` & `ffprobe`**  | Sampling, chopping, pitch calibration, format conversion | macOS: `brew install ffmpeg` · Linux: `sudo apt install ffmpeg` · Windows: `winget install Gyan.FFmpeg`                                                                                                                                                                                  |
| **`yt-dlp`**              | Downloading reference audio/stems (`fetch-audio`)        | macOS: `brew install yt-dlp` · Linux: `pip install -U yt-dlp` or `brew install yt-dlp` · Windows: `winget install yt-dlp.yt-dlp`                                                                                                                                                         |
| **`musicgpt`**            | Local AI audio generation (`musicgpt` skill)             | `cargo install musicgpt` (Rust 1.95+; optional `--features cuda` / `--features vulkan` on Linux/Windows — see [crates.io/crates/musicgpt](https://crates.io/crates/musicgpt) and the [upstream skill](https://github.com/gabotechs/MusicGPT/blob/main/.agents/skills/musicgpt/SKILL.md)) |

## 2. Detect Standard Mode vs. Repo Dev Mode

Determine whether you are running inside the `ai-music-studio` source repository
(e.g., `package.json` has `"name": "ai-music-studio"` and `scripts/dev.ts`
exists):

- **Standard mode** (user workspace / installed CLI):
  - Server URL: `http://127.0.0.1:${STRUDEL_PORT:-4322}` (default port `4322`,
    serves both API and built UI).
  - CLI command: `ai-music-studio <subcommand>`.
- **Development mode** (prompting inside the `ai-music-studio` source repo):
  - API server: `http://127.0.0.1:${STRUDEL_PORT:-4323}` (`npm run dev:server`,
    hot-reloading Hono backend; uses `4323` by default so it does not collide
    with a production studio server on `4322`).
  - Vite UI dev server: `http://127.0.0.1:5173` (`npm run dev:ui`, proxies API
    requests to `:4323`).
  - CLI from source: `STRUDEL_PORT=4323 npx tsx src/cli/index.ts <subcommand>`.

## 3. Inspect First, Spawn Only If Needed

**Always probe the running server before spawning a new one** so you reuse a
server the user already started and avoid `EADDRINUSE` port conflicts.

```sh
# Standard mode: default 4322; Development mode: default 4323
PORT="${STRUDEL_PORT:-4322}"
curl -sf "http://127.0.0.1:${PORT}/status"
```

In development mode, also check whether the Vite UI dev server is already
listening:

```sh
curl -sf -o /dev/null "http://127.0.0.1:5173" && echo "vite: up" || echo "vite: down"
```

### Case A: Server is already running (`HTTP 200` from `/status`)

Do **not** spawn another server process on that port. Inspect the JSON response
(`connected`, `playing`, `audioState`, `activeFile`, `activeProject`, `error`):

1. **Already connected to the target track (`connected: true` and `activeFile`
   matches):**
   - You are ready. Edit `track.strudel` or project `samples/` directly; the
     server's file watcher pushes updates over SSE within ~150ms.
   - **Never re-run `play` or `POST /play` just to reload an already-active
     track.**
2. **Connected, but on a different project/track:**
   - Switch the active track on the existing server via `POST /play` instead of
     starting a new server:

     ```sh
     # Use 4323 in development mode (or ${STRUDEL_PORT})
     curl -sf -X POST "http://127.0.0.1:${STRUDEL_PORT:-4322}/play" \
       -H 'Content-Type: application/json' \
       -d '{"file":"/absolute/path/to/track.strudel"}'
     ```

3. **Server is up, but `connected: false` (no browser client attached):**
   - In dev mode, ensure Vite (`:5173`) is also running (`npm run dev:ui` in a
     background command if down) and direct the user to
     `http://127.0.0.1:5173/?file=<url-encoded-abs-path>` (or
     `http://127.0.0.1:4322/?file=<url-encoded-abs-path>` in standard mode).

### Case B: No server is running (connection refused)

Start the studio **as a background / daemon command** that you own—never run it
synchronously in the foreground, because it stays alive until stopped or the
studio window closes.

- **Standard mode:**

  ```sh
  ai-music-studio play <project-slug-or-path>
  ```
- **Development mode (inside the `ai-music-studio` source repo):** Resolve the
  target track to an absolute path first (e.g.,
  `~/.ai-music-studio/projects/<slug>/track.strudel`, since `scripts/dev.ts`
  expects a filesystem path rather than a bare slug), then run in the
  background:

  ```sh
  npm run dev -- /absolute/path/to/track.strudel
  ```

  _(If only `:4323` is down while Vite `:5173` is already running, spawn
  `npm run dev:server` instead of `npm run dev` so Vite doesn't collide.)_

After launching in the background, wait briefly and poll
`curl -sf "http://127.0.0.1:${STRUDEL_PORT:-4322}/status"` (or `:4323` in
development mode) until `connected: true`.

### Process ownership rules

- Keep track of any background server command you spawn so you can check its
  logs on errors or stop it cleanly when finished (if requested).
- Never kill a studio server that was already running before your session unless
  the user explicitly asks you to restart it.
- To silence music without killing the server, run `ai-music-studio stop` (or
  `POST /stop`).

## 4. Verify & Diagnose Playback

After starting the server or making structural edits to `track.strudel`, verify
state via:

```sh
ai-music-studio status   # or: curl -sf "http://127.0.0.1:${STRUDEL_PORT:-4322}/status"
```

Check these fields in order when diagnosing problems:

1. **`connected: false`** — The studio browser window is closed or disconnected.
   Re-open the studio URL (or restart the background process if you own it).
2. **`error` is non-null** — JavaScript syntax error, `[mini]` parse error, or
   runtime error in `track.strudel`. Fix the file and re-check `/status` until
   `error` is `null`.
3. **`audioState` is `"uninitialized"` or `"suspended"`, or `playing: false`** —
   Prompt the human to click **Play** in the Studio UI to unlock Web Audio.
4. **`playing: true`, `audioState: "running"`, `error: null`, yet the human
   hears silence** — Have the human check browser tab mute and OS output device;
   verify referenced sample names appear in `localSamples`; if needed, test
   output with a minimal synth patch
   (`note("c4 e4 g4 c5").s("sine").gain(0.2)`).
