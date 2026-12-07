import { describe, it } from 'bun:test';
import assert from 'node:assert/strict';
import { seedDemoDataIfEmpty } from '../../db/seed.ts';
import * as chatRoute from '../../routes/api/ai/chat.ts';
import * as reviewRoute from '../../routes/api/ai/review.ts';
import type { Env } from '../../server/types.ts';
import { createMemoryDb } from '../helpers/memory-db.ts';
import { createRouteApp } from '../helpers/route-app.ts';

describe('AI endpoints without an AI backend', () => {
  it('answer 503 AI_NOT_CONFIGURED instead of a made-up reply', async () => {
    const { DB, sqlite } = createMemoryDb();
    await seedDemoDataIfEmpty({ DB });
    const admin = sqlite.prepare("SELECT k.api_key FROM api_keys k JOIN users u ON u.id = k.user_id WHERE u.user_id = 'admin'").get() as {
      api_key: string;
    };
    const app = createRouteApp({ DB } as unknown as Env, { '/api/ai/chat': chatRoute, '/api/ai/review': reviewRoute });
    const asAdmin = { 'X-API-Key': admin.api_key };

    const chat = await app.request('/api/ai/chat', { method: 'POST', headers: asAdmin, body: { message: '今週の進捗レポートをまとめて' } });
    assert.equal(chat.status, 503);
    assert.equal(chat.data.error.code, 'AI_NOT_CONFIGURED');

    const review = await app.request('/api/ai/review', { method: 'POST', headers: asAdmin, body: { text: 'テスト文章' } });
    assert.equal(review.status, 503);
    assert.equal(review.data.error.code, 'AI_NOT_CONFIGURED');
  });
});
