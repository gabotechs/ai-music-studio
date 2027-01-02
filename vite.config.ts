import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { devPerfPlugin } from './scripts/devPerfPlugin.ts';
import {
  DEFAULT_DEV_SERVER_PORT,
  DEFAULT_DEV_UI_PORT,
} from './src/@common/ports.ts';

const serverPort = Number(process.env.STRUDEL_PORT || DEFAULT_DEV_SERVER_PORT);
const serverTarget = `http://127.0.0.1:${serverPort}`;

export default defineConfig({
  root: path.resolve(import.meta.dirname, 'src/frontend'),
  plugins: [react(), tailwindcss(), devPerfPlugin()],
  resolve: {
    alias: {
      'monaco-editor/esm/vs/editor/editor.api': path.resolve(
        import.meta.dirname,
        'node_modules/monaco-editor/esm/vs/editor/editor.main.js',
      ),
    },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/frontend'),
    emptyOutDir: true,
  },
  server: {
    port: DEFAULT_DEV_UI_PORT,
    proxy: {
      '/events': serverTarget,
      '/ack': serverTarget,
      '/status': serverTarget,
      '/play': serverTarget,
      '/stop': serverTarget,
      '/render': serverTarget,
      '/offline-renderer': serverTarget,
      '/samples': serverTarget,
      '/file': serverTarget,
      '/save': serverTarget,
      '/project': serverTarget,
      '/projects': serverTarget,
      '/git': serverTarget,
    },
  },
});
