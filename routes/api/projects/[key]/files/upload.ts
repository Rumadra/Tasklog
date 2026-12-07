import { defineHandler } from 'void';
import { randomHex } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { recordActivity } from '#server/db.ts';
import { normalizeFolder } from '#server/files.ts';
import { json, error, parseBody, nowSql } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';
import { dispatchProjectWebhooks } from '#server/webhooks.ts';
import type { AttachmentRow } from '#server/types.ts';

// Upload file (shared file, issue attachment, or wiki attachment)
export const POST = defineHandler(async (c) => {
  const { request, env, ctx } = apiContext(c);
  const { denied, user, project } = await requireProject(c);
  if (denied) return denied;

  const ct = request.headers.get('Content-Type') || '';
  let filename = 'file.bin';
  let contentType = 'application/octet-stream';
  let dataBuffer: ArrayBuffer;
  let folder = '/';
  let issueId: number | null = null;
  let wikiId: number | null = null;
  let isShared = 1;

  if (ct.includes('multipart/form-data')) {
    const fd = await request.formData();
    const file = fd.get('file');
    if (!file || typeof file === 'string') return error('ファイルを選択してください', 400);
    filename = file.name || 'upload.bin';
    contentType = file.type || 'application/octet-stream';
    dataBuffer = await file.arrayBuffer();
    folder = normalizeFolder(fd.get('folder') || '/');
    if (fd.get('issue_id')) {
      issueId = Number(fd.get('issue_id'));
      isShared = 0;
    }
    if (fd.get('wiki_id')) {
      wikiId = Number(fd.get('wiki_id'));
      isShared = 0;
    }
  } else {
    const body = await parseBody(request);
    if (!body.filename || !body.content_base64) return error('filename と content_base64 が必要です', 400);
    filename = String(body.filename);
    contentType = String(body.content_type || 'application/octet-stream');
    const bin = atob(body.content_base64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    dataBuffer = arr.buffer;
    folder = normalizeFolder(body.folder || '/');
    if (body.issue_id) {
      issueId = Number(body.issue_id);
      isShared = 0;
    }
    if (body.wiki_id) {
      wikiId = Number(body.wiki_id);
      isShared = 0;
    }
  }

  if (dataBuffer.byteLength > 25 * 1024 * 1024) {
    return error('ファイルサイズは25MB以下にしてください', 413);
  }

  const r2Key = `${project.project_key}/${Date.now()}-${randomHex(6)}-${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  await env.STORAGE.put(r2Key, dataBuffer, { httpMetadata: { contentType } });

  const res = await env.DB.prepare(
    `INSERT INTO attachments (project_id, issue_id, wiki_id, folder_path, is_shared_file, is_folder, filename, content_type, size_bytes, r2_key, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
  )
    .bind(project.id, issueId, wikiId, folder, isShared, filename, contentType, dataBuffer.byteLength, r2Key, user.id, nowSql())
    .run();

  if (isShared) {
    await recordActivity(env.DB, {
      projectId: project.id,
      type: 8,
      content: { filename, folder },
      userId: user.id,
    });
    dispatchProjectWebhooks(env, ctx, {
      projectId: project.id,
      event: 'file.uploaded',
      actor: user,
      payload: { filename, folder, size_bytes: dataBuffer.byteLength },
    });
  }

  const created = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(res.meta.last_row_id).first<AttachmentRow>();
  return json({ attachment: created }, 201);
});
