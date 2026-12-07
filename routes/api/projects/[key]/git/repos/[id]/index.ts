import { defineHandler } from 'void';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';

// Delete repo. Sign-in and the project are checked before the repo id.
export const DELETE = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);

  await env.DB.prepare('DELETE FROM github_repos WHERE id = ? AND project_id = ?').bind(Number(id), project.id).run();
  return json({ ok: true });
});
