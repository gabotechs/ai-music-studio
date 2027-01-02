import fs from 'node:fs/promises';
import path from 'node:path';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSample } from '../../../backend/routes/samples';
import { createStudioQueryClient } from '../../@common/queries';
import {
  StudioContext,
  type StudioContextValue,
} from '../../studio-engine/StudioContext';
import {
  getTimelineSnapshot,
  scheduleTimelineAnalysis,
} from '../../studio-engine/timelineStore';
import {
  setupTestStudioServer,
  type TestStudioServer,
} from '../../test/studioServerHelper';
import { ProjectSidebar } from './ProjectSidebar';

type TimelinePattern = NonNullable<
  Parameters<typeof scheduleTimelineAnalysis>[1]
>;

function makeFakePattern(
  lanes: Array<{ s: string; color?: string }>,
): TimelinePattern {
  return {
    queryArc(start: number, end: number) {
      const haps = [];
      for (let cycle = Math.floor(start); cycle < Math.ceil(end); cycle++) {
        for (const lane of lanes) {
          haps.push({
            hasOnset: () => true,
            duration: 0.5,
            part: { begin: cycle, end: cycle + 0.5 },
            whole: { begin: cycle, end: cycle + 0.5 },
            value: { s: lane.s, ...(lane.color ? { color: lane.color } : {}) },
          });
        }
      }
      return haps;
    },
  };
}

function renderSidebar(activeFile: string | null) {
  const store = createStore();
  const queryClient = createStudioQueryClient();
  const ctx = {
    activeFile,
    dirty: false,
    localSamples: [],
    handleOpenFile: vi.fn().mockResolvedValue(undefined),
  } as unknown as StudioContextValue;

  return render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <StudioContext value={ctx}>
          <ProjectSidebar />
        </StudioContext>
      </Provider>
    </QueryClientProvider>,
  );
}

async function seedProjectWithSamples(
  studio: TestStudioServer,
  samples: Array<{ name: string; displayName: string }>,
): Promise<string> {
  const createRes = await studio.app.request('/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'color-sync-song' }),
  });
  expect(createRes.status).toBe(201);
  const { project } = (await createRes.json()) as {
    project: { entryFile: string };
  };

  const openRes = await studio.app.request(
    `/file?path=${encodeURIComponent(project.entryFile)}`,
  );
  expect(openRes.status).toBe(200);

  const projectSamplesDir = path.join(
    studio.projectsDir,
    'color-sync-song',
    'samples',
  );
  const tmpWav = path.join(studio.studioHomeDir, 'seed.wav');
  await fs.writeFile(tmpWav, Buffer.from('RIFF0000WAVEfmt '));

  for (const sample of samples) {
    await saveSample({
      samplesDir: projectSamplesDir,
      name: sample.name,
      wavPath: tmpWav,
      displayName: sample.displayName,
    });
  }

  return project.entryFile;
}

describe('ProjectSidebar sample timeline colors', () => {
  let studio: TestStudioServer;

  beforeEach(async () => {
    studio = await setupTestStudioServer();
    scheduleTimelineAnalysis('', null);
  });

  afterEach(async () => {
    scheduleTimelineAnalysis('', null);
    await studio.cleanup();
  });

  it('colors in-use project samples with their exact timeline lane color and leaves unused samples uncolored', async () => {
    const entryFile = await seedProjectWithSamples(studio, [
      { name: 'bass-line', displayName: 'Bass Line' },
      { name: 'lead-synth', displayName: 'Lead Synth' },
      { name: 'unused-fx', displayName: 'Unused FX' },
    ]);

    scheduleTimelineAnalysis(
      'stack(s("bass-line"), s("lead-synth").color("#ff55aa"))',
      makeFakePattern([
        { s: 'bass-line' },
        { s: 'lead-synth', color: '#ff55aa' },
      ]),
    );

    renderSidebar(entryFile);

    await waitFor(() => {
      expect(getTimelineSnapshot().lanes).toHaveLength(2);
      expect(
        screen.getByTitle(/Open Bass Line in Sample Editor/i),
      ).toHaveAttribute('data-lane-color');
    });

    const lanesByName = new Map(
      getTimelineSnapshot().lanes.map((lane) => [lane.name, lane.color]),
    );

    const bassRow = screen.getByTitle(/Open Bass Line in Sample Editor/i);
    const leadRow = screen.getByTitle(/Open Lead Synth in Sample Editor/i);
    const unusedRow = screen.getByTitle(/Open Unused FX in Sample Editor/i);

    expect(bassRow).toHaveAttribute(
      'data-lane-color',
      lanesByName.get('bass-line'),
    );
    expect(bassRow.style.getPropertyValue('--sample-color')).toBe(
      lanesByName.get('bass-line'),
    );
    expect(leadRow).toHaveAttribute('data-lane-color', '#ff55aa');
    expect(leadRow.style.getPropertyValue('--sample-color')).toBe('#ff55aa');
    expect(unusedRow).not.toHaveAttribute('data-lane-color');
  });

  it('colors active shared samples unless shadowed by a project-local sample with the same id', async () => {
    const user = userEvent.setup();
    const entryFile = await seedProjectWithSamples(studio, [
      { name: 'kick-club', displayName: 'Local Club Kick' },
    ]);

    scheduleTimelineAnalysis(
      'stack(s("kick-club"), s("clap-808"))',
      makeFakePattern([{ s: 'kick-club' }, { s: 'clap-808' }]),
    );

    renderSidebar(entryFile);

    await waitFor(() => {
      expect(getTimelineSnapshot().lanes).toHaveLength(2);
      expect(
        screen.getByTitle(/Open Local Club Kick in Sample Editor/i),
      ).toHaveAttribute('data-lane-color');
    });

    await user.click(screen.getByRole('button', { name: /shared samples/i }));

    const lanesByName = new Map(
      getTimelineSnapshot().lanes.map((lane) => [lane.name, lane.color]),
    );

    const localKickRow = screen.getByTitle(
      /Open Local Club Kick in Sample Editor/i,
    );
    const allKickRows = screen.getAllByTitle(/s\("kick-club"\)/i);
    expect(allKickRows).toHaveLength(2);
    expect(localKickRow).toHaveAttribute(
      'data-lane-color',
      lanesByName.get('kick-club'),
    );

    const shadowedSharedKickRow = allKickRows.find(
      (row) => row !== localKickRow,
    );
    expect(shadowedSharedKickRow).toBeDefined();
    expect(shadowedSharedKickRow).not.toHaveAttribute('data-lane-color');

    const sharedClapRow = screen.getByTitle(/s\("clap-808"\)/i);
    expect(sharedClapRow).toHaveAttribute(
      'data-lane-color',
      lanesByName.get('clap-808'),
    );
  });
});
