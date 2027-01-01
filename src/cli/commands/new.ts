import path from 'node:path';
import type { Command } from 'commander';
import { getProjectsDir } from '../../backend/paths.ts';
import { createProject } from '../../backend/projects.ts';

export function registerNewCommand(program: Command): void {
  program
    .command('new <name>')
    .description(
      'Scaffold a new song project under the studio projects directory',
    )
    .action(async (rawName: string) => {
      const projectsDir = getProjectsDir();
      const project = await createProject(projectsDir, rawName);
      console.log(`Created project: ${path.join(projectsDir, project.name)}`);
      console.log(`Next: ai-music-studio play ${project.name}`);
    });
}
