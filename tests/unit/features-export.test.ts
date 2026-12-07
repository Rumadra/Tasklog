import { describe, it } from 'bun:test';
import assert from 'node:assert/strict';
import { seedDemoDataIfEmpty } from '../../db/seed.ts';
import * as issueRoute from '../../routes/api/issues/[key]/index.ts';
import * as backlogImportRoute from '../../routes/api/migration/backlog-api/import.ts';
import * as jsonImportRoute from '../../routes/api/migration/json/import.ts';
import * as exportRoute from '../../routes/api/projects/[key]/export/json.ts';
import * as csvImportRoute from '../../routes/api/projects/[key]/import/csv.ts';
import * as issuesRoute from '../../routes/api/projects/[key]/issues/index.ts';
import * as webhookRoute from '../../routes/api/projects/[key]/webhooks/[id]/index.ts';
import * as webhooksRoute from '../../routes/api/projects/[key]/webhooks/index.ts';
import type { Env } from '../../server/types.ts';
import { createMemoryDb, seededApiKey } from '../helpers/memory-db.ts';
import { createRouteApp } from '../helpers/route-app.ts';

async function workspace() {
  const { DB, sqlite } = createMemoryDb();
  await seedDemoDataIfEmpty({ DB });
  const app = createRouteApp({ DB, APP_URL: 'http://localhost:8787' } as unknown as Env, {
    '/api/issues/:key': issueRoute,
    '/api/migration/backlog-api/import': backlogImportRoute,
    '/api/migration/json/import': jsonImportRoute,
    '/api/projects/:key/export/json': exportRoute,
    '/api/projects/:key/import/csv': csvImportRoute,
    '/api/projects/:key/issues': issuesRoute,
    '/api/projects/:key/webhooks': webhooksRoute,
    '/api/projects/:key/webhooks/:id': webhookRoute,
  });
  const as = (handle: string) => {
    return { 'X-API-Key': seededApiKey(sqlite, handle) };
  };
  return { app, sqlite, as };
}

const one = <T>(sqlite: ReturnType<typeof createMemoryDb>['sqlite'], sql: string, ...params: unknown[]) =>
  sqlite.prepare(sql).get(...(params as never[])) as T;

describe('project JSON export and import', () => {
  it('carry settings, custom fields, resolutions, change logs, relations, wiki dates and member roles', async () => {
    const { app, sqlite, as } = await workspace();
    const pack = one<{ id: number }>(sqlite, "SELECT id FROM projects WHERE project_key = 'TASK'");
    sqlite
      .prepare("UPDATE projects SET icon_color = '#123456', theme = 'ocean', wiki_enabled = 0, git_enabled = 0 WHERE id = ?")
      .run(pack.id);
    const field = sqlite
      .prepare("INSERT INTO custom_fields (project_id, name, field_type, options_json, required) VALUES (?, '顧客', 'select', ?, 0)")
      .run(pack.id, JSON.stringify(['A社', 'B社']));
    const issue1 = one<{ id: number }>(sqlite, "SELECT id FROM issues WHERE issue_key = 'TASK-1'");
    const issue2 = one<{ id: number }>(sqlite, "SELECT id FROM issues WHERE issue_key = 'TASK-2'");
    sqlite
      .prepare('UPDATE issues SET custom_fields_json = ?, resolution_id = 2 WHERE id = ?')
      .run(JSON.stringify({ [String(field.lastInsertRowid)]: 'B社' }), issue1.id);
    sqlite
      .prepare("INSERT INTO issue_relations (issue_id, related_issue_id, relation_type) VALUES (?, ?, 'relates')")
      .run(issue1.id, issue2.id);
    sqlite
      .prepare("UPDATE wikis SET created_at = '2024-01-02 03:04:05', updated_at = '2024-02-03 04:05:06' WHERE project_id = ?")
      .run(pack.id);
    const suzuki = one<{ id: number }>(sqlite, "SELECT id FROM users WHERE user_id = 'suzuki'");
    sqlite.prepare("UPDATE project_members SET role = 'admin' WHERE project_id = ? AND user_id = ?").run(pack.id, suzuki.id);

    const reopened = one<{ id: number }>(
      sqlite,
      'SELECT id FROM statuses WHERE project_id = ? AND is_closed = 0 ORDER BY display_order',
      pack.id
    );
    const patched = await app.request('/api/issues/TASK-1', { method: 'PATCH', headers: as('admin'), body: { status_id: reopened.id } });
    assert.equal(patched.status, 200);

    const exported = await app.request('/api/projects/TASK/export/json', { headers: as('admin') });
    assert.equal(exported.status, 200);
    const bundle = exported.data;
    const imported = await app.request('/api/migration/json/import', { method: 'POST', headers: as('admin'), body: bundle });
    assert.equal(imported.status, 201, JSON.stringify(imported.data));
    const copy = one<Record<string, unknown>>(sqlite, 'SELECT * FROM projects WHERE project_key = ?', imported.data.project.project_key);

    assert.equal(copy.icon_color, '#123456');
    assert.equal(copy.theme, 'ocean');
    assert.equal(copy.wiki_enabled, 0);
    assert.equal(copy.git_enabled, 0);
    assert.equal(copy.chart_enabled, 1);

    const newField = one<{ id: number; field_type: string; options_json: string }>(
      sqlite,
      "SELECT id, field_type, options_json FROM custom_fields WHERE project_id = ? AND name = '顧客'",
      copy.id
    );
    assert.equal(newField.field_type, 'select');
    assert.deepEqual(JSON.parse(newField.options_json), ['A社', 'B社']);
    const newIssue1 = one<{ id: number; custom_fields_json: string; resolution_id: number }>(
      sqlite,
      'SELECT id, custom_fields_json, resolution_id FROM issues WHERE project_id = ? AND key_id = 1',
      copy.id
    );
    assert.deepEqual(JSON.parse(newIssue1.custom_fields_json), { [String(newField.id)]: 'B社' });
    assert.equal(newIssue1.resolution_id, 2);

    const logs = sqlite
      .prepare("SELECT change_log_json FROM issue_comments WHERE issue_id = ? AND change_log_json != '[]'")
      .all(newIssue1.id) as { change_log_json: string }[];
    assert.ok(logs.some((l) => JSON.parse(l.change_log_json).some((c: { field: string }) => c.field === 'status_id')));

    const related = one<{ n: number }>(
      sqlite,
      `SELECT COUNT(*) AS n FROM issue_relations r JOIN issues b ON b.id = r.related_issue_id
         WHERE r.issue_id = ? AND b.project_id = ? AND b.key_id = 2`,
      newIssue1.id,
      copy.id
    );
    assert.equal(related.n, 1);

    const wiki = one<{ created_at: string; updated_at: string }>(
      sqlite,
      'SELECT created_at, updated_at FROM wikis WHERE project_id = ? AND name = ?',
      copy.id,
      bundle.wikis[0].name
    );
    assert.equal(wiki.created_at, '2024-01-02 03:04:05');
    assert.equal(wiki.updated_at, '2024-02-03 04:05:06');

    const role = one<{ role: string }>(sqlite, 'SELECT role FROM project_members WHERE project_id = ? AND user_id = ?', copy.id, suzuki.id);
    assert.equal(role.role, 'admin');
  });
});

describe('CSV import', () => {
  it('reads back every column of the CSV export', async () => {
    const { app, sqlite, as } = await workspace();
    const pack = one<{ id: number }>(sqlite, "SELECT id FROM projects WHERE project_key = 'TASK'");
    const field = sqlite
      .prepare("INSERT INTO custom_fields (project_id, name, field_type, options_json, required) VALUES (?, '見積', 'number', '[]', 0)")
      .run(pack.id);
    sqlite
      .prepare("UPDATE issues SET estimated_hours = 5, actual_hours = 2.5, custom_fields_json = ? WHERE issue_key = 'TASK-2'")
      .run(JSON.stringify({ [String(field.lastInsertRowid)]: 8 }));
    const csv = await app.request('/api/projects/TASK/issues?format=csv', { headers: as('admin') });
    assert.equal(csv.status, 200);
    const before = one<{ n: number }>(sqlite, 'SELECT COUNT(*) AS n FROM issues WHERE project_id = ?', pack.id).n;

    const res = await app.request('/api/projects/TASK/import/csv', { method: 'POST', headers: as('admin'), body: { csv: csv.data } });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.imported, before);
    assert.deepEqual(res.data.warnings, []);
    assert.deepEqual(res.data.ignoredColumns, ['登録日', '更新日']);

    const columns = `it.name AS type, s.name AS status, i.priority_id, i.assignee_id, i.category_id, i.milestone_id,
      i.start_date, i.due_date, i.estimated_hours, i.actual_hours, i.custom_fields_json`;
    const row = (key: string) =>
      one<Record<string, unknown>>(
        sqlite,
        `SELECT ${columns} FROM issues i LEFT JOIN issue_types it ON it.id = i.issue_type_id LEFT JOIN statuses s ON s.id = i.status_id WHERE i.issue_key = ?`,
        key
      );
    const copyKey = one<{ issue_key: string }>(
      sqlite,
      "SELECT issue_key FROM issues WHERE project_id = ? AND summary = (SELECT summary FROM issues WHERE issue_key = 'TASK-2') ORDER BY id DESC",
      pack.id
    ).issue_key;
    assert.notEqual(copyKey, 'TASK-2');
    assert.deepEqual(row(copyKey), row('TASK-2'));
  });

  it('report the values and rows it could not use instead of dropping them silently', async () => {
    const { app, sqlite, as } = await workspace();
    const pack = one<{ id: number; issue_seq: number }>(sqlite, "SELECT id, issue_seq FROM projects WHERE project_key = 'TASK'");
    sqlite
      .prepare("INSERT INTO custom_fields (project_id, name, field_type, options_json, required) VALUES (?, '顧客', 'text', '[]', 1)")
      .run(pack.id);
    const sato = one<{ id: number; name: string }>(sqlite, "SELECT id, name FROM users WHERE user_id = 'sato'");
    const csv = [
      'キー,件名,担当者,期限日,予定時間,親課題,顧客,登録者',
      `OLD-1,親,${sato.name},2025/3/9,4,,A社,someone`,
      'OLD-2,子,存在しない人,来週,abc,OLD-1,B社,someone',
      'OLD-3,顧客なし,,,,,,someone',
    ].join('\n');
    const res = await app.request('/api/projects/TASK/import/csv', { method: 'POST', headers: as('sato'), body: { csv } });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.imported, 2);
    assert.equal(res.data.skipped, 1);
    assert.deepEqual(res.data.ignoredColumns, ['登録者']);
    assert.ok(res.data.warnings.some((w: string) => w.includes('4行目') && w.includes('顧客')));
    assert.ok(res.data.warnings.some((w: string) => w.includes('担当者「存在しない人」')));
    assert.ok(res.data.warnings.some((w: string) => w.includes('期限日「来週」')));
    assert.ok(res.data.warnings.some((w: string) => w.includes('予定時間「abc」')));

    const parent = one<{ id: number; assignee_id: number; due_date: string; estimated_hours: number; key_id: number }>(
      sqlite,
      "SELECT id, assignee_id, due_date, estimated_hours, key_id FROM issues WHERE project_id = ? AND summary = '親'",
      pack.id
    );
    assert.equal(parent.assignee_id, sato.id);
    assert.equal(parent.due_date, '2025-03-09');
    assert.equal(parent.estimated_hours, 4);
    assert.equal(parent.key_id, pack.issue_seq + 1);
    const child = one<{ parent_issue_id: number; assignee_id: number | null }>(
      sqlite,
      "SELECT parent_issue_id, assignee_id FROM issues WHERE project_id = ? AND summary = '子'",
      pack.id
    );
    assert.equal(child.parent_issue_id, parent.id);
    assert.equal(child.assignee_id, null);
  });
});

describe('project webhooks', () => {
  it('refuse an empty or unknown event list instead of subscribing to every event', async () => {
    const { app, as } = await workspace();
    const base = { name: 'hook', url: 'https://example.test/hook' };
    const empty = await app.request('/api/projects/TASK/webhooks', { method: 'POST', headers: as('admin'), body: { ...base, events: [] } });
    assert.equal(empty.status, 400);
    const unknown = await app.request('/api/projects/TASK/webhooks', {
      method: 'POST',
      headers: as('admin'),
      body: { ...base, events: ['issue.created', 'issue.exploded'] },
    });
    assert.equal(unknown.status, 400);

    const created = await app.request('/api/projects/TASK/webhooks', {
      method: 'POST',
      headers: as('admin'),
      body: { ...base, events: ['issue.created'] },
    });
    assert.equal(created.status, 201);
    const id = created.data.webhook.id;
    const cleared = await app.request(`/api/projects/TASK/webhooks/${id}`, { method: 'PATCH', headers: as('admin'), body: { events: [] } });
    assert.equal(cleared.status, 400);
    const list = await app.request('/api/projects/TASK/webhooks', { headers: as('admin') });
    assert.deepEqual(list.data.webhooks.find((w: { id: number }) => w.id === id).events, ['issue.created']);
  });
});

/** A Backlog API v2 that answers from memory; a path it does not know is a 403, as Backlog answers a disabled feature. */
function fakeBacklog(issueCount: number) {
  const issues = Array.from({ length: issueCount }, (_, n) => ({
    id: 1000 + n,
    keyId: n + 1,
    issueKey: `OLD-${n + 1}`,
    summary: `Backlog課題 ${n + 1}`,
    issueType: { name: 'タスク' },
    status: { name: '完了' },
    priority: { id: 2 },
    resolution: n === 0 ? { id: 3 } : null,
    milestone: [],
    versions: [{ name: 'v1.0' }],
    category: [],
    created: '2024-01-02T03:04:05Z',
  }));
  const routes: Record<string, unknown> = {
    '/projects/OLD': { id: 77, name: '旧プロジェクト' },
    '/projects/OLD/issueTypes': [{ name: 'タスク', color: '#7EA800' }],
    '/projects/OLD/statuses': [
      { id: 1, name: '未対応' },
      { id: 4, name: '完了' },
    ],
    '/projects/OLD/categories': [],
    '/projects/OLD/versions': [{ name: 'v1.0' }],
    '/projects/OLD/users': [],
    '/issues/count': { count: issueCount + 150 },
  };
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/api/v2', '');
    if (path === '/issues') {
      const offset = Number(url.searchParams.get('offset'));
      return Response.json(issues.slice(offset, offset + Number(url.searchParams.get('count'))));
    }
    if (path in routes) return Response.json(routes[path]);
    return new Response('{"errors":[{"message":"No permission."}]}', { status: 403 });
  }) as unknown as typeof fetch;
}

describe('Backlog API import', () => {
  it('says what it left out: the wiki it could not read, the issues past the limit and the comments', async () => {
    const { app, sqlite, as } = await workspace();
    const realFetch = globalThis.fetch;
    globalThis.fetch = fakeBacklog(500);
    try {
      const res = await app.request('/api/migration/backlog-api/import', {
        method: 'POST',
        headers: as('admin'),
        body: { domain: 'example.backlog.test', apiKey: 'k', projectKey: 'OLD' },
      });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      assert.equal(res.data.counts.issues, 500);
      const warnings: string[] = res.data.warnings;
      assert.ok(warnings.some((w) => w.includes('Wikiの一覧を取得できなかった') && w.includes('403')));
      assert.ok(warnings.some((w) => w.includes('500件だけ移行') && w.includes('650件')));
      assert.ok(warnings.some((w) => w.includes('コメント')));

      const first = one<{ milestone_id: number | null; resolution_id: number | null; created_at: string }>(
        sqlite,
        'SELECT milestone_id, resolution_id, created_at FROM issues WHERE project_id = ? AND key_id = 1',
        res.data.project.id
      );
      // 発生バージョン is not the milestone.
      assert.equal(first.milestone_id, null);
      assert.equal(first.resolution_id, 3);
      assert.equal(first.created_at, '2024-01-02 03:04:05');
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
