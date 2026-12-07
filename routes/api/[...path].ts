import { defineHandler } from 'void';
import { apiNotFound } from '#server/context.ts';

// Any /api/ request that no route file answers, including an unsupported method on a known path.
const notFound = defineHandler((c) => apiNotFound(c));

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
