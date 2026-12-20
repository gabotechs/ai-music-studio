import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const serverPort = Number(process.env.STRUDEL_PORT || 4322);
const serverTarget = `http://127.0.0.1:${serverPort}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/events': serverTarget,
      '/ack': serverTarget,
      '/status': serverTarget,
      '/play': serverTarget,
      '/stop': serverTarget,
      '/samples': serverTarget,
      '/file': serverTarget,
      '/save': serverTarget,
      '/project': serverTarget,
      '/projects': serverTarget,
    },
  },
});
