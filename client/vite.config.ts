import { resolve } from 'node:path';
import { env } from 'node:process';
import { defineConfig } from 'vite';
import { htmlHead } from './html-head';

/** The game server the dev proxy forwards to (`GAME_SERVER_URL`, to run beside another dev server). */
const gameServer = env.GAME_SERVER_URL ?? 'http://localhost:3000';

export default defineConfig(({ mode }) => ({
  // Each page's <title> and tab icon, filled in before any script runs.
  plugins: [htmlHead()],
  server: {
    port: 5173,
    proxy: {
      '/socket.io': { target: gameServer, ws: true },
      // Keep the Host header (no changeOrigin): the server's same-origin check compares the sign-in
      // form's Origin with the origin the request was sent to, which is this dev server's.
      '^/auth(/|$)': { target: gameServer, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      // art.html (the art kit gallery) and fx-lab.html (the FX lab) are dev-only: `vite dev` serves
      // them, and only a non-production build (`vite build --mode development`) bundles them.
      input: {
        main: resolve(__dirname, 'index.html'),
        ...(mode !== 'production'
          ? { art: resolve(__dirname, 'art.html'), 'fx-lab': resolve(__dirname, 'fx-lab.html') }
          : {}),
      },
    },
  },
}));
