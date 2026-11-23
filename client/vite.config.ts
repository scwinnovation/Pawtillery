import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  server: {
    port: 5173,
    proxy: {
      '/socket.io': { target: 'http://localhost:3000', ws: true },
      '/auth': 'http://localhost:3000',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      // art.html is the dev-only art kit gallery: `vite dev` serves it at /art.html, and only a
      // non-production build (`vite build --mode development`) bundles it.
      input: {
        main: resolve(__dirname, 'index.html'),
        ...(mode !== 'production' ? { art: resolve(__dirname, 'art.html') } : {}),
      },
    },
  },
}));
