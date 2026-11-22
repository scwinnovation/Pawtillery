import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/socket.io': { target: 'http://localhost:3000', ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      // art.html is the dev-only art kit gallery.
      input: { main: resolve(__dirname, 'index.html'), art: resolve(__dirname, 'art.html') },
    },
  },
});
