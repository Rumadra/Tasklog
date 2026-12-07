import { describe, it } from 'bun:test';
import assert from 'node:assert/strict';
import { seedDemoDataIfEmpty } from '../../db/seed.ts';
import * as ganttRoute from '../../routes/api/gantt.ts';
import * as issueRoute from '../../routes/api/issues/[key]/index.ts';
import * as bulkRoute from '../../routes/api/projects/[key]/issues/bulk.ts';
import * as issuesRoute from '../../routes/api/projects/[key]/issues/index.ts';
import type { Env } from '../../server/types.ts';
import { createMemoryDb, seededApiKey } from '../helpers/memory-db.ts';
import { createRouteApp } from '../helpers/route-app.ts';

/** More values than the 100 parameters one D1 statement may bind. */
const MANY = 150;

async function workspace() {
  const { DB, sqlite } = createMemoryDb();
  await seedDemoDataIfEmpty({ DB });
  const app = createRouteApp({ DB, APP_URL: 'http://localhost:8787' } as unknown as Env, {
    '/api/gantt': ganttRoute,
    '/api/issues/:key': issueRoute,
    '/api/projects/:key/issues': issuesRoute,
    '/api/projects/:key/issues/bulk': bulkRoute,
  });
  return { app, sqlite, headers: { 'X-API-Key': seededApiKey(sqlite, 'admin') } };
}

const range = (n: number, from = 1) => Array.from({ length: n }, (_, i) => from + i);

describe('lists longer than D1 binds in one statement', () => {
  it('bulk-edit more than 100 selected issues', async () => {
    const { app, sqlite, headers } = await workspace();
    const pack = sqlite.prepare("SELECT id FROM projects WHERE project_key = 'TASK'").get() as { id: number };
    for (const n of range(MANY)) {
      await app.request('/api/projects/TASK/issues', { method: 'POST', headers, body: { summary: `課題 ${n}`, priority_id: 3 } });
    }
    const ids = (sqlite.prepare('SELECT id FROM issues WHERE project_id = ?').all(pack.id) as { id: number }[]).map((r) => r.id);
    assert.ok(ids.length > 100);
    const res = await app.request('/api/projects/TASK/issues/bulk', { method: 'POST', headers, body: { issueIds: ids, priority_id: 2 } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const high = sqlite.prepare('SELECT COUNT(*) AS n FROM issues WHERE project_id = ? AND priority_id = 2').get(pack.id) as { n: number };
    assert.equal(high.n, ids.length);
  });

  it('filter the issue list and the Gantt chart by more than 100 ids or keys', async () => {
    const { app, sqlite, headers } = await workspace();
    const statuses = (
      sqlite.prepare("SELECT id FROM statuses WHERE project_id = (SELECT id FROM projects WHERE project_key = 'TASK')").all() as {
        id: number;
      }[]
    ).map((s) => s.id);
    const statusIds = [...statuses, ...range(MANY, 10_000)].join(',');
    const categoryIds = range(MANY, 10_000).join(',');

    const list = await app.request(`/api/projects/TASK/issues?statusId=${statusIds}&categoryId=${categoryIds}`, { headers });
    assert.equal(list.status, 200, JSON.stringify(list.data));
    assert.equal(list.data.total, 0);
    const all = await app.request(`/api/projects/TASK/issues?statusId=${statusIds}`, { headers });
    const total = sqlite
      .prepare("SELECT COUNT(*) AS n FROM issues WHERE project_id = (SELECT id FROM projects WHERE project_key = 'TASK')")
      .get() as {
      n: number;
    };
    assert.equal(all.data.total, total.n);

    const keys = ['TASK', ...range(MANY).map((n) => `NOPE${n}`)].join(',');
    const gantt = await app.request(`/api/gantt?projects=${keys}&statusIds=${statusIds}`, { headers });
    assert.equal(gantt.status, 200, JSON.stringify(gantt.data));
    assert.ok(gantt.data.issues.length > 0);
    assert.ok(gantt.data.issues.every((i: { issue_key: string }) => i.issue_key.startsWith('TASK-')));
  });

  it('save a description that mentions more than 100 handles and links more than 100 uploads', async () => {
    const { app, sqlite, headers } = await workspace();
    const text = [...range(MANY).map((n) => `@nobody${n}`), '@sato', ...range(MANY).map((n) => `/api/attachments/${n}/download`)].join(' ');
    const res = await app.request('/api/projects/TASK/issues', {
      method: 'POST',
      headers,
      body: { summary: '多数のメンション', description: text },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    const notified = sqlite
      .prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = (SELECT id FROM users WHERE user_id = 'sato') AND issue_id = ?")
      .get(res.data.issue.id) as { n: number };
    assert.equal(notified.n, 1);
  });
});
