import { json, error, parseBody, nowSql } from '../lib/http.js';
import { requireAuth, randomHex } from '../lib/auth.js';
import { getProjectByKeyOrId, recordActivity } from '../lib/db.js';

function normalizeFolder(p) {
  let s = String(p || '/').trim();
  if (!s.startsWith('/')) s = '/' + s;
  if (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1);
  return s.replace(/\/+/g, '/');
}

export async function handleFileRoutes(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;

  // Download attachment: GET /api/attachments/:id/download
  const dlMatch = pathname.match(/^\/api\/attachments\/(\d+)\/download$/);
  if (dlMatch && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const att = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(Number(dlMatch[1])).first();
    if (!att || att.is_folder) return error('ファイルが見つかりません', 404);

    if (!env.STORAGE) return error('R2ストレージが構成されていません', 500);
    const obj = await env.STORAGE.get(att.r2_key);
    if (!obj) return error('ストレージ上にファイルが見つかりません', 404);

    const headers = new Headers();
    headers.set('Content-Type', att.content_type || 'application/octet-stream');
    headers.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(att.filename)}`);
    return new Response(obj.body, { headers });
  }

  // Delete attachment: DELETE /api/attachments/:id
  const delMatch = pathname.match(/^\/api\/attachments\/(\d+)$/);
  if (delMatch && method === 'DELETE') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const att = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(Number(delMatch[1])).first();
    if (!att) return error('ファイルが見つかりません', 404);
    if (att.r2_key && env.STORAGE) {
      await env.STORAGE.delete(att.r2_key);
    }
    await env.DB.prepare('DELETE FROM attachments WHERE id = ?').bind(att.id).run();
    return json({ ok: true });
  }

  // Project files: /api/projects/:key/files[/folder|/upload]
  const match = pathname.match(/^\/api\/projects\/([^/]+)\/files(?:\/(folder|upload))?$/);
  if (!match) return null;

  const denied = requireAuth(user);
  if (denied) return denied;

  const project = await getProjectByKeyOrId(env.DB, decodeURIComponent(match[1]));
  if (!project) return error('プロジェクトが見つかりません', 404);
  const sub = match[2] || '';

  // List shared files in folder
  if (!sub && method === 'GET') {
    const folder = normalizeFolder(url.searchParams.get('folder') || '/');
    const { results } = await env.DB.prepare(
      `SELECT a.*, u.name as uploader_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
       WHERE a.project_id = ? AND a.is_shared_file = 1 AND a.folder_path = ?
       ORDER BY a.is_folder DESC, a.filename ASC`
    )
      .bind(project.id, folder)
      .all();
    return json({ folder, items: results || [] });
  }

  // Create folder
  if (sub === 'folder' && method === 'POST') {
    const body = await parseBody(request);
    const name = String(body.name || '').trim().replace(/[\\/]/g, '');
    if (!name) return error('フォルダ名を入力してください', 400);
    const parent = normalizeFolder(body.folder || '/');
    const res = await env.DB.prepare(
      `INSERT INTO attachments (project_id, folder_path, is_shared_file, is_folder, filename, uploaded_by, created_at)
       VALUES (?, ?, 1, 1, ?, ?, ?)`
    )
      .bind(project.id, parent, name, user.id, nowSql())
      .run();
    return json({ folder: { id: res.meta.last_row_id, filename: name, is_folder: 1, folder_path: parent } }, 201);
  }

  // Upload file (shared file, issue attachment, or wiki attachment)
  if (sub === 'upload' && method === 'POST') {
    const ct = request.headers.get('Content-Type') || '';
    let filename = 'file.bin';
    let contentType = 'application/octet-stream';
    let dataBuffer;
    let folder = '/';
    let issueId = null;
    let wikiId = null;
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
    if (!env.STORAGE) return error('R2ストレージが構成されていません', 500);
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
    }

    const created = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(res.meta.last_row_id).first();
    return json({ attachment: created }, 201);
  }

  return null;
}
