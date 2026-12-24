---

name: release
description: Internal maintainer workflow for cutting and publishing a new release of ai-music-studio to npm and GitHub Releases. Use when asked to release, publish a new version, or cut a GitHub release.
---

# Release AI Music Studio

Internal release workflow for maintainers of `gabotechs/ai-music-studio`.

## 1. Pre-flight & Quality Checks

1. Ensure the repo is on `main`, synced with `origin/main`, and has a clean working tree:

   ```sh
   git status -s
   git fetch origin
   ```

   If there are uncommitted changes, stop and ask the user whether to commit or stash them first.
2. Run all verification checks and confirm every step passes:

   ```sh
   npm run check
   npx tsc --noEmit
   npm run build
   npm test
   ```

   Do not proceed if any check fails.

## 2. Version Bump

1. Determine the target version (ask the user if not specified: `patch`, `minor`, `major`, or an explicit semver like `0.1.0`).
2. Inspect the current version in `package.json`. If the target version differs from `package.json`, bump it without creating a tag yet:

   ```sh
   npm version <version> --no-git-tag-version
   git add package.json package-lock.json
   git commit -m "Release v<version>"
   ```
3. Push `main` to `origin`:

   ```sh
   git push origin main
   ```

## 3. Publish to npm (Interactive Browser Auth)

1. Verify npm authentication:

   ```sh
   npm whoami
   ```

   If not logged in, run `npm login --auth-type=web` so a browser window opens for authentication.
2. Publish to npm with web-based auth so a browser window pops up for the human to approve 2FA/OTP:

   ```sh
   npm publish --access public --auth-type=web
   ```

   If running in a non-interactive shell where the browser cannot be opened automatically, surface the npm auth URL returned in the output and ask the user to open it or run `npm publish --access public --auth-type=web` in their terminal.
3. Verify the new version is live on npm:

   ```sh
   npm view ai-music-studio version dist-tags
   ```

## 4. Tag & Create GitHub Release

1. Find the previous release tag (if any):

   ```sh
   git describe --tags --abbrev=0 2>/dev/null || true
   ```
2. Collect all commits since the previous tag (or from the beginning of the repo if this is the first release):

   ```sh
   git log <prev-tag>..HEAD --pretty=format:"- %s (%h)"
   ```
3. Draft concise, human-readable release notes grouped by category (e.g. **Features**, **Fixes**, **Maintenance**) and include the install command (`npx skills add gabotechs/ai-music-studio` / `npm install -g ai-music-studio@<version>`).
4. Create and push the annotated git tag, then publish the GitHub Release:

   ```sh
   git tag -a v<version> -m "Release v<version>"
   git push origin v<version>
   gh release create v<version> --title "v<version>" --notes "<release-notes>"
   ```
5. Report the published npm package URL (`https://www.npmjs.com/package/ai-music-studio/v/<version>`) and the GitHub Release URL back to the user.
