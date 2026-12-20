---
name: verify-sample
description: Verify edited or recorded audio samples for adequate volume, audibility, intended sound character, and pitch calibration, and manage sample version snapshots (.versions/<id>/vN.wav) so destructive edits can always be undone.
---

# Verify Sample & Sample Versioning

**Always run this skill before and after editing any `.wav` sample** (trimming, normalizing, filtering, or chopping). Never assume an `ffmpeg` command succeeded just because it exited with code `0` — aggressive filters like `silenceremove` can silently truncate a kick or erase a quiet hi-hat.

---

## 1. Sample Versioning Spec (Backup Before Editing)

Every sample `<id>.wav` in `projects/<song-slug>/samples/` (or `samples/`) supports immutable version snapshots stored in a hidden `.versions/<id>/` directory right next to it:

```text
projects/<song-slug>/samples/
├── rec-1.wav                  # Active version (served to Strudel)
├── rec-1.yaml                 # Metadata + version history
└── .versions/
    └── rec-1/
        ├── v1.wav             # Original recording (auto-saved on record)
        └── v2.wav             # Edited version
```

Because `.versions/` starts with a dot, the studio server automatically ignores it when building `/samples/strudel.json`.

### Metadata Sidecar (`<id>.yaml`)
Track the active `version` and `versions` list in `<id>.yaml`:
```yaml
name: Kick
description: Vocal kick thump
version: 2
versions:
  - version: 1
    createdAt: "2026-12-20T00:00:00.000Z"
    note: Original recording
  - version: 2
    createdAt: "2026-12-20T00:01:00.000Z"
    note: Trimmed leading silence and normalized
```

### Versioning Workflow (No Extra CLI Needed)
1. **Before your first edit** on a sample that doesn't yet have `.versions/<id>/v1.wav`, save `v1.wav`:
   ```sh
   mkdir -p projects/<song-slug>/samples/.versions/<id>
   cp projects/<song-slug>/samples/<id>.wav projects/<song-slug>/samples/.versions/<id>/v1.wav
   ```
2. **After an edit passes verification**, save the new version snapshot (`v2.wav`, `v3.wav`, ...) into `.versions/<id>/` and update `version` + `versions` in `<id>.yaml`.
3. **If an edit fails verification (or sounds wrong)**, immediately restore from `v1.wav` (or the previous good version):
   ```sh
   cp projects/<song-slug>/samples/.versions/<id>/v1.wav projects/<song-slug>/samples/<id>.wav
   ```

---

## 2. Verify a Sample (`verify.py`)

Run the skill-scoped inspection script on one or more `.wav` files:

```sh
python3 skills/verify-sample/verify.py projects/<song-slug>/samples/rec-1.wav
```

Or inspect all samples in a project at once:

```sh
python3 skills/verify-sample/verify.py projects/<song-slug>/samples/*.wav
```

### What to Check in the Output
1. **Status (`PASS` / `WARN` / `FAIL`)**:
   - `FAIL` if empty, truncated (`< 20 ms`), or effectively silent (`peak < -45 dBFS`). **Restore from `.versions/<id>/v1.wav` and retry with gentler parameters.**
   - `WARN` if too quiet (`peak < -20 dBFS`) or clipping (`peak >= -0.3 dBFS`).
2. **Volume & Envelope**:
   - Target peak around `-6 dBFS` to `-1 dBFS` for one-shots.
   - Check the ASCII `Envelope` to confirm the attack and decay are intact (not chopped off at the start or end).
3. **Sound Character (`Spectrum` & `Centroid`)**:
   - **Kick / Bass**: Energy concentrated in `Sub` + `Low` (`< 300 Hz`), low centroid.
   - **Hi-hat / Shaker**: Energy concentrated in `High` + `Air` (`> 2 kHz`), high ZCR and centroid.
   - **Clap / Snare**: Balanced `Mid` + `High` with a sharp transient (high crest factor).
   - If the spectrum doesn't match the intended sound, you may have cropped the wrong segment or over-filtered it.
4. **Pitch (`Pitch` line)**:
   - For tonal/melodic samples (`Confidence: HIGH (tonal)`), check the detected **MIDI note** and **`Strudel .transpose(...)`** value.
   - **Always pitch-tune the `.wav` file itself to `C2` (MIDI 36, `65.41 Hz`) so `Strudel .transpose(+0)` before committing** — never rely on `.transpose(...)` in `.strudel`, because switching between sample versions in the UI will break tuning if versions don't share the same root pitch.
   - Record the verified root pitch (`C2`) in `<id>.yaml`'s `description`.
