import fs from 'node:fs/promises';
import path from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SampleInfo } from '../../../@common/protocol';
import { parseSampleYaml } from '../../../backend/@common/sampleMetadata';
import { commitProjectChanges } from '../../../backend/routes/git';
import { saveSample } from '../../../backend/routes/samples';
import {
  StudioContext,
  type StudioContextValue,
} from '../../studio-engine/StudioContext';
import {
  setupTestStudioServer,
  type TestStudioServer,
} from '../../test/studioServerHelper';
import { SampleEditor } from './SampleEditor';

// Mock only the Web Audio / Canvas browser boundaries inside SampleEditor
vi.mock('./WaveformViewer', () => ({
  WaveformViewer: () => <div data-testid="waveform-viewer" />,
}));
vi.mock('./StrudelAuditionStrip', () => ({
  StrudelAuditionStrip: () => <div data-testid="audition-strip" />,
}));

function SampleEditorHarness({
  initialSample,
  onClose = vi.fn(),
  handleRefreshSamples = vi.fn().mockResolvedValue(undefined),
}: {
  initialSample: SampleInfo;
  onClose?: () => void;
  handleRefreshSamples?: () => Promise<void>;
}) {
  const [store] = useState(() => createStore());
  const [sample, setSample] = useState<SampleInfo | null>(initialSample);
  const ctx = {
    handleRefreshSamples,
  } as unknown as StudioContextValue;

  if (!sample) return <div>Sample removed</div>;

  return (
    <Provider store={store}>
      <StudioContext value={ctx}>
        <SampleEditor
          sample={sample}
          onClose={onClose}
          onSampleUpdated={(next) => setSample(next)}
        />
      </StudioContext>
    </Provider>
  );
}

async function seedProjectWithGitSample(studio: TestStudioServer): Promise<{
  projectDir: string;
  projectSamplesDir: string;
  sample: SampleInfo;
}> {
  const createRes = await studio.app.request('/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'test-song' }),
  });
  expect(createRes.status).toBe(201);
  const { project } = (await createRes.json()) as {
    project: { entryFile: string };
  };

  const openRes = await studio.app.request(
    `/file?path=${encodeURIComponent(project.entryFile)}`,
  );
  expect(openRes.status).toBe(200);

  const projectDir = path.dirname(project.entryFile);
  const projectSamplesDir = path.join(projectDir, 'samples');
  const tmpWav1 = path.join(studio.studioHomeDir, 'seed1.wav');
  const tmpWav2 = path.join(studio.studioHomeDir, 'seed2.wav');
  await fs.writeFile(tmpWav1, Buffer.from('RIFF-TAKE-1'));
  await fs.writeFile(tmpWav2, Buffer.from('RIFF-TAKE-2'));

  await saveSample({
    samplesDir: projectSamplesDir,
    name: 'kick_punch',
    wavPath: tmpWav1,
    displayName: 'Punchy Kick',
    description: 'Raw take',
  });
  await commitProjectChanges(projectDir, { message: 'Add raw kick take' });

  await saveSample({
    samplesDir: projectSamplesDir,
    name: 'kick_punch',
    wavPath: tmpWav2,
    displayName: 'Punchy Kick',
    description: 'Trimmed + normalized',
  });
  await commitProjectChanges(projectDir, {
    message: 'Trimmed and normalized kick',
  });

  const treeRes = await studio.app.request('/project');
  expect(treeRes.status).toBe(200);
  const tree = (await treeRes.json()) as { projectSamples: SampleInfo[] };
  const sample = tree.projectSamples.find((s) => s.id === 'kick_punch');
  expect(sample).toBeDefined();
  if (!sample) {
    throw new Error('Expected kick_punch sample to be defined');
  }

  return { projectDir, projectSamplesDir, sample };
}

describe('SampleEditor (real server + Git integration)', () => {
  let studio: TestStudioServer;

  beforeEach(async () => {
    studio = await setupTestStudioServer();
  });

  afterEach(async () => {
    await studio.cleanup();
  });

  it('restores a previous committed version of a project sample from Git history', async () => {
    const user = userEvent.setup();
    const { projectSamplesDir, sample } =
      await seedProjectWithGitSample(studio);

    render(<SampleEditorHarness initialSample={sample} />);

    // Both Git commits appear in sample history
    await waitFor(() => {
      expect(
        screen.getByText(/trimmed and normalized kick/i),
      ).toBeInTheDocument();
      expect(screen.getByText(/add raw kick take/i)).toBeInTheDocument();
    });

    // Click Restore on the older commit
    await user.click(screen.getByRole('button', { name: /^restore$/i }));

    // Working-tree sample file is restored to take 1 and marked modified in Git
    await waitFor(async () => {
      const content = await fs.readFile(
        path.join(projectSamplesDir, 'kick_punch.wav'),
        'utf8',
      );
      expect(content).toBe('RIFF-TAKE-1');
    });
    await waitFor(() => {
      expect(screen.getByText(/modified/i)).toBeInTheDocument();
    });
  });

  it('persists edited sample metadata to the .yaml sidecar on disk without auto-committing', async () => {
    const user = userEvent.setup();
    const { projectSamplesDir, sample } =
      await seedProjectWithGitSample(studio);

    render(<SampleEditorHarness initialSample={sample} />);

    const nameInput = screen.getByLabelText(/^name$/i);
    const descInput = screen.getByLabelText(/^description$/i);

    await user.clear(nameInput);
    await user.type(nameInput, 'Tight 909 Kick');
    await user.clear(descInput);
    await user.type(descInput, 'Tuned to C2, crisp transient');
    await user.click(screen.getByRole('button', { name: /save metadata/i }));

    await waitFor(async () => {
      const yamlText = await fs.readFile(
        path.join(projectSamplesDir, 'kick_punch.yaml'),
        'utf8',
      );
      const parsed = parseSampleYaml(yamlText, 'kick_punch');
      expect(parsed.name).toBe('Tight 909 Kick');
      expect(parsed.description).toBe('Tuned to C2, crisp transient');
    });

    // Uncommitted change is immediately surfaced in Git history card
    await waitFor(() => {
      expect(screen.getByText(/modified/i)).toBeInTheDocument();
    });
  });

  it('requires confirmation before deleting a sample from disk', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { projectSamplesDir, sample } =
      await seedProjectWithGitSample(studio);

    render(<SampleEditorHarness initialSample={sample} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: /^delete$/i }));
    expect(screen.getByText(/delete sample/i)).toBeInTheDocument();

    const dialog = screen.getByRole('dialog', { name: /delete sample/i });
    await user.click(within(dialog).getByRole('button', { name: /^delete$/i }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    const remaining = await fs.readdir(projectSamplesDir);
    expect(remaining.filter((f) => f.startsWith('kick_punch'))).toEqual([]);
  });
});
