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
