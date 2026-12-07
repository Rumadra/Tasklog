import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';
import type { GithubRepoRow } from '#server/types.ts';

type RepoSummary = Pick<
  GithubRepoRow,
  'id' | 'project_id' | 'owner' | 'repo' | 'display_name' | 'default_branch' | 'auto_close_issues' | 'created_at'
>;

// List repos
export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const { results } = await env.DB.prepare(
    `SELECT id, project_id, owner, repo, display_name, default_branch, auto_close_issues,
              CASE WHEN access_token != '' THEN 1 ELSE 0 END as has_token,
              CASE WHEN webhook_secret != '' THEN 1 ELSE 0 END as has_webhook_secret,
              created_at
       FROM github_repos WHERE project_id = ? ORDER BY id ASC`
  )
    .bind(project.id)
    .all<RepoSummary & { has_token: number; has_webhook_secret: number }>();
  return json({ repos: results });
});

// Add GitHub repo
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const body = await parseBody(request);
  let owner = String(body.owner || '').trim();
  let repo = String(body.repo || '').trim();
  if (!owner && body.full_name && body.full_name.includes('/')) {
    [owner, repo] = body.full_name
      .replace(/^https?:\/\/github\.com\//, '')
      .replace(/\.git$/, '')
      .split('/');
  }
  if (!owner || !repo) return error('GitHubの owner と repo（例: your-org/your-repo）を入力してください', 400);

  const res = await env.DB.prepare(
    `INSERT INTO github_repos (project_id, owner, repo, display_name, access_token, webhook_secret, default_branch, auto_close_issues)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      project.id,
      owner,
      repo,
      String(body.display_name || `${owner}/${repo}`),
      String(body.access_token || '').trim(),
      String(body.webhook_secret || '').trim(),
      String(body.default_branch || 'main').trim(),
      body.auto_close_issues === false ? 0 : 1
    )
    .run();
  const created = await env.DB.prepare(
    'SELECT id, project_id, owner, repo, display_name, default_branch, auto_close_issues, created_at FROM github_repos WHERE id = ?'
  )
    .bind(res.meta.last_row_id)
    .first<RepoSummary>();
  return json({ repo: created }, 201);
});
