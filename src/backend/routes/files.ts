/**
 * Scoped Hono sub-router for workspace track file read/save endpoints
 * (`GET /file`, `POST /save`).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono } from 'hono';
import type {
  ErrorResponse,
  FileResponse,
  SaveRequest,
  SaveResponse,
} from '../../@common/protocol.ts';
import type { BroadcastFn } from '../@common/types.ts';

export interface FileRoutesDeps {
  rootDir: string;
  isAllowedWorkspacePath: (target: string) => boolean;
  onOpenFile: (target: string, code: string) => void;
  onSaveFile: (code: string) => void;
  broadcast: BroadcastFn;
}

/** Creates the `/file` and `/save` Hono sub-app. */
export function createFileRoutes(deps: FileRoutesDeps): Hono {
  const filesApp = new Hono();

  filesApp.get('/file', async (c) => {
    const reqPath = c.req.query('path');
    if (!reqPath) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Missing "path" query parameter' },
        400,
      );
    }
    const target = path.resolve(deps.rootDir, reqPath);
    if (!deps.isAllowedWorkspacePath(target)) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Refusing to read outside the studio workspace' },
        403,
      );
    }
    try {
      const code = await fs.readFile(target, 'utf8');
      deps.onOpenFile(target, code);
      return c.json<FileResponse>({ ok: true, file: target, code });
    } catch {
      return c.json<ErrorResponse>({ ok: false, error: 'File not found' }, 404);
    }
  });

  filesApp.post('/save', async (c) => {
    const body = await c.req.json<SaveRequest>();
    if (!body.file || typeof body.code !== 'string') {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Missing "file" or "code"' },
        400,
      );
    }
    const target = path.resolve(body.file);
    if (!deps.isAllowedWorkspacePath(target)) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Refusing to write outside the studio workspace' },
        403,
      );
    }
    deps.onSaveFile(body.code);
    await fs.writeFile(target, body.code, 'utf8');
    deps.broadcast('git-changed', { ts: Date.now(), file: target });
    return c.json<SaveResponse>({ ok: true, file: target });
  });

  return filesApp;
}
