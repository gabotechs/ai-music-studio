#!/usr/bin/env node
/**
 * CLI entry point for AI Music Studio. Command implementations live in ./commands/.
 */
import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { registerCheckCommand } from './commands/check.ts';
import { registerMidiCommand } from './commands/midi.ts';
import { registerNewCommand } from './commands/new.ts';
import { launchStudio, registerPlayCommand } from './commands/play.ts';
import { registerRenderCommand } from './commands/render.ts';
import { registerSampleCommand } from './commands/sample.ts';
import { registerStatusCommand } from './commands/status.ts';
import { registerStopCommand } from './commands/stop.ts';
import { registerWavCommand } from './commands/wav.ts';

const { version } = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
) as { version: string };

const program = new Command();

program
  .name('ai-music-studio')
  .description('CLI for AI Music Studio playback, projects, and local samples')
  .version(version)
  .action(async () => {
    await launchStudio();
  });

registerNewCommand(program);
registerPlayCommand(program);
registerStopCommand(program);
registerStatusCommand(program);
registerCheckCommand(program);
registerRenderCommand(program);
registerSampleCommand(program);
registerWavCommand(program);
registerMidiCommand(program);

program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
