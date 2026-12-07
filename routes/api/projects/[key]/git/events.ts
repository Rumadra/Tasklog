import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, safeJsonParse } from '#server/http.ts';
import { featureDisabled, requireProject } from '#server/projects.ts';
import type { GithubEventRow } from '#server/types.ts';

// Local synced events
export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;
  const off = featureDisabled(project, 'git');
  if (off) return off;

  const { results } = await env.DB.prepare(
    `SELECT e.*, r.owner, r.repo
       FROM github_events e
       LEFT JOIN github_repos r ON r.id = e.repo_id
       WHERE e.project_id = ?
       ORDER BY e.created_at DESC LIMIT 60`
  )
    .bind(project.id)
    .all<GithubEventRow & { owner: string | null; repo: string | null }>();
  return json({
    events: results.map((e) => ({
      ...e,
      linked_issue_keys: safeJsonParse(e.linked_issue_keys_json, []),
    })),
  });
});
