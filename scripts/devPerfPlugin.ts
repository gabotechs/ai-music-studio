/**
 * Dev-only Vite plugin (`serve` mode only, skipped in builds and Vitest) that:
 * 1. Injects `/__dev/perf-client.js` at the start of `<head>` so browser rAF,
 *    LoAF, `AudioContext.renderCapacity`, and master peak/clip telemetry are
 *    captured automatically without touching any code inside `src/`.
 * 2. Exposes `GET /__dev/perf`, `POST /__dev/perf`, and `POST /__dev/perf/reset`
 *    directly on the Vite dev server for agents and local debugging.
 */
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Plugin } from 'vite';

const CLIENT_SCRIPT_PATH = path.resolve(
  import.meta.dirname,
  'devPerfClient.js',
);
const MAX_BODY_BYTES = 256 * 1024;

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>,
): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function resolveCdpPort(): number | null {
  const raw = Number(process.env.STUDIO_CDP_PORT || 0);
  return Number.isInteger(raw) && raw > 0 ? raw : null;
}

export function devPerfPlugin(): Plugin {
  let latestSnapshot: Record<string, unknown> | null = null;
  let receivedAt: number | null = null;
  let resetToken = 0;

  return {
    name: 'ai-music-studio-dev-perf',
    apply(_config, env) {
      return env.command === 'serve' && !process.env.VITEST;
    },
    transformIndexHtml() {
      return [
        {
          tag: 'script',
          attrs: { src: '/__dev/perf-client.js' },
          injectTo: 'head-prepend',
        },
      ];
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0];

        if (req.method === 'GET' && pathname === '/__dev/perf-client.js') {
          const source = fs.readFileSync(CLIENT_SCRIPT_PATH, 'utf8');
          res.statusCode = 200;
          res.setHeader(
            'Content-Type',
            'application/javascript; charset=utf-8',
          );
          res.setHeader('Cache-Control', 'no-store');
          res.end(source);
          return;
        }

        if (req.method === 'GET' && pathname === '/__dev/perf') {
          sendJson(res, 200, {
            ok: true,
            cdpPort: resolveCdpPort(),
            snapshot: latestSnapshot,
            staleMs:
              receivedAt !== null ? Math.max(0, Date.now() - receivedAt) : null,
          });
          return;
        }

        if (req.method === 'POST' && pathname === '/__dev/perf') {
          readJsonBody(req)
            .then((body) => {
              if (
                !body ||
                typeof body !== 'object' ||
                typeof (body as Record<string, unknown>).capturedAt !== 'number'
              ) {
                sendJson(res, 400, {
                  ok: false,
                  error: 'Invalid performance snapshot payload',
                });
                return;
              }
              latestSnapshot = body as Record<string, unknown>;
              receivedAt = Date.now();
              sendJson(res, 200, { ok: true, resetToken });
            })
            .catch(() => {
              sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
            });
          return;
        }

        if (req.method === 'POST' && pathname === '/__dev/perf/reset') {
          resetToken++;
          latestSnapshot = null;
          receivedAt = null;
          sendJson(res, 200, { ok: true, resetToken });
          return;
        }

        next();
      });
    },
  };
}
