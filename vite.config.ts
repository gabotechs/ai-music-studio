import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/events': 'http://127.0.0.1:4322',
      '/ack': 'http://127.0.0.1:4322',
      '/status': 'http://127.0.0.1:4322',
      '/play': 'http://127.0.0.1:4322',
      '/stop': 'http://127.0.0.1:4322',
      '/samples': 'http://127.0.0.1:4322',
    },
  },
});
