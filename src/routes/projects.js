import { json, error, parseBody, sanitizeProjectKey, nowSql, safeJsonParse } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { initProjectDefaults, getProjectByKeyOrId } from '../lib/db.js';

export async function handleProjectRoutes(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;

  if (pathname === '/api/projects' && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;

    const sql =
      user.role === 'admin'
        ? `SELECT p.*, COALESCE(pm.pinned, 0) as pinned,
                  (SELECT COUNT(*) FROM issues i LEFT JOIN statuses s ON s.id = i.status_id WHERE i.project_id = p.id AND COALESCE(s.is_closed, 0) = 0) as open_issues,
                  (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id) as total_issues
           FROM projects p
           LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
           WHERE p.archived = 0
           ORDER BY pinned DESC, p.created_at ASC`
        : `SELECT p.*, pm.pinned,
                  (SELECT COUNT(*) FROM issues i LEFT JOIN statuses s ON s.id = i.status_id WHERE i.project_id = p.id AND COALESCE(s.is_closed, 0) = 0) as open_issues,
                  (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id) as total_issues
           FROM projects p
           JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
           WHERE p.archived = 0
           ORDER BY pm.pinned DESC, p.created_at ASC`;

    const { results } = await env.DB.prepare(sql).bind(user.id).all();
    return json({ projects: results || [] });
  }

  if (pathname === '/api/projects' && method === 'POST') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const body = await parseBody(request);
    const name = String(body.name || '').trim();
    const projectKey = sanitizeProjectKey(body.project_key || body.projectKey);
    if (!name || !projectKey || projectKey.length < 2) {
      return error('プロジェクト名と2文字以上の英大文字プロジェクトキーを入力してください', 400);
    }

    const exists = await env.DB.prepare('SELECT id FROM projects WHERE UPPER(project_key) = UPPER(?)')
      .bind(projectKey)
      .first();
    if (exists) return error(`プロジェクトキー ${projectKey} は既に使用されています`, 409);

    const colors = ['#4CAF93', '#4488C5', '#FF9200', '#7EA800', '#E86C9A', '#6B84B3', '#9C6ADE'];
    const iconColor = body.icon_color || colors[Math.floor(Math.random() * colors.length)];

    const res = await env.DB.prepare(
      `INSERT INTO projects (project_key, name, description, icon_color, chart_enabled, subtasking_enabled, wiki_enabled, files_enabled, git_enabled, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        projectKey,
        name,
        String(body.description || ''),
        iconColor,
        body.chart_enabled === false ? 0 : 1,
        body.subtasking_enabled === false ? 0 : 1,
        body.wiki_enabled === false ? 0 : 1,
        body.files_enabled === false ? 0 : 1,
        body.git_enabled === false ? 0 : 1,
        user.id
      )
      .run();

    const projectId = res.meta.last_row_id;
    await initProjectDefaults(env.DB, projectId, user.id, name);

    const project = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(projectId).first();
    return json({ project }, 201);
  }

  // Match /api/projects/:key and sub-resources
  const projMatch = pathname.match(/^\/api\/projects\/([^/]+)(?:\/(.*))?$/);
  if (!projMatch) return null;

  const denied = requireAuth(user);
  if (denied) return denied;

  const projectKey = decodeURIComponent(projMatch[1]);
  const sub = projMatch[2] || '';
  const project = await getProjectByKeyOrId(env.DB, projectKey);
  if (!project) return error('プロジェクトが見つかりません', 404, 'NOT_FOUND');

  // GET /api/projects/:key
  if (!sub && method === 'GET') {
    const [issueTypes, statuses, categories, milestones, members, customFields, githubRepos, pm] = await Promise.all([
      env.DB.prepare('SELECT * FROM issue_types WHERE project_id = ? ORDER BY display_order ASC, id ASC').bind(project.id).all(),
      env.DB.prepare('SELECT * FROM statuses WHERE project_id = ? ORDER BY display_order ASC, id ASC').bind(project.id).all(),
      env.DB.prepare('SELECT * FROM categories WHERE project_id = ? ORDER BY name ASC').bind(project.id).all(),
      env.DB.prepare('SELECT * FROM milestones WHERE project_id = ? ORDER BY display_order ASC, release_due_date ASC, id ASC').bind(project.id).all(),
      env.DB.prepare(
        `SELECT u.id, u.user_id, u.name, u.email, u.avatar_color, u.avatar_url, pm.role, pm.pinned
         FROM project_members pm JOIN users u ON u.id = pm.user_id
         WHERE pm.project_id = ? ORDER BY u.name ASC`
      ).bind(project.id).all(),
      env.DB.prepare('SELECT * FROM custom_fields WHERE project_id = ? ORDER BY display_order ASC, id ASC').bind(project.id).all(),
      env.DB.prepare("SELECT id, project_id, owner, repo, display_name, default_branch, auto_close_issues, CASE WHEN access_token != '' THEN 1 ELSE 0 END as has_token, created_at FROM github_repos WHERE project_id = ? ORDER BY id ASC").bind(project.id).all(),
      env.DB.prepare('SELECT pinned FROM project_members WHERE project_id = ? AND user_id = ?').bind(project.id, user.id).first(),
    ]);

    return json({
      project: { ...project, pinned: pm?.pinned || 0 },
      issueTypes: issueTypes.results || [],
      statuses: statuses.results || [],
      categories: categories.results || [],
      milestones: milestones.results || [],
      members: members.results || [],
      customFields: (customFields.results || []).map((cf) => ({
        ...cf,
        options: safeJsonParse(cf.options_json, []),
      })),
      githubRepos: githubRepos.results || [],
    });
  }

  // PATCH /api/projects/:key
  if (!sub && method === 'PATCH') {
    const body = await parseBody(request);
    const fields = [];
    const vals = [];
    for (const col of ['name', 'description', 'icon_color']) {
      if (body[col] !== undefined) {
        fields.push(`${col} = ?`);
        vals.push(String(body[col]));
      }
    }
    for (const col of ['chart_enabled', 'subtasking_enabled', 'wiki_enabled', 'files_enabled', 'git_enabled', 'archived']) {
      if (body[col] !== undefined) {
        fields.push(`${col} = ?`);
        vals.push(body[col] ? 1 : 0);
      }
    }
    if (fields.length > 0) {
      fields.push('updated_at = ?');
      vals.push(nowSql());
      vals.push(project.id);
      await env.DB.prepare(`UPDATE projects SET ${fields.join(', ')} WHERE id = ?`).bind(...vals).run();
    }
    const updated = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(project.id).first();
    return json({ project: updated });
  }

  // DELETE /api/projects/:key
  if (!sub && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(project.id).run();
    return json({ ok: true });
  }

  // POST /api/projects/:key/pin
  if (sub === 'pin' && method === 'POST') {
    const existing = await env.DB.prepare('SELECT pinned FROM project_members WHERE project_id = ? AND user_id = ?')
      .bind(project.id, user.id)
      .first();
    const nextPin = existing ? (existing.pinned ? 0 : 1) : 1;
    await env.DB.prepare(
      `INSERT INTO project_members (project_id, user_id, role, pinned) VALUES (?, ?, 'member', ?)
       ON CONFLICT(project_id, user_id) DO UPDATE SET pinned = excluded.pinned`
    )
      .bind(project.id, user.id, nextPin)
      .run();
    return json({ pinned: nextPin });
  }

  // Issue Types CRUD
  if (sub === 'issue-types' && method === 'POST') {
    const body = await parseBody(request);
    if (!body.name) return error('種別名を入力してください', 400);
    const maxOrd = await env.DB.prepare('SELECT COALESCE(MAX(display_order), 0) as m FROM issue_types WHERE project_id = ?').bind(project.id).first();
    const res = await env.DB.prepare('INSERT INTO issue_types (project_id, name, color, display_order) VALUES (?, ?, ?, ?)')
      .bind(project.id, String(body.name).trim(), body.color || '#7EA800', (maxOrd?.m || 0) + 1)
      .run();
    return json({ issueType: { id: res.meta.last_row_id, project_id: project.id, name: body.name, color: body.color || '#7EA800' } }, 201);
  }
  const itDel = sub.match(/^issue-types\/(\d+)$/);
  if (itDel && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM issue_types WHERE id = ? AND project_id = ?').bind(Number(itDel[1]), project.id).run();
    return json({ ok: true });
  }

  // Statuses CRUD
  if (sub === 'statuses' && method === 'POST') {
    const body = await parseBody(request);
    if (!body.name) return error('状態名を入力してください', 400);
    const maxOrd = await env.DB.prepare('SELECT COALESCE(MAX(display_order), 0) as m FROM statuses WHERE project_id = ?').bind(project.id).first();
    const res = await env.DB.prepare('INSERT INTO statuses (project_id, name, color, display_order, is_closed) VALUES (?, ?, ?, ?, ?)')
      .bind(project.id, String(body.name).trim(), body.color || '#4488C5', (maxOrd?.m || 0) + 1, body.is_closed ? 1 : 0)
      .run();
    return json({ status: { id: res.meta.last_row_id, project_id: project.id, name: body.name, color: body.color || '#4488C5', is_closed: body.is_closed ? 1 : 0 } }, 201);
  }
  const stDel = sub.match(/^statuses\/(\d+)$/);
  if (stDel && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM statuses WHERE id = ? AND project_id = ?').bind(Number(stDel[1]), project.id).run();
    return json({ ok: true });
  }

  // Categories CRUD
  if (sub === 'categories' && method === 'POST') {
    const body = await parseBody(request);
    if (!body.name) return error('カテゴリー名を入力してください', 400);
    const res = await env.DB.prepare('INSERT INTO categories (project_id, name) VALUES (?, ?)')
      .bind(project.id, String(body.name).trim())
      .run();
    return json({ category: { id: res.meta.last_row_id, project_id: project.id, name: body.name } }, 201);
  }
  const catDel = sub.match(/^categories\/(\d+)$/);
  if (catDel && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM categories WHERE id = ? AND project_id = ?').bind(Number(catDel[1]), project.id).run();
    return json({ ok: true });
  }

  // Milestones CRUD
  if (sub === 'milestones' && method === 'POST') {
    const body = await parseBody(request);
    if (!body.name) return error('マイルストーン名を入力してください', 400);
    const res = await env.DB.prepare(
      'INSERT INTO milestones (project_id, name, description, start_date, release_due_date) VALUES (?, ?, ?, ?, ?)'
    )
      .bind(project.id, String(body.name).trim(), body.description || '', body.start_date || '', body.release_due_date || '')
      .run();
    return json({ milestone: { id: res.meta.last_row_id, project_id: project.id, name: body.name, start_date: body.start_date || '', release_due_date: body.release_due_date || '' } }, 201);
  }
  const msDel = sub.match(/^milestones\/(\d+)$/);
  if (msDel && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM milestones WHERE id = ? AND project_id = ?').bind(Number(msDel[1]), project.id).run();
    return json({ ok: true });
  }

  // Members CRUD
  if (sub === 'members' && method === 'POST') {
    const body = await parseBody(request);
    const targetUserId = Number(body.user_id);
    if (!targetUserId) return error('ユーザーを指定してください', 400);
    const role = ['admin', 'member', 'guest'].includes(body.role) ? body.role : 'member';
    await env.DB.prepare(
      `INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)
       ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`
    )
      .bind(project.id, targetUserId, role)
      .run();
    return json({ ok: true }, 201);
  }
  const memDel = sub.match(/^members\/(\d+)$/);
  if (memDel && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?')
      .bind(project.id, Number(memDel[1]))
      .run();
    return json({ ok: true });
  }

  // Custom fields CRUD
  if (sub === 'custom-fields' && method === 'POST') {
    const body = await parseBody(request);
    if (!body.name) return error('カスタム属性名を入力してください', 400);
    const fieldType = ['text', 'textarea', 'number', 'date', 'select'].includes(body.field_type) ? body.field_type : 'text';
    const options = Array.isArray(body.options) ? body.options : [];
    const res = await env.DB.prepare(
      'INSERT INTO custom_fields (project_id, name, field_type, options_json, required) VALUES (?, ?, ?, ?, ?)'
    )
      .bind(project.id, String(body.name).trim(), fieldType, JSON.stringify(options), body.required ? 1 : 0)
      .run();
    return json({ customField: { id: res.meta.last_row_id, name: body.name, field_type: fieldType, options } }, 201);
  }
  const cfDel = sub.match(/^custom-fields\/(\d+)$/);
  if (cfDel && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM custom_fields WHERE id = ? AND project_id = ?').bind(Number(cfDel[1]), project.id).run();
    return json({ ok: true });
  }

  return null;
}
