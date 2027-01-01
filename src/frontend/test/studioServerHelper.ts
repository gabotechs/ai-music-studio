/**
 * Test helper that wires `globalThis.fetch` directly to a real `createStudioServer`
 * Hono instance backed by an isolated temporary `AI_MUSIC_STUDIO_HOME` directory.
 *
 * No TCP ports are bound and no mocks are needed for server endpoints: React
 * components exercise the real `src/frontend/lib/api.ts`, real Hono routes, and
 * real filesystem operations.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStudioServer } from '../../backend/server.ts';

export interface TestStudioServer {
  studioHomeDir: string;
  projectsDir: string;
  app: ReturnType<typeof createStudioServer>['app'];
  cleanup: () => Promise<void>;
}

/**
 * Creates an isolated temporary studio home directory, instantiates the real
 * Hono studio server, and intercepts relative `fetch()` calls so they execute
 * directly against `app.request(...)`.
 */
export async function setupTestStudioServer(): Promise<TestStudioServer> {
  const studioHomeDir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'ai-music-studio-test-'),
  );
  const projectsDir = path.join(studioHomeDir, 'projects');
  await fs.mkdir(projectsDir, { recursive: true });

  const server = createStudioServer({ studioHomeDir });
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    if (rawUrl.startsWith('/')) {
      return server.app.request(rawUrl, init);
    }

    return originalFetch(input, init);
  }) as typeof fetch;

  return {
    studioHomeDir,
    projectsDir,
    app: server.app,
    cleanup: async () => {
      globalThis.fetch = originalFetch;
      await server.close();
      await fs.rm(studioHomeDir, { recursive: true, force: true });
    },
  };
}
