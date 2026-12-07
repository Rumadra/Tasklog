import { defineHandler } from 'void';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json, error, parseBody, nowSql } from '#server/http.ts';
import { projectFallback, requireProject } from '#server/projects.ts';
import type { DocumentRow } from '#server/types.ts';

// One document with its content. Sign-in and the project are checked before the document id.
export const GET = defineHandler(async (c) => {
  const { denied, project } = await requireProject(c, 'NOT_FOUND');
  if (denied) return denied;
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);

  const document = await apiContext(c)
    .env.DB.prepare('SELECT * FROM documents WHERE id = ? AND project_id = ?')
    .bind(Number(id), project.id)
    .first<DocumentRow>();
  if (!document) return error('ドキュメントが見つかりません', 404, 'NOT_FOUND');
  return json({ document });
});

// Id 0 is not a document: PATCH and DELETE answer it with the generic API 404.
export const PATCH = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return projectFallback(c);
  const { request, env } = apiContext(c);
  const { denied, user, project } = await requireProject(c);
  if (denied) return denied;
  const docId = Number(id);
  if (!docId) return apiNotFound(c);

  const body = await parseBody(request);
  const existing = await env.DB.prepare('SELECT * FROM documents WHERE id = ? AND project_id = ?')
    .bind(docId, project.id)
    .first<DocumentRow>();
  if (!existing) return error('ドキュメントが見つかりません', 404);
  const now = nowSql();
  await env.DB.prepare('UPDATE documents SET title = ?, content = ?, icon = ?, parent_id = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .bind(
      body.title !== undefined ? String(body.title).trim() || existing.title : existing.title,
      body.content !== undefined ? String(body.content) : existing.content,
      body.icon !== undefined ? String(body.icon) : existing.icon,
      body.parent_id !== undefined ? (body.parent_id ? Number(body.parent_id) : null) : existing.parent_id,
      user.id,
      now,
      docId
    )
    .run();
  const updated = await env.DB.prepare('SELECT * FROM documents WHERE id = ?').bind(docId).first<DocumentRow>();
  return json({ document: updated });
});

export const DELETE = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return projectFallback(c);
  const { env } = apiContext(c);
  const { denied, user, project } = await requireProject(c);
  if (denied) return denied;
  const docId = Number(id);
  if (!docId) return apiNotFound(c);

  const existing = await env.DB.prepare('SELECT id, created_by FROM documents WHERE id = ? AND project_id = ?')
    .bind(docId, project.id)
    .first<Pick<DocumentRow, 'id' | 'created_by'>>();
  if (!existing) return error('ドキュメントが見つかりません', 404);
  if (user.role === 'guest' && existing.created_by !== user.id) {
    return error('ゲストは他のメンバーが作成したドキュメントを削除できません', 403);
  }

  await env.DB.prepare('DELETE FROM documents WHERE id = ? AND project_id = ?').bind(docId, project.id).run();
  return json({ ok: true });
});
