import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      include: ['src/client/**/*.test.{ts,tsx}'],
      setupFiles: ['./src/client/test/setup.ts'],
      server: {
        deps: {
          inline: [/@strudel\//, /@kabelsalat\//],
        },
      },
    },
  }),
);
