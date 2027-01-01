import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from './server.ts';

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

async function hasBuiltDist(): Promise<boolean> {
  try {
    await Promise.all([
      fs.access(path.join(rootDir, 'dist', 'frontend', 'index.html')),
      fs.access(path.join(rootDir, 'dist', 'offline-renderer', 'index.html')),
    ]);
    return true;
  } catch {
    return false;
  }
}

describe('createStudioServer routing', () => {
  it('returns status and 404 for unknown render jobs', async () => {
    const tmpHome = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-server-test-'),
    );
    const server = createStudioServer({ studioHomeDir: tmpHome });
    try {
      const statusRes = await server.app.request('/status');
      assert.equal(statusRes.status, 200);
      const status = (await statusRes.json()) as { connected: boolean };
      assert.equal(status.connected, false);

      const unknownJobRes = await server.app.request('/render/unknown/job');
      assert.equal(unknownJobRes.status, 404);
    } finally {
      await server.close();
      await fs.rm(tmpHome, { recursive: true, force: true });
    }
  });

  it('serves frontend at / and offline renderer at /offline-renderer/ without exposing dist/backend', async (t) => {
    if (!(await hasBuiltDist())) {
      t.skip('dist/ bundles not built');
      return;
    }

    const tmpHome = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-server-test-'),
    );
    const server = createStudioServer({ studioHomeDir: tmpHome });
    try {
      const rootRes = await server.app.request('/');
      assert.equal(rootRes.status, 200);
      const rootHtml = await rootRes.text();
      assert.match(rootHtml, /<div id="root"><\/div>/);

      const rendererRes = await server.app.request(
        '/offline-renderer/?renderId=42',
      );
      assert.equal(rendererRes.status, 200);
      const rendererHtml = await rendererRes.text();
      assert.match(rendererHtml, /AI Music Studio — Offline Renderer/);
      assert.match(rendererHtml, /\/offline-renderer\/assets\//);

      const leakedBackendRes = await server.app.request('/backend/server.js');
      assert.equal(leakedBackendRes.status, 404);
    } finally {
      await server.close();
      await fs.rm(tmpHome, { recursive: true, force: true });
    }
  });
});
