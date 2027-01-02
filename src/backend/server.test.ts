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

  it('separates /save from /git/commit and supports checkout, restore, and blob preview', async () => {
    const tmpHome = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-server-test-'),
    );
    const server = createStudioServer({ studioHomeDir: tmpHome });
    try {
      const createRes = await server.app.request('/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'versioned-song' }),
      });
      assert.equal(createRes.status, 201);
      const { project } = (await createRes.json()) as {
        project: { entryFile: string };
      };

      // Open track so active project resolves
      const openRes = await server.app.request(
        `/file?path=${encodeURIComponent(project.entryFile)}`,
      );
      assert.equal(openRes.status, 200);

      // Freshly created project starts clean on main with 1 initial commit
      const initialHistoryRes = await server.app.request('/git/history');
      assert.equal(initialHistoryRes.status, 200);
      const initialHistory = (await initialHistoryRes.json()) as {
        status: { branch: string; hasChanges: boolean };
        commits: Array<{ hash: string; message: string }>;
      };
      assert.equal(initialHistory.status.branch, 'main');
      assert.equal(initialHistory.status.hasChanges, false);
      assert.equal(initialHistory.commits.length, 1);

      // Saving updates working copy only — no commit created
      const saveV1 = await server.app.request('/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          file: project.entryFile,
          code: 's("bd*4")\n',
        }),
      });
      assert.equal(saveV1.status, 200);

      const treeRes = await server.app.request('/project');
      const treeBody = (await treeRes.json()) as {
        tracks: Array<{ name: string; gitStatus?: string }>;
      };
      assert.equal(treeBody.tracks.length, 1);
      assert.equal(treeBody.tracks[0].gitStatus, 'modified');

      // Commit track change
      const commit1Res = await server.app.request('/git/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Kick only' }),
      });
      assert.equal(commit1Res.status, 200);
      const commit1 = (await commit1Res.json()) as {
        commit: { hash: string };
      };

      // Save second edit and commit
      await server.app.request('/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          file: project.entryFile,
          code: 's("bd*4, hh*8")\n',
        }),
      });
      const commit2Res = await server.app.request('/git/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Add hats' }),
      });
      assert.equal(commit2Res.status, 200);

      // Uncommitted edit blocks whole-project checkout without force
      await server.app.request('/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          file: project.entryFile,
          code: 's("cp*4")\n',
        }),
      });
      const blockedCheckout = await server.app.request('/git/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: commit1.commit.hash }),
      });
      assert.equal(blockedCheckout.status, 409);

      // Forced checkout loads commit1
      const forcedCheckout = await server.app.request('/git/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: commit1.commit.hash, force: true }),
      });
      assert.equal(forcedCheckout.status, 200);
      const checkedOutBody = (await forcedCheckout.json()) as {
        status: { detached: boolean };
        activeFileCode: string;
      };
      assert.equal(checkedOutBody.status.detached, true);
      assert.equal(checkedOutBody.activeFileCode, 's("bd*4")\n');

      // Return to main and restore track.strudel from commit1 without detaching HEAD
      await server.app.request('/git/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: 'main' }),
      });
      const restoreRes = await server.app.request('/git/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paths: ['track.strudel'],
          ref: commit1.commit.hash,
        }),
      });
      assert.equal(restoreRes.status, 200);
      const restoredBody = (await restoreRes.json()) as {
        status: { branch: string; hasChanges: boolean };
        activeFileCode: string;
      };
      assert.equal(restoredBody.status.branch, 'main');
      assert.equal(restoredBody.status.hasChanges, true);
      assert.equal(restoredBody.activeFileCode, 's("bd*4")\n');
    } finally {
      await server.close();
      await fs.rm(tmpHome, { recursive: true, force: true });
    }
  });

  it('supports saving and deleting samples for an explicit project without an active file', async () => {
    const tmpHome = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-server-test-'),
    );
    const server = createStudioServer({ studioHomeDir: tmpHome });
    try {
      const createRes = await server.app.request('/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'cli-sample-song' }),
      });
      assert.equal(createRes.status, 201);

      const formData = new FormData();
      formData.set(
        'audio',
        new File([new Uint8Array([82, 73, 70, 70])], 'kick.wav', {
          type: 'audio/wav',
        }),
      );
      formData.set('name', 'kick');
      formData.set('description', 'Punchy kick');
      formData.set('scope', 'project');
      formData.set('project', 'cli-sample-song');

      const saveRes = await server.app.request('/samples/record', {
        method: 'POST',
        body: formData,
      });
      assert.equal(saveRes.status, 200);
      const saved = (await saveRes.json()) as {
        ok: true;
        name: string;
        file: string;
        metadataFile: string;
        scope: string;
      };
      assert.equal(saved.name, 'kick');
      assert.equal(saved.scope, 'project');
      assert.equal(
        saved.file,
        path.join(
          tmpHome,
          'projects',
          'cli-sample-song',
          'samples',
          'kick.wav',
        ),
      );
      await fs.access(saved.file);
      await fs.access(saved.metadataFile);

      const badProjectRes = await server.app.request('/samples/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'kick',
          scope: 'project',
          project: '../escape',
        }),
      });
      assert.equal(badProjectRes.status, 400);

      const deleteRes = await server.app.request('/samples/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'kick',
          scope: 'project',
          project: 'cli-sample-song',
        }),
      });
      assert.equal(deleteRes.status, 200);
      await assert.rejects(() => fs.access(saved.file));
      await assert.rejects(() => fs.access(saved.metadataFile));
    } finally {
      await server.close();
      await fs.rm(tmpHome, { recursive: true, force: true });
    }
  });

  it('notifies and closes the previous SSE client with a replaced event when a second tab connects', async () => {
    const tmpHome = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-server-test-'),
    );
    const server = createStudioServer({ studioHomeDir: tmpHome });
    try {
      const firstRes = await server.app.request('/events');
      assert.equal(firstRes.status, 200);
      const firstReader = firstRes.body?.getReader();
      assert.ok(firstReader);
      const decoder = new TextDecoder();

      const firstChunk = await firstReader.read();
      assert.equal(firstChunk.done, false);
      assert.match(decoder.decode(firstChunk.value), /event: connected/);

      const secondAbort = new AbortController();
      const secondRes = await server.app.request('/events', {
        signal: secondAbort.signal,
      });
      assert.equal(secondRes.status, 200);
      const secondReader = secondRes.body?.getReader();
      assert.ok(secondReader);

      const secondChunk = await secondReader.read();
      assert.equal(secondChunk.done, false);
      assert.match(decoder.decode(secondChunk.value), /event: connected/);

      // Drain the first client stream — it must receive `replaced` and close
      let firstRemaining = '';
      while (true) {
        const next = await firstReader.read();
        if (next.done) break;
        firstRemaining += decoder.decode(next.value, { stream: true });
      }
      assert.match(firstRemaining, /event: replaced/);

      // Server remains connected to the second client
      const statusRes = await server.app.request('/status');
      const status = (await statusRes.json()) as { connected: boolean };
      assert.equal(status.connected, true);

      secondAbort.abort();
      await secondReader.cancel();
    } finally {
      await server.close();
      await fs.rm(tmpHome, { recursive: true, force: true });
    }
  });
});
