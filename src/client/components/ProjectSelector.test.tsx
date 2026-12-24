import fs from 'node:fs/promises';
import path from 'node:path';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  StudioContext,
  type StudioContextValue,
} from '../context/StudioContext';
import {
  setupTestStudioServer,
  type TestStudioServer,
} from '../test/studioServerHelper';
import { ProjectSelector } from './ProjectSelector';

function renderProjectSelector(
  activeProject: string | null,
  handleOpenFile = vi.fn().mockResolvedValue(undefined),
) {
  const ctx = { handleOpenFile } as unknown as StudioContextValue;
  return {
    handleOpenFile,
    ...render(
      <StudioContext value={ctx}>
        <ProjectSelector activeProject={activeProject} />
      </StudioContext>,
    ),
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
    await user.type(screen.getByRole('textbox'), 'sunset-groove');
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
});
