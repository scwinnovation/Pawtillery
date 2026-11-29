import { createHmac, timingSafeEqual } from 'node:crypto';

export interface CookieOptions {
  maxAgeSec: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Lax';
  path: '/';
}

/** Parses a `Cookie` request header. The first value of a repeated name wins; malformed pairs are skipped. */
export function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name || name in out) continue;
    try {
      out[name] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      // a bad %-escape: skip the pair
    }
  }
  return out;
}

/** A `Set-Cookie` value. `maxAgeSec: 0` clears the cookie. */
export function serializeCookie(name: string, value: string, opts: CookieOptions): string {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error(`bad cookie name: ${name}`);
  let out = `${name}=${encodeURIComponent(value)}; Max-Age=${Math.max(0, Math.floor(opts.maxAgeSec))}; Path=${opts.path}`;
  if (opts.httpOnly) out += '; HttpOnly';
  if (opts.secure) out += '; Secure';
  return `${out}; SameSite=${opts.sameSite}`;
}

const mac = (value: string, secret: string) => createHmac('sha256', secret).update(value).digest('base64url');

/** `value.mac`, where mac is HMAC-SHA256(value) in base64url. */
export function sign(value: string, secret: string): string {
  return `${value}.${mac(value, secret)}`;
}

/** The signed value, or null when the signature is missing or wrong. */
export function unsign(signed: string, secret: string): string | null {
  const dot = signed.lastIndexOf('.');
  if (dot < 0) return null;
  const value = signed.slice(0, dot);
  const given = Buffer.from(signed.slice(dot + 1));
  const expected = Buffer.from(mac(value, secret));
  return given.length === expected.length && timingSafeEqual(given, expected) ? value : null;
}
