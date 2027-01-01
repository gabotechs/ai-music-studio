import fs from 'node:fs/promises';
import path from 'node:path';
import { getProjectsDir } from '../backend/paths.ts';

export const HOST = '127.0.0.1';
export const PORT = Number(process.env.STRUDEL_PORT || 4322);
export const BASE_URL = `http://${HOST}:${PORT}`;

export async function resolveTrackPath(input: string): Promise<string> {
  const absPath = path.resolve(input);
  try {
    const stat = await fs.stat(absPath);
    return stat.isDirectory() ? path.join(absPath, 'track.strudel') : absPath;
  } catch {}

  const projectPath = path.join(getProjectsDir(), input);
  try {
    const stat = await fs.stat(projectPath);
    return stat.isDirectory()
      ? path.join(projectPath, 'track.strudel')
      : projectPath;
  } catch {}

  return absPath;
}
