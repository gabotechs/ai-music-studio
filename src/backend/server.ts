/**
 * Loopback-only Hono control server for AI Music Studio.
 *
 * Composes scoped route modules from `./routes/`, manages the active SSE
 * browser connection and file/Git watchers, and serves the built React UI
 * (`dist/frontend/`) and standalone offline renderer (`dist/offline-renderer/`).
 */

import { type FSWatcher, watch } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import type { SSEStreamingApi } from 'hono/streaming';
import { DEFAULT_SERVER_PORT } from '../@common/ports.ts';
import type {
  EngineAck,
  PlayCommand,
  StopCommand,
  StudioEventName,
} from '../@common/protocol.ts';
import { getStudioHomeDir, isPathInsideDir } from './@common/paths.ts';
import type {
  ActiveProject,
  SendCommandFn,
  StudioRuntimeState,
} from './@common/types.ts';
import { createFileRoutes } from './routes/files.ts';
import { createGitRoutes } from './routes/git.ts';
import { createPlaybackRoutes } from './routes/playback.ts';
import { createProjectRoutes } from './routes/projects.ts';
import { createRenderRoutes } from './routes/render.ts';
import { createSampleRoutes } from './routes/samples.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const defaultSamplesDir = path.join(rootDir, 'samples');

export interface StudioServerOptions {
  host?: string;
  port?: number;
  /** Override the studio data directory (useful for isolated tests). */
  studioHomeDir?: string;
  /** Override the shared samples directory (defaults to the repo `samples/` folder). */
  samplesDir?: string;
  /** Called when the active browser client disconnects and does not reconnect within a short reload grace period. */
  onClientDisconnect?: () => void;
}

/**
 * Creates the loopback-only Hono studio server with SSE command streaming,
 * workspace `.strudel` file read/save endpoints, and dynamic local sample serving.
 */
export function createStudioServer({
  host = '127.0.0.1',
  port = DEFAULT_SERVER_PORT,
  studioHomeDir,
  samplesDir: customSamplesDir,
  onClientDisconnect,
}: StudioServerOptions = {}) {
  const resolvedStudioHomeDir = studioHomeDir
    ? path.resolve(studioHomeDir)
    : getStudioHomeDir();
  const projectsDir = path.join(resolvedStudioHomeDir, 'projects');
  const samplesDir = customSamplesDir
    ? path.resolve(customSamplesDir)
    : defaultSamplesDir;
  const baseUrl = `http://${host}:${port}`;

  /** Returns true if `target` is inside the studio data directory or the repo workspace. */
  function isAllowedWorkspacePath(target: string): boolean {
    return (
      isPathInsideDir(resolvedStudioHomeDir, target) ||
      isPathInsideDir(projectsDir, target) ||
      isPathInsideDir(rootDir, target)
    );
  }

  /**
   * If `activeFile` lives inside `projects/<name>/...`, returns the project's
   * name, root directory, and local `samples/` directory path.
   */
  function resolveActiveProject(
    activeFile: string | null,
  ): ActiveProject | null {
    if (!activeFile) return null;
    const resolved = path.resolve(rootDir, activeFile);
    if (!isPathInsideDir(projectsDir, resolved)) return null;
    const rel = path.relative(projectsDir, resolved);
    const projectName = rel.split(path.sep)[0];
    if (!projectName || projectName.startsWith('.')) return null;
    const projectDir = path.join(projectsDir, projectName);
    return {
      projectName,
      projectDir,
      dir: path.join(projectDir, 'samples'),
    };
  }

  const app = new Hono();
  let client: SSEStreamingApi | null = null;
  const pending = new Map<
    string,
    { resolve: (ack: EngineAck) => void; timer: NodeJS.Timeout }
  >();
  let disconnectTimer: NodeJS.Timeout | null = null;
  let seq = 0;
  const nextId = () => String(++seq);

  const state: StudioRuntimeState = {
    connected: false,
    playing: false,
    audioState: 'uninitialized',
    activeFile: null,
    localSamples: [],
    error: null,
  };

  let fileWatcher: FSWatcher | null = null;
  let watchedFile: string | null = null;
  let watchTimer: NodeJS.Timeout | null = null;
  let lastSyncedCode: string | null = null;

  let gitWatcher: FSWatcher | null = null;
  let watchedGitDir: string | null = null;
  let gitWatchTimer: NodeJS.Timeout | null = null;

  function broadcast(
    event: StudioEventName,
    payload: Record<string, unknown>,
  ): void {
    if (!client) return;
    client.writeSSE({ event, data: JSON.stringify(payload) }).catch(() => {});
  }

  function sendCommandImpl(
    event: StudioEventName,
    payload: Record<string, unknown>,
    timeoutMs = 10000,
  ): Promise<EngineAck> {
    if (!client) {
      return Promise.reject(
        new Error('No browser engine connected. Run studio:start first.'),
      );
    }
    const activeClient = client;
    const id = nextId();
    const data = JSON.stringify({ id, ...payload });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timed out waiting for browser ack on "${event}"`));
      }, timeoutMs);
      pending.set(id, { resolve, timer });
      activeClient.writeSSE({ event, data }).catch(() => {});
    });
  }

  const sendCommand: SendCommandFn = (
    event: Extract<StudioEventName, 'play' | 'stop'>,
    payload: Omit<PlayCommand, 'id'> | Omit<StopCommand, 'id'>,
    timeoutMs?: number,
  ) => sendCommandImpl(event, payload, timeoutMs);

  /**
   * Watches the active project's `.git` directory so external `git commit` /
   * `git checkout` / `git restore` commands automatically refresh the studio UI.
   */
  function watchActiveProjectGit(projectDir: string | null) {
    const nextGitDir = projectDir ? path.join(projectDir, '.git') : null;
    if (nextGitDir === watchedGitDir) return;
    if (gitWatcher) {
      gitWatcher.close();
      gitWatcher = null;
    }
    if (gitWatchTimer) {
      clearTimeout(gitWatchTimer);
      gitWatchTimer = null;
    }
    watchedGitDir = nextGitDir;
    if (!nextGitDir) return;

    try {
      gitWatcher = watch(nextGitDir, (_event, filename) => {
        if (filename?.endsWith('.lock')) return;
        if (gitWatchTimer) clearTimeout(gitWatchTimer);
        gitWatchTimer = setTimeout(() => {
          broadcast('git-changed', { ts: Date.now() });
          broadcast('samples-changed', { ts: Date.now() });
        }, 150);
      });
    } catch {
      // .git directory may not exist yet; ignore.
    }
  }

  /**
   * Watches the parent directory of `filePath` so atomic IDE saves (write + rename)
   * automatically push updated `.strudel` code to the connected browser editor.
   */
  function watchActiveFile(filePath: string | null) {
    const project = resolveActiveProject(filePath);
    watchActiveProjectGit(project?.projectDir ?? null);

    if (filePath === watchedFile) return;
    if (fileWatcher) {
      fileWatcher.close();
      fileWatcher = null;
    }
    if (watchTimer) {
      clearTimeout(watchTimer);
      watchTimer = null;
    }
    watchedFile = filePath;
    if (!filePath) return;

    const dir = path.dirname(filePath);
    const base = path.basename(filePath);
    try {
      fileWatcher = watch(dir, (_event, filename) => {
        if (filename && filename !== base) return;
        if (watchTimer) clearTimeout(watchTimer);
        watchTimer = setTimeout(async () => {
          if (!watchedFile || !client) return;
          try {
            const code = await fs.readFile(watchedFile, 'utf8');
            if (code === lastSyncedCode) return;
            lastSyncedCode = code;
            await sendCommand('play', { code, file: watchedFile });
            broadcast('git-changed', { ts: Date.now(), file: watchedFile });
          } catch {
            // Ignore transient read errors during atomic editor saves.
          }
        }, 150);
      });
    } catch {
      // Directory may not exist; ignore.
    }
  }

  const renderRouter = createRenderRoutes({
    rootDir,
    baseUrl,
    nextId,
  });

  app.route('/render', renderRouter.routes);

  app.route(
    '/samples',
    createSampleRoutes({
      baseUrl,
      samplesDir,
      projectsDir,
      getActiveFile: () => state.activeFile,
      getRenderJobFile: renderRouter.getRenderJobFile,
      resolveActiveProject,
      broadcast,
    }),
  );

  app.route(
    '/git',
    createGitRoutes({
      rootDir,
      getActiveProject: () => resolveActiveProject(state.activeFile),
      isAllowedWorkspacePath,
      onWriteActiveFile: (file, code) => {
        if (file === watchedFile) lastSyncedCode = code;
      },
      readActiveFileCode: async () => {
        if (!state.activeFile) return null;
        try {
          const code = await fs.readFile(state.activeFile, 'utf8');
          if (state.activeFile === watchedFile) {
            lastSyncedCode = code;
          }
          return code;
        } catch {
          return null;
        }
      },
      watchProjectGit: (projectDir) => watchActiveProjectGit(projectDir),
      notifyGitChanged: () => {
        broadcast('git-changed', { ts: Date.now() });
        broadcast('samples-changed', { ts: Date.now() });
      },
    }),
  );

  app.route(
    '/',
    createProjectRoutes({
      rootDir,
      projectsDir,
      samplesDir,
      getActiveFile: () => state.activeFile,
      setActiveFile: (file) => {
        state.activeFile = file;
      },
      clearLastSyncedCode: () => {
        lastSyncedCode = null;
      },
      resolveActiveProject,
      watchActiveFile,
      broadcast,
    }),
  );

  app.route(
    '/',
    createPlaybackRoutes({
      projectsDir,
      state,
      resolveActiveProject,
      attachClient: (stream) => {
        if (disconnectTimer) {
          clearTimeout(disconnectTimer);
          disconnectTimer = null;
        }
        if (client && client !== stream) {
          const previous = client;
          void previous
            .writeSSE({ event: 'replaced', data: '{}' })
            .catch(() => {})
            .finally(() => {
              void previous.close();
            });
        }
        client = stream;
        state.connected = true;
      },
      detachClient: (stream) => {
        if (client === stream) {
          client = null;
          state.connected = false;
          if (onClientDisconnect) {
            disconnectTimer = setTimeout(() => {
              if (!client) onClientDisconnect();
            }, 1500);
          }
        }
      },
      resolveAck: (ack) => {
        const entry = pending.get(ack.id);
        if (entry) {
          clearTimeout(entry.timer);
          pending.delete(ack.id);
          entry.resolve(ack);
        }
      },
      sendCommand,
      onPlayFile: (file, code) => {
        state.activeFile = file;
        lastSyncedCode = code;
        watchActiveFile(file);
      },
    }),
  );

  app.route(
    '/',
    createFileRoutes({
      rootDir,
      isAllowedWorkspacePath,
      onOpenFile: (target, code) => {
        state.activeFile = target;
        lastSyncedCode = code;
        watchActiveFile(target);
      },
      onSaveFile: (code) => {
        lastSyncedCode = code;
      },
      broadcast,
    }),
  );

  // Serve standalone offline renderer (`dist/offline-renderer/`) and built React UI (`dist/frontend/`)
  const distRoot = path.relative(process.cwd(), path.join(rootDir, 'dist'));
  const frontendDistRoot = path.relative(
    process.cwd(),
    path.join(rootDir, 'dist', 'frontend'),
  );
  app.use('/offline-renderer/*', serveStatic({ root: distRoot || '.' }));
  app.use('/*', serveStatic({ root: frontendDistRoot || '.' }));

  let server: ReturnType<typeof serve> | null = null;
  return {
    app,
    start: () =>
      new Promise<{ host: string; port: number }>((resolve) => {
        server = serve({ fetch: app.fetch, hostname: host, port }, () =>
          resolve({ host, port }),
        );
      }),
    close: () =>
      new Promise<void>((resolve) => {
        watchActiveFile(null);
        if (!server) return resolve();
        if ('closeAllConnections' in server) {
          server.closeAllConnections();
        }
        server.close(() => resolve());
      }),
  };
}
