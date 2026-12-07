import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';

export const POST = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  const { request, env } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  if (!body.user_id) return error('ユーザーを指定してください', 400);
  await env.DB.prepare('INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?, ?)').bind(Number(id), Number(body.user_id)).run();
  return json({ ok: true }, 201);
});
