import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { normalizeFolder } from '#server/files.ts';
import { json } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';
import type { AttachmentRow } from '#server/types.ts';

type SharedFileItem = AttachmentRow & { uploader_name: string | null };

// List shared files in folder (+ search & recently updated)
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const folder = normalizeFolder(url.searchParams.get('folder') || '/');
  const q = (url.searchParams.get('q') || '').trim();
  const uploaderId = url.searchParams.get('uploaderId');

  let itemsRes;
  if (q || uploaderId) {
    const where = ['a.project_id = ?', 'a.is_shared_file = 1'];
    const params: (string | number)[] = [project.id];
    if (q) {
      where.push('a.filename LIKE ?');
      params.push(`%${q}%`);
    }
    if (uploaderId) {
      where.push('a.uploaded_by = ?');
      params.push(Number(uploaderId));
    }
    itemsRes = await env.DB.prepare(
      `SELECT a.*, u.name as uploader_name
         FROM attachments a
         LEFT JOIN users u ON u.id = a.uploaded_by
         WHERE ${where.join(' AND ')}
         ORDER BY a.is_folder DESC, a.created_at DESC LIMIT 100`
    )
      .bind(...params)
      .all<SharedFileItem>();
  } else {
    itemsRes = await env.DB.prepare(
      `SELECT a.*, u.name as uploader_name
         FROM attachments a
         LEFT JOIN users u ON u.id = a.uploaded_by
         WHERE a.project_id = ? AND a.is_shared_file = 1 AND a.folder_path = ?
         ORDER BY a.is_folder DESC, a.filename ASC`
    )
      .bind(project.id, folder)
      .all<SharedFileItem>();
  }

  const recentRes = await env.DB.prepare(
    `SELECT a.*, u.name as uploader_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
       WHERE a.project_id = ? AND a.is_shared_file = 1 AND a.is_folder = 0
       ORDER BY a.created_at DESC LIMIT 8`
  )
    .bind(project.id)
    .all<SharedFileItem>();

  return json({ folder, items: itemsRes.results, recentFiles: recentRes.results });
});
