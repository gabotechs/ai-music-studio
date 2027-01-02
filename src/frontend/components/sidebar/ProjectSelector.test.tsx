import fs from 'node:fs/promises';
import path from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  StudioContext,
  type StudioContextValue,
} from '../../studio-engine/StudioContext';
import {
  setupTestStudioServer,
  type TestStudioServer,
} from '../../test/studioServerHelper';
import { ProjectSelector } from './ProjectSelector';

function renderProjectSelector(
  activeProject: string | null,
  overrides: {
    handleOpenFile?: ReturnType<typeof vi.fn>;
    handleRelocateActiveFile?: ReturnType<typeof vi.fn>;
    handleCloseFile?: ReturnType<typeof vi.fn>;
  } = {},
) {
  const handleOpenFile =
    overrides.handleOpenFile ?? vi.fn().mockResolvedValue(undefined);
  const handleRelocateActiveFile =
    overrides.handleRelocateActiveFile ?? vi.fn().mockResolvedValue(undefined);
  const handleCloseFile =
    overrides.handleCloseFile ?? vi.fn().mockResolvedValue(undefined);
  const ctx = {
    handleOpenFile,
    handleRelocateActiveFile,
    handleCloseFile,
  } as unknown as StudioContextValue;
  return {
    handleOpenFile,
    handleRelocateActiveFile,
    handleCloseFile,
    ...render(
      <StudioContext value={ctx}>
        <ProjectSelector activeProject={activeProject} />
      </StudioContext>,
    ),
  };
}

async function seedProject(studio: TestStudioServer, name: string) {
  const res = await studio.app.request('/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as {
    ok: true;
    project: { name: string; entryFile: string };
  };
}

describe('ProjectSelector (real server integration)', () => {
  let studio: TestStudioServer;

  beforeEach(async () => {
    studio = await setupTestStudioServer();
  });

  afterEach(async () => {
    await studio.cleanup();
  });

  it('shows empty state when no projects exist, then creates a project on disk and opens it', async () => {
    const user = userEvent.setup();
    const { handleOpenFile } = renderProjectSelector(null);

    await user.click(screen.getByRole('button', { name: /select project/i }));
    expect(await screen.findByText(/no projects yet/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /new project/i }));
    const createInput = screen.getByRole('textbox');
    expect(createInput).toHaveFocus();
    await user.type(createInput, 'sunset-groove');
    await user.click(screen.getByRole('button', { name: /^create$/i }));

    await waitFor(() => {
      expect(handleOpenFile).toHaveBeenCalledTimes(1);
    });

    const openedPath = handleOpenFile.mock.calls[0][0] as string;
    expect(openedPath).toBe(
      path.join(studio.projectsDir, 'sunset-groove', 'track.strudel'),
    );

    const stat = await fs.stat(openedPath);
    expect(stat.isFile()).toBe(true);
  });

  it('lists existing projects from the real server and surfaces duplicate-name errors', async () => {
    const user = userEvent.setup();

    // Seed a project via the real server endpoint
    const seedRes = await studio.app.request('/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'ambient-sketch' }),
    });
    expect(seedRes.status).toBe(201);

    const { handleOpenFile } = renderProjectSelector('ambient-sketch');

    // Open dropdown and verify the seeded project is listed
    await user.click(screen.getByRole('button', { name: /ambient-sketch/i }));
    const projectOption = await screen.findByRole('option', {
      name: /ambient-sketch/i,
    });
    expect(projectOption).toHaveAttribute('aria-selected', 'true');

    // Attempt to create a duplicate project and verify the real server error is rendered
    await user.click(screen.getByRole('button', { name: /new project/i }));
    await user.type(screen.getByRole('textbox'), 'ambient-sketch');
    await user.click(screen.getByRole('button', { name: /^create$/i }));

    expect(await screen.findByText(/already exists/i)).toBeInTheDocument();
    expect(handleOpenFile).not.toHaveBeenCalled();
  });

  it('filters projects via quick search and opens the first match on Enter', async () => {
    const user = userEvent.setup();
    await seedProject(studio, 'midnight-synth');
    await seedProject(studio, 'lofi-beats');
    await seedProject(studio, 'acid-house');

    const { handleOpenFile } = renderProjectSelector('acid-house');

    await user.click(screen.getByRole('button', { name: /acid-house/i }));
    await screen.findByRole('option', { name: /midnight-synth/i });

    const searchInput = screen.getByRole('searchbox', {
      name: /search projects/i,
    });
    expect(searchInput).toHaveFocus();
    await user.type(searchInput, 'mid synth');

    expect(
      screen.getByRole('option', { name: /midnight-synth/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: /lofi-beats/i }),
    ).not.toBeInTheDocument();

    // Non-matching query displays empty search state
    await user.clear(searchInput);
    await user.type(searchInput, 'no-such-track');
    expect(screen.getByText(/no matching projects/i)).toBeInTheDocument();

    // Clearing search restores all projects and Enter selects the first match
    await user.click(screen.getByRole('button', { name: /clear search/i }));
    expect(
      screen.getByRole('option', { name: /lofi-beats/i }),
    ).toBeInTheDocument();

    await user.type(searchInput, 'lofi{Enter}');
    await waitFor(() => {
      expect(handleOpenFile).toHaveBeenCalledWith(
        path.join(studio.projectsDir, 'lofi-beats', 'track.strudel'),
      );
    });
  });

  it('renames the active project on disk, relocates active file, and surfaces duplicate errors', async () => {
    const user = userEvent.setup();
    const first = await seedProject(studio, 'old-groove');
    await seedProject(studio, 'taken-name');

    // Mark old-groove as active on the real server
    const openRes = await studio.app.request(
      `/file?path=${encodeURIComponent(first.project.entryFile)}`,
    );
    expect(openRes.status).toBe(200);

    const { handleRelocateActiveFile } = renderProjectSelector('old-groove');

    await user.click(screen.getByRole('button', { name: /old-groove/i }));
    await screen.findByRole('option', { name: /old-groove/i });

    // Start rename and trigger a duplicate-name conflict first
    await user.click(
      screen.getByRole('button', { name: /rename old-groove/i }),
    );
    const renameInput = screen.getByRole('textbox', {
      name: /new name for old-groove/i,
    });
    expect(renameInput).toHaveFocus();
    await user.clear(renameInput);
    await user.type(renameInput, 'taken-name{Enter}');

    expect(await screen.findByText(/already exists/i)).toBeInTheDocument();
    expect(handleRelocateActiveFile).not.toHaveBeenCalled();

    // Now rename to a valid new name
    await user.clear(renameInput);
    await user.type(renameInput, 'New Groove!{Enter}');

    const expectedNewEntry = path.join(
      studio.projectsDir,
      'new-groove',
      'track.strudel',
    );
    await waitFor(() => {
      expect(handleRelocateActiveFile).toHaveBeenCalledWith(expectedNewEntry);
    });

    expect(
      await screen.findByRole('option', { name: /new-groove/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: /old-groove/i }),
    ).not.toBeInTheDocument();

    // Verify filesystem and server /status updated
    expect((await fs.stat(expectedNewEntry)).isFile()).toBe(true);
    await expect(
      fs.access(path.join(studio.projectsDir, 'old-groove')),
    ).rejects.toThrow();

    const statusRes = await studio.app.request('/status');
    const status = (await statusRes.json()) as {
      activeProject: string | null;
      activeFile: string | null;
    };
    expect(status.activeProject).toBe('new-groove');
    expect(status.activeFile).toBe(expectedNewEntry);
  });

  it('requires confirmation before deleting a project and clears active state when deleting the active project', async () => {
    const user = userEvent.setup();
    const active = await seedProject(studio, 'active-song');
    await seedProject(studio, 'spare-song');

    const openRes = await studio.app.request(
      `/file?path=${encodeURIComponent(active.project.entryFile)}`,
    );
    expect(openRes.status).toBe(200);

    const { handleCloseFile } = renderProjectSelector('active-song');

    await user.click(screen.getByRole('button', { name: /active-song/i }));
    await screen.findByRole('option', { name: /spare-song/i });

    // Clicking delete opens confirmation popup; canceling keeps the project intact
    await user.click(
      screen.getByRole('button', { name: /delete spare-song/i }),
    );
    const cancelDialog = screen.getByRole('dialog', {
      name: /delete project/i,
    });
    expect(cancelDialog).toHaveTextContent('spare-song');
    await user.click(
      within(cancelDialog).getByRole('button', { name: /^cancel$/i }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      (
        await fs.stat(path.join(studio.projectsDir, 'spare-song'))
      ).isDirectory(),
    ).toBe(true);

    // Confirming deletion of a non-active project removes it without closing active file
    await user.click(
      screen.getByRole('button', { name: /delete spare-song/i }),
    );
    const spareDialog = screen.getByRole('dialog', { name: /delete project/i });
    await user.click(
      within(spareDialog).getByRole('button', { name: /^delete$/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole('option', { name: /spare-song/i }),
      ).not.toBeInTheDocument();
    });
    await expect(
      fs.access(path.join(studio.projectsDir, 'spare-song')),
    ).rejects.toThrow();
    expect(handleCloseFile).not.toHaveBeenCalled();

    // Confirming deletion of the active project clears server status and calls handleCloseFile
    await user.click(
      screen.getByRole('button', { name: /delete active-song/i }),
    );
    const activeDialog = screen.getByRole('dialog', {
      name: /delete project/i,
    });
    await user.click(
      within(activeDialog).getByRole('button', { name: /^delete$/i }),
    );

    await waitFor(() => {
      expect(handleCloseFile).toHaveBeenCalledTimes(1);
    });
    await expect(
      fs.access(path.join(studio.projectsDir, 'active-song')),
    ).rejects.toThrow();

    const statusRes = await studio.app.request('/status');
    const status = (await statusRes.json()) as {
      activeProject: string | null;
      activeFile: string | null;
    };
    expect(status.activeProject).toBeNull();
    expect(status.activeFile).toBeNull();
  });
});
