import { defineHandler } from 'void';
import { recordAuditLog } from '#server/audit.ts';
import { refuseApiKey, requireAuth } from '#server/auth.ts';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { error, json } from '#server/http.ts';
import type { ApiKeyRow } from '#server/types.ts';

/** Deletes one of the caller's own keys. Another user's key answers 404 like a key that does not exist. */
export const DELETE = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  const { request, env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const keyRefused = refuseApiKey(request);
  if (keyRefused) return keyRefused;
  const key = await env.DB.prepare('SELECT id, memo FROM api_keys WHERE id = ? AND user_id = ?')
    .bind(Number(id), user.id)
    .first<Pick<ApiKeyRow, 'id' | 'memo'>>();
  if (!key) return error('APIキーが見つかりません', 404, 'NOT_FOUND');
  await env.DB.prepare('DELETE FROM api_keys WHERE id = ?').bind(key.id).run();
  await recordAuditLog(env.DB, { user, action: 'APIキーを削除', category: 'security', target: key.memo || `#${key.id}`, request });
  return json({ ok: true });
});
