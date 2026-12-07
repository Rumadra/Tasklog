import { beforeAll, describe, it, setDefaultTimeout } from 'bun:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { SERVER_HOOK_TIMEOUT_MS, devServer } from '../helpers/server.ts';

const PASSWORD = ['tasklog', '123'].join('');

interface RequestOptions {
  method?: string;
  /** A string is sent as-is; anything else is sent as JSON. */
  body?: unknown;
  headers?: Record<string, string>;
  /** Session cookie to send. Defaults to the admin's; pass null for an anonymous request. */
  cookie?: string | null;
}

interface ApiResponse {
  status: number;
  headers: Headers;
  data: any;
}

let baseUrl = '';
let adminCookie = '';
let adminApiKey = '';
let adminId = 0;

async function req(path: string, options: RequestOptions = {}): Promise<ApiResponse> {
  const headers = { ...options.headers };
  const cookie = options.cookie === undefined ? adminCookie : options.cookie;
  if (cookie) headers.Cookie = cookie;
  let body: string | undefined;
  if (typeof options.body === 'string') {
    body = options.body;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${path}`, { method: options.method ?? 'GET', headers, body, redirect: 'manual' });
  const isJson = (res.headers.get('Content-Type') ?? '').includes('application/json');
  return { status: res.status, headers: res.headers, data: isJson ? await res.json() : await res.text() };
}

function sessionCookie(res: ApiResponse): string {
  const setCookie = res.headers.getSetCookie().find((value) => value.startsWith('tasklog_session='));
  assert.ok(setCookie, 'Expected a tasklog_session cookie');
  return setCookie.split(';')[0];
}

/** Background work such as webhook delivery finishes after the response, so observable effects are polled. */
async function eventually(check: () => void | Promise<void>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await check();
      return;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

/** Fills the empty database through the public API: an admin, a member and three projects with work in them. */
async function createWorkspace(): Promise<void> {
  const admin = await req('/api/auth/register', {
    method: 'POST',
    cookie: null,
    body: { email: 'admin@tasklog.example', name: '管理者 太郎', password: PASSWORD, user_id: 'admin' },
  });
  assert.equal(admin.status, 201);
  adminCookie = sessionCookie(admin);
  adminId = admin.data.user.id;

  const sato = await req('/api/auth/register', {
    method: 'POST',
    cookie: null,
    body: { email: 'sato@tasklog.example', name: '佐藤 花子', password: PASSWORD, user_id: 'sato' },
  });
  assert.equal(sato.status, 201);

  for (const [project_key, name] of [
    ['TASK', 'Tasklog 開発'],
    ['WEB', 'コーポレートサイト'],
    ['MKT', 'マーケティング'],
  ]) {
    const project = await req('/api/projects', { method: 'POST', body: { name, project_key } });
    assert.equal(project.status, 201);
  }

  const issues: [string, Record<string, unknown>][] = [
    [
      'TASK',
      {
        summary: 'D1スキーマ設計',
        description: 'テーブル定義をまとめる',
        assignee_id: adminId,
        start_date: '2026-12-01',
        due_date: '2026-12-08',
      },
    ],
    ['TASK', { summary: '認証APIの実装', assignee_id: adminId, start_date: '2026-12-03', due_date: '2026-12-12' }],
    ['TASK', { summary: 'ガントチャート表示', start_date: '2026-12-05', due_date: '2026-12-20' }],
    ['TASK', { summary: 'ファイル共有の検証' }],
    ['WEB', { summary: 'トップページのデザイン', assignee_id: adminId, start_date: '2026-12-02', due_date: '2026-12-15' }],
    ['WEB', { summary: 'お問い合わせフォーム', start_date: '2026-12-10', due_date: '2026-12-18' }],
  ];
  for (const [projectKey, body] of issues) {
    const issue = await req(`/api/projects/${projectKey}/issues`, { method: 'POST', body });
    assert.equal(issue.status, 201);
  }

  const comment = await req('/api/issues/TASK-1/comments', { method: 'POST', body: { content: 'スキーマ案をWikiにまとめました' } });
  assert.equal(comment.status, 200);
  const wiki = await req('/api/projects/TASK/wikis', {
    method: 'POST',
    body: { name: 'API設計メモ', content: '# 認証\nセッションCookieとAPIキー' },
  });
  assert.equal(wiki.status, 201);
}

// The dev server compiles a route on its first request, which can take longer than the 5 s default.
setDefaultTimeout(30_000);

describe('Tasklog API', () => {
  beforeAll(async () => {
    baseUrl = await devServer();
    await createWorkspace();
  }, SERVER_HOOK_TIMEOUT_MS);

  it('health endpoint responds ok', async () => {
    const r = await req('/api/health', { cookie: null });
    assert.equal(r.status, 200);
    assert.equal(r.data.status, 'ok');
  });

  it('auth login succeeds and rejects a wrong password', async () => {
    const rejected = await req('/api/auth/login', {
      method: 'POST',
      cookie: null,
      body: { email: 'admin@tasklog.example', password: 'wrong-password' },
    });
    assert.equal(rejected.status, 401);

    const r = await req('/api/auth/login', {
      method: 'POST',
      cookie: null,
      body: { email: 'admin@tasklog.example', password: PASSWORD },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.role, 'admin');
    adminApiKey = r.data.user.api_key;
    assert.ok(adminApiKey.startsWith('pk_'));
    adminCookie = sessionCookie(r);

    const me = await req('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.user.email, 'admin@tasklog.example');
    const anonymous = await req('/api/projects', { cookie: null });
    assert.equal(anonymous.status, 401);
  });

  it('dashboard returns projects, myIssues, and activities', async () => {
    const r = await req('/api/dashboard');
    assert.equal(r.status, 200);
    assert.ok(r.data.projects.length >= 3);
    assert.ok(r.data.myIssues.length >= 1);
    assert.ok(r.data.activities.length >= 5);
  });

  it('creates a new project with default settings', async () => {
    const r = await req('/api/projects', {
      method: 'POST',
      body: { name: 'テスト新規プロジェクト', project_key: 'TESTP', description: '検証用' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.project.project_key, 'TESTP');

    const meta = await req('/api/projects/TESTP');
    assert.equal(meta.status, 200);
    assert.equal(meta.data.issueTypes.length, 4);
    assert.equal(meta.data.statuses.length, 4);
  });

  it('handles full issue lifecycle including subtasks, comments, stars, bulk edit, and CSV', async () => {
    const meta = await req('/api/projects/TESTP');
    const inProgress = meta.data.statuses.find((s: { name: string }) => s.name === '処理中');

    const c1 = await req('/api/projects/TESTP/issues', {
      method: 'POST',
      body: { summary: '親タスク', description: '詳細テキスト @sato', start_date: '2026-12-01', due_date: '2026-12-10' },
    });
    assert.equal(c1.status, 201);
    assert.equal(c1.data.issue.issue_key, 'TESTP-1');

    const c2 = await req('/api/projects/TESTP/issues', {
      method: 'POST',
      body: { summary: '子タスク', parent_issue_id: c1.data.issue.id },
    });
    assert.equal(c2.status, 201);

    const cm = await req('/api/issues/TESTP-1/comments', {
      method: 'POST',
      body: { content: '作業を開始しました', status_id: inProgress.id, actual_hours: 1.5 },
    });
    assert.equal(cm.status, 200);
    assert.ok(cm.data.changeLog.length >= 1);

    const st = await req('/api/stars', { method: 'POST', body: { target_type: 'issue', target_id: c1.data.issue.id } });
    assert.equal(st.data.count, 1);

    const wt = await req('/api/issues/TESTP-1/watch', { method: 'POST' });
    assert.equal(wt.data.watching, true);

    const det = await req('/api/issues/TESTP-1');
    assert.equal(det.data.children.length, 1);
    assert.equal(det.data.comments.length, 1);
    assert.equal(det.data.issue.star_count, 1);

    const bulk = await req('/api/projects/TESTP/issues/bulk', {
      method: 'POST',
      body: { issueIds: [c1.data.issue.id, c2.data.issue.id], priority_id: 2 },
    });
    assert.equal(bulk.data.updated, 2);

    const csv = await req('/api/projects/TESTP/issues?format=csv');
    assert.equal(csv.status, 200);
    assert.ok(csv.data.includes('TESTP-1'));
  });

  it('notifies a user mentioned in a comment', async () => {
    const cm = await req('/api/issues/TESTP-1/comments', { method: 'POST', body: { content: '@sato 確認をお願いします' } });
    assert.equal(cm.status, 200);

    const login = await req('/api/auth/login', {
      method: 'POST',
      cookie: null,
      body: { email: 'sato@tasklog.example', password: PASSWORD },
    });
    assert.equal(login.status, 200);
    const satoCookie = sessionCookie(login);
    await eventually(async () => {
      const inbox = await req('/api/notifications', { cookie: satoCookie });
      assert.equal(inbox.status, 200);
      assert.ok(inbox.data.notifications.some((n: { issue_key: string }) => n.issue_key === 'TESTP-1'));
    });
  });

  it('cross-project gantt returns issues across multiple projects', async () => {
    const r = await req('/api/gantt?projects=TASK,WEB');
    assert.equal(r.status, 200);
    assert.ok(r.data.issues.some((i: { project_key: string }) => i.project_key === 'TASK'));
    assert.ok(r.data.issues.some((i: { project_key: string }) => i.project_key === 'WEB'));
    assert.ok(r.data.issues.every((i: { project_key: string }) => i.project_key !== 'TESTP'));
  });

  it('wiki CRUD and revision history work', async () => {
    const created = await req('/api/projects/TESTP/wikis', {
      method: 'POST',
      body: { name: '設計ドキュメント', content: '# 初期設計', tags: ['設計'] },
    });
    assert.equal(created.status, 201);

    const updated = await req(`/api/projects/TESTP/wikis/${created.data.wiki.id}`, {
      method: 'PATCH',
      body: { content: '# 改訂版設計' },
    });
    assert.equal(updated.data.wiki.version, 2);

    const detail = await req(`/api/projects/TESTP/wikis/${created.data.wiki.id}`);
    assert.equal(detail.data.revisions.length, 2);
  });

  it('R2 file upload, download, and delete work', async () => {
    const up = await req('/api/projects/TESTP/files/upload', {
      method: 'POST',
      body: {
        filename: 'hello.txt',
        content_type: 'text/plain',
        content_base64: Buffer.from('Hello Tasklog R2!').toString('base64'),
        folder: '/',
      },
    });
    assert.equal(up.status, 201);
    const dl = await req(`/api/attachments/${up.data.attachment.id}/download`);
    assert.equal(dl.status, 200);
    assert.equal(dl.data, 'Hello Tasklog R2!');

    const del = await req(`/api/attachments/${up.data.attachment.id}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    const gone = await req(`/api/attachments/${up.data.attachment.id}/download`);
    assert.equal(gone.status, 404);
  });

  it('GitHub webhook verifies HMAC signature, links issue, and auto-closes', async () => {
    const hookSecret = 'hook-verify-value';
    await req('/api/projects/TESTP/git/repos', {
      method: 'POST',
      body: { owner: 'myorg', repo: 'myrepo', webhook_secret: hookSecret, auto_close_issues: true },
    });

    const payload = JSON.stringify({
      ref: 'refs/heads/main',
      repository: { full_name: 'myorg/myrepo' },
      pusher: { name: 'devuser' },
      commits: [
        {
          id: 'abcdef1234567890',
          message: 'feat: resolve task (fixes TESTP-2)',
          url: '',
          author: { name: 'devuser' },
        },
      ],
    });
    const hookHeaders = { 'Content-Type': 'application/json', 'X-GitHub-Event': 'push' };

    const forged = await req('/api/webhooks/github', {
      method: 'POST',
      cookie: null,
      headers: { ...hookHeaders, 'X-Hub-Signature-256': `sha256=${'0'.repeat(64)}` },
      body: payload,
    });
    assert.equal(forged.status, 401);

    const sig = 'sha256=' + crypto.createHmac('sha256', hookSecret).update(payload).digest('hex');
    const hookRes = await req('/api/webhooks/github', {
      method: 'POST',
      cookie: null,
      headers: { ...hookHeaders, 'X-Hub-Signature-256': sig },
      body: payload,
    });
    assert.equal(hookRes.status, 200);
    assert.equal(hookRes.data.processed, 1);

    const det = await req('/api/issues/TESTP-2');
    assert.equal(det.data.issue.status_name, '完了');
    assert.equal(det.data.githubEvents.length, 1);
  });

  it('JSON export and re-import preserves issues, comments, and wikis', async () => {
    const exp = await req('/api/projects/TASK/export/json');
    assert.equal(exp.status, 200);
    const bundle = typeof exp.data === 'string' ? JSON.parse(exp.data) : exp.data;
    assert.equal(bundle.format, 'tasklog-export-v1');
    assert.equal(bundle.issues.length, 4);
    assert.equal(bundle.issues.find((i: { issue_key: string }) => i.issue_key === 'TASK-1').comments.length, 1);
    assert.ok(bundle.wikis.some((w: { name: string }) => w.name === 'API設計メモ'));

    const imp = await req('/api/migration/json/import', {
      method: 'POST',
      cookie: null,
      headers: { 'X-API-Key': adminApiKey },
      body: bundle,
    });
    assert.equal(imp.status, 201);
    assert.equal(imp.data.project.project_key, 'TASK_2');
    assert.deepEqual(imp.data.counts, { issues: 4, comments: 1, wikis: bundle.wikis.length });

    const copied = await req('/api/issues/TASK_2-1');
    assert.equal(copied.status, 200);
    assert.equal(copied.data.issue.summary, 'D1スキーマ設計');
    assert.equal(copied.data.comments.length, 1);
  });

  it('CSV import adds issues from Backlog CSV format', async () => {
    const csvData = '件名,詳細,種別,状態,優先度,開始日,期限日\nCSV課題1,詳細1,バグ,処理中,高,2026-12-01,2026-12-05';
    const r = await req('/api/projects/TESTP/import/csv', {
      method: 'POST',
      body: { csv: csvData },
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.imported, 1);
  });

  it('supports per-project themes, documents tree, teams, space usage, watchlist, batch create, relations, and ics calendar', async () => {
    const th = await req('/api/projects/TESTP', { method: 'PATCH', body: { theme: 'charcoal' } });
    assert.equal(th.status, 200);
    assert.equal(th.data.project.theme, 'charcoal');

    const doc1 = await req('/api/projects/TESTP/documents', {
      method: 'POST',
      body: { title: 'アーキテクチャ設計', content: '# 概要\nCloudflare Workers構成' },
    });
    assert.equal(doc1.status, 201);
    const doc2 = await req('/api/projects/TESTP/documents', {
      method: 'POST',
      body: { title: 'DBスキーマ', parent_id: doc1.data.document.id, content: '## テーブル一覧' },
    });
    assert.equal(doc2.status, 201);
    const docList = await req('/api/projects/TESTP/documents');
    assert.equal(docList.data.documents.length, 2);

    const batch = await req('/api/projects/TESTP/issues/batch', {
      method: 'POST',
      body: { issues: [{ summary: '一括課題A' }, { summary: '一括課題B' }] },
    });
    assert.equal(batch.status, 201);
    assert.equal(batch.data.created, 2);

    const rel = await req('/api/issues/TESTP-1/relations', {
      method: 'POST',
      body: { related_issue_key: 'TESTP-2' },
    });
    assert.equal(rel.status, 201);
    const det = await req('/api/issues/TESTP-1');
    assert.equal(det.data.relations.length, 1);

    const wl = await req('/api/watchlist');
    assert.equal(wl.status, 200);
    assert.ok(wl.data.items.some((x: { issue_key: string }) => x.issue_key === 'TESTP-1'));

    const ics = await req('/api/dashboard/calendar.ics');
    assert.equal(ics.status, 200);
    assert.ok(ics.data.includes('BEGIN:VCALENDAR'));

    const team = await req('/api/teams', { method: 'POST', body: { name: '開発チームA' } });
    assert.equal(team.status, 201);

    const usage = await req('/api/space/usage');
    assert.equal(usage.status, 200);
    assert.ok(usage.data.projects >= 4);
    assert.ok(usage.data.issues >= 10);
  });

  it('dispatches outbound webhooks (generic JSON + HMAC-SHA256, test delivery, delivery logs)', async () => {
    const received: { headers: http.IncomingHttpHeaders; raw: string; json: any }[] = [];
    const receiver = http.createServer((incoming, res) => {
      const chunks: Buffer[] = [];
      incoming.on('data', (c) => chunks.push(c));
      incoming.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        received.push({ headers: incoming.headers, raw, json: JSON.parse(raw) });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
    const port = (receiver.address() as AddressInfo).port;

    try {
      const secret = 'whsec_test_12345';
      const createdWh = await req('/api/projects/TESTP/webhooks', {
        method: 'POST',
        body: {
          name: 'テスト受信サーバー',
          url: `http://127.0.0.1:${port}/hook`,
          secret,
          payload_format: 'json',
          events: ['issue.created', 'issue.commented'],
        },
      });
      assert.equal(createdWh.status, 201);
      const whId = createdWh.data.webhook.id;

      const testRes = await req(`/api/projects/TESTP/webhooks/${whId}/test`, { method: 'POST' });
      assert.equal(testRes.status, 200);
      assert.equal(testRes.data.delivery.ok, true);
      assert.equal(testRes.data.delivery.status_code, 200);

      assert.equal(received.length, 1);
      const expectedSig = 'sha256=' + crypto.createHmac('sha256', secret).update(received[0].raw).digest('hex');
      assert.equal(received[0].headers['x-tasklog-signature-256'], expectedSig);
      assert.equal(received[0].headers['x-tasklog-event'], 'webhook.test');

      const issRes = await req('/api/projects/TESTP/issues', {
        method: 'POST',
        body: { summary: 'Webhook連動検証タスク' },
      });
      assert.equal(issRes.status, 201);
      await eventually(() => assert.equal(received.length, 2));
      assert.equal(received[1].headers['x-tasklog-event'], 'issue.created');
      assert.equal(received[1].json.content.summary, 'Webhook連動検証タスク');

      await eventually(async () => {
        const deliv = await req(`/api/projects/TESTP/webhooks/${whId}/deliveries`);
        assert.equal(deliv.status, 200);
        assert.ok(deliv.data.deliveries.length >= 2);
      });

      const delWh = await req(`/api/projects/TESTP/webhooks/${whId}`, { method: 'DELETE' });
      assert.equal(delWh.status, 200);
    } finally {
      receiver.close();
    }
  });

  it('supports issue templates CRUD, IP restriction enforcement, and OIDC SSO redirect', async () => {
    const tpl = await req('/api/projects/TESTP/templates', {
      method: 'POST',
      body: {
        name: 'バグ報告テンプレート',
        summary_template: '[Bug] ',
        description_template: '## 再現手順\n1. ',
        default_priority_id: 2,
      },
    });
    assert.equal(tpl.status, 201);
    const meta = await req('/api/projects/TESTP');
    assert.ok(meta.data.templates.some((t: { name: string }) => t.name === 'バグ報告テンプレート'));
    await req(`/api/projects/TESTP/templates/${tpl.data.template.id}`, { method: 'DELETE' });

    await req('/api/org', {
      method: 'PATCH',
      body: {
        sso_enabled: true,
        sso_protocol: 'oidc',
        sso_provider_name: 'Google Workspace',
        sso_login_url: 'https://accounts.google.com/o/oauth2/v2/auth',
        sso_client_id: 'tasklog-oidc-client',
      },
    });
    const ssoRes = await req('/api/auth/sso/login', { cookie: null });
    assert.equal(ssoRes.status, 302);
    assert.ok((ssoRes.headers.get('Location') || '').includes('client_id=tasklog-oidc-client'));

    await req('/api/org', {
      method: 'PATCH',
      body: { ip_restriction_enabled: true, allowed_ips: ['10.20.30.0/24', '127.0.0.1'] },
    });
    try {
      const blocked = await req('/api/projects', { headers: { 'CF-Connecting-IP': '203.0.113.99' } });
      assert.equal(blocked.status, 403);
      assert.equal(blocked.data.error.code, 'IP_NOT_ALLOWED');

      const allowed = await req('/api/projects', { headers: { 'CF-Connecting-IP': '10.20.30.42' } });
      assert.equal(allowed.status, 200);
    } finally {
      await req('/api/org', {
        method: 'PATCH',
        headers: { 'CF-Connecting-IP': '127.0.0.1' },
        body: { ip_restriction_enabled: false, sso_enabled: false },
      });
    }
  });

  it('answers unknown API paths with a JSON 404 and serves the SPA for page URLs', async () => {
    const missing = await req('/api/no-such-endpoint');
    assert.equal(missing.status, 404);
    assert.equal(missing.data.error.code, 'NOT_FOUND');

    for (const path of ['/', '/projects/TASK/board']) {
      const page = await req(path, { cookie: null });
      assert.equal(page.status, 200);
      assert.ok((page.headers.get('Content-Type') ?? '').includes('text/html'));
      assert.ok(page.data.includes('<title>Tasklog'));
    }
  });
});
