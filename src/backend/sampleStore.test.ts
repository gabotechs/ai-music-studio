import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseSampleYaml } from '../shared/sampleMetadata.ts';
import {
  amendSample,
  commitSample,
  deleteSample,
  initSample,
  setActiveSampleVersion,
  updateSampleMetadata,
} from './sampleStore.ts';

test('sampleStore init -> commit -> amend -> updateMetadata -> delete lifecycle', async () => {
  const tmpDir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'ai-music-studio-samples-'),
  );
  try {
    const samplesDir = path.join(tmpDir, 'samples');
    const wav1 = path.join(tmpDir, 'take1.wav');
    const wav2 = path.join(tmpDir, 'take2.wav');
    const wav3 = path.join(tmpDir, 'take3.wav');
    await fs.writeFile(wav1, 'WAV-V1');
    await fs.writeFile(wav2, 'WAV-V2');
    await fs.writeFile(wav3, 'WAV-V2-AMENDED');

    // 1. init (flat <id>.v1.wav, no .versions/ folder)
    const initRes = await initSample({
      samplesDir,
      name: 'Vocal Kick',
      wavPath: wav1,
      description: 'Punchy mouth kick',
    });
    assert.equal(initRes.id, 'vocal-kick');
    assert.equal(initRes.version, 1);
    assert.equal(initRes.versionPath, 'vocal-kick.v1.wav');
    assert.equal(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.v1.wav'), 'utf8'),
      'WAV-V1',
    );
    await assert.rejects(fs.access(path.join(samplesDir, '.versions')));

    // 2. commit
    const commitRes = await commitSample({
      samplesDir,
      name: 'vocal-kick',
      wavPath: wav2,
      description: 'Trimmed leading silence',
    });
    assert.equal(commitRes.version, 2);
    assert.equal(commitRes.versionPath, 'vocal-kick.v2.wav');
    assert.equal(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.v2.wav'), 'utf8'),
      'WAV-V2',
    );

    // 3. amend
    const amendRes = await amendSample({
      samplesDir,
      name: 'vocal-kick',
      wavPath: wav3,
      description: 'Trimmed + normalized to -1dBFS',
    });
    assert.equal(amendRes.version, 2);
    assert.equal(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.v2.wav'), 'utf8'),
      'WAV-V2-AMENDED',
    );

    // Verify YAML contents
    const meta = parseSampleYaml(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.yaml'), 'utf8'),
    );
    assert.equal(meta.name, 'Vocal Kick');
    assert.equal(meta.description, 'Punchy mouth kick');
    assert.equal(meta.version, 2);
    assert.equal(meta.versions?.length, 2);
    assert.equal(meta.versions?.[0].path, 'vocal-kick.v1.wav');
    assert.equal(
      meta.versions?.[1].description,
      'Trimmed + normalized to -1dBFS',
    );
    assert.equal(meta.versions?.[1].path, 'vocal-kick.v2.wav');

    // 4. updateSampleMetadata preserves version history
    await updateSampleMetadata({
      samplesDir,
      id: 'vocal-kick',
      name: 'Kick (Vocal)',
      description: 'Updated description',
    });
    const updatedMeta = parseSampleYaml(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.yaml'), 'utf8'),
    );
    assert.equal(updatedMeta.name, 'Kick (Vocal)');
    assert.equal(updatedMeta.version, 2);
    assert.equal(updatedMeta.versions?.length, 2);

    // 4b. setActiveSampleVersion switches active version back to v1
    const switchRes = await setActiveSampleVersion({
      samplesDir,
      id: 'vocal-kick',
      version: 1,
    });
    assert.equal(switchRes.version, 1);
    assert.equal(switchRes.path, 'vocal-kick.v1.wav');
    const switchedMeta = parseSampleYaml(
      await fs.readFile(path.join(samplesDir, 'vocal-kick.yaml'), 'utf8'),
    );
    assert.equal(switchedMeta.version, 1);
    assert.equal(switchedMeta.versions?.length, 2);

    // 5. delete
    await deleteSample(samplesDir, 'vocal-kick');
    await assert.rejects(fs.access(path.join(samplesDir, 'vocal-kick.v1.wav')));
    await assert.rejects(fs.access(path.join(samplesDir, 'vocal-kick.v2.wav')));
    await assert.rejects(fs.access(path.join(samplesDir, 'vocal-kick.yaml')));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
