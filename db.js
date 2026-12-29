import { createClient } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Add new versions to the end. Never edit one that has already been deployed.
// Statements must be safe to run twice, in case two servers start together.
const MIGRATIONS = [
  [
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL) STRICT`,
    "CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)",
    `CREATE TABLE IF NOT EXISTS likes (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      track_id INTEGER NOT NULL, PRIMARY KEY (user_id, track_id)) STRICT`,
    `CREATE TABLE IF NOT EXISTS playlists (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL) STRICT`,
    "CREATE INDEX IF NOT EXISTS playlists_user ON playlists(user_id)",
    `CREATE TABLE IF NOT EXISTS playlist_tracks (
      playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      track_id INTEGER NOT NULL, PRIMARY KEY (playlist_id, track_id)) STRICT`,
  ],
  [
    `CREATE TABLE IF NOT EXISTS consents (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      terms_version TEXT NOT NULL, accepted_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, terms_version)) STRICT`,
    `CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL) STRICT`,
  ],
];

export function openDatabase({ url, authToken }) {
  const local = url.startsWith("file:");
  if (local) mkdirSync(dirname(fileURLToPath(url)), { recursive: true });
  const client = createClient({
    url, authToken,
    // Give up on a stuck database rather than hang until the server is killed.
    ...(!local && { fetch: (request) => fetch(request, { signal: AbortSignal.timeout(8000) }) }),
  });

  async function migrate() {
    if (local) await client.execute("PRAGMA journal_mode = WAL");
    await client.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT");
    const { rows } = await client.execute("SELECT coalesce(max(version), 0) version FROM schema_migrations");
    for (let version = Number(rows[0].version); version < MIGRATIONS.length; version++) {
      await client.batch([
        ...MIGRATIONS[version],
        { sql: "INSERT OR IGNORE INTO schema_migrations VALUES (?, ?)", args: [version + 1, Date.now()] },
      ], "write");
    }
  }
  // Runs once, before the first query. A failure is retried on the next request.
  let ready;
  const start = () => (ready ??= migrate().catch((error) => { ready = undefined; throw error; }));

  return {
    async run(sql, args = []) { await start(); return client.execute({ sql, args }); },
    async get(sql, args) { return (await this.run(sql, args)).rows[0]; },
    // All statements succeed together or none do, in one round trip.
    async batch(statements, mode = "write") {
      await start();
      return client.batch(statements.map(([sql, args = []]) => ({ sql, args })), mode);
    },
    close: () => client.close(),
  };
}
