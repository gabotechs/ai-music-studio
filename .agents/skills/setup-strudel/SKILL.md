---

name: setup-strudel
description: Set up and verify local Strudel playback for AI Music Studio. Use when bootstrapping a workstation, diagnosing silent playback, opening a .strudel track manually, or choosing the local runtime for interface-free live playback.
---

# Set up Strudel

1. Check the playback host for Node.js, Git, pnpm, a Chromium browser, and a working audio output. Run `node --version`, `git --version`, and `pnpm --version`. Use the Node and pnpm versions declared by the chosen upstream checkout.
2. Read [local playback](references/local-playback.md) for the upstream setup and runtime choices. Use the upstream REPL as the reference when diagnosing a new host.
3. Open [smoke.strudel](assets/smoke.strudel) as text. Paste its contents into the local REPL, start playback, and check for a repeating four-note phrase. Stop playback and check that it falls silent. This patch uses a synthesized sine wave and requires no sound samples.
4. Report four facts independently: whether dependencies installed, whether the patch evaluated, whether sound reached the playback host's output, and whether unattended playback was verified. For silence, check browser audio activation, tab mute and OS output routing before investigating sample URLs.
5. Keep tracks as plain-text `.strudel` files containing REPL-ready source. To audition a track by hand, open the file in an editor and paste its source into the upstream REPL. Evaluate only trusted track code.

## Skill boundaries

- **Setup and playback** owns environment checks, audio initialization, start/stop, and diagnosis.
- **Composition** owns musical intent expressed as rhythm, meter, harmony, melody, and instrumentation.
- **Arrangement** owns sections and transitions across cycles, including what changes at the next phrase boundary.
- **Live operation** owns the active track revision, validation before applying edits, and restoring the previous playable revision when an update fails.

To hand off a composition, pass the track path, BPM, beats per cycle, and the intended transition boundary. Strudel measures tempo in cycles. When one cycle is a four-beat bar, 120 BPM is 30 cycles per minute.
