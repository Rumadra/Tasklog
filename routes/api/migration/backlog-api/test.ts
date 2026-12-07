import { defineHandler } from 'void';
import { requireNonGuest } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { backlogGet, normalizeBacklogDomain } from '#server/import-export.ts';
import type { BacklogJson } from '#server/import-export.ts';

// Test Backlog API v2 connection & list projects
export const POST = defineHandler(async (c) => {
  const { request } = apiContext(c);
  const { denied } = requireNonGuest(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const domain = normalizeBacklogDomain(body.domain);
  const apiKey = String(body.apiKey || '').trim();
  if (!domain || !apiKey) return error('Backlogドメイン（例: xxx.backlog.jp）とAPIキーを入力してください', 400);

  try {
    const [space, projects] = await Promise.all([backlogGet(domain, '/space', apiKey), backlogGet(domain, '/projects', apiKey)]);
    return json({
      space,
      projects: (projects || []).map((p: BacklogJson) => ({
        id: p.id,
        projectKey: p.projectKey,
        name: p.name,
        archived: p.archived,
      })),
    });
  } catch (e) {
    return error((e as Error).message, 400, 'BACKLOG_API_ERROR');
  }
});
