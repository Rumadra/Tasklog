import { defineHandler } from 'void';
import type { CloudContext } from 'void';
import { recordAuditLog } from '#server/audit.ts';
import { requireAdmin } from '#server/auth.ts';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json, error, parseBody, nowSql } from '#server/http.ts';
import type { AuthUser, UserRow } from '#server/types.ts';

type TargetGuard = { denied: Response; user: null; targetId: null } | { denied: null; user: AuthUser; targetId: number };

/** What both handlers check first: `:id` is a number, then the caller is an admin. */
function requireAdminAndTarget(c: CloudContext): TargetGuard {
  const id = digitsParam(c, 'id');
  if (id === null) return { denied: apiNotFound(c), user: null, targetId: null };
  const { denied, user } = requireAdmin(c.get('currentUser'));
  if (denied) return { denied, user: null, targetId: null };
  return { denied: null, user, targetId: Number(id) };
}

// Update user role from Organization Users tab
export const PATCH = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user, targetId } = requireAdminAndTarget(c);
  if (denied) return denied;
  const body = await parseBody(request);
  if (body.role && ['admin', 'member', 'guest'].includes(body.role)) {
    await env.DB.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').bind(body.role, nowSql(), targetId).run();
    await recordAuditLog(env.DB, {
      user,
      action: 'ユーザー権限を変更',
      category: 'user',
      target: `user#${targetId} -> ${body.role}`,
      request,
    });
  }
  const updated = await env.DB.prepare('SELECT id, user_id, email, name, role, avatar_color, created_at FROM users WHERE id = ?')
    .bind(targetId)
    .first<Pick<UserRow, 'id' | 'user_id' | 'email' | 'name' | 'role' | 'avatar_color' | 'created_at'>>();
  return json({ user: updated });
});

export const DELETE = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user, targetId } = requireAdminAndTarget(c);
  if (denied) return denied;
  if (targetId === user.id) return error('自分自身は削除できません', 400);
  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(targetId).run();
  await recordAuditLog(env.DB, { user, action: 'ユーザーを削除', category: 'user', target: `user#${targetId}`, request });
  return json({ ok: true });
});
