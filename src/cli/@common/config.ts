import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_SERVER_PORT } from '../../@common/ports.ts';
import type { StudioStatus } from '../../@common/protocol.ts';
import { createStudioServer } from '../../backend/server.ts';

export const HOST = '127.0.0.1';
export const PORT = Number(process.env.STRUDEL_PORT || DEFAULT_SERVER_PORT);
export const BASE_URL = `http://${HOST}:${PORT}`;

async function getProjectsDirInMemory(): Promise<string> {
  const studio = createStudioServer();
  try {
    const res = await studio.app.request('/status');
    const status = (await res.json()) as StudioStatus;
    return status.projectsDir;
  } finally {
    await studio.close();
  }
}

export async function resolveTrackPath(input: string): Promise<string> {
  const absPath = path.resolve(input);
  try {
    const stat = await fs.stat(absPath);
    return stat.isDirectory() ? path.join(absPath, 'track.strudel') : absPath;
  } catch {}

  const projectPath = path.join(await getProjectsDirInMemory(), input);
  try {
    const stat = await fs.stat(projectPath);
    return stat.isDirectory()
      ? path.join(projectPath, 'track.strudel')
      : projectPath;
  } catch {}

  return absPath;
}
