import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGameServer } from './app';
import { E2E_OPTIONS } from './e2e';

const clientDist = fileURLToPath(new URL('../../client/dist', import.meta.url));
const port = Number(process.env.PORT ?? 3000);

// PAW_E2E=1: the end-to-end test's server (fixed seed, the flat e2e map allowed). Never in production.
const e2e = process.env.PAW_E2E === '1';

// TRUST_PROXY=1: behind a reverse proxy, the per-IP limits key on the first X-Forwarded-For address.
const trustProxy = process.env.TRUST_PROXY === '1';

const server = await createGameServer({
  port,
  staticDir: existsSync(clientDist) ? clientDist : undefined,
  trustProxy,
  ...(e2e ? E2E_OPTIONS : {}),
});
if (e2e) console.log('Pawtillery e2e mode: fixed seed, e2e-flat map allowed');
console.log(`Pawtillery server listening on http://localhost:${server.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => void server.close().then(() => process.exit(0)));
}
