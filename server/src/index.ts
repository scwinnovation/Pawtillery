import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGameServer } from './app';

const clientDist = fileURLToPath(new URL('../../client/dist', import.meta.url));
const port = Number(process.env.PORT ?? 3000);

const server = await createGameServer({ port, staticDir: existsSync(clientDist) ? clientDist : undefined });
console.log(`Pawtillery server listening on http://localhost:${server.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => void server.close().then(() => process.exit(0)));
}
