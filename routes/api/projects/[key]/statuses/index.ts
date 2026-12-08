import { defineHandler } from 'void';
import { createColorOrderedResource, requireProjectAdmin } from '#server/projects.ts';

export const POST = defineHandler(async (c) =>
  createColorOrderedResource(c, await requireProjectAdmin(c, 'NOT_FOUND'), {
    table: 'statuses',
    key: 'status',
    emptyNameError: '状態名を入力してください',
    defaultColor: '#3E63DD',
    withClosed: true,
  })
);
