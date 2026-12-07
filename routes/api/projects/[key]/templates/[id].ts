import { defineHandler } from 'void';
import { digitsParam } from '#server/context.ts';
import { deleteProjectResource, projectFallback, requireProjectAdmin } from '#server/projects.ts';

export const DELETE = defineHandler(async (c) => {
  if (digitsParam(c, 'id') === null) return projectFallback(c);
  return deleteProjectResource(c, await requireProjectAdmin(c), 'issue_templates', { checkZeroId: true });
});
