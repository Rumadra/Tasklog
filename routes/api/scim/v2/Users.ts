import { defineHandler } from 'void';
import type { CloudContext } from 'void';
import { recordAuditLog } from '#server/audit.ts';
import { hashPassword, randomHex, sha256Hex } from '#server/auth.ts';
import { apiContext, apiNotFound } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import type { OrgSettingsRow, UserRow } from '#server/types.ts';

// SCIM 2.0 Provisioning Endpoint (/api/scim/v2/Users) for Okta / Entra ID / Google Workspace
async function authenticateScim(c: CloudContext): Promise<Response | null> {
  const { request, env } = apiContext(c);
  const org = await env.DB.prepare('SELECT scim_enabled, scim_token_hash FROM org_settings WHERE id = 1').first<
    Pick<OrgSettingsRow, 'scim_enabled' | 'scim_token_hash'>
  >();
  const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!org?.scim_enabled || !org.scim_token_hash || !bearer) {
    return error('SCIM authentication failed', 401);
  }
  const h = await sha256Hex(bearer);
  if (h !== org.scim_token_hash) return error('Invalid SCIM token', 401);
  return null;
}

export const GET = defineHandler(async (c) => {
  const denied = await authenticateScim(c);
  if (denied) return denied;
  const { env } = apiContext(c);
  const { results } = await env.DB.prepare('SELECT id, user_id, email, name, role, created_at FROM users ORDER BY id ASC').all<
    Pick<UserRow, 'id' | 'user_id' | 'email' | 'name' | 'role' | 'created_at'>
  >();
  return json({
    schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
    totalResults: results.length,
    Resources: results.map((u) => ({
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      id: String(u.id),
      userName: u.email,
      displayName: u.name,
      active: true,
    })),
  });
});

export const POST = defineHandler(async (c) => {
  const denied = await authenticateScim(c);
  if (denied) return denied;
  const { request, env } = apiContext(c);
  const body = await parseBody(request);
  const email = String(body.userName || body.emails?.[0]?.value || '')
    .trim()
    .toLowerCase();
  const name = String(body.displayName || body.name?.formatted || email.split('@')[0]);
  if (!email) return error('userName is required', 400);
  const uid = email
    .split('@')[0]
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 32);
  const pwHash = await hashPassword(randomHex(16));
  const res = await env.DB.prepare(
    "INSERT INTO users (user_id, email, name, password_hash, role, avatar_color, api_key) VALUES (?, ?, ?, ?, 'member', '#4CAF93', ?)"
  )
    .bind(uid, email, name, pwHash, `pk_${randomHex(20)}`)
    .run();
  await recordAuditLog(env.DB, { action: 'SCIMでユーザーをプロビジョニング', category: 'user', target: email, request });
  return json({ id: String(res.meta.last_row_id), userName: email, displayName: name, active: true }, 201);
});

// Other methods answer 401 without a valid token and the generic API 404 with one.
const otherMethod = defineHandler(async (c) => (await authenticateScim(c)) || apiNotFound(c));

export const PUT = otherMethod;
export const PATCH = otherMethod;
export const DELETE = otherMethod;
