import fs from 'node:fs/promises';
import path from 'node:path';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  commitProjectChanges,
  getProjectGitLog,
} from '../../backend/routes/git';
import { createStudioQueryClient } from '../@common/queries';
import {
  StudioContext,
  type StudioContextValue,
} from '../studio-engine/StudioContext';
import {
  setupTestStudioServer,
  type TestStudioServer,
} from '../test/studioServerHelper';
import { ProjectGitPanel } from './ProjectGitPanel';

function ProjectGitPanelHarness({
  activeFile,
  initialDirty = false,
  editorCode = '',
  onApplyTrackCode = vi.fn().mockResolvedValue(undefined),
  onClose = vi.fn(),
}: {
  activeFile: string;
  initialDirty?: boolean;
  editorCode?: string;
  onApplyTrackCode?: (code: string) => Promise<void>;
  onClose?: () => void;
}) {
  const [store] = useState(() => createStore());
  const [queryClient] = useState(createStudioQueryClient);
  const [dirty, setDirty] = useState(initialDirty);

  const ctx = {
    activeFile,
    dirty,
    editorRef: {
      current: {
        getValue: () => editorCode,
      },
    },
    handleApplyTrackCode: async (code: string) => {
      setDirty(false);
      await onApplyTrackCode(code);
    },
    handleRefreshSamples: vi.fn().mockResolvedValue([]),
    markTrackSaved: () => setDirty(false),
  } as unknown as StudioContextValue;

  return (
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <StudioContext value={ctx}>
          <ProjectGitPanel onClose={onClose} />
        </StudioContext>
      </Provider>
    </QueryClientProvider>
  );
}

async function seedProject(studio: TestStudioServer): Promise<{
  projectDir: string;
  entryFile: string;
}> {
  const createRes = await studio.app.request('/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'git-panel-song' }),
  });
  expect(createRes.status).toBe(201);
  const { project } = (await createRes.json()) as {
    project: { entryFile: string };
  };
  const openRes = await studio.app.request(
    `/file?path=${encodeURIComponent(project.entryFile)}`,
  );
  expect(openRes.status).toBe(200);
  return {
    projectDir: path.dirname(project.entryFile),
    entryFile: project.entryFile,
  };
}

describe('ProjectGitPanel (real server + Git integration)', () => {
  let studio: TestStudioServer;

  beforeEach(async () => {
    studio = await setupTestStudioServer();
  });

  afterEach(async () => {
    await studio.cleanup();
  });

  it('commits saved track and sample changes into real Git history', async () => {
    const user = userEvent.setup();
    const { projectDir, entryFile } = await seedProject(studio);

    // Save working copy edits without committing
    await fs.writeFile(entryFile, 's("bd*4")\n', 'utf8');
    await fs.writeFile(
      path.join(projectDir, 'samples', 'clap.wav'),
      Buffer.from('RIFF-CLAP'),
    );

    render(<ProjectGitPanelHarness activeFile={entryFile} />);

    await waitFor(() => {
      expect(screen.getByText(/2 changes/i)).toBeInTheDocument();
      expect(
        screen.getByRole('button', {
          name: /discard changes to track\.strudel/i,
        }),
      ).toBeInTheDocument();
      expect(screen.getByText('samples/clap.wav')).toBeInTheDocument();
    });

    await user.type(
      screen.getByLabelText(/commit message/i),
      'Add kick pattern and clap sample',
    );
    await user.click(screen.getByRole('button', { name: /^commit$/i }));

    await waitFor(() => {
      expect(screen.getByText(/^clean$/i)).toBeInTheDocument();
      expect(
        screen.getByText('Add kick pattern and clap sample'),
      ).toBeInTheDocument();
    });

    const log = await getProjectGitLog(projectDir);
    expect(log[0].message).toBe('Add kick pattern and clap sample');
  });

  it('guards whole-project checkout when uncommitted changes exist and applies restored code on confirm', async () => {
    const user = userEvent.setup();
    const onApplyTrackCode = vi.fn().mockResolvedValue(undefined);
    const { projectDir, entryFile } = await seedProject(studio);

    await fs.writeFile(entryFile, 's("bd*4")\n', 'utf8');
    await commitProjectChanges(projectDir, { message: 'Kick only' });
    await fs.writeFile(entryFile, 's("bd*4, hh*8")\n', 'utf8');
    await commitProjectChanges(projectDir, { message: 'Add hi-hats' });
    // Uncommitted working-tree edit
    await fs.writeFile(entryFile, 's("cp*4")\n', 'utf8');

    render(
      <ProjectGitPanelHarness
        activeFile={entryFile}
        onApplyTrackCode={onApplyTrackCode}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/1 change/i)).toBeInTheDocument();
      expect(screen.getByText('Kick only')).toBeInTheDocument();
    });

    // Click Checkout on the "Kick only" commit
    const checkoutButtons = screen.getAllByRole('button', {
      name: /^checkout$/i,
    });
    await user.click(checkoutButtons[0]);

    // Confirmation dialog blocks overwrite until confirmed
    const dialog = screen.getByRole('dialog', { name: /checkout/i });
    expect(await fs.readFile(entryFile, 'utf8')).toBe('s("cp*4")\n');

    await user.click(
      within(dialog).getByRole('button', { name: /discard & checkout/i }),
    );

    await waitFor(() => {
      expect(screen.getByText(/return to main/i)).toBeInTheDocument();
    });
    expect(onApplyTrackCode).toHaveBeenCalledWith('s("bd*4")\n');
    expect(await fs.readFile(entryFile, 'utf8')).toBe('s("bd*4")\n');
  });

  it('restores a single track from an older commit onto main without detaching HEAD', async () => {
    const user = userEvent.setup();
    const onApplyTrackCode = vi.fn().mockResolvedValue(undefined);
    const { projectDir, entryFile } = await seedProject(studio);

    await fs.writeFile(entryFile, 's("bd*4")\n', 'utf8');
    await commitProjectChanges(projectDir, { message: 'Kick only' });
    await fs.writeFile(entryFile, 's("bd*4, hh*8")\n', 'utf8');
    await commitProjectChanges(projectDir, { message: 'Add hi-hats' });

    render(
      <ProjectGitPanelHarness
        activeFile={entryFile}
        onApplyTrackCode={onApplyTrackCode}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/^clean$/i)).toBeInTheDocument();
      expect(screen.getByText('Kick only')).toBeInTheDocument();
    });

    const restoreButtons = screen.getAllByRole('button', {
      name: /restore track\.strudel/i,
    });
    await user.click(restoreButtons[0]);

    await waitFor(() => {
      expect(screen.getByText(/1 change/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/return to main/i)).not.toBeInTheDocument();
    expect(onApplyTrackCode).toHaveBeenCalledWith('s("bd*4")\n');
    expect(await fs.readFile(entryFile, 'utf8')).toBe('s("bd*4")\n');
  });
});
