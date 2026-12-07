import { describe, it } from 'bun:test';
import assert from 'node:assert/strict';
import { seedDemoDataIfEmpty } from '../../db/seed.ts';
import { verifyPassword } from '../../server/auth.ts';
import { createMemoryDb } from '../helpers/memory-db.ts';

describe('demo seed', () => {
  it('fills an empty database once and leaves existing data alone', async () => {
    const { DB, sqlite } = createMemoryDb();
    const count = (table: string) => (sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;

    assert.equal(await seedDemoDataIfEmpty({ DB }), true);
    assert.equal(count('users'), 4);
    assert.equal(count('projects'), 3);
    assert.equal(count('wikis'), 5);
    assert.equal(count('github_events'), 2);
    const issues = count('issues');
    assert.equal(issues, 11);

    const admin = sqlite
      .prepare(
        "SELECT u.role, u.password_hash, k.api_key FROM users u JOIN api_keys k ON k.user_id = u.id WHERE u.email = 'admin@tasklog.example'"
      )
      .get() as { role: string; password_hash: string; api_key: string };
    assert.equal(admin.role, 'admin');
    assert.ok(admin.api_key.startsWith('pk_'));
    assert.equal(await verifyPassword(['tasklog', '123'].join(''), admin.password_hash), true);

    const pack = sqlite.prepare("SELECT issue_seq FROM projects WHERE project_key = 'TASK'").get() as { issue_seq: number };
    assert.equal(pack.issue_seq, 8);

    assert.equal(await seedDemoDataIfEmpty({ DB }), false);
    assert.equal(count('issues'), issues);
  });
});
