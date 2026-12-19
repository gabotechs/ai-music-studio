---
name: live-editing
description: Live-edit `.strudel` tracks safely and verify there are no JavaScript, mini-notation, or runtime errors after every change. Use whenever editing or iterating on a `.strudel` file.
---

# Live-editing Strudel tracks

After every edit to a `.strudel` file, verify that the patch evaluates cleanly before moving on:

1. The running studio automatically re-evaluates the active track whenever the file is saved. Check the result with:
   ```sh
   npm run studio:status
   ```
2. Inspect the `error` field in the output:
   - If `error` is `null`, the edit evaluated cleanly.
   - If `error` contains a JS syntax error, `[mini]` parse error, or runtime error, fix it and re-check `npm run studio:status` until `error` is `null`. Do not leave a track in a broken state.
