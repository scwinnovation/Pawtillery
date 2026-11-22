import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Each workspace folder is a vitest project named after the folder.
// Only folders that exist are included (server/client arrive in later tasks).
const projects = ['shared', 'server', 'client'].filter((d) => existsSync(new URL(`./${d}`, import.meta.url)));

export default defineConfig({
  test: {
    projects: projects.map((name) => ({
      test: { name, root: `./${name}`, include: ['test/**/*.test.ts'], globals: true },
    })),
  },
});
