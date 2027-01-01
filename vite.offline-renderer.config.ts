import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: path.resolve(import.meta.dirname, 'src/offline-renderer'),
  base: '/offline-renderer/',
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/offline-renderer'),
    emptyOutDir: true,
  },
});
