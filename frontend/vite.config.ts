import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

import packageJson from './package.json' with { type: 'json' };
import { closeWithBackend } from './src/dev/closeWithBackend';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  build: {
    rolldownOptions: {
      // Agentango Island, in the desktop app, loads only its own small page.
      input: { main: 'index.html', island: 'island.html' },
    },
  },
  server: {
    host: '127.0.0.1',
    // The backend only accepts this origin, so fail instead of moving to another port.
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8000', configure: closeWithBackend },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    // Tests that read the style sheet as text need it whole: other CSS still loads empty.
    css: { include: [/style\.css\?raw$/] },
  },
});

