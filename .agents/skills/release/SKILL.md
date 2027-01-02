---
name: release
description: Cut and publish a new release of ai-music-studio to npm and GitHub Releases. Use when asked to release, publish a new version, or cut a GitHub release.
metadata:
  internal: true
---

# Release AI Music Studio

Maintainer workflow for releasing `ai-music-studio` to npm and GitHub Releases.

## 1. Pre-flight & Quality Checks

1. Ensure the repo is on `main`, synced with `origin/main`, and has a clean
   working tree:

   ```sh
   git branch --show-current
   git status -s
   git fetch origin
   git rev-list --left-right --count origin/main...HEAD
   ```

   If there are uncommitted changes or `main` is behind `origin/main`, stop and
   resolve that with the user before continuing.
2. Verify Git LFS audio samples in `samples/` are materialized WAV files and not
   LFS pointer stubs:

   ```sh
   head -c 4 samples/kick-808.wav | grep -q "RIFF" && echo "OK" || echo "LFS pointer detected — run git lfs pull"
   ```

   If any `samples/*.wav` is a pointer file, run `git lfs pull` before building
   or packing.
3. Run the full verification suite and confirm every step passes:

   ```sh
   npm run check
   npx tsc --noEmit
   npm run build
   npm test
   ```

   Do not proceed if any check fails.

## 2. Version Bump

1. Check the current version in `package.json` and the latest published version
   on npm:

   ```sh
   node -p "require('./package.json').version"
   npm view ai-music-studio version dist-tags
   ```

2. Determine the target version (ask the user if not specified: `patch`,
   `minor`, `major`, or an explicit semver such as `0.2.0`).
3. Bump the version without creating a git tag yet:

   ```sh
   npm version <version> --no-git-tag-version
   ```

4. Rebuild and verify the CLI reports the target version:

   ```sh
   npm run build
   node dist/cli/index.js --version
   node dist/cli/index.js --help
   ```

## 3. Tarball Inspection

Inspect what will be uploaded to npm before committing or publishing:

```sh
npm pack --dry-run
```

Confirm:

- `dist/`, `samples/`, `.agents/skills/`, and `README.md` are included.
- `samples/*.wav` sizes are real audio sizes (tens/hundreds of KB), not ~130B
  Git LFS pointers.
- No unintended temporary files, local projects, or secrets are packed.

## 4. Commit & Push

1. Commit the release version bump on `main`:

   ```sh
   git add package.json package-lock.json
   git commit -m "Release v<version>"
   ```

2. Push `main` to `origin`:

   ```sh
   git push origin main
   ```

## 5. Publish to npm

1. Verify npm authentication:

   ```sh
   npm whoami
   ```

   If not logged in, authenticate interactively with `npm login --auth-type=web`
   in a terminal with a TTY (or prompt the user to run it).
2. Publish to npm with web-based 2FA/OTP approval:

   ```sh
   npm publish --access public --auth-type=web
   ```

   `prepublishOnly` will automatically run `npm run build && npm test`. If
   running in a non-interactive shell where the browser cannot open
   automatically, surface the npm auth URL or open an interactive terminal for
   the user to complete `npm publish --access public --auth-type=web`.
3. Verify the new version is live on npm:

   ```sh
   npm view ai-music-studio version dist-tags
   ```

## 6. Tag & Create GitHub Release

1. Find the previous release tag (if any):

   ```sh
   git describe --tags --abbrev=0 2>/dev/null || true
   ```

2. Collect commits since the previous tag (or all commits if this is the first
   tag):

   ```sh
   git log <prev-tag>..HEAD --pretty=format:"- %s (%h)"
   ```

3. Draft concise, human-readable release notes grouped by category (e.g.
   **Features**, **Fixes**, **Maintenance**) and include install/upgrade
   commands:
   - `npm install -g ai-music-studio@<version>`
   - `npx skills add gabotechs/ai-music-studio`
4. Create and push the annotated git tag, then publish the GitHub Release:

   ```sh
   git tag -a v<version> -m "Release v<version>"
   git push origin v<version>
   gh release create v<version> --title "v<version>" --notes "<release-notes>"
   ```

5. Report both URLs back to the user:
   - npm: `https://www.npmjs.com/package/ai-music-studio/v/<version>`
   - GitHub Release URL returned by `gh release create`
