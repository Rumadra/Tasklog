import { defineHandler } from 'void';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json } from '#server/http.ts';
import { projectFallback, requireProjectAdmin } from '#server/projects.ts';

export const DELETE = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  // Only digits name a template; anything else is an unknown path under the project.
  if (id === null) return projectFallback(c);
  const { env } = apiContext(c);
  const { denied, project } = await requireProjectAdmin(c);
  if (denied) return denied;
  const tplId = Number(id);
  // Id 0 is not an id, and this method needs one.
  if (!tplId) return apiNotFound(c);

  await env.DB.prepare('DELETE FROM issue_templates WHERE id = ? AND project_id = ?').bind(tplId, project.id).run();
  return json({ ok: true });
});
