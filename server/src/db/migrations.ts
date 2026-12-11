import type { Database } from 'better-sqlite3';

/**
 * Append-only: an entry's index + 1 is its version. Never edit or reorder applied entries.
 * Migration 1 is the fresh baseline of the vegetable build (`game.db`): no older schema is carried over.
 */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    nickname_key TEXT NOT NULL UNIQUE,
    character TEXT NOT NULL,
    rating INTEGER NOT NULL DEFAULT 1000,
    ranked_played INTEGER NOT NULL DEFAULT 0,
    gold INTEGER NOT NULL DEFAULT 0,
    gold_day TEXT,
    gold_today INTEGER NOT NULL DEFAULT 0,
    renamed_at INTEGER,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    stats TEXT NOT NULL
  );
  CREATE TABLE identities (
    provider TEXT NOT NULL,
    provider_user_id TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    PRIMARY KEY (provider, provider_user_id)
  );
  CREATE INDEX identities_account ON identities(account_id);
  CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY,
    account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
    pending_provider TEXT,
    pending_user_id TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_account ON sessions(account_id);
  CREATE TABLE match_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    map_id TEXT NOT NULL,
    ranked INTEGER NOT NULL,
    team TEXT NOT NULL,
    result TEXT NOT NULL,
    rating_delta INTEGER,
    gold INTEGER NOT NULL,
    damage INTEGER NOT NULL,
    kills INTEGER NOT NULL,
    vehicle TEXT NOT NULL
  );
  CREATE INDEX match_history_account_at ON match_history(account_id, at DESC);
  CREATE TABLE ranked_pairs (
    a TEXT NOT NULL,
    b TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (a, b)
  );
  -- The ladder: leaderboard() walks it in order and stops at its limit; positionOf() counts a range of it.
  CREATE INDEX accounts_ladder ON accounts(rating DESC, ranked_played DESC, created_at, id);
  `,
];

/**
 * Applies any migrations not yet recorded, each in its own transaction. Foreign keys are off while
 * migrating (so DROP/RENAME table rebuilds don't cascade-delete children) and checked per migration.
 */
export function runMigrations(db: Database): void {
  db.exec('CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY, applied_at INTEGER)');
  const row = db.prepare('SELECT MAX(version) AS v FROM migrations').get() as { v: number | null };
  const done = row.v ?? 0;
  if (done > MIGRATIONS.length) {
    throw new Error(`database schema version ${done} is newer than this server (${MIGRATIONS.length})`);
  }
  if (done === MIGRATIONS.length) return;
  const record = db.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, ?)');
  db.pragma('foreign_keys = OFF');
  try {
    for (let i = done; i < MIGRATIONS.length; i++) {
      db.transaction(() => {
        db.exec(MIGRATIONS[i]!);
        const bad = db.pragma('foreign_key_check') as unknown[];
        if (bad.length > 0) throw new Error(`migration ${i + 1} left foreign key violations`);
        record.run(i + 1, Date.now());
      })();
    }
  } finally {
    db.pragma('foreign_keys = ON');
  }
}
