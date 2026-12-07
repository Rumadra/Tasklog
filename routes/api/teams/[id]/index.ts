import { defineHandler } from 'void';
import { requireAdmin } from '#server/auth.ts';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json, error } from '#server/http.ts';

export const DELETE = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  const { env } = apiContext(c);
  const { denied } = requireAdmin(c.get('currentUser'));
  if (denied) return denied;
  const res = await env.DB.prepare('DELETE FROM teams WHERE id = ?').bind(Number(id)).run();
  if (!res.meta.changes) return error('チームが見つかりません', 404, 'NOT_FOUND');
  return json({ ok: true });
});
