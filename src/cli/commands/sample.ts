import fs from 'node:fs/promises';
import path from 'node:path';
import type { Command } from 'commander';
import type {
  DeleteSampleRequest,
  ErrorResponse,
  SaveSampleResponse,
} from '../../@common/protocol.ts';
import { createStudioServer } from '../../backend/server.ts';
import { BASE_URL } from '../@common/config.ts';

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
        const resolvedWav = path.resolve(wavPath);
        const bytes = await fs.readFile(resolvedWav);
        const formData = new FormData();
        formData.set(
          'audio',
          new File([bytes], path.basename(resolvedWav), { type: 'audio/wav' }),
        );
        formData.set('name', name);
        formData.set('friendlyName', opts.displayName ?? name);
        formData.set('description', opts.description ?? '');
        formData.set('scope', opts.project && !opts.dir ? 'project' : 'shared');
        if (opts.project && !opts.dir) {
          formData.set('project', opts.project);
        }

        const studio = createStudioServer(
          opts.dir ? { samplesDir: path.resolve(opts.dir) } : {},
        );
        try {
          const res = await studio.app.request('/samples/record', {
            method: 'POST',
            body: formData,
          });
          const body = (await res.json()) as SaveSampleResponse | ErrorResponse;
          if (!res.ok || !body.ok) {
            throw new Error(
              !body.ok ? body.error : `Failed to save sample (${res.status})`,
            );
          }
          await notifySamplesChanged();
          console.log(
            JSON.stringify(
              {
                id: body.name,
                file: body.file,
                ...(body.metadataFile
                  ? { metadataFile: body.metadataFile }
                  : {}),
              },
              null,
              2,
            ),
          );
        } finally {
          await studio.close();
        }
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
      const payload: DeleteSampleRequest = {
        id: name,
        scope: opts.project && !opts.dir ? 'project' : 'shared',
        ...(opts.project && !opts.dir ? { project: opts.project } : {}),
      };

      const studio = createStudioServer(
        opts.dir ? { samplesDir: path.resolve(opts.dir) } : {},
      );
      try {
        const res = await studio.app.request('/samples/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const body = (await res.json()) as
          | { ok: true; id: string }
          | ErrorResponse;
        if (!res.ok || !body.ok) {
          throw new Error(
            !body.ok ? body.error : `Failed to delete sample (${res.status})`,
          );
        }
        await notifySamplesChanged();
        console.log(JSON.stringify({ id: body.id }, null, 2));
      } finally {
        await studio.close();
      }
    });
}
