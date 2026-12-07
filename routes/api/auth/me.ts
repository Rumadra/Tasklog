import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { bootstrapResponse } from '#server/users.ts';

export const GET = defineHandler((c) => bootstrapResponse(apiContext(c)));
