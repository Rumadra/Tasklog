import { describe, it } from 'bun:test';
import assert from 'node:assert/strict';
import { seedDemoDataIfEmpty } from '../../db/seed.ts';
import * as apiKeyRoute from '../../routes/api/users/me/api-keys/[id].ts';
import * as apiKeysRoute from '../../routes/api/users/me/api-keys/index.ts';
import * as loginRoute from '../../routes/api/auth/login.ts';
import * as bootstrapRoute from '../../routes/api/bootstrap.ts';
import * as usersRoute from '../../routes/api/users/index.ts';
import type { Env } from '../../server/types.ts';
import { createMemoryDb } from '../helpers/memory-db.ts';
import { createRouteApp } from '../helpers/route-app.ts';

const PASSWORD = ['tasklog', '123'].join('');

function sqlTime(msFromNow: number): string {
  return new Date(Date.now() + msFromNow).toISOString().replace('T', ' ').slice(0, 19);
}

async function seededApp() {
  const { DB, sqlite } = createMemoryDb();
  await seedDemoDataIfEmpty({ DB });
  const app = createRouteApp({ DB } as unknown as Env, {
    '/api/auth/login': loginRoute,
    '/api/bootstrap': bootstrapRoute,
    '/api/users': usersRoute,
    '/api/users/me/api-keys': apiKeysRoute,
    '/api/users/me/api-keys/:id': apiKeyRoute,
  });
  async function signIn(email: string): Promise<Record<string, string>> {
    const res = await app.request('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie().find((value) => value.startsWith('tasklog_session='));
    assert.ok(cookie);
    return { Cookie: cookie.split(';')[0] };
  }
  async function issue(session: Record<string, string>, body: Record<string, unknown>) {
    return app.request('/api/users/me/api-keys', { method: 'POST', headers: session, body });
  }
  const lastUsed = (id: number) =>
    (sqlite.prepare('SELECT last_used_at FROM api_keys WHERE id = ?').get(id) as { last_used_at: string | null }).last_used_at;
  return { app, sqlite, signIn, issue, lastUsed };
}

describe('personal API keys', () => {
  it('lets every key of a user authenticate and records when each was last used', async () => {
    const { app, signIn, issue, lastUsed } = await seededApp();
    const admin = await signIn('admin@tasklog.example');
    const first = await issue(admin, { memo: 'CI' });
    const second = await issue(admin, { memo: '移行スクリプト', expires_at: '2099-03-31T23:59:59+09:00' });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(second.data.api_key.memo, '移行スクリプト');
    assert.equal(second.data.api_key.expires_at, '2099-03-31 14:59:59');
    assert.equal(second.data.api_key.expired, false);
    assert.equal(second.data.api_key.last_used_at, null);

    for (const created of [first, second]) {
      assert.equal(lastUsed(created.data.api_key.id), null);
      const me = await app.request('/api/bootstrap', { headers: { 'X-API-Key': created.data.api_key.api_key } });
      assert.equal(me.data.user.user_id, 'admin');
      const usedAt = lastUsed(created.data.api_key.id);
      assert.ok(usedAt !== null && Math.abs(Date.parse(`${usedAt.replace(' ', 'T')}Z`) - Date.now()) < 5000, String(usedAt));
    }

    const list = await app.request('/api/users/me/api-keys', { headers: admin });
    assert.equal(list.status, 200);
    assert.deepEqual(
      list.data.api_keys.map((key: { memo: string }) => key.memo),
      ['デモ用APIキー', 'CI', '移行スクリプト']
    );
  });

  it('writes last_used_at at most once a minute per key', async () => {
    const { app, sqlite, signIn, issue, lastUsed } = await seededApp();
    const created = (await issue(await signIn('admin@tasklog.example'), { memo: 'poll' })).data.api_key;
    const asKey = { 'X-API-Key': created.api_key };
    const setLastUsed = (value: string) => sqlite.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(value, created.id);

    const thirtySecondsAgo = sqlTime(-30_000);
    setLastUsed(thirtySecondsAgo);
    assert.equal((await app.request('/api/users', { headers: asKey })).status, 200);
    assert.equal(lastUsed(created.id), thirtySecondsAgo);

    const twoMinutesAgo = sqlTime(-120_000);
    setLastUsed(twoMinutesAgo);
    assert.equal((await app.request('/api/users', { headers: asKey })).status, 200);
    assert.ok(String(lastUsed(created.id)) > twoMinutesAgo);
  });

  it('answers 401 for a deleted key and for an expired key, which stays listed as expired', async () => {
    const { app, sqlite, signIn, issue } = await seededApp();
    const admin = await signIn('admin@tasklog.example');
    const doomed = (await issue(admin, { memo: '削除予定' })).data.api_key;
    const expiring = (await issue(admin, { memo: '期限切れ予定', expires_at: '2099-01-01T00:00:00Z' })).data.api_key;
    assert.equal((await app.request('/api/users', { headers: { 'X-API-Key': doomed.api_key } })).status, 200);
    assert.equal((await app.request('/api/users', { headers: { 'X-API-Key': expiring.api_key } })).status, 200);

    const deleted = await app.request(`/api/users/me/api-keys/${doomed.id}`, { method: 'DELETE', headers: admin });
    assert.equal(deleted.status, 200);
    assert.equal((await app.request('/api/users', { headers: { 'X-API-Key': doomed.api_key } })).status, 401);
    assert.equal((await app.request(`/api/users/me/api-keys/${doomed.id}`, { method: 'DELETE', headers: admin })).status, 404);

    const pastSecond = sqlTime(-1000);
    sqlite.prepare('UPDATE api_keys SET expires_at = ? WHERE id = ?').run(pastSecond, expiring.id);
    assert.equal((await app.request('/api/users', { headers: { 'X-API-Key': expiring.api_key } })).status, 401);
    assert.equal((await app.request('/api/users', { headers: { Authorization: `Bearer ${expiring.api_key}` } })).status, 401);
    assert.equal((await app.request(`/api/users?apiKey=${expiring.api_key}`)).status, 401);

    const list = await app.request('/api/users/me/api-keys', { headers: admin });
    assert.deepEqual(
      list.data.api_keys.map((key: { memo: string; expires_at: string | null; expired: boolean }) => [
        key.memo,
        key.expires_at,
        key.expired,
      ]),
      [
        ['デモ用APIキー', null, false],
        ['期限切れ予定', pastSecond, true],
      ]
    );

    const audit = sqlite
      .prepare("SELECT action, target, actor_email FROM audit_logs WHERE category = 'security' AND action LIKE 'APIキーを%' ORDER BY id")
      .all();
    assert.deepEqual(
      audit.map((row) => ({ ...row })),
      [
        { action: 'APIキーを発行', target: '削除予定', actor_email: 'admin@tasklog.example' },
        { action: 'APIキーを発行', target: '期限切れ予定', actor_email: 'admin@tasklog.example' },
        { action: 'APIキーを削除', target: '削除予定', actor_email: 'admin@tasklog.example' },
      ]
    );
  });

  it('rejects an expiry that is past or malformed and a memo over 100 characters', async () => {
    const { app, signIn, issue } = await seededApp();
    const admin = await signIn('admin@tasklog.example');
    for (const expires_at of [
      '2020-01-01T00:00:00Z',
      '2099-02-30T00:00:00Z',
      '2099-01-01T24:00:00Z',
      '2099-01-01',
      '2099-01-01T00:00:00',
      'next week',
      '',
      4102444800000,
      true,
    ]) {
      const res = await issue(admin, { memo: 'bad', expires_at });
      assert.equal(res.status, 400, `expires_at ${JSON.stringify(expires_at)}`);
    }
    assert.equal((await issue(admin, { memo: 'あ'.repeat(101) })).status, 400);
    assert.equal((await issue(admin, { memo: 42 })).status, 400);

    const longest = await issue(admin, { memo: 'あ'.repeat(100), expires_at: null });
    assert.equal(longest.status, 201);
    assert.equal(longest.data.api_key.expires_at, null);

    const list = await app.request('/api/users/me/api-keys', { headers: admin });
    assert.deepEqual(
      list.data.api_keys.map((key: { memo: string }) => key.memo),
      ['デモ用APIキー', 'あ'.repeat(100)]
    );
  });

  it("keeps one user from listing or deleting another user's keys", async () => {
    const { app, signIn, issue } = await seededApp();
    const admin = await signIn('admin@tasklog.example');
    const sato = await signIn('sato@tasklog.example');
    const adminKey = (await issue(admin, { memo: '管理者の鍵' })).data.api_key;

    const satoList = await app.request('/api/users/me/api-keys', { headers: sato });
    assert.equal(satoList.status, 200);
    assert.deepEqual(
      satoList.data.api_keys.map((key: { memo: string }) => key.memo),
      ['デモ用APIキー']
    );
    assert.ok(!satoList.data.api_keys.some((key: { api_key: string }) => key.api_key === adminKey.api_key));

    const stolen = await app.request(`/api/users/me/api-keys/${adminKey.id}`, { method: 'DELETE', headers: sato });
    assert.equal(stolen.status, 404);
    const me = await app.request('/api/bootstrap', { headers: { 'X-API-Key': adminKey.api_key } });
    assert.equal(me.data.user.user_id, 'admin');
  });

  it('refuses to list, issue or delete keys for a request made with an API key', async () => {
    const { app, signIn, issue } = await seededApp();
    const created = (await issue(await signIn('admin@tasklog.example'), { memo: 'script' })).data.api_key;
    const asKey = { 'X-API-Key': created.api_key };

    const list = await app.request('/api/users/me/api-keys', { headers: asKey });
    assert.equal(list.status, 403);
    assert.equal(list.data.error.code, 'SESSION_REQUIRED');
    assert.equal((await app.request('/api/users/me/api-keys', { method: 'POST', headers: asKey, body: {} })).status, 403);
    assert.equal((await app.request(`/api/users/me/api-keys/${created.id}`, { method: 'DELETE', headers: asKey })).status, 403);
    assert.equal((await app.request('/api/users/me/api-keys')).status, 401);
    assert.equal((await app.request('/api/users', { headers: asKey })).status, 200);
  });
});
