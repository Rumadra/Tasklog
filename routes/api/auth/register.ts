import { defineHandler } from 'void';
import { notifyAdminsOfPendingSignup } from '#server/account-email.ts';
import { recordAuditLog } from '#server/audit.ts';
import { accountPolicy, hashPassword, createSession, passwordPolicyError, ssoRequiredError } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { AVATAR_COLORS, validEmail } from '#server/users.ts';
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

  if (!email || !name) {
    return error('メールアドレスと氏名を入力してください', 400);
  }
  if (!validEmail(email)) return error('メールアドレスの形式が正しくありません', 400);
  const weakPassword = await passwordPolicyError(env.DB, password);
  if (weakPassword) return weakPassword;

  const countRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM users').first<{ cnt: number }>();
  const isFirst = (countRow?.cnt || 0) === 0;
  const space = await env.DB.prepare('SELECT allow_signup FROM space_settings WHERE id = 1').first<
    Pick<SpaceSettingsRow, 'allow_signup'>
  >();
  if (!isFirst && !space?.allow_signup) {
    return error('現在新規ユーザー登録は無効になっています', 403);
  }
  // A self-registered account signs in with its password, which enforced SSO refuses to everyone but admins.
  if (!isFirst && (await accountPolicy(env.DB)).ssoEnforced) return ssoRequiredError();

  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ? OR user_id = ?').bind(email, rawUserId).first();
  if (exists) {
    return error('そのメールアドレスまたはユーザーIDは既に登録されています', 409);
  }

  const pwHash = await hashPassword(password);
  const avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  // The first account sets the space up as its admin. Everyone after it waits for an admin's approval.
  const role = isFirst ? 'admin' : 'member';
  const status = isFirst ? 'active' : 'pending';

  const res = await env.DB.prepare(
    `INSERT INTO users (user_id, email, name, password_hash, role, status, avatar_color)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(rawUserId, email, name, pwHash, role, status, avatarColor)
    .run();

  const newUserId = res.meta.last_row_id;
  await recordAuditLog(env.DB, {
    user: { id: newUserId, name, email },
    action: isFirst ? '初期管理者を登録' : 'ユーザー登録を申請',
    category: 'security',
    target: email,
    request,
  });
  if (status === 'pending') {
    await notifyAdminsOfPendingSignup(env, new URL(request.url).origin, { name, email, user_id: rawUserId });
    return json({ pending: true, message: '登録を受け付けました。スペース管理者が承認するとログインできます。' }, 202);
  }
  const session = await createSession(env.DB, newUserId);
  const created = await env.DB.prepare(
    'SELECT id, user_id, email, name, role, avatar_color, avatar_url, created_at FROM users WHERE id = ?'
  )
    .bind(newUserId)
    .first<AuthUser>();

  return json({ user: created, token: session.token }, 201, { 'Set-Cookie': session.cookie });
});
