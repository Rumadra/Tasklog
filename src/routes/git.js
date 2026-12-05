import { json, error, parseBody, nowSql, extractIssueKeys, safeJsonParse } from '../lib/http.js';
import { requireAuth, verifyHmacSha256 } from '../lib/auth.js';
import { getProjectByKeyOrId, recordActivity } from '../lib/db.js';

async function githubFetch(path, token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Tasklog-Worker/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (!res.ok) {
    const text = await res.text();
    return { ok: false, status: res.status, error: text.slice(0, 300) };
  }
  return { ok: true, status: res.status, data: await res.json() };
}

async function resolveToken(env, repoRow) {
  if (repoRow?.access_token) return repoRow.access_token;
  const space = await env.DB.prepare('SELECT github_default_token FROM space_settings WHERE id = 1').first();
  if (space?.github_default_token) return space.github_default_token;
  return env.GITHUB_TOKEN || '';
}

export async function handleGitRoutes(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;

  // GitHub Webhook receiver (public endpoint verified by HMAC-SHA256)
  if (pathname === '/api/webhooks/github' && method === 'POST') {
    const rawBody = await request.text();
    const eventName = request.headers.get('X-GitHub-Event') || '';
    const sig = request.headers.get('X-Hub-Signature-256') || '';
    let payload;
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
      .all();

    if (!matchedRepos || matchedRepos.length === 0) {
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
        .first();

      const processLinkedIssues = async (text, eventLabel, urlLink, allowAutoClose) => {
        const keys = extractIssueKeys(text);
        if (keys.length === 0) return [];
        const linked = [];
        for (const key of keys) {
          const issue = await env.DB.prepare('SELECT id, issue_key, status_id FROM issues WHERE project_id = ? AND UPPER(issue_key) = UPPER(?)')
            .bind(repoRow.project_id, key)
            .first();
          if (!issue) continue;
          linked.push(issue.issue_key);
          const shouldClose =
            allowAutoClose &&
            repoRow.auto_close_issues &&
            closedStatus &&
            new RegExp(`(?:fix(?:es|ed)?|close(?:s|d)?|resolve(?:s|d)?)\\s+#?${issue.issue_key}\\b`, 'i').test(text);

          const commentBody = `**GitHub ${eventLabel}**: ${urlLink ? `[詳細を見る](${urlLink})` : ''}\n> ${text.slice(0, 300)}`;
          const changeLog = [];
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
        const linked = await processLinkedIssues(
          text,
          `PR #${pr.number} (${state})`,
          pr.html_url || '',
          state === 'merged'
        );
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
  }

  // Project Git routes: /api/projects/:key/git/...
  const match = pathname.match(/^\/api\/projects\/([^/]+)\/git(?:\/(.*))?$/);
  if (!match) return null;

  const denied = requireAuth(user);
  if (denied) return denied;

  const project = await getProjectByKeyOrId(env.DB, decodeURIComponent(match[1]));
  if (!project) return error('プロジェクトが見つかりません', 404);
  const sub = match[2] || '';

  // List repos
  if (sub === 'repos' && method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT id, project_id, owner, repo, display_name, default_branch, auto_close_issues,
              CASE WHEN access_token != '' THEN 1 ELSE 0 END as has_token,
              CASE WHEN webhook_secret != '' THEN 1 ELSE 0 END as has_webhook_secret,
              created_at
       FROM github_repos WHERE project_id = ? ORDER BY id ASC`
    )
      .bind(project.id)
      .all();
    return json({ repos: results || [] });
  }

  // Add GitHub repo
  if (sub === 'repos' && method === 'POST') {
    const body = await parseBody(request);
    let owner = String(body.owner || '').trim();
    let repo = String(body.repo || '').trim();
    if (!owner && body.full_name && body.full_name.includes('/')) {
      [owner, repo] = body.full_name.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').split('/');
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
      .first();
    return json({ repo: created }, 201);
  }

  // Delete repo
  const delRepoMatch = sub.match(/^repos\/(\d+)$/);
  if (delRepoMatch && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM github_repos WHERE id = ? AND project_id = ?')
      .bind(Number(delRepoMatch[1]), project.id)
      .run();
    return json({ ok: true });
  }

  // Local synced events
  if (sub === 'events' && method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT e.*, r.owner, r.repo
       FROM github_events e
       LEFT JOIN github_repos r ON r.id = e.repo_id
       WHERE e.project_id = ?
       ORDER BY e.created_at DESC LIMIT 60`
    )
      .bind(project.id)
      .all();
    return json({
      events: (results || []).map((e) => ({
        ...e,
        linked_issue_keys: safeJsonParse(e.linked_issue_keys_json, []),
      })),
    });
  }

  // Live GitHub API proxy for a connected repo: /repos/:id/(pulls|commits|branches|tags|contents)
  const proxyMatch = sub.match(/^repos\/(\d+)\/(pulls|commits|branches|tags|contents)$/);
  if (proxyMatch && method === 'GET') {
    const repoId = Number(proxyMatch[1]);
    const resource = proxyMatch[2];
    const repoRow = await env.DB.prepare('SELECT * FROM github_repos WHERE id = ? AND project_id = ?')
      .bind(repoId, project.id)
      .first();
    if (!repoRow) return error('連携リポジトリが見つかりません', 404);

    const token = await resolveToken(env, repoRow);
    let ghPath = `/repos/${encodeURIComponent(repoRow.owner)}/${encodeURIComponent(repoRow.repo)}`;
    if (resource === 'pulls') {
      const state = url.searchParams.get('state') || 'open';
      ghPath += `/pulls?state=${encodeURIComponent(state)}&per_page=30`;
    } else if (resource === 'commits') {
      const sha = url.searchParams.get('sha') || repoRow.default_branch || 'main';
      ghPath += `/commits?sha=${encodeURIComponent(sha)}&per_page=30`;
    } else if (resource === 'branches') {
      ghPath += '/branches?per_page=50';
    } else if (resource === 'tags') {
      ghPath += '/tags?per_page=50';
    } else if (resource === 'contents') {
      const filePath = (url.searchParams.get('path') || '').replace(/^\/+/, '');
      const ref = url.searchParams.get('ref') || repoRow.default_branch || 'main';
      ghPath += `/contents/${filePath ? filePath.split('/').map(encodeURIComponent).join('/') : ''}?ref=${encodeURIComponent(ref)}`;
    }

    try {
      const res = await githubFetch(ghPath, token);
      if (!res.ok) {
        // Fallback to local webhook events for pulls/commits if GitHub API is unreachable or rate-limited
        if (resource === 'pulls' || resource === 'commits') {
          const evType = resource === 'pulls' ? 'pull_request' : 'push';
          const { results: localEvents } = await env.DB.prepare(
            'SELECT * FROM github_events WHERE repo_id = ? AND event_type = ? ORDER BY created_at DESC LIMIT 30'
          )
            .bind(repoRow.id, evType)
            .all();
          return json({
            source: 'local_cache',
            github_error: `GitHub API (${res.status}): ${res.error}`,
            items: (localEvents || []).map((e) => ({
              ...e,
              linked_issue_keys: safeJsonParse(e.linked_issue_keys_json, []),
            })),
          });
        }
        return json({ source: 'error', github_error: `GitHub API (${res.status}): ${res.error}`, items: [] });
      }

      const data = res.data;
      if (resource === 'pulls' && Array.isArray(data)) {
        const items = data.map((pr) => ({
          number: pr.number,
          title: pr.title,
          state: pr.merged_at ? 'merged' : pr.state,
          user: pr.user?.login || '',
          user_avatar: pr.user?.avatar_url || '',
          assignee: pr.assignee?.login || '',
          head: pr.head?.ref || '',
          base: pr.base?.ref || '',
          url: pr.html_url,
          created_at: pr.created_at,
          updated_at: pr.updated_at,
          linked_issue_keys: extractIssueKeys(`${pr.title} ${pr.head?.ref || ''} ${pr.body || ''}`),
        }));
        return json({ source: 'github', items });
      }

      if (resource === 'commits' && Array.isArray(data)) {
        const items = data.map((c) => ({
          sha: (c.sha || '').slice(0, 7),
          full_sha: c.sha,
          message: c.commit?.message || '',
          author: c.commit?.author?.name || c.author?.login || '',
          author_avatar: c.author?.avatar_url || '',
          date: c.commit?.author?.date || '',
          url: c.html_url,
          linked_issue_keys: extractIssueKeys(c.commit?.message || ''),
        }));
        return json({ source: 'github', items });
      }

      return json({ source: 'github', items: data });
    } catch (err) {
      return json({ source: 'offline', github_error: err.message, items: [] });
    }
  }

  return null;
}
