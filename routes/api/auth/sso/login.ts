import { defineHandler } from 'void';
import { randomHex } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { error } from '#server/http.ts';
import type { OrgSettingsRow } from '#server/types.ts';

// OIDC SSO Login redirect: GET /api/auth/sso/login
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const org = await env.DB.prepare('SELECT sso_enabled, sso_login_url, sso_client_id FROM org_settings WHERE id = 1').first<
    Pick<OrgSettingsRow, 'sso_enabled' | 'sso_login_url' | 'sso_client_id'>
  >();
  if (!org?.sso_enabled || !org.sso_login_url || !org.sso_client_id) {
    return error(
      'SSO (OIDC) が有効化または設定されていません。組織設定からログインURLとクライアントIDを設定してください。',
      503,
      'SSO_NOT_CONFIGURED'
    );
  }
  const stateVal = randomHex(16);
  const redirectUri = `${url.origin}/api/auth/sso/callback`;
  const authUrl = new URL(org.sso_login_url);
  authUrl.searchParams.set('client_id', org.sso_client_id);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', stateVal);
  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': `tasklog_sso_state=${stateVal}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`,
    },
  });
});
