import { defineHandler } from 'void';
import { recordAuditLog } from '#server/audit.ts';
import { requireAdmin, randomHex, sha256Hex } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, nowSql } from '#server/http.ts';

// Generate SCIM Provisioning Bearer Token
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireAdmin(c.get('currentUser'));
  if (denied) return denied;
  const rawToken = `scim_${randomHex(24)}`;
  const hash = await sha256Hex(rawToken);
  const prefix = rawToken.slice(0, 12) + '...';
  await env.DB.prepare('UPDATE org_settings SET scim_enabled = 1, scim_token_hash = ?, scim_token_prefix = ?, updated_at = ? WHERE id = 1')
    .bind(hash, prefix, nowSql())
    .run();
  await recordAuditLog(env.DB, { user, action: 'SCIMプロビジョニングトークンを発行', category: 'security', request });
  return json({ token: rawToken, prefix }, 201);
});
