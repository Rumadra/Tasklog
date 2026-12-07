import { describe, it } from 'bun:test';
import assert from 'node:assert/strict';
import { createInboundTestHarness } from 'void/email/testing';
import { seedDemoDataIfEmpty } from '../../db/seed.ts';
import inboundHandler from '../../email/_default.ts';
import * as commentsRoute from '../../routes/api/issues/[key]/comments/index.ts';
import * as emailTestRoute from '../../routes/api/org/email-test.ts';
import * as orgRoute from '../../routes/api/org/index.ts';
import { notifyUsersAndEmail } from '../../server/db.ts';
import { sendNotificationEmail } from '../../server/email.ts';
import type { Env, EmailServiceBinding } from '../../server/types.ts';
import { createBackgroundContext, createMemoryDb } from '../helpers/memory-db.ts';
import { createRouteApp } from '../helpers/route-app.ts';

type SentEmail = Parameters<EmailServiceBinding['send']>[0];

async function seededEnv() {
  const { DB, sqlite } = createMemoryDb();
  await seedDemoDataIfEmpty({ DB });
  const sent: SentEmail[] = [];
  const env = {
    DB,
    APP_URL: 'http://localhost:8787',
    EMAIL: {
      async send(message: SentEmail) {
        sent.push(message);
      },
    },
  } as unknown as Env;
  return { env, sqlite, sent };
}

describe('notification emails', () => {
  it('emails a user mentioned in a comment and reports the provider from the test-mail endpoint', async () => {
    const { env, sqlite, sent } = await seededEnv();
    const admin = sqlite.prepare("SELECT api_key FROM users WHERE user_id = 'admin'").get() as { api_key: string };
    const app = createRouteApp(env, {
      '/api/org': orgRoute,
      '/api/org/email-test': emailTestRoute,
      '/api/issues/:key/comments': commentsRoute,
    });
    const asAdmin = { 'X-API-Key': admin.api_key };

    const settings = await app.request('/api/org', {
      method: 'PATCH',
      headers: asAdmin,
      body: { email_restrict_content: false, email_hide_issue_body: false, email_hide_comment_body: false },
    });
    assert.equal(settings.status, 200);

    const comment = await app.request('/api/issues/TASK-1/comments', {
      method: 'POST',
      headers: asAdmin,
      body: { content: '@sato メール通知テストコメントです' },
    });
    assert.equal(comment.status, 200);
    assert.ok(sent.some((mail) => mail.to[0].email === 'sato@tasklog.example' && mail.text.includes('メール通知テストコメント')));

    const testMail = await app.request('/api/org/email-test', { method: 'POST', headers: asAdmin, body: { to: 'admin@tasklog.example' } });
    assert.equal(testMail.status, 200);
    assert.equal(testMail.data.provider, 'cloudflare-email');
    assert.equal(sent.at(-1)?.to[0].email, 'admin@tasklog.example');

    const anonymous = await app.request('/api/org/email-test', { method: 'POST', body: { to: 'admin@tasklog.example' } });
    assert.equal(anonymous.status, 401);
  });

  it('hides issue and comment content by default and shows it once the organization allows it', async () => {
    const { env, sqlite, sent } = await seededEnv();
    const ctx = createBackgroundContext();
    const sato = sqlite.prepare("SELECT id FROM users WHERE user_id = 'sato'").get() as { id: number };
    const admin = sqlite.prepare("SELECT id, name FROM users WHERE user_id = 'admin'").get() as { id: number; name: string };
    const notify = () =>
      notifyUsersAndEmail(env, ctx, {
        userIds: [sato.id, admin.id],
        sender: admin,
        issueKey: 'TASK-1',
        summary: 'D1スキーマ設計',
        commentText: '@sato メール通知テストコメントです',
        reason: 'mention',
      });

    const restricted = await notify();
    assert.deepEqual(restricted, [{ userId: sato.id, sent: true, provider: 'cloudflare-email' }]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to[0].email, 'sato@tasklog.example');
    assert.equal(sent[0].from.email, 'noreply@tasklog.example.com');
    assert.ok(!sent[0].text.includes('メール通知テストコメント'));
    assert.ok(!sent[0].subject.includes('D1スキーマ設計'));
    assert.ok(sent[0].text.includes('http://localhost:8787/view/TASK-1'));

    sqlite.exec('UPDATE org_settings SET email_restrict_content = 0, email_hide_issue_body = 0, email_hide_comment_body = 0 WHERE id = 1');
    await notify();
    assert.equal(sent.length, 2);
    assert.ok(sent[1].text.includes('メール通知テストコメント'));
    assert.equal(sent[1].subject, '[Tasklog] TASK-1 D1スキーマ設計');

    const notifications = sqlite.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(sato.id) as { c: number };
    assert.equal(notifications.c, 2);
  });

  it('skips recipients who opted out or whose domain is not allowed, and reports a missing provider', async () => {
    const { env, sqlite, sent } = await seededEnv();
    sqlite.exec('UPDATE org_settings SET email_allowed_domains_json = \'["example.org"]\' WHERE id = 1');
    assert.deepEqual(await sendNotificationEmail(env, env.DB, { toEmail: 'sato@tasklog.example', issueKey: 'TASK-1' }), {
      skipped: true,
      reason: 'domain_blocked',
    });
    sqlite.exec("UPDATE org_settings SET email_allowed_domains_json = '[]' WHERE id = 1");

    sqlite.exec("UPDATE users SET email_notifications = 0 WHERE user_id = 'sato'");
    const sato = sqlite.prepare("SELECT id FROM users WHERE user_id = 'sato'").get() as { id: number };
    assert.deepEqual(await notifyUsersAndEmail(env, null, { userIds: [sato.id], issueKey: 'TASK-1' }), []);
    assert.equal(sent.length, 0);

    const withoutProvider = { DB: env.DB } as unknown as Env;
    assert.deepEqual(await sendNotificationEmail(withoutProvider, env.DB, { toEmail: 'sato@tasklog.example', issueKey: 'TASK-1' }), {
      skipped: true,
      reason: 'no_provider_configured',
    });
  });
});

describe('inbound email', () => {
  it('creates an issue from mail sent to <PROJECT_KEY>@domain, decoding an RFC 2047 subject', async () => {
    const { env, sqlite } = await seededEnv();
    const harness = createInboundTestHarness({ routes: { _default: inboundHandler }, env, slug: null });
    const subject = `=?UTF-8?B?${Buffer.from('メールからの新規問い合わせ', 'utf-8').toString('base64')}?=`;

    const result = await harness.deliver({
      from: 'sato@tasklog.example',
      to: 'TASK@tasklog.example.com',
      subject,
      text: 'Please check the login screen.',
    });
    assert.equal(result.handler, '_default');

    const issue = sqlite.prepare("SELECT * FROM issues WHERE issue_key = 'TASK-9'").get() as Record<string, unknown>;
    assert.equal(issue.summary, 'メールからの新規問い合わせ');
    assert.equal(issue.priority_id, 3);
    assert.ok(String(issue.description).startsWith('送信元: sato@tasklog.example\n\n'));
    assert.ok(String(issue.description).includes('Please check the login screen.'));
    const sato = sqlite.prepare("SELECT id FROM users WHERE user_id = 'sato'").get() as { id: number };
    assert.equal(issue.created_by, sato.id);
    const pack = sqlite.prepare("SELECT issue_seq FROM projects WHERE project_key = 'TASK'").get() as { issue_seq: number };
    assert.equal(pack.issue_seq, 9);
    const activity = sqlite.prepare('SELECT type, content_json FROM activities WHERE issue_id = ?').get(issue.id as number) as {
      type: number;
      content_json: string;
    };
    assert.equal(activity.type, 1);
    assert.equal(JSON.parse(activity.content_json).issue_key, 'TASK-9');

    await harness.deliver({ from: 'someone@else.example', to: 'issues+web@tasklog.example.com', subject: 'Plus addressing', text: 'body' });
    const web = sqlite.prepare("SELECT summary, created_by FROM issues WHERE issue_key = 'WEB-4'").get() as Record<string, unknown>;
    assert.equal(web.summary, 'Plus addressing');
    assert.equal(web.created_by, null);
  });

  it('appends a comment when the subject references an existing issue key', async () => {
    const { env, sqlite } = await seededEnv();
    const harness = createInboundTestHarness({ routes: { _default: inboundHandler }, env, slug: null });
    const comments = () =>
      (
        sqlite
          .prepare("SELECT COUNT(*) AS c FROM issue_comments WHERE issue_id = (SELECT id FROM issues WHERE issue_key = 'TASK-1')")
          .get() as { c: number }
      ).c;
    const issuesBefore = (sqlite.prepare('SELECT COUNT(*) AS c FROM issues').get() as { c: number }).c;
    const before = comments();

    await harness.deliver({
      from: 'Sato@Tasklog.example',
      to: 'TASK@tasklog.example.com',
      subject: 'Re: [TASK-1] progress',
      text: 'Adding a comment by replying to the mail.',
    });

    assert.equal(comments(), before + 1);
    const comment = sqlite.prepare('SELECT content FROM issue_comments ORDER BY id DESC LIMIT 1').get() as { content: string };
    assert.ok(comment.content.startsWith('メール返信 (sato@tasklog.example):\n\n'));
    assert.ok(comment.content.includes('Adding a comment by replying to the mail.'));
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS c FROM issues').get() as { c: number }).c, issuesBefore);
  });

  it('ignores mail for an unknown project', async () => {
    const { env, sqlite } = await seededEnv();
    const harness = createInboundTestHarness({ routes: { _default: inboundHandler }, env, slug: null });
    const before = (sqlite.prepare('SELECT COUNT(*) AS c FROM issues').get() as { c: number }).c;
    await harness.deliver({ from: 'sato@tasklog.example', to: 'nope@tasklog.example.com', subject: 'Hello', text: 'x' });
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS c FROM issues').get() as { c: number }).c, before);
  });
});
