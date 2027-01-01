---

name: sample-versioning
description: Manage versioned audio samples using the flat <id>.vN.wav + <id>.yaml layout and the AI Music Studio CLI (init, commit, amend, delete) so every edit is non-destructive, reversible, and immediately reflected in the studio UI.
---

# Sample Versioning

Use this skill whenever creating, editing, processing, replacing, or deleting audio samples in AI Music Studio. **Never overwrite a sample `.wav` directly on disk** — always go through the studio CLI so version history, `.yaml` metadata, and live UI updates stay in sync.

---

## 1. Flat On-Disk Layout

Versioned samples live directly in a `samples/` directory (no `.versions/` subfolder and no duplicate `<id>.wav` copy):

```text
~/.ai-music-studio/projects/<project>/samples/
├── rec-1.yaml        # Sample metadata + active version pointer + full history
├── rec-1.v1.wav      # Original recording (immutable once committed)
└── rec-1.v2.wav      # Processed / tuned revision
```

User projects and shared samples are stored outside the repository (resolved via `src/backend/paths.ts`):

- **macOS / Linux:** `~/.ai-music-studio/projects/<project>/samples/` and `~/.ai-music-studio/samples/`
- **Windows:** `%APPDATA%\ai-music-studio\projects\<project>\samples\`
- **Override:** `AI_MUSIC_STUDIO_HOME`

The studio server (`src/backend/server.ts`) reads `<id>.yaml` first, maps the Strudel sound name `<id>` to the active `version`'s `path`, and hides all other claimed `<id>.vN.wav` files from the sample list so old versions never appear as duplicate samples.

---

## 2. Metadata Sidecar Schema (`<id>.yaml`)

```yaml
name: Vocal Lead
description: Bright vocal lead tuned to C4
version: 2
versions:
  - version: 1
    createdAt: "2026-12-20T17:13:13.810Z"
    description: Original recording
    path: rec-1.v1.wav
  - version: 2
    createdAt: "2026-12-20T17:18:42.105Z"
    description: Trimmed silence, high-pass 80Hz, tuned G3->C4 (261.63Hz), normalized to -1dBFS
    path: rec-1.v2.wav
```

- `name`: Human-friendly display name shown in the UI.
- `description`: Top-level sample description.
- `version`: Active version number served to Strudel and shown in the waveform viewer.
- `versions`: Append-only revision history. Each entry records `version`, `createdAt` (ISO-8601), `description` (what changed in that revision), and `path` (relative to the `.yaml` file).

---

## 3. CLI Commands (`npm run studio -- sample ...`)

All CLI commands use the shared store (`src/backend/sampleStore.ts`) and automatically notify the running studio server (`POST /samples/notify`) so the browser UI refreshes immediately over SSE (`samples-changed`).

### Target directory flags (supported on all subcommands)

- `-p, --project <project>` — Target `~/.ai-music-studio/projects/<project>/samples` (most common).
- `--dir <dir>` — Explicit samples directory path.
- _(neither flag)_ — Defaults to user shared samples (`~/.ai-music-studio/samples`).

### `sample init` — Create a new versioned sample (`v1`)

```sh
npm run studio -- sample init <name> <wavPath> -p <project> -d "<description>"
```
Writes `<id>.v1.wav` and `<id>.yaml` with `version: 1`.

### `sample commit` — Add a new revision (`vN+1`)

```sh
npm run studio -- sample commit <name> <wavPath> -p <project> -d "<what changed in this version>"
```
Writes `<id>.v<N+1>.wav`, appends it to `versions`, and sets `version: N+1` as active. **Use this for every meaningful audio edit** (trimming, pitching, EQ, normalization, chopping) so the user can A/B compare or revert in the UI.

### `sample amend` — Overwrite the latest revision in place

```sh
npm run studio -- sample amend <name> <wavPath> -p <project> -d "<updated description>"
```
Replaces the latest version's `.wav` file and updates its `createdAt` (and `description` if provided). Use this only when fixing a botched take/export that shouldn't clutter history.

### `sample delete` — Remove a sample and all its versions

```sh
npm run studio -- sample delete <name> -p <project>
```
Deletes `<id>.yaml` and every `.wav` referenced in `versions`.

---

## 4. Recommended Agent Workflow

1. **Find the active project** first:

   ```sh
   npm run studio -- status
   ```

   Check `activeProject` and `projectsDir` in the JSON output.
2. **Read the active version** from `<projectsDir>/<activeProject>/samples/<id>.yaml` (use the entry matching `version`).
3. **Process into a temporary `.wav`** (never overwrite `<id>.vN.wav` in place).
4. **Verify the processed `.wav`** (check duration, peak dBFS, pitch, no clipping/truncation). For melodic/tonal samples, **always tune the `.wav` itself to `C2` (MIDI 36, `65.41 Hz`)** before committing so every version plays in tune out of the box without `.transpose(...)` in `.strudel`.
5. **Commit the new revision** via the CLI with a concise, informative `-d` description:

   ```sh
   npm run studio -- sample commit <id> /path/to/processed.wav -p <activeProject> -d "Trimmed silence, tuned to C4, normalized -1dBFS"
   ```
6. **Live UI sync**: The CLI automatically pings `POST /samples/notify`, which broadcasts `samples-changed` over SSE. The browser sidebar, Sample Editor waveform, Version Timeline, and Strudel sample bank update automatically.
7. **Switching active versions**: Users can click any version card in the Sample Editor's **Version Timeline** (`POST /samples/version`) to immediately switch which `.wav` is active without losing newer versions.
