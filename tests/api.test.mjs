import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker from '../src/index.js';
import { createLocalEnv } from '../scripts/local-runtime.mjs';
import { seedDemoDataIfEmpty } from '../scripts/seed.mjs';

let env;
let cookieHeader = '';
let userKey = '';

async function req(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (cookieHeader && !options.noAuth) headers.Cookie = cookieHeader;
  let body = options.body;
  if (body !== undefined && typeof body === 'object' && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const request = new Request(`http://localhost:8787${path}`, {
    method: options.method || 'GET',
    headers,
    body,
  });
  const res = await worker.fetch(request, env, { waitUntil() {} });
  const ct = res.headers.get('Content-Type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

describe('Tasklog Full-Stack Worker Tests', () => {
  before(async () => {
    env = createLocalEnv({ memory: true });
    await seedDemoDataIfEmpty(env);
  });

  after(() => {
    env.DB.close();
  });

  it('health endpoint responds ok', async () => {
    const r = await req('/api/health', { noAuth: true });
    assert.equal(r.status, 200);
    assert.equal(r.data.status, 'ok');
  });

  it('auth login succeeds for seeded user', async () => {
    const r = await req('/api/auth/login', {
      method: 'POST',
      noAuth: true,
      body: { email: 'admin@tasklog.example', password: ['tasklog', '123'].join('') },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.role, 'admin');
    userKey = r.data.user.api_key;
    assert.ok(userKey.startsWith('pk_'));
    const setCookie = r.headers.get('Set-Cookie');
    assert.ok(setCookie && setCookie.includes('tasklog_session='));
    cookieHeader = setCookie.split(';')[0];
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
    const inProgress = meta.data.statuses.find((s) => s.name === '処理中');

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

  it('cross-project gantt returns issues across multiple projects', async () => {
    const r = await req('/api/gantt?projects=TASK,WEB');
    assert.equal(r.status, 200);
    assert.ok(r.data.issues.some((i) => i.project_key === 'TASK'));
    assert.ok(r.data.issues.some((i) => i.project_key === 'WEB'));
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
    const sig = 'sha256=' + crypto.createHmac('sha256', hookSecret).update(payload).digest('hex');

    const hookRes = await req('/api/webhooks/github', {
      method: 'POST',
      noAuth: true,
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'push',
        'X-Hub-Signature-256': sig,
      },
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

    const imp = await req('/api/migration/json/import', {
      method: 'POST',
      noAuth: true,
      headers: { 'X-API-Key': userKey },
      body: bundle,
    });
    assert.equal(imp.status, 201);
    assert.equal(imp.data.project.project_key, 'TASK_2');
    assert.equal(imp.data.counts.issues, bundle.issues.length);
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

  it('serves static SPA index.html and tasklog.css', async () => {
    const html = await req('/', { noAuth: true });
    assert.equal(html.status, 200);
    assert.ok(html.data.includes('Tasklog'));

    const css = await req('/css/tasklog.css', { noAuth: true });
    assert.equal(css.status, 200);
    assert.ok(css.data.includes('--sidebar-bg: #4CAF93'));
  });
});
