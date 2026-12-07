import { defineHandler } from 'void';
import { deleteProjectResource, requireProjectAdmin } from '#server/projects.ts';

export const DELETE = defineHandler(async (c) =>
  deleteProjectResource(c, await requireProjectAdmin(c, 'NOT_FOUND'), 'project_members', { idCol: 'user_id' })
);
