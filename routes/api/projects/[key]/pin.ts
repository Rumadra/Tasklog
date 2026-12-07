import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';
import type { ProjectMemberRow } from '#server/types.ts';

export const POST = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, user, project } = await requireProject(c, 'NOT_FOUND');
  if (denied) return denied;
  const existing = await env.DB.prepare('SELECT pinned FROM project_members WHERE project_id = ? AND user_id = ?')
    .bind(project.id, user.id)
    .first<Pick<ProjectMemberRow, 'pinned'>>();
  const nextPin = existing ? (existing.pinned ? 0 : 1) : 1;
  await env.DB.prepare(
    `INSERT INTO project_members (project_id, user_id, role, pinned) VALUES (?, ?, 'member', ?)
       ON CONFLICT(project_id, user_id) DO UPDATE SET pinned = excluded.pinned`
  )
    .bind(project.id, user.id, nextPin)
    .run();
  return json({ pinned: nextPin });
});
