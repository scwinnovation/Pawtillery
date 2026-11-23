import type { Database } from 'better-sqlite3';

export const MIGRATIONS: string[] = [
  `
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    nickname_key TEXT NOT NULL UNIQUE,
    coat TEXT NOT NULL,
    scarf TEXT NOT NULL,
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
  `,
];

/** Applies any migrations not yet recorded, each in its own transaction. */
export function runMigrations(db: Database): void {
  db.exec('CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY, applied_at INTEGER)');
  const row = db.prepare('SELECT MAX(version) AS v FROM migrations').get() as { v: number | null };
  const done = row.v ?? 0;
  const record = db.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, ?)');
  for (let i = done; i < MIGRATIONS.length; i++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[i]!);
      record.run(i + 1, Date.now());
    })();
  }
}
