/**
 * Scoped Hono sub-router for headless offline WAV rendering (`/render`,
 * `/render/:id/job`, `/render/:id`).
 */
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getChromePath } from 'chrome-launcher';
import { Hono } from 'hono';
import {
  DEFAULT_RENDER_DURATION_SEC,
  type ErrorResponse,
  MAX_PREROLL_BARS,
  MAX_RENDER_DURATION_SEC,
  MIN_RENDER_DURATION_SEC,
  type RenderJob,
  type RenderMeta,
  type RenderRequest,
} from '../../@common/protocol.ts';
import {
  parseRenderMetaHeader,
  parseStemList,
} from '../../@common/renderOptions.ts';

export interface RenderRoutesDeps {
  rootDir: string;
  baseUrl: string;
  nextId: () => string;
}

interface PendingRender {
  job: RenderJob;
  resolve: (result: { wav: ArrayBuffer; meta?: RenderMeta }) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

/** Creates the `/render` Hono sub-app and exposes pending render job lookup for `/samples/strudel.json`. */
export function createRenderRoutes(deps: RenderRoutesDeps): {
  routes: Hono;
  getRenderJobFile: (renderId: string) => string | null;
} {
  const renderApp = new Hono();
  const pendingRenders = new Map<string, PendingRender>();

  renderApp.post('/', async (c) => {
    const body = await c.req.json<RenderRequest>();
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

    const rawDuration =
      typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)
        ? body.durationSec
        : DEFAULT_RENDER_DURATION_SEC;
    const durationSec = Math.min(
      MAX_RENDER_DURATION_SEC,
      Math.max(MIN_RENDER_DURATION_SEC, rawDuration),
    );

    let bars = body.bars;
    if (bars !== undefined) {
      if (
        !bars ||
        !Number.isInteger(bars.startBar) ||
        !Number.isInteger(bars.endBar) ||
        bars.startBar < 1 ||
        bars.endBar < bars.startBar
      ) {
        return c.json<ErrorResponse>(
          { ok: false, error: 'Invalid "bars" range' },
          400,
        );
      }
      bars = { startBar: bars.startBar, endBar: bars.endBar };
    }

    let prerollBars: number | undefined;
    if (body.prerollBars !== undefined) {
      if (
        typeof body.prerollBars !== 'number' ||
        !Number.isInteger(body.prerollBars) ||
        body.prerollBars < 0 ||
        body.prerollBars > MAX_PREROLL_BARS
      ) {
        return c.json<ErrorResponse>(
          {
            ok: false,
            error: `Invalid "prerollBars" (expected integer 0-${MAX_PREROLL_BARS})`,
          },
          400,
        );
      }
      prerollBars = body.prerollBars;
    }

    const solo = parseStemList(body.solo);
    const mute = parseStemList(body.mute);

    const id = deps.nextId();
    const job: RenderJob = {
      id,
      code,
      file: resolvedFile,
      ...(!bars ? { durationSec } : {}),
      ...(bars ? { bars } : {}),
      ...(prerollBars !== undefined ? { prerollBars } : {}),
      ...(solo.length > 0 ? { solo } : {}),
      ...(mute.length > 0 ? { mute } : {}),
    };
    const profileDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-render-'),
    );
    let chromeProc: ChildProcess | undefined;

    try {
      const offlineRendererHtml = path.join(
        deps.rootDir,
        'dist',
        'offline-renderer',
        'index.html',
      );
      try {
        await fs.access(offlineRendererHtml);
      } catch {
        return c.json<ErrorResponse>(
          {
            ok: false,
            error:
              'Offline renderer bundle not found (dist/offline-renderer/index.html). Run `npm run build` first.',
          },
          500,
        );
      }

      const chromePath = getChromePath();
      const renderUrl = `${deps.baseUrl}/offline-renderer/?renderId=${encodeURIComponent(id)}`;

      const estSeconds = bars
        ? Math.min(
            MAX_RENDER_DURATION_SEC,
            (bars.endBar - bars.startBar + 2) * 3,
          )
        : durationSec;
      const result = await new Promise<{ wav: ArrayBuffer; meta?: RenderMeta }>(
        (resolve, reject) => {
          const timeoutMs = Math.max(
            30000,
            Math.ceil(estSeconds * 1000) + 20000,
          );
          const timer = setTimeout(() => {
            pendingRenders.delete(id);
            reject(
              new Error(
                `Timed out waiting for headless render (${Math.round(timeoutMs / 1000)}s)`,
              ),
            );
          }, timeoutMs);
          pendingRenders.set(id, { job, resolve, reject, timer });

          chromeProc = spawn(
            chromePath,
            [
              '--headless=new',
              `--user-data-dir=${profileDir}`,
              '--autoplay-policy=no-user-gesture-required',
              '--no-first-run',
              '--no-default-browser-check',
              '--disable-gpu',
              renderUrl,
            ],
            { stdio: 'ignore' },
          );
          chromeProc.on('error', (err) => {
            clearTimeout(timer);
            pendingRenders.delete(id);
            reject(err);
          });
        },
      );

      const headers: Record<string, string> = {
        'Content-Type': 'audio/wav',
        'Cache-Control': 'no-store',
      };
      if (result.meta) {
        headers['X-Render-Meta'] = JSON.stringify(result.meta);
      }
      return new Response(result.wav, {
        status: 200,
        headers,
      });
    } catch (err) {
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500,
      );
    } finally {
      if (chromeProc) chromeProc.kill('SIGTERM');
      await fs.rm(profileDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  renderApp.get('/:id/job', (c) => {
    const id = c.req.param('id');
    const entry = pendingRenders.get(id);
    if (!entry) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Unknown or expired render id' },
        404,
      );
    }
    return c.json(entry.job);
  });

  renderApp.post('/:id', async (c) => {
    const id = c.req.param('id');
    const entry = pendingRenders.get(id);
    if (!entry) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Unknown or expired render id' },
        404,
      );
    }
    clearTimeout(entry.timer);
    pendingRenders.delete(id);

    const contentType = c.req.header('content-type') || '';
    if (
      contentType.includes('audio/wav') ||
      contentType.includes('application/octet-stream')
    ) {
      const wav = await c.req.arrayBuffer();
      const meta = parseRenderMetaHeader(c.req.header('x-render-meta'));
      entry.resolve({ wav, meta });
      return c.json({ ok: true });
    }

    const body = (await c.req.json().catch(() => ({}))) as { error?: string };
    entry.reject(new Error(body.error || 'Browser render failed'));
    return c.json({ ok: true });
  });

  return {
    routes: renderApp,
    getRenderJobFile: (renderId) =>
      pendingRenders.get(renderId)?.job.file ?? null,
  };
}
