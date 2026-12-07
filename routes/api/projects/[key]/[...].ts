import { defineHandler } from 'void';
import type { CloudContext } from 'void';
import { projectFallback } from '#server/projects.ts';
import * as project from './index.ts';

// An unnamed catch-all also matches `/api/projects/:key/` (trailing slash), which is the project itself;
// every other path under `:key` falls back.
function isProjectRoot(c: CloudContext): boolean {
  return /^\/api\/projects\/[^/]+\/$/.test(new URL(c.req.url).pathname);
}

export const GET = defineHandler((c) => (isProjectRoot(c) ? project.GET(c) : projectFallback(c)));
export const PATCH = defineHandler((c) => (isProjectRoot(c) ? project.PATCH(c) : projectFallback(c)));
export const DELETE = defineHandler((c) => (isProjectRoot(c) ? project.DELETE(c) : projectFallback(c)));
export const POST = projectFallback;
export const PUT = projectFallback;
