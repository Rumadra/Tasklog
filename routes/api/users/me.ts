import { defineHandler } from 'void';
import { requireAuth, hashPassword, randomHex } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, parseBody, nowSql } from '#server/http.ts';
import type { UserRow } from '#server/types.ts';

export const PATCH = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const updates: string[] = [];
  const params: (string | number)[] = [];
  if (body.name) {
    updates.push('name = ?');
    params.push(String(body.name).trim());
  }
  if (body.avatar_color) {
    updates.push('avatar_color = ?');
    params.push(String(body.avatar_color).trim());
  }
  if (body.regenerateApiKey) {
    updates.push('api_key = ?');
    params.push(`pk_${randomHex(20)}`);
  }
  if (body.password && String(body.password).length >= 6) {
    updates.push('password_hash = ?');
    params.push(await hashPassword(String(body.password)));
  }
  if (body.email_notifications !== undefined) {
    updates.push('email_notifications = ?');
    params.push(body.email_notifications ? 1 : 0);
  }
  if (updates.length > 0) {
    updates.push('updated_at = ?');
    params.push(nowSql());
    params.push(user.id);
    await env.DB.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...params)
      .run();
  }
  const updated = await env.DB.prepare(
    'SELECT id, user_id, email, name, role, avatar_color, avatar_url, api_key, email_notifications, created_at FROM users WHERE id = ?'
  )
    .bind(user.id)
    .first<Omit<UserRow, 'password_hash' | 'updated_at'>>();
  return json({ user: updated });
});
