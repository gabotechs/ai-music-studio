import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSampleYaml, serializeSampleYaml } from './sampleMetadata.ts';

test('serializeSampleYaml and parseSampleYaml round-trip plain and special strings', () => {
  const yaml = serializeSampleYaml({
    name: 'Desk Clap #1',
    description: 'Dry hand clap: great for 2 & 4 backbeat',
  });
  const parsed = parseSampleYaml(yaml);
  assert.equal(parsed.name, 'Desk Clap #1');
  assert.equal(parsed.description, 'Dry hand clap: great for 2 & 4 backbeat');
});

test('parseSampleYaml uses fallbackName when name is missing', () => {
  const parsed = parseSampleYaml(
    'description: Warm sub bass hit\n',
    'sub-bass',
  );
  assert.equal(parsed.name, 'sub-bass');
  assert.equal(parsed.description, 'Warm sub bass hit');
});

test('serializeSampleYaml and parseSampleYaml preserve version history', () => {
  const yaml = serializeSampleYaml({
    name: 'Kick',
    description: 'Vocal kick thump',
    version: 2,
    versions: [
      {
        version: 1,
        createdAt: '2026-12-20T00:00:00.000Z',
        description: 'Original recording',
        path: 'kick.v1.wav',
      },
      {
        version: 2,
        createdAt: '2026-12-20T00:01:00.000Z',
        description: 'Trimmed and normalized',
        path: 'kick.v2.wav',
      },
    ],
  });
  const parsed = parseSampleYaml(yaml);
  assert.equal(parsed.version, 2);
  assert.equal(parsed.versions?.length, 2);
  assert.equal(parsed.versions?.[0].description, 'Original recording');
  assert.equal(parsed.versions?.[0].path, 'kick.v1.wav');
  assert.equal(parsed.versions?.[1].version, 2);
  assert.equal(parsed.versions?.[1].path, 'kick.v2.wav');
});
