import path from 'node:path';
import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(
  viteConfig,
  defineConfig({
    root: import.meta.dirname,
    resolve: {
      alias: {
        '@strudel/web': path.resolve(
          import.meta.dirname,
          'node_modules/@strudel/web/dist/index.mjs',
        ),
      },
    },
    test: {
      environment: 'jsdom',
      include: [
        'src/frontend/**/*.test.{ts,tsx}',
        'src/offline-renderer/**/*.test.ts',
      ],
      setupFiles: ['./src/frontend/test/setup.ts'],
      server: {
        deps: {
          inline: [/@strudel\//, /@kabelsalat\//],
        },
      },
    },
  }),
);
