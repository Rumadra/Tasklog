import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import type { AiPromptRow } from '#server/types.ts';

export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const { results } = await env.DB.prepare('SELECT * FROM ai_prompts WHERE user_id = ? ORDER BY updated_at DESC')
    .bind(user.id)
    .all<AiPromptRow>();
  return json({ prompts: results });
});

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  if (!body.title || !body.prompt) return error('タイトルとプロンプト本文を入力してください', 400);
  const res = await env.DB.prepare('INSERT INTO ai_prompts (user_id, title, prompt) VALUES (?, ?, ?)')
    .bind(user.id, String(body.title).trim(), String(body.prompt).trim())
    .run();
  return json({ prompt: { id: res.meta.last_row_id, title: body.title, prompt: body.prompt } }, 201);
});
