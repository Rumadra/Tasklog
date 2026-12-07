import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { featureDisabled, requireProject, requireProjectAdmin } from '#server/projects.ts';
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
  const off = featureDisabled(project, 'git');
  if (off) return off;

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
  const { denied, user, project } = await requireProjectAdmin(c);
  if (denied) return denied;
  const off = featureDisabled(project, 'git');
  if (off) return off;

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
  // GitHub names hold only these characters. A name of dots alone is a path segment that would move the request to another address.
  const githubName = (name: string) => /^[A-Za-z0-9._-]+$/.test(name) && !/^\.+$/.test(name);
  if (!githubName(owner) || !githubName(repo)) {
    return error('owner と repo には、英数字と「.」「_」「-」だけを使えます', 400);
  }

  const webhookSecret = String(body.webhook_secret || '').trim();
  // A link with no secret of its own receives whatever the deployment-wide secret signs for the repository it names,
  // and a project admin can name a repository that belongs to another project.
  if (!webhookSecret && !(user.role === 'admin' && env.GITHUB_WEBHOOK_SECRET)) {
    return error('Webhook Secret を入力してください（省略できるのは、GITHUB_WEBHOOK_SECRET を設定した環境のスペース管理者だけです）', 400);
  }

  const res = await env.DB.prepare(
    `INSERT INTO github_repos (project_id, owner, repo, display_name, access_token, webhook_secret, default_branch, auto_close_issues, space_credentials)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      project.id,
      owner,
      repo,
      String(body.display_name || `${owner}/${repo}`),
      String(body.access_token || '').trim(),
      webhookSecret,
      String(body.default_branch || 'main').trim(),
      body.auto_close_issues === false ? 0 : 1,
      user.role === 'admin' ? 1 : 0
    )
    .run();
  const created = await env.DB.prepare(
    'SELECT id, project_id, owner, repo, display_name, default_branch, auto_close_issues, created_at FROM github_repos WHERE id = ?'
  )
    .bind(res.meta.last_row_id)
    .first<RepoSummary>();
  return json({ repo: created }, 201);
});
