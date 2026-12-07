import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { error } from '#server/http.ts';
import type { AttachmentRow } from '#server/types.ts';

// Download attachment
export const GET = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  const { env } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const att = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(Number(id)).first<AttachmentRow>();
  if (!att || att.is_folder) return error('ファイルが見つかりません', 404);

  const obj = await env.STORAGE.get(att.r2_key!);
  if (!obj) return error('ストレージ上にファイルが見つかりません', 404);

  const headers = new Headers();
  headers.set('Content-Type', att.content_type || 'application/octet-stream');
  headers.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(att.filename)}`);
  return new Response(obj.body, { headers });
});
