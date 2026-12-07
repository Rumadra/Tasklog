import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { normalizeFolder } from '#server/files.ts';
import { json, error, parseBody } from '#server/http.ts';
import type { AttachmentRow } from '#server/types.ts';

// Update / Rename / Move attachment
export const PATCH = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  const { request, env } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const att = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(Number(id)).first<AttachmentRow>();
  if (!att) return error('ファイルが見つかりません', 404);
  const body = await parseBody(request);
  const nextName = body.filename !== undefined ? String(body.filename).trim().replace(/[\\/]/g, '') || att.filename : att.filename;
  const nextFolder = body.folder_path !== undefined ? normalizeFolder(body.folder_path) : att.folder_path;
  await env.DB.prepare('UPDATE attachments SET filename = ?, folder_path = ? WHERE id = ?').bind(nextName, nextFolder, att.id).run();
  const updated = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(att.id).first<AttachmentRow>();
  return json({ attachment: updated });
});

// Delete attachment
export const DELETE = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  const { env } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const att = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(Number(id)).first<AttachmentRow>();
  if (!att) return error('ファイルが見つかりません', 404);
  if (att.r2_key) {
    await env.STORAGE.delete(att.r2_key);
  }
  await env.DB.prepare('DELETE FROM attachments WHERE id = ?').bind(att.id).run();
  return json({ ok: true });
});
