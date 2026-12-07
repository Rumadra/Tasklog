import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { normalizeFolder } from '#server/files.ts';
import { json } from '#server/http.ts';
import { featureDisabled, requireProject } from '#server/projects.ts';
import type { AttachmentRow } from '#server/types.ts';

type SharedFileItem = AttachmentRow & { uploader_name: string | null };

// List shared files in folder (+ search & recently updated)
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;
  const off = featureDisabled(project, 'files');
  if (off) return off;

  const folder = normalizeFolder(url.searchParams.get('folder') || '/');
  const q = (url.searchParams.get('q') || '').trim();
  const uploaderId = url.searchParams.get('uploaderId');

  // A keyword searches every folder; without one the list shows the current folder, both narrowed to one uploader if asked.
  const where = ['a.project_id = ?', 'a.is_shared_file = 1'];
  const params: (string | number)[] = [project.id];
  if (q) {
    where.push('a.filename LIKE ?');
    params.push(`%${q}%`);
  } else {
    where.push('a.folder_path = ?');
    params.push(folder);
  }
  if (uploaderId) {
    where.push('a.uploaded_by = ?');
    params.push(Number(uploaderId));
  }
  const [itemsRes, recentRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT a.*, u.name as uploader_name
         FROM attachments a
         LEFT JOIN users u ON u.id = a.uploaded_by
         WHERE ${where.join(' AND ')}
         ORDER BY a.is_folder DESC, ${q ? 'a.created_at DESC LIMIT 100' : 'a.filename ASC'}`
    ).bind(...params),
    env.DB.prepare(
      `SELECT a.*, u.name as uploader_name
         FROM attachments a
         LEFT JOIN users u ON u.id = a.uploaded_by
         WHERE a.project_id = ? AND a.is_shared_file = 1 AND a.is_folder = 0
         ORDER BY a.created_at DESC LIMIT 8`
    ).bind(project.id),
  ]);

  return json({ folder, items: itemsRes.results as SharedFileItem[], recentFiles: recentRes.results as SharedFileItem[] });
});
