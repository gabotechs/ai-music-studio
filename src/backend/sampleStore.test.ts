import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseSampleYaml } from '../shared/sampleMetadata.ts';
import {
  deleteSample,
  saveSample,
  updateSampleMetadata,
} from './sampleStore.ts';

test('sampleStore save -> updateMetadata -> overwrite -> delete lifecycle', async () => {
  const tmpDir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'ai-music-studio-samples-'),
  );
  try {
    const samplesDir = path.join(tmpDir, 'samples');
    const wav1 = path.join(tmpDir, 'take1.wav');
    const wav2 = path.join(tmpDir, 'take2.wav');
    await fs.writeFile(wav1, 'WAV-V1');
    await fs.writeFile(wav2, 'WAV-V2');

    // 1. save writes flat <id>.wav + <id>.yaml (no .vN files or .versions/ folder)
    const saved = await saveSample({
      samplesDir,
      name: 'Vocal Kick',
      wavPath: wav1,
      description: 'Punchy mouth kick',
    });
    assert.equal(saved.id, 'vocal-kick');
    assert.equal(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.wav'), 'utf8'),
      'WAV-V1',
    );
    const meta1 = parseSampleYaml(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.yaml'), 'utf8'),
    );
    assert.equal(meta1.name, 'Vocal Kick');
    assert.equal(meta1.description, 'Punchy mouth kick');

    // 2. overwriting updates <id>.wav in place
    await saveSample({
      samplesDir,
      name: 'vocal-kick',
      wavPath: wav2,
      displayName: 'Vocal Kick',
      description: 'Trimmed + normalized',
    });
    assert.equal(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.wav'), 'utf8'),
      'WAV-V2',
    );

    // 3. updateSampleMetadata updates <id>.yaml without touching audio
    await updateSampleMetadata({
      samplesDir,
      id: 'vocal-kick',
      name: 'Kick (Vocal)',
      description: 'Updated description',
    });
    const meta2 = parseSampleYaml(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.yaml'), 'utf8'),
    );
    assert.equal(meta2.name, 'Kick (Vocal)');
    assert.equal(meta2.description, 'Updated description');
    assert.equal(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.wav'), 'utf8'),
      'WAV-V2',
    );

    // 4. delete removes both audio and sidecar
    await deleteSample(samplesDir, 'vocal-kick');
    await assert.rejects(fs.access(path.join(samplesDir, 'vocal-kick.wav')));
    await assert.rejects(fs.access(path.join(samplesDir, 'vocal-kick.yaml')));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
