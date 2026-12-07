import { defineHandler } from 'void';
import { requireAdmin } from '#server/auth.ts';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json, error } from '#server/http.ts';

// Removes a user from a team: DELETE /api/teams/:id/members/:userId
export const DELETE = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  const userId = digitsParam(c, 'userId');
  if (id === null || userId === null) return apiNotFound(c);
  const { env } = apiContext(c);
  const { denied } = requireAdmin(c.get('currentUser'));
  if (denied) return denied;
  const res = await env.DB.prepare('DELETE FROM team_members WHERE team_id = ? AND user_id = ?').bind(Number(id), Number(userId)).run();
  if (!res.meta.changes) return error('このユーザーはチームのメンバーではありません', 404, 'NOT_FOUND');
  return json({ ok: true });
});
