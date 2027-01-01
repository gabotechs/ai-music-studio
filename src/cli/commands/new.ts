import path from 'node:path';
import type { Command } from 'commander';
import type {
  CreateProjectResponse,
  ErrorResponse,
} from '../../@common/protocol.ts';
import { createStudioServer } from '../../backend/server.ts';

export function registerNewCommand(program: Command): void {
  program
    .command('new <name>')
    .description(
      'Scaffold a new song project under the studio projects directory',
    )
    .action(async (rawName: string) => {
      const studio = createStudioServer();
      try {
        const res = await studio.app.request('/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: rawName }),
        });
        const body = (await res.json()) as
          | CreateProjectResponse
          | ErrorResponse;
        if (!res.ok || !body.ok) {
          throw new Error(
            !body.ok ? body.error : `Failed to create project (${res.status})`,
          );
        }
        const projectDir = body.project.entryFile
          ? path.dirname(body.project.entryFile)
          : body.project.name;
        console.log(`Created project: ${projectDir}`);
        console.log(`Next: ai-music-studio play ${body.project.name}`);
      } finally {
        await studio.close();
      }
    });
}
