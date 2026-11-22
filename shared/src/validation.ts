const NICKNAME_RE = /^[A-Za-z0-9_-]{3,16}$/;

export function validateNickname(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  return NICKNAME_RE.test(t) ? t : null;
}

export const CHAT_MAX_LENGTH = 200;

const BAD_WORDS = ['fuck', 'shit', 'bitch', 'asshole', 'ass', 'damn', 'crap', 'bastard', 'dick', 'piss'];
const BAD_WORD_RE = new RegExp(`\\b(?:${BAD_WORDS.join('|')})\\b`, 'gi');

export function filterChat(text: string): string {
  return text.trim().slice(0, CHAT_MAX_LENGTH).replace(BAD_WORD_RE, '***');
}

/** Token bucket per key. Time comes only from the `now` argument (ms). */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; last: number }>();

  constructor(private capacity: number, private refillPerSec: number) {}

  delete(key: string): void {
    this.buckets.delete(key);
  }

  /** Number of keys with a bucket. */
  get size(): number {
    return this.buckets.size;
  }

  /** Forgets every bucket that has refilled to full by `now`: it behaves exactly like a new key. */
  prune(now: number): void {
    for (const [key, b] of this.buckets) {
      if (b.tokens + (Math.max(0, now - b.last) / 1000) * this.refillPerSec >= this.capacity) this.buckets.delete(key);
    }
  }

  take(key: string, now: number): boolean {
    const b = this.buckets.get(key) ?? { tokens: this.capacity, last: now };
    const elapsed = Math.max(0, now - b.last) / 1000;
    b.tokens = Math.min(this.capacity, b.tokens + elapsed * this.refillPerSec);
    b.last = now;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    this.buckets.set(key, b);
    return ok;
  }
}
