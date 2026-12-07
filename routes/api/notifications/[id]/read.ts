import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json } from '#server/http.ts';

export const POST = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  const { env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  await env.DB.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').bind(Number(id), user.id).run();
  return json({ ok: true });
});
