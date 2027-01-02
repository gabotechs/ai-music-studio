import fs from 'node:fs/promises';
import path from 'node:path';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectTreeResponse,
  SampleInfo,
} from '../../../@common/protocol';
import { parseSampleYaml } from '../../../backend/@common/sampleMetadata';
import { commitProjectChanges } from '../../../backend/routes/git';
import { saveSample } from '../../../backend/routes/samples';
import {
  samplesRevisionAtom,
  selectedSampleKeyAtom,
} from '../../@common/atoms';
import {
  createStudioQueryClient,
  invalidateGitQueries,
  queryKeys,
  useSelectedSample,
} from '../../@common/queries';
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
  WaveformViewer: ({ url }: { url: string }) => (
    <div data-testid="waveform-viewer" data-url={url} />
  ),
}));
vi.mock('./StrudelAuditionStrip', () => ({
  StrudelAuditionStrip: () => <div data-testid="audition-strip" />,
}));

function SampleEditorView({
  samples,
  onClose,
}: {
  samples?: SampleInfo[];
  onClose: () => void;
}) {
  const [sample, setSelectedSample] = useSelectedSample(null);
  if (!sample) return <div>Sample removed</div>;

  return (
    <>
      {samples && (
        <div>
          {samples.map((s) => (
            <button
              key={`${s.scope}:${s.id}`}
              type="button"
              onClick={() => setSelectedSample(s)}
            >
              Select {s.id}
            </button>
          ))}
        </div>
      )}
      <SampleEditor
        key={`${sample.scope}:${sample.id}`}
        sample={sample}
        onClose={onClose}
      />
    </>
  );
}

function SampleEditorHarness({
  tree,
  initialSample,
  samples,
  store: externalStore,
  queryClient: externalQueryClient,
  onClose = vi.fn(),
  handleRefreshSamples = vi.fn().mockResolvedValue(undefined),
}: {
  tree: ProjectTreeResponse;
  initialSample: SampleInfo;
  samples?: SampleInfo[];
  store?: ReturnType<typeof createStore>;
  queryClient?: QueryClient;
  onClose?: () => void;
  handleRefreshSamples?: () => Promise<void>;
}) {
  const [queryClient] = useState(() => {
    const client = externalQueryClient ?? createStudioQueryClient();
    client.setQueryData(queryKeys.projectTree(null), tree);
    return client;
  });
  const [store] = useState(() => {
    const target = externalStore ?? createStore();
    target.set(selectedSampleKeyAtom, {
      scope: initialSample.scope,
      id: initialSample.id,
    });
    return target;
  });
  const ctx = {
    activeFile: null,
    handleRefreshSamples,
  } as unknown as StudioContextValue;

  return (
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <StudioContext value={ctx}>
          <SampleEditorView samples={samples} onClose={onClose} />
        </StudioContext>
      </Provider>
    </QueryClientProvider>
  );
}

async function seedProjectWithGitSample(studio: TestStudioServer): Promise<{
  projectDir: string;
  projectSamplesDir: string;
  tree: ProjectTreeResponse;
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
  const tree = (await treeRes.json()) as ProjectTreeResponse;
  const sample = tree.projectSamples.find((s) => s.id === 'kick_punch');
  expect(sample).toBeDefined();
  if (!sample) {
    throw new Error('Expected kick_punch sample to be defined');
  }

  return { projectDir, projectSamplesDir, tree, sample };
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
    const { projectSamplesDir, tree, sample } =
      await seedProjectWithGitSample(studio);

    render(<SampleEditorHarness tree={tree} initialSample={sample} />);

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
    const { projectSamplesDir, tree, sample } =
      await seedProjectWithGitSample(studio);

    render(<SampleEditorHarness tree={tree} initialSample={sample} />);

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
    const { projectSamplesDir, tree, sample } =
      await seedProjectWithGitSample(studio);

    render(
      <SampleEditorHarness
        tree={tree}
        initialSample={sample}
        onClose={onClose}
      />,
    );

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

  it('switches cleanly between samples without refetching /project or letting refreshes clobber selection', async () => {
    const user = userEvent.setup();
    const { projectSamplesDir, sample: kick } =
      await seedProjectWithGitSample(studio);

    const tmpSnare = path.join(studio.studioHomeDir, 'snare.wav');
    await fs.writeFile(tmpSnare, Buffer.from('RIFF-SNARE'));
    await saveSample({
      samplesDir: projectSamplesDir,
      name: 'snare_crisp',
      wavPath: tmpSnare,
      displayName: 'Crisp Snare',
      description: 'Tight snare',
    });

    const treeRes = await studio.app.request('/project');
    const tree = (await treeRes.json()) as ProjectTreeResponse;
    const snare = tree.projectSamples.find((s) => s.id === 'snare_crisp');
    expect(snare).toBeDefined();
    if (!snare) throw new Error('Expected snare_crisp sample');

    const realFetch = globalThis.fetch;
    let projectFetchCount = 0;
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/project') {
        projectFetchCount++;
      }
      return realFetch(input, init);
    }) as typeof fetch;

    const store = createStore();
    const queryClient = createStudioQueryClient();

    render(
      <SampleEditorHarness
        tree={tree}
        initialSample={kick}
        samples={[kick, snare]}
        store={store}
        queryClient={queryClient}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Punchy Kick' }),
    ).toBeInTheDocument();

    // Switch between samples rapidly
    await user.click(
      screen.getByRole('button', { name: 'Select snare_crisp' }),
    );
    await user.click(screen.getByRole('button', { name: 'Select kick_punch' }));
    await user.click(
      screen.getByRole('button', { name: 'Select snare_crisp' }),
    );

    // Refreshing the project tree updates the active sample in place without changing selection
    const updatedTree: ProjectTreeResponse = {
      ...tree,
      projectSamples: tree.projectSamples.map((s) =>
        s.id === 'snare_crisp' ? { ...s, name: 'Crisp Snare v2' } : s,
      ),
    };
    act(() => {
      queryClient.setQueryData(queryKeys.projectTree(null), updatedTree);
    });

    expect(
      await screen.findByRole('heading', { name: 'Crisp Snare v2' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^name$/i)).toHaveValue('Crisp Snare v2');
    expect(projectFetchCount).toBe(0);
  });

  it('keeps the waveform URL stable across git-only revisions and reloads only when samples change', async () => {
    const { tree, sample: kick } = await seedProjectWithGitSample(studio);
    const store = createStore();
    const queryClient = createStudioQueryClient();

    render(
      <SampleEditorHarness
        tree={tree}
        initialSample={kick}
        store={store}
        queryClient={queryClient}
      />,
    );

    const viewer = screen.getByTestId('waveform-viewer');
    const initialUrl = viewer.getAttribute('data-url');
    expect(initialUrl).toBe('/samples/__project/test-song/kick_punch.wav?v=0');

    // A git-only invalidation (e.g. track edit/commit) must not reload or stop the waveform
    await act(async () => {
      await invalidateGitQueries(queryClient);
    });
    expect(viewer.getAttribute('data-url')).toBe(initialUrl);

    // A samples revision (audio updated on disk) must bust the waveform URL
    act(() => {
      store.set(samplesRevisionAtom, 1);
    });
    expect(viewer.getAttribute('data-url')).toBe(
      '/samples/__project/test-song/kick_punch.wav?v=1',
    );
  });

  it('shows an uncommitted sample as a dirty working-tree version in Git history and commits it', async () => {
    const user = userEvent.setup();
    const { projectSamplesDir } = await seedProjectWithGitSample(studio);

    const tmpNew = path.join(studio.studioHomeDir, 'hs_kick.wav');
    await fs.writeFile(tmpNew, Buffer.from('RIFF-UNCOMMITTED-KICK'));
    await saveSample({
      samplesDir: projectSamplesDir,
      name: 'hs_kick',
      wavPath: tmpNew,
      displayName: 'Hardstyle Kick',
      description: 'Draft take',
    });

    const treeRes = await studio.app.request('/project');
    const tree = (await treeRes.json()) as ProjectTreeResponse;
    const uncommitted = tree.projectSamples.find((s) => s.id === 'hs_kick');
    expect(uncommitted).toBeDefined();
    if (!uncommitted) throw new Error('Expected hs_kick sample');

    render(<SampleEditorHarness tree={tree} initialSample={uncommitted} />);

    // Dirty working-tree entry is visible in Git history with audio preview
    await waitFor(() => {
      expect(screen.getByText(/working tree/i)).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /preview uncommitted version/i }),
      ).toBeInTheDocument();
    });

    // Committing replaces the dirty working-tree row with the committed entry
    await user.type(
      screen.getByLabelText(/commit message for hs_kick/i),
      'Add hardstyle kick',
    );
    await user.click(screen.getByRole('button', { name: /^commit$/i }));

    await waitFor(() => {
      expect(screen.queryByText(/working tree/i)).not.toBeInTheDocument();
      expect(screen.getByText('Add hardstyle kick')).toBeInTheDocument();
      expect(screen.getByText(/^clean$/i)).toBeInTheDocument();
    });
  });

  it('shows a dirty working-tree entry above committed history when a committed sample is modified and lets the user discard it', async () => {
    const user = userEvent.setup();
    const { projectSamplesDir, tree, sample } =
      await seedProjectWithGitSample(studio);

    // Modify the committed sample on disk after tree was loaded (stale tree)
    await fs.writeFile(
      path.join(projectSamplesDir, 'kick_punch.wav'),
      Buffer.from('RIFF-DIRTY-TAKE-3'),
    );

    render(<SampleEditorHarness tree={tree} initialSample={sample} />);

    await waitFor(() => {
      expect(screen.getByText(/working tree/i)).toBeInTheDocument();
      expect(
        screen.getByText(/trimmed and normalized kick/i),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /preview uncommitted version/i }),
      ).toBeInTheDocument();
    });

    // Discard reverts the dirty working copy back to the latest commit
    await user.click(screen.getByRole('button', { name: /^discard$/i }));

    await waitFor(async () => {
      expect(screen.queryByText(/working tree/i)).not.toBeInTheDocument();
      const content = await fs.readFile(
        path.join(projectSamplesDir, 'kick_punch.wav'),
        'utf8',
      );
      expect(content).toBe('RIFF-TAKE-2');
    });
  });
});
