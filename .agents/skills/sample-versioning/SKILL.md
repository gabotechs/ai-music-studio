---
name: sample-versioning
description: Manage Git-backed song projects (both .strudel tracks and project samples) and plain <id>.wav + <id>.yaml sample sidecars so saving stays separate from committing.
metadata:
  internal: false
---

# Project & Sample Versioning (Git)

Every AI Music Studio project (`~/.ai-music-studio/projects/<project>/`) is a
**standard Git repository** tracking both `.strudel` tracks and project-local
`samples/`. **Saving a track or updating a sample updates only the working tree
— it does NOT create a commit.** Committing is an explicit, separate action
using standard `git` (or the Studio UI's Git panel).

Shared samples (`~/.ai-music-studio/samples/` and built-in `samples/`) live
outside project repositories and remain untracked.

---

## 1. On-Disk Layout

```text
~/.ai-music-studio/projects/<project>/
├── .git/                # Standard Git repository (initialized on `new`)
├── .gitignore
├── track.strudel        # Working copy (edited, saved, watched, played)
├── notes.md
└── samples/
    ├── .gitkeep
    ├── kick.wav         # Plain audio file (tracked by Git)
    └── kick.yaml        # Pure metadata sidecar ({ name, description })
```

- **Metadata sidecar (`<id>.yaml`)** stores only display metadata:

  ```yaml
  name: Vocal Lead
  description: Bright vocal lead tuned to C2
  ```
- The studio server automatically watches `.git/` in the active project, so
  running `git commit`, `git checkout`, or `git restore` in the terminal
  refreshes the browser UI immediately over SSE (`git-changed` +
  `samples-changed`).

---

## 2. Managing Samples (`ai-music-studio sample ...`)

### `sample save` — Save or update `<id>.wav` + `<id>.yaml` (does not commit)

```sh
ai-music-studio sample save <name> <wavPath> -p <project> -d "<description>"
```

Writes `<id>.wav` and `<id>.yaml` into
`~/.ai-music-studio/projects/<project>/samples/` (or shared
`~/.ai-music-studio/samples/` when `-p` is omitted) and notifies the running
studio UI.

### `sample delete` — Remove `<id>.<ext>` and `<id>.yaml` from the working tree

```sh
ai-music-studio sample delete <name> -p <project>
```

---

## 3. Committing, Diffing & Reverting with Standard `git`

Run standard Git commands inside `<projectsDir>/<project>/`:

```sh
# Inspect uncommitted track and sample changes
git -C ~/.ai-music-studio/projects/<project> status
git -C ~/.ai-music-studio/projects/<project> diff

# Commit all project changes (tracks + samples together)
git -C ~/.ai-music-studio/projects/<project> add -A
git -C ~/.ai-music-studio/projects/<project> commit -m "Add chorus chords and tuned kick"

# Or commit just one sample
git -C ~/.ai-music-studio/projects/<project> add samples/kick.wav samples/kick.yaml
git -C ~/.ai-music-studio/projects/<project> commit -m "Tune kick to C2 and normalize to -1dBFS"

# Inspect history for the whole project or a single file
git -C ~/.ai-music-studio/projects/<project> log --oneline
git -C ~/.ai-music-studio/projects/<project> log --oneline -- track.strudel
git -C ~/.ai-music-studio/projects/<project> log --oneline -- samples/kick.wav

# Restore a single track or sample from an older commit (stays on main)
git -C ~/.ai-music-studio/projects/<project> restore --source=<sha> --worktree -- track.strudel
git -C ~/.ai-music-studio/projects/<project> restore --source=<sha> --worktree -- samples/kick.wav samples/kick.yaml

# Or check out the entire project at an older commit (tracks + samples together)
git -C ~/.ai-music-studio/projects/<project> checkout <sha>
git -C ~/.ai-music-studio/projects/<project> checkout main
```

---

## 4. Recommended Agent Workflow

1. Check the active project with `ai-music-studio status`.
2. Prep audio edits into a temporary `.wav` (check `silent`/`clipping` with
   `wav info`, normalize with `wav normalize`, tune melodic instruments to `C2`
   via `wav peaks`), then save into the working tree with
   `ai-music-studio sample save <id> /tmp/processed.wav -p <activeProject> -d "..."`.
3. **Prompt the human to audition** the saved sample(s) or updated
   `track.strudel` in the Studio UI. Saving updates only the working tree and
   live-reloads the UI without creating a commit.
4. Iterate quickly on their feedback, and **only commit with
   `git commit -m "..."` once the human gives the green light**.
