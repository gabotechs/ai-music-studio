# Local Strudel playback

## Reference playback on a workstation

Clone upstream into a sibling directory of the studio. Inspect its `package.json` for Node and pnpm requirements. For a repeatable setup, select and record the upstream commit before installing.

```sh
git clone https://codeberg.org/uzu/strudel.git
cd strudel
pnpm install --frozen-lockfile
pnpm dev
```

If pnpm is missing, use npm to install the pnpm version specified by the checkout. For a project-local workflow without a global install, run each pnpm command through `npx --yes pnpm@<version>`, substituting the checkout’s version. Initial provisioning needs access to Codeberg and the package registry.

Open the localhost URL printed by the server. Replace the default patch with the contents of the studio's `skills/setup-strudel/assets/smoke.strudel` and click Play to activate audio. Use Stop to finish. Run the same check on [strudel.cc](https://strudel.cc/) if the local REPL itself fails to load. Both routes synthesize this patch on the machine running the browser. Hosting the REPL locally and having every dependency available offline are separate checks.

## Interface-free studio runtime

Use the documented [@strudel/web package](https://strudel.cc/technical-manual/project-start/) for the first playback adapter. It provides Strudel and its Web Audio output inside a browser without requiring the Strudel editor. Run a local, loopback-only engine host and keep its browser process alive across edits. Put browser startup and audio activation in the adapter so tracks stay portable between the studio and upstream REPL.

Before adopting headless Chromium on a host, prove that it can initialize Web Audio under the launch configuration and play the smoke patch through that host's chosen output. Check actual audio output as well as successful evaluation. Use that same process to test start, stop, and a second patch without resetting the cycle clock. Ordinary browser contexts may require a user gesture before audio starts. Pin package versions and commit the dependency lockfile once the adapter is in place.

Keep local sample assets explicit and test them independently after synthesized playback passes. For fully offline use, test a fresh playback session with networking disabled after provisioning the runtime and assets.

The [package map](https://strudel.cc/technical-manual/packages/) distinguishes the pattern engine from the renderers. Use the core engine for pattern validation and Web Audio for the first playback adapter. [OSC/SuperDirt](https://strudel.cc/learn/input-output/) is another output with its own SuperCollider and SuperDirt setup.
