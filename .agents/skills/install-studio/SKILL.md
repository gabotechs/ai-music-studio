---
name: install-studio
description: Install and bootstrap AI Music Studio on the user's machine. Use when the user asks to install, set up, or get started with AI Music Studio, or when the `ai-music-studio` CLI is not yet installed.
metadata:
  internal: false
---

# Install AI Music Studio

Guide the user through installing and launching **AI Music Studio**
(`ai-music-studio`).

## 1. Check prerequisites

1. Verify **Node.js 20+** and **npm** are installed:

   ```sh
   node --version && npm --version
   ```

   If Node.js is missing or older than v20, guide the user to install Node.js
   20+ (e.g. via `nvm`, `fnm`, Homebrew, or https://nodejs.org/).
2. Verify **Google Chrome** or **Chromium** is available on the machine (used to
   launch the dedicated autoplay-enabled studio window).

## 2. Install the CLI

Check if `ai-music-studio` is already installed:

```sh
ai-music-studio --version
```

If not installed, install it globally from npm:

```sh
npm install -g ai-music-studio
```

Verify the installation succeeded:

```sh
ai-music-studio --help
```

## 3. Create and launch a first project

1. Scaffold a starter project:

   ```sh
   ai-music-studio new my-first-track
   ```
2. Start the studio and open the project:

   ```sh
   ai-music-studio play my-first-track
   ```
3. Confirm the engine is connected:

   ```sh
   ai-music-studio status
   ```

Projects and user samples are stored in `~/.ai-music-studio/` (or
`%APPDATA%\ai-music-studio` on Windows). Once `ai-music-studio play` is running,
you can edit the project's `track.strudel` file directly and the studio will
live-update the playing loop.
