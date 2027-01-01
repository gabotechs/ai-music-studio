import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Command } from 'commander';
import {
  type BarRange,
  MAX_PREROLL_BARS,
  type RenderMeta,
  type RenderRequest,
} from '../../@common/protocol.ts';
import {
  parseRenderMetaHeader,
  parseStemList,
} from '../../@common/renderOptions.ts';
import { createStudioServer } from '../../backend/server.ts';
import { parseBarRange } from '../@common/barRange.ts';
import { BASE_URL, HOST, resolveTrackPath } from '../@common/config.ts';

const collectOption = (value: string, previous: string[]): string[] => [
  ...previous,
  value,
];

async function postRender(
  url: string,
  body: RenderRequest,
): Promise<{ wav: Buffer; meta?: RenderMeta }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(await res.text());
  }
  const wav = Buffer.from(await res.arrayBuffer());
  const meta = parseRenderMetaHeader(res.headers.get('x-render-meta'));
  return { wav, meta };
}

export function registerRenderCommand(program: Command): void {
  program
    .command('render [path]')
    .description(
      'Render a .strudel track or inline snippet offline to a .wav file via headless Chrome',
    )
    .option(
      '-c, --code <strudel>',
      'Inline Strudel code to render (e.g. an isolated melody)',
    )
    .option(
      '-d, --duration <seconds>',
      'Duration in seconds to render (0.5 - 120)',
      '8',
    )
    .option(
      '-b, --bars <range>',
      '1-indexed bar or inclusive range to render (e.g. "10" or "9-12")',
    )
    .option(
      '--preroll <bars>',
      `Warm-up bars rendered before --bars start and trimmed out (0 - ${MAX_PREROLL_BARS}; defaults to 1 when startBar > 1)`,
    )
    .option(
      '--solo <lanes>',
      'Comma-separated lane names or orbit:<n> selectors to solo (repeatable)',
      collectOption,
      [],
    )
    .option(
      '--mute <lanes>',
      'Comma-separated lane names or orbit:<n> selectors to mute (repeatable)',
      collectOption,
      [],
    )
    .option(
      '-o, --out <file>',
      'Output .wav file path (defaults to a temp file)',
    )
    .action(
      async (
        targetPath: string | undefined,
        opts: {
          code?: string;
          duration: string;
          bars?: string;
          preroll?: string;
          solo: string[];
          mute: string[];
          out?: string;
        },
        command: Command,
      ) => {
        if (!targetPath && !opts.code) {
          throw new Error(
            'Error: Provide a track <path> or --code "<strudel>".',
          );
        }

        if (opts.bars && command.getOptionValueSource('duration') === 'cli') {
          throw new Error('Error: Cannot combine --bars with --duration.');
        }

        const bars: BarRange | undefined = opts.bars
          ? parseBarRange(opts.bars)
          : undefined;

        let prerollBars: number | undefined;
        if (opts.preroll !== undefined) {
          const parsed = Number(opts.preroll);
          if (
            !Number.isInteger(parsed) ||
            parsed < 0 ||
            parsed > MAX_PREROLL_BARS
          ) {
            throw new Error(
              `Error: Invalid --preroll "${opts.preroll}" (expected integer 0-${MAX_PREROLL_BARS}).`,
            );
          }
          prerollBars = parsed;
        }

        const durationSec = Number(opts.duration);
        if (!bars && (!Number.isFinite(durationSec) || durationSec <= 0)) {
          throw new Error(`Error: Invalid --duration "${opts.duration}".`);
        }

        const solo = parseStemList(opts.solo);
        const mute = parseStemList(opts.mute);

        const file = targetPath
          ? await resolveTrackPath(targetPath)
          : undefined;
        const reqBody: RenderRequest = {
          ...(opts.code ? { code: opts.code } : {}),
          ...(file ? { file } : {}),
          ...(!bars ? { durationSec } : {}),
          ...(bars ? { bars } : {}),
          ...(prerollBars !== undefined ? { prerollBars } : {}),
          ...(solo.length > 0 ? { solo } : {}),
          ...(mute.length > 0 ? { mute } : {}),
        };

        let ephemeralServer: ReturnType<typeof createStudioServer> | null =
          null;
        let targetUrl = `${BASE_URL}/render`;

        try {
          let result: { wav: Buffer; meta?: RenderMeta };
          try {
            result = await postRender(targetUrl, reqBody);
          } catch (err) {
            // Only fall back to an ephemeral server on connection errors.
            if (!(err instanceof TypeError)) throw err;
            const tempPort = 4323 + Math.floor(Math.random() * 1000);
            ephemeralServer = createStudioServer({
              host: HOST,
              port: tempPort,
            });
            await ephemeralServer.start();
            targetUrl = `http://${HOST}:${tempPort}/render`;
            result = await postRender(targetUrl, reqBody);
          }

          const outPath = opts.out
            ? path.resolve(opts.out)
            : path.join(
                os.tmpdir(),
                `ai-music-studio-render-${Date.now()}.wav`,
              );

          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, result.wav);

          console.log(
            JSON.stringify(
              {
                ok: true,
                file: outPath,
                bytes: result.wav.byteLength,
                durationSec,
                ...result.meta,
              },
              null,
              2,
            ),
          );
        } finally {
          await ephemeralServer?.close();
        }
      },
    );
}
