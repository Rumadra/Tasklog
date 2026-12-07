import { defineHandler } from 'void';
import { verifyHmacSha256 } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { recordActivity } from '#server/db.ts';
import { json, error, nowSql, extractIssueKeys } from '#server/http.ts';
import type { GithubRepoRow, IssueRow, StatusRow } from '#server/types.ts';

/** GitHub webhook payloads; only the fields read below are relied on. */
type GithubJson = any;

// GitHub Webhook receiver (public endpoint verified by HMAC-SHA256)
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const rawBody = await request.text();
  const eventName = request.headers.get('X-GitHub-Event') || '';
  const sig = request.headers.get('X-Hub-Signature-256') || '';
  let payload: GithubJson;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return error('Invalid JSON payload', 400);
  }

  const fullName = payload?.repository?.full_name || '';
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) return json({ ok: true, ignored: true });

  const { results: matchedRepos } = await env.DB.prepare(
    'SELECT * FROM github_repos WHERE LOWER(owner) = LOWER(?) AND LOWER(repo) = LOWER(?)'
  )
    .bind(owner, repo)
    .all<GithubRepoRow>();

  if (matchedRepos.length === 0) {
    return json({ ok: true, matched: 0 });
  }

  let processed = 0;
  for (const repoRow of matchedRepos) {
    const secret = repoRow.webhook_secret || env.GITHUB_WEBHOOK_SECRET || '';
    if (secret) {
      const valid = await verifyHmacSha256(secret, rawBody, sig);
      if (!valid) return error('Invalid webhook signature', 401);
    }

    const closedStatus = await env.DB.prepare(
      'SELECT id FROM statuses WHERE project_id = ? AND is_closed = 1 ORDER BY display_order DESC LIMIT 1'
    )
      .bind(repoRow.project_id)
      .first<Pick<StatusRow, 'id'>>();

    const processLinkedIssues = async (text: string, eventLabel: string, urlLink: string, allowAutoClose: boolean) => {
      const keys = extractIssueKeys(text);
      if (keys.length === 0) return [];
      const linked: string[] = [];
      for (const key of keys) {
        const issue = await env.DB.prepare(
          'SELECT id, issue_key, status_id FROM issues WHERE project_id = ? AND UPPER(issue_key) = UPPER(?)'
        )
          .bind(repoRow.project_id, key)
          .first<Pick<IssueRow, 'id' | 'issue_key' | 'status_id'>>();
        if (!issue) continue;
        linked.push(issue.issue_key);
        const shouldClose =
          allowAutoClose &&
          repoRow.auto_close_issues &&
          closedStatus &&
          new RegExp(`(?:fix(?:es|ed)?|close(?:s|d)?|resolve(?:s|d)?)\\s+#?${issue.issue_key}\\b`, 'i').test(text);

        const commentBody = `**GitHub ${eventLabel}**: ${urlLink ? `[詳細を見る](${urlLink})` : ''}\n> ${text.slice(0, 300)}`;
        const changeLog: { field: string; label: string; old: string; new: string }[] = [];
        if (shouldClose && issue.status_id !== closedStatus.id) {
          await env.DB.prepare('UPDATE issues SET status_id = ?, updated_at = ? WHERE id = ?')
            .bind(closedStatus.id, nowSql(), issue.id)
            .run();
          changeLog.push({ field: 'status_id', label: '状態', old: '自動更新前', new: '完了 (GitHub連携)' });
        }
        await env.DB.prepare(
          'INSERT INTO issue_comments (issue_id, content, change_log_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
          .bind(issue.id, commentBody, JSON.stringify(changeLog), nowSql(), nowSql())
          .run();
      }
      return linked;
    };

    if (eventName === 'push' && Array.isArray(payload.commits)) {
      for (const c of payload.commits) {
        const msg = c.message || '';
        const linked = await processLinkedIssues(msg, `Commit \`${(c.id || '').slice(0, 7)}\``, c.url || '', true);
        await env.DB.prepare(
          `INSERT INTO github_events (project_id, repo_id, event_type, title, body, author, url, sha, state, linked_issue_keys_json, created_at)
             VALUES (?, ?, 'push', ?, ?, ?, ?, ?, 'pushed', ?, ?)`
        )
          .bind(
            repoRow.project_id,
            repoRow.id,
            msg.split('\n')[0].slice(0, 200),
            msg,
            c.author?.name || payload.pusher?.name || 'github',
            c.url || '',
            (c.id || '').slice(0, 12),
            JSON.stringify(linked),
            nowSql()
          )
          .run();
        await recordActivity(env.DB, {
          projectId: repoRow.project_id,
          type: 12,
          content: {
            repo: `${owner}/${repo}`,
            branch: (payload.ref || '').replace('refs/heads/', ''),
            sha: (c.id || '').slice(0, 7),
            message: msg.split('\n')[0],
            url: c.url || '',
            linked_issues: linked,
          },
        });
        processed++;
      }
    } else if (eventName === 'pull_request' && payload.pull_request) {
      const pr = payload.pull_request;
      const action = payload.action || 'opened';
      const state = pr.merged ? 'merged' : pr.state || 'open';
      const text = `${pr.title || ''} ${pr.body || ''} ${pr.head?.ref || ''}`;
      const linked = await processLinkedIssues(text, `PR #${pr.number} (${state})`, pr.html_url || '', state === 'merged');
      await env.DB.prepare(
        `INSERT INTO github_events (project_id, repo_id, event_type, ref_number, title, body, author, url, sha, state, linked_issue_keys_json, created_at)
           VALUES (?, ?, 'pull_request', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          repoRow.project_id,
          repoRow.id,
          pr.number,
          pr.title || '',
          (pr.body || '').slice(0, 500),
          pr.user?.login || 'github',
          pr.html_url || '',
          (pr.head?.sha || '').slice(0, 12),
          state,
          JSON.stringify(linked),
          nowSql()
        )
        .run();
      await recordActivity(env.DB, {
        projectId: repoRow.project_id,
        type: action === 'opened' ? 18 : 19,
        content: {
          repo: `${owner}/${repo}`,
          number: pr.number,
          title: pr.title,
          state,
          action,
          url: pr.html_url || '',
          linked_issues: linked,
        },
      });
      processed++;
    }
  }

  return json({ ok: true, processed });
});
