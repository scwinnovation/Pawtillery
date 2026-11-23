import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGameServer, publicOrigin, type GameServerOptions } from './app';
import { providersFromEnv } from './auth/providers';
import { E2E_OPTIONS } from './e2e';

/**
 * Env → server options (everything but `staticDir`). Throws on a bad or unsafe configuration.
 * Its one side effect: it creates the data directory.
 *
 * - `PORT` (default 3000)
 * - `PAW_E2E=1`: the end-to-end test's server (fixed seed, the flat e2e map allowed). Never in production.
 * - `TRUST_PROXY=1`: behind a reverse proxy, the per-IP limits key on the first X-Forwarded-For
 *   address and X-Forwarded-Proto decides whether cookies are Secure.
 * - `DATA_DIR` (default `./data`): holds `pawtillery.db`.
 * - `PUBLIC_URL`: the public origin, e.g. `https://paw.example`.
 * - `SESSION_SECRET`: signs the OAuth state cookie (default: random per process; warns in production).
 * - `PAW_DEV_AUTH=1`: the local-only dev sign-in provider. Refused when `NODE_ENV=production`.
 * - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: Google sign-in, when both are set. Needs `PUBLIC_URL`.
 */
export function optionsFromEnv(env: NodeJS.ProcessEnv): Omit<GameServerOptions, 'staticDir'> {
  const devAuth = env.PAW_DEV_AUTH === '1';
  if (devAuth && env.NODE_ENV === 'production') {
    throw new Error('PAW_DEV_AUTH=1 is not allowed with NODE_ENV=production: the dev provider signs anyone in as anyone');
  }

  let publicUrl: string | undefined;
  if (env.PUBLIC_URL) {
    const origin = publicOrigin(env.PUBLIC_URL);
    if (!origin) throw new Error(`PUBLIC_URL must be an http(s) origin such as https://paw.example, got ${JSON.stringify(env.PUBLIC_URL)}`);
    publicUrl = origin;
  }

  if (!env.GOOGLE_CLIENT_ID !== !env.GOOGLE_CLIENT_SECRET) {
    console.warn('Google sign-in is off: set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET');
  }

  if (env.NODE_ENV === 'production' && !env.SESSION_SECRET) {
    console.warn('SESSION_SECRET is unset: using a random per-process secret, so sign-ins in progress fail across a restart');
  }

  const dataDir = env.DATA_DIR ?? './data';
  mkdirSync(dataDir, { recursive: true });

  return {
    port: Number(env.PORT ?? 3000),
    trustProxy: env.TRUST_PROXY === '1',
    dataFile: `${dataDir}/pawtillery.db`,
    publicUrl,
    sessionSecret: env.SESSION_SECRET || undefined,
    devAuth,
    providers: providersFromEnv(env),
    ...(env.PAW_E2E === '1' ? E2E_OPTIONS : {}),
  };
}

async function main(): Promise<void> {
  const clientDist = fileURLToPath(new URL('../../client/dist', import.meta.url));
  const opts = optionsFromEnv(process.env);
  const server = await createGameServer({ ...opts, staticDir: existsSync(clientDist) ? clientDist : undefined });
  if (process.env.PAW_E2E === '1') console.log('Pawtillery e2e mode: fixed seed, e2e-flat map allowed');
  if (opts.devAuth) console.log('Pawtillery dev sign-in enabled (PAW_DEV_AUTH=1): local use only');
  console.log(`Pawtillery server listening on http://localhost:${server.port}`);

  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => void server.close().then(() => process.exit(0)));
  }
}

/** True when this file is the entry point (`tsx src/index.ts`), not an import (tests). */
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) await main();
