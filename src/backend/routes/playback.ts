/**
 * Scoped Hono sub-router for browser engine SSE streaming, acknowledgements,
 * status inspection, and play/stop transport commands.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono } from 'hono';
import { type SSEStreamingApi, streamSSE } from 'hono/streaming';
import type {
  EngineAck,
  ErrorResponse,
  PlayRequest,
  StudioStatus,
} from '../../@common/protocol.ts';
import type {
  ActiveProject,
  SendCommandFn,
  StudioRuntimeState,
} from '../@common/types.ts';

export interface PlaybackRoutesDeps {
  projectsDir: string;
  state: StudioRuntimeState;
  resolveActiveProject: (activeFile: string | null) => ActiveProject | null;
  attachClient: (stream: SSEStreamingApi) => void;
  detachClient: (stream: SSEStreamingApi) => void;
  resolveAck: (ack: EngineAck) => void;
  sendCommand: SendCommandFn;
  onPlayFile: (file: string | null, code: string) => void;
}

/** Creates the playback & engine transport Hono sub-app (`/events`, `/ack`, `/status`, `/play`, `/stop`). */
export function createPlaybackRoutes(deps: PlaybackRoutesDeps): Hono {
  const playbackApp = new Hono();

  playbackApp.get('/events', (c) =>
    streamSSE(c, async (stream) => {
      deps.attachClient(stream);
      await stream.writeSSE({ event: 'connected', data: '{}' });
      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          deps.detachClient(stream);
          resolve();
        });
      });
    }),
  );

  playbackApp.post('/ack', async (c) => {
    const ack = await c.req.json<EngineAck>();
    if (ack.audioState) deps.state.audioState = ack.audioState;
    if (typeof ack.playing === 'boolean') deps.state.playing = ack.playing;
    if (ack.activeFile !== undefined) deps.state.activeFile = ack.activeFile;
    if (ack.localSamples) deps.state.localSamples = ack.localSamples;
    deps.state.error = ack.ok ? null : ack.error || 'Unknown error';

    deps.resolveAck(ack);
    return c.json({ ok: true });
  });

  playbackApp.get('/status', (c) => {
    const activeProject =
      deps.resolveActiveProject(deps.state.activeFile)?.projectName ?? null;
    const status: StudioStatus = {
      ...deps.state,
      activeProject,
      projectsDir: deps.projectsDir,
    };
    return c.json(status);
  });

  playbackApp.post('/play', async (c) => {
    const body = await c.req.json<PlayRequest>();
    let code = body.code;
    const resolvedFile = body.file ? path.resolve(body.file) : null;
    if (!code && resolvedFile) {
      code = await fs.readFile(resolvedFile, 'utf8');
    }
    if (!code) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Missing "code" or "file"' },
        400,
      );
    }
    // Update activeFile before pushing SSE so `/samples/strudel.json` resolves project-local samples.
    deps.onPlayFile(resolvedFile, code);
    try {
      const ack = await deps.sendCommand('play', { code, file: resolvedFile });
      return c.json(ack, ack.ok ? 200 : 422);
    } catch (err) {
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500,
      );
    }
  });

  playbackApp.post('/stop', async (c) => {
    try {
      const ack = await deps.sendCommand('stop', {}, 5000);
      return c.json(ack, ack.ok ? 200 : 500);
    } catch (err) {
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500,
      );
    }
  });

  return playbackApp;
}
