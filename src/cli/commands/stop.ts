import type { Command } from 'commander';
import { BASE_URL } from '../@common/config.ts';

export function registerStopCommand(program: Command): void {
  program
    .command('stop')
    .description('Silence playback (hush())')
    .action(async () => {
      const res = await fetch(`${BASE_URL}/stop`, { method: 'POST' });
      console.log(JSON.stringify(await res.json(), null, 2));
      if (!res.ok) process.exit(1);
    });
}
