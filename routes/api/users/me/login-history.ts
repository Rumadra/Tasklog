import { defineHandler } from 'void';
import { requireAuth, sqlTime } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json } from '#server/http.ts';
import type { AuditLogRow } from '#server/types.ts';

const HISTORY_DAYS = 30;

/** The caller's sign-in, failed sign-in and sign-out events of the last 30 days, newest first. */
export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const since = sqlTime(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000);
  const { results } = await env.DB.prepare(
    "SELECT * FROM audit_logs WHERE actor_id = ? AND category = 'auth' AND created_at >= ? ORDER BY created_at DESC, id DESC LIMIT 500"
  )
    .bind(user.id, since)
    .all<AuditLogRow>();
  return json({
    events: results.map((row) => ({
      id: row.id,
      action: row.action,
      ip_address: row.ip_address,
      user_agent: row.user_agent,
      location: row.location,
      created_at: row.created_at,
    })),
  });
});
