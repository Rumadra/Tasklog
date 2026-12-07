import { defineHandler } from 'void';
import { verifyPassword, createSession, sessionCookieHeader } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import type { UserRow } from '#server/types.ts';

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const body = await parseBody(request);
  const login = String(body.email || body.login || '')
    .trim()
    .toLowerCase();
  const password = String(body.password || '');
  if (!login || !password) return error('メールアドレスとパスワードを入力してください', 400);

  const row = await env.DB.prepare('SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(user_id) = ?').bind(login, login).first<UserRow>();
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    return error('メールアドレスまたはパスワードが正しくありません', 401);
  }

  const { token } = await createSession(env.DB, row.id);
  const safeUser = {
    id: row.id,
    user_id: row.user_id,
    email: row.email,
    name: row.name,
    role: row.role,
    avatar_color: row.avatar_color,
    avatar_url: row.avatar_url,
    api_key: row.api_key,
    created_at: row.created_at,
  };
  return json({ user: safeUser, token }, 200, { 'Set-Cookie': sessionCookieHeader(token) });
});
