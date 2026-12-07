import { defineHandler } from 'void';
import { recordAuditLog } from '#server/audit.ts';
import { requireAuth, requireAdmin } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody, nowSql, safeJsonParse } from '#server/http.ts';
import type { OrgSettingsRow } from '#server/types.ts';

// Organization Settings: GET / PATCH /api/org
export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const row = await env.DB.prepare('SELECT * FROM org_settings WHERE id = 1').first<OrgSettingsRow>();
  if (!row) return error('組織設定が見つかりません', 404);
  return json({
    org: {
      ...row,
      ai_api_key: '',
      has_ai_api_key: !!(row.ai_api_key && row.ai_api_key.length > 0),
      resend_api_key: '',
      has_resend_api_key: !!(row.resend_api_key && row.resend_api_key.length > 0),
      sso_client_secret: '',
      has_sso_client_secret: !!(row.sso_client_secret && row.sso_client_secret.length > 0),
      scim_token_hash: '',
      has_scim_token: !!(row.scim_token_hash && row.scim_token_hash.length > 0),
      allowed_ips: safeJsonParse(row.allowed_ips_json, []),
      email_allowed_domains: safeJsonParse(row.email_allowed_domains_json, []),
    },
  });
});

export const PATCH = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireAdmin(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const updates: string[] = [];
  const params: (string | number)[] = [];

  const textCols = [
    'org_name',
    'org_domain',
    'industry',
    'timezone',
    'sso_protocol',
    'sso_provider_name',
    'sso_entity_id',
    'sso_login_url',
    'sso_certificate',
    'sso_client_id',
    'sso_token_url',
    'sso_userinfo_url',
    'email_provider',
    'ai_provider',
    'ai_api_url',
    'ai_model',
  ];
  for (const c of textCols) {
    if (body[c] !== undefined) {
      updates.push(`${c} = ?`);
      params.push(String(body[c]));
    }
  }
  if (body.ai_api_key !== undefined && String(body.ai_api_key).trim() !== '') {
    updates.push('ai_api_key = ?');
    params.push(String(body.ai_api_key).trim());
  }
  if (body.resend_api_key !== undefined && String(body.resend_api_key).trim() !== '') {
    updates.push('resend_api_key = ?');
    params.push(String(body.resend_api_key).trim());
  }
  if (body.sso_client_secret !== undefined && String(body.sso_client_secret).trim() !== '') {
    updates.push('sso_client_secret = ?');
    params.push(String(body.sso_client_secret).trim());
  }
  const boolCols = [
    'ip_restriction_enabled',
    'require_mfa',
    'sso_enabled',
    'sso_enforce',
    'scim_enabled',
    'email_restrict_content',
    'email_hide_issue_body',
    'email_hide_comment_body',
    'email_hide_attachments',
    'ai_enabled',
  ];
  for (const c of boolCols) {
    if (body[c] !== undefined) {
      updates.push(`${c} = ?`);
      params.push(body[c] ? 1 : 0);
    }
  }
  const intCols = ['session_timeout_days', 'password_min_length'];
  for (const c of intCols) {
    if (body[c] !== undefined) {
      updates.push(`${c} = ?`);
      params.push(Number(body[c]) || 8);
    }
  }
  if (body.allowed_ips !== undefined) {
    const list = Array.isArray(body.allowed_ips)
      ? body.allowed_ips
      : String(body.allowed_ips)
          .split(/[\n,]/)
          .map((s) => s.trim())
          .filter(Boolean);
    updates.push('allowed_ips_json = ?');
    params.push(JSON.stringify(list));
  }
  if (body.email_allowed_domains !== undefined) {
    const list = Array.isArray(body.email_allowed_domains)
      ? body.email_allowed_domains
      : String(body.email_allowed_domains)
          .split(/[\n,]/)
          .map((s) => s.trim())
          .filter(Boolean);
    updates.push('email_allowed_domains_json = ?');
    params.push(JSON.stringify(list));
  }

  if (updates.length > 0) {
    updates.push('updated_at = ?');
    params.push(nowSql());
    await env.DB.prepare(`UPDATE org_settings SET ${updates.join(', ')} WHERE id = 1`)
      .bind(...params)
      .run();
    await recordAuditLog(env.DB, {
      user,
      action: '組織設定を更新',
      category: 'org',
      target: Object.keys(body).join(', '),
      request,
    });
  }

  const updated = (await env.DB.prepare('SELECT * FROM org_settings WHERE id = 1').first<OrgSettingsRow>())!;
  return json({
    org: {
      ...updated,
      ai_api_key: '',
      has_ai_api_key: !!(updated.ai_api_key && updated.ai_api_key.length > 0),
      resend_api_key: '',
      has_resend_api_key: !!(updated.resend_api_key && updated.resend_api_key.length > 0),
      sso_client_secret: '',
      has_sso_client_secret: !!(updated.sso_client_secret && updated.sso_client_secret.length > 0),
      scim_token_hash: '',
      has_scim_token: !!(updated.scim_token_hash && updated.scim_token_hash.length > 0),
      allowed_ips: safeJsonParse(updated.allowed_ips_json, []),
      email_allowed_domains: safeJsonParse(updated.email_allowed_domains_json, []),
    },
  });
});
