import path from 'node:path';
import type { Command } from 'commander';
import { getProjectsDir, getSamplesDir } from '../../backend/paths.ts';
import { deleteSample, saveSample } from '../../backend/sampleStore.ts';
import { BASE_URL } from '../config.ts';

function resolveSamplesTargetDir(opts: {
  dir?: string;
  project?: string;
}): string {
  if (opts.dir) return path.resolve(opts.dir);
  if (opts.project) return path.join(getProjectsDir(), opts.project, 'samples');
  return getSamplesDir();
}

async function notifySamplesChanged(): Promise<void> {
  try {
    await fetch(`${BASE_URL}/samples/notify`, { method: 'POST' });
  } catch {
    // Studio server may not be running; ignore silently.
  }
}

export function registerSampleCommand(program: Command): void {
  const sampleCmd = program
    .command('sample')
    .description('Manage local audio samples (.wav + .yaml metadata)');

  sampleCmd
    .command('save <name> <wavPath>')
    .alias('init')
    .description(
      'Save or update a sample (.wav + .yaml metadata); commit separately with git',
    )
    .option('-d, --description <desc>', 'Sample description', '')
    .option('--display-name <label>', 'Human-friendly sample display name')
    .option(
      '-p, --project <project>',
      'Target project name (uses <project>/samples)',
    )
    .option('--dir <dir>', 'Explicit samples directory path')
    .action(
      async (
        name: string,
        wavPath: string,
        opts: {
          description?: string;
          displayName?: string;
          project?: string;
          dir?: string;
        },
      ) => {
        const samplesDir = resolveSamplesTargetDir(opts);
        const res = await saveSample({
          samplesDir,
          name,
          wavPath,
          displayName: opts.displayName,
          description: opts.description,
        });
        await notifySamplesChanged();
        console.log(JSON.stringify(res, null, 2));
      },
    );

  sampleCmd
    .command('delete <name>')
    .description('Delete a sample audio file and its .yaml metadata sidecar')
    .option(
      '-p, --project <project>',
      'Target project name (uses <project>/samples)',
    )
    .option('--dir <dir>', 'Explicit samples directory path')
    .action(async (name: string, opts: { project?: string; dir?: string }) => {
      const samplesDir = resolveSamplesTargetDir(opts);
      const res = await deleteSample(samplesDir, name);
      await notifySamplesChanged();
      console.log(JSON.stringify(res, null, 2));
    });
}
