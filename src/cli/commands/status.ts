import type { Command } from 'commander';
import { BASE_URL } from '../@common/config.ts';

export function registerStatusCommand(program: Command): void {
  program
    .command('status')
    .description('Query connection, playback, and Web Audio state')
    .action(async () => {
      const res = await fetch(`${BASE_URL}/status`);
      console.log(JSON.stringify(await res.json(), null, 2));
    });
}
