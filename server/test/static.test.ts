import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { request } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestServer, type TestServer } from './helpers';

let tmp: string;
let site: string;
let server: TestServer;

function get(path: string): Promise<{ status: number; type: string | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    // http.request sends the path verbatim, unlike fetch, which normalizes dot segments.
    const req = request({ host: 'localhost', port: server.port, path, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, type: res.headers['content-type'], body }));
    });
    req.on('error', reject);
    req.end();
  });
}

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'paw-static-'));
  site = join(tmp, 'site');
  mkdirSync(join(site, 'assets'), { recursive: true });
  writeFileSync(join(site, 'index.html'), '<p>index</p>');
  writeFileSync(join(site, 'assets', 'a.js'), 'x');
  writeFileSync(join(site, 'assets', 'a.css'), 'x');
  writeFileSync(join(site, 'assets', 'a.svg'), '<svg/>');
  writeFileSync(join(site, 'assets', 'a.png'), 'x');
  writeFileSync(join(site, 'assets', 'a.json'), '{}');
  writeFileSync(join(site, 'assets', 'a.woff2'), 'x');
  writeFileSync(join(tmp, 'secret.txt'), 'TOP SECRET');
  server = await startTestServer(undefined, { staticDir: site });
});

afterEach(async () => {
  await server.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('static hosting', () => {
  test('serves files with correct content types', async () => {
    const types: Record<string, string> = {
      '/': 'text/html',
      '/assets/a.js': 'text/javascript',
      '/assets/a.css': 'text/css',
      '/assets/a.svg': 'image/svg+xml',
      '/assets/a.png': 'image/png',
      '/assets/a.json': 'application/json',
      '/assets/a.woff2': 'font/woff2',
    };
    for (const [path, type] of Object.entries(types)) {
      const r = await get(path);
      expect(r.status, path).toBe(200);
      expect(r.type, path).toContain(type);
    }
  });

  test('falls back to index.html for route-like paths, 404 for missing assets', async () => {
    const spa = await get('/some/route');
    expect(spa.status).toBe(200);
    expect(spa.body).toBe('<p>index</p>');
    expect((await get('/assets/missing.js')).status).toBe(404);
  });

  test('path traversal is refused', async () => {
    for (const path of ['/..%2fsecret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt']) {
      const r = await get(path);
      // Normalization pins the path inside the root (404) or the root check refuses it (403).
      expect([403, 404], path).toContain(r.status);
      expect(r.body).not.toContain('SECRET');
    }
    const raw = await get('/../secret.txt');
    expect(raw.status).not.toBe(200);
    expect(raw.body).not.toContain('SECRET');
    expect((await get('/%00')).status).toBe(400);
    expect((await get('/%E0%A4%A')).status).toBe(400);
  });

  test('a missing index.html yields an error response instead of crashing the server', async () => {
    rmSync(join(site, 'index.html'));
    expect((await get('/some/route')).status).toBe(404);
    expect((await get('/assets/a.js')).status).toBe(200);
  });
});
