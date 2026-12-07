import { defineHandler } from 'void';
import { hashPassword, createSession, sessionCookieHeader, randomHex } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { error, parseCookies } from '#server/http.ts';
import { AVATAR_COLORS } from '#server/users.ts';
import type { OrgSettingsRow, UserRow } from '#server/types.ts';

/** OIDC IdP token and UserInfo payloads; only the fields read below are relied on. */
type IdpJson = any;

// OIDC SSO Callback: GET /api/auth/sso/callback
export const GET = defineHandler(async (c) => {
  const { request, env, url } = apiContext(c);
  const code = url.searchParams.get('code') || '';
  const stateParam = url.searchParams.get('state') || '';
  const cookies = parseCookies(request);
  if (!code || !stateParam || cookies.tasklog_sso_state !== stateParam) {
    return error('SSO認証の検証に失敗しました (invalid state/code)', 400);
  }
  const org = await env.DB.prepare(
    'SELECT sso_enabled, sso_client_id, sso_client_secret, sso_token_url, sso_userinfo_url FROM org_settings WHERE id = 1'
  ).first<Pick<OrgSettingsRow, 'sso_enabled' | 'sso_client_id' | 'sso_client_secret' | 'sso_token_url' | 'sso_userinfo_url'>>();
  if (!org?.sso_enabled || !org.sso_token_url || !org.sso_userinfo_url) {
    return error('OIDCトークンURL / UserInfo URLが未設定です', 503);
  }
  const tokenRes = await fetch(org.sso_token_url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: `${url.origin}/api/auth/sso/callback`,
      client_id: org.sso_client_id as string,
      client_secret: org.sso_client_secret || '',
    }),
  });
  if (!tokenRes.ok) return error(`OIDCトークン取得失敗 (${tokenRes.status})`, 502);
  const tokenJson: IdpJson = await tokenRes.json();
  const uiRes = await fetch(org.sso_userinfo_url, {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  if (!uiRes.ok) return error(`OIDC UserInfo取得失敗 (${uiRes.status})`, 502);
  const profile: IdpJson = await uiRes.json();
  const email = String(profile.email || '')
    .trim()
    .toLowerCase();
  if (!email) return error('IdPからメールアドレスを取得できませんでした', 400);

  let dbUser = await env.DB.prepare('SELECT * FROM users WHERE LOWER(email) = ?').bind(email).first<UserRow>();
  if (!dbUser) {
    const uid =
      email
        .split('@')[0]
        .replace(/[^a-z0-9_.-]/g, '')
        .slice(0, 32) || `sso_${randomHex(4)}`;
    const name = String(profile.name || profile.preferred_username || uid);
    const pwHash = await hashPassword(randomHex(20));
    const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const res = await env.DB.prepare(
      "INSERT INTO users (user_id, email, name, password_hash, role, avatar_color, api_key) VALUES (?, ?, ?, ?, 'member', ?, ?)"
    )
      .bind(uid, email, name, pwHash, color, `pk_${randomHex(20)}`)
      .run();
    dbUser = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(res.meta.last_row_id).first<UserRow>();
  }
  const { token } = await createSession(env.DB, dbUser!.id);
  const headers = new Headers({ Location: '/' });
  headers.append('Set-Cookie', sessionCookieHeader(token));
  headers.append('Set-Cookie', 'tasklog_sso_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  return new Response(null, { status: 302, headers });
});
