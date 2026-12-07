import { defineHandler } from 'void';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { error, json, parseBody } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';
import type { GithubRepoRow } from '#server/types.ts';

// Change the settings of a linked repo. A field that is not sent keeps its value, and an empty
// token or secret clears it. Neither is ever sent back.
export const PATCH = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);

  const existing = await env.DB.prepare('SELECT * FROM github_repos WHERE id = ? AND project_id = ?')
    .bind(Number(id), project.id)
    .first<GithubRepoRow>();
  if (!existing) return error('リポジトリが見つかりません', 404, 'NOT_FOUND');

  const body = await parseBody(request);
  const text = (value: unknown, current: string | null): string => (value === undefined ? (current ?? '') : String(value ?? '').trim());
  await env.DB.prepare(
    `UPDATE github_repos SET display_name = ?, default_branch = ?, access_token = ?, webhook_secret = ?, auto_close_issues = ?
       WHERE id = ?`
  )
    .bind(
      text(body.display_name, existing.display_name) || `${existing.owner}/${existing.repo}`,
      text(body.default_branch, existing.default_branch) || existing.default_branch,
      text(body.access_token, existing.access_token),
      text(body.webhook_secret, existing.webhook_secret),
      body.auto_close_issues === undefined ? existing.auto_close_issues : body.auto_close_issues ? 1 : 0,
      existing.id
    )
    .run();
  const updated = await env.DB.prepare(
    `SELECT id, project_id, owner, repo, display_name, default_branch, auto_close_issues,
              CASE WHEN access_token != '' THEN 1 ELSE 0 END as has_token,
              CASE WHEN webhook_secret != '' THEN 1 ELSE 0 END as has_webhook_secret,
              created_at
       FROM github_repos WHERE id = ?`
  )
    .bind(existing.id)
    .first();
  return json({ repo: updated });
});

// Delete repo. Sign-in and the project are checked before the repo id.
export const DELETE = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);

  await env.DB.prepare('DELETE FROM github_repos WHERE id = ? AND project_id = ?').bind(Number(id), project.id).run();
  return json({ ok: true });
});
