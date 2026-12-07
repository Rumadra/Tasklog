import { defineHandler } from 'void';
import { createColorOrderedResource, requireProjectAdmin } from '#server/projects.ts';

export const POST = defineHandler(async (c) =>
  createColorOrderedResource(c, await requireProjectAdmin(c, 'NOT_FOUND'), {
    table: 'issue_types',
    key: 'issueType',
    emptyNameError: '種別名を入力してください',
    defaultColor: '#7EA800',
  })
);
