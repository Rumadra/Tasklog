import { defineHandler } from 'void';
import { hashPassword, createSession, sessionCookieHeader, randomHex } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { AVATAR_COLORS } from '#server/users.ts';
import type { AuthUser, SpaceSettingsRow } from '#server/types.ts';

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const body = await parseBody(request);
  const email = String(body.email || '')
    .trim()
    .toLowerCase();
  const name = String(body.name || '').trim();
  const password = String(body.password || '');
  const rawUserId = String(body.user_id || email.split('@')[0] || 'user')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 32);

  if (!email || !name || password.length < 6) {
    return error('メールアドレス、氏名、6文字以上のパスワードを入力してください', 400);
  }

  const countRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM users').first<{ cnt: number }>();
  const isFirst = (countRow?.cnt || 0) === 0;
  const space = await env.DB.prepare('SELECT allow_signup FROM space_settings WHERE id = 1').first<
    Pick<SpaceSettingsRow, 'allow_signup'>
  >();
  if (!isFirst && !space?.allow_signup && env.ALLOW_SIGNUP !== 'true') {
    return error('現在新規ユーザー登録は無効になっています', 403);
  }

  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ? OR user_id = ?').bind(email, rawUserId).first();
  if (exists) {
    return error('そのメールアドレスまたはユーザーIDは既に登録されています', 409);
  }

  const pwHash = await hashPassword(password);
  const apiKey = `pk_${randomHex(20)}`;
  const avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const role = isFirst ? 'admin' : 'member';

  const res = await env.DB.prepare(
    `INSERT INTO users (user_id, email, name, password_hash, role, avatar_color, api_key)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(rawUserId, email, name, pwHash, role, avatarColor, apiKey)
    .run();

  const newUserId = res.meta.last_row_id;
  const { token } = await createSession(env.DB, newUserId);
  const created = await env.DB.prepare(
    'SELECT id, user_id, email, name, role, avatar_color, avatar_url, api_key, created_at FROM users WHERE id = ?'
  )
    .bind(newUserId)
    .first<AuthUser>();

  return json({ user: created, token }, 201, { 'Set-Cookie': sessionCookieHeader(token) });
});
