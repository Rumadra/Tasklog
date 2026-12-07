import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sqliteAsD1 } from '../../scripts/lib/sqlite-d1.ts';

const MIGRATIONS_DIR = path.join(import.meta.dirname, '../../db/migrations');

/** An in-memory database with every migration applied, exposed through the D1 API the server code uses. */
export function createMemoryDb(): { DB: D1Database; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const file of fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    sqlite.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }
  return { DB: sqliteAsD1(sqlite), sqlite };
}

/** Collects `ctx.waitUntil` promises so a test can wait for background work to finish. */
export function createBackgroundContext(): { waitUntil(promise: Promise<unknown>): void; flush(): Promise<void> } {
  const pending: Promise<unknown>[] = [];
  return {
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
    },
    async flush() {
      await Promise.allSettled(pending.splice(0));
    },
  };
}
