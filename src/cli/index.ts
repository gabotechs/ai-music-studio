#!/usr/bin/env node
/**
 * CLI entry point for AI Music Studio. Command implementations live in ./commands/.
 */
import { Command } from 'commander';
import { registerCheckCommand } from './commands/check.ts';
import { registerMidiCommand } from './commands/midi.ts';
import { registerNewCommand } from './commands/new.ts';
import { registerPlayCommand } from './commands/play.ts';
import { registerRenderCommand } from './commands/render.ts';
import { registerSampleCommand } from './commands/sample.ts';
import { registerStatusCommand } from './commands/status.ts';
import { registerStopCommand } from './commands/stop.ts';
import { registerWavCommand } from './commands/wav.ts';

const program = new Command();

program
  .name('ai-music-studio')
  .description('CLI for AI Music Studio playback, projects, and local samples')
  .version('0.1.0');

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
