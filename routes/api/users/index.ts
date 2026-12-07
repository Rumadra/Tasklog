import { defineHandler } from 'void';
import { requireAuth, requireAdmin, hashPassword, randomHex } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { AVATAR_COLORS } from '#server/users.ts';
import type { UserRow } from '#server/types.ts';

type UserListItem = Pick<UserRow, 'id' | 'user_id' | 'email' | 'name' | 'role' | 'avatar_color' | 'avatar_url' | 'created_at'>;

export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const { results } = await env.DB.prepare(
    'SELECT id, user_id, email, name, role, avatar_color, avatar_url, created_at FROM users ORDER BY id ASC'
  ).all<UserListItem>();
  return json({ users: results });
});

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied } = requireAdmin(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const email = String(body.email || '')
    .trim()
    .toLowerCase();
  const name = String(body.name || '').trim();
  const password = String(body.password || 'tasklog123');
  const role = ['admin', 'member', 'guest'].includes(body.role) ? body.role : 'member';
  const uid = String(body.user_id || email.split('@')[0] || 'member')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 32);

  if (!email || !name) return error('メールアドレスと氏名は必須です', 400);
  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ? OR user_id = ?').bind(email, uid).first();
  if (exists) return error('既に登録されているユーザーです', 409);

  const pwHash = await hashPassword(password);
  const apiKey = `pk_${randomHex(20)}`;
  const color = body.avatar_color || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const res = await env.DB.prepare(
    'INSERT INTO users (user_id, email, name, password_hash, role, avatar_color, api_key) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(uid, email, name, pwHash, role, color, apiKey)
    .run();
  const created = await env.DB.prepare(
    'SELECT id, user_id, email, name, role, avatar_color, avatar_url, created_at FROM users WHERE id = ?'
  )
    .bind(res.meta.last_row_id)
    .first<UserListItem>();
  return json({ user: created }, 201);
});
