import type { AckResult } from '@game/shared';
import type { GameSocket } from '../src/net';

type Fn = (...args: unknown[]) => void;

/** Just enough of a Socket.IO client socket for app and net tests. */
export class FakeSocket {
  private handlers = new Map<string, Set<Fn>>();
  /** Client emits, with their ack callbacks. */
  sent: Array<{ event: string; payload: unknown; ack: (err: Error | null, res?: AckResult) => void }> = [];

  on(event: string, fn: Fn): this {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn);
    return this;
  }

  off(event: string, fn: Fn): this {
    this.handlers.get(event)?.delete(fn);
    return this;
  }

  /** Number of `connect()` calls (manual reconnects). */
  connectCalls = 0;

  connect(): this {
    this.connectCalls++;
    return this;
  }

  /** Number of `disconnect()` calls (client-side drops). */
  disconnectCalls = 0;

  disconnect(): this {
    this.disconnectCalls++;
    return this;
  }

  timeout(): this {
    return this;
  }

  emit(event: string, payload: unknown, ack: (err: Error | null, res?: AckResult) => void): this {
    this.sent.push({ event, payload, ack });
    return this;
  }

  /** Simulates a server push (or a reserved event like `connect`). */
  fire(event: string, ...args: unknown[]): void {
    for (const fn of [...(this.handlers.get(event) ?? [])]) fn(...args);
  }

  listenerCount(event: string): number {
    return this.handlers.get(event)?.size ?? 0;
  }

  asSocket(): GameSocket {
    return this as unknown as GameSocket;
  }
}
