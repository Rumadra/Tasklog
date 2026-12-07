import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { importTasklogBundle } from '#server/import-export.ts';
import type { ImportedProject } from '#server/import-export.ts';
import type { RequestBody } from '#server/types.ts';

// Import portable JSON bundle (single project OR multi-project space bundle from Chrome Extension / CLI)
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  // A JSON `null` is a body too, and `parseBody` passes it through.
  const body = (await parseBody(request)) as RequestBody | null;
  if (!body) return error('有効なTasklog/BacklogエクスポートJSONを指定してください', 400);
  try {
    if (Array.isArray(body.projects) && body.projects.length > 0) {
      const results: ImportedProject[] = [];
      for (const projBundle of body.projects) {
        results.push(await importTasklogBundle(env.DB, user.id, projBundle));
      }
      return json({ ok: true, multiProject: true, projects: results }, 201);
    }
    if (!body.project) {
      return error('有効なTasklog/BacklogエクスポートJSONを指定してください', 400);
    }
    const result = await importTasklogBundle(env.DB, user.id, body);
    return json({ ok: true, ...result }, 201);
  } catch (e) {
    return error((e as Error).message, 400, 'IMPORT_FAILED');
  }
});
