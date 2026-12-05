import { json, error, parseBody, sanitizeProjectKey, nowSql } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { getProjectByKeyOrId, initProjectDefaults } from '../lib/db.js';

function normalizeBacklogDomain(raw) {
  let d = String(raw || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!d) return '';
  return d;
}

async function backlogGet(domain, path, apiKey) {
  const sep = path.includes('?') ? '&' : '?';
  const url = `https://${domain}/api/v2${path}${sep}apiKey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Tasklog-Migrator/1.0' } });
  if (!res.ok) {
    throw new Error(`Backlog API Error (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  return res.json();
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && clean[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export async function handleImportExportRoutes(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;

  // 1. Test Backlog API v2 connection & list projects
  if (pathname === '/api/migration/backlog-api/test' && method === 'POST') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const body = await parseBody(request);
    const domain = normalizeBacklogDomain(body.domain);
    const apiKey = String(body.apiKey || '').trim();
    if (!domain || !apiKey) return error('Backlogドメイン（例: xxx.backlog.jp）とAPIキーを入力してください', 400);

    try {
      const [space, projects] = await Promise.all([
        backlogGet(domain, '/space', apiKey),
        backlogGet(domain, '/projects', apiKey),
      ]);
      return json({
        space,
        projects: (projects || []).map((p) => ({
          id: p.id,
          projectKey: p.projectKey,
          name: p.name,
          archived: p.archived,
        })),
      });
    } catch (e) {
      return error(e.message, 400, 'BACKLOG_API_ERROR');
    }
  }

  // 2. Direct Backlog API v2 full project import
  if (pathname === '/api/migration/backlog-api/import' && method === 'POST') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const body = await parseBody(request);
    const domain = normalizeBacklogDomain(body.domain);
    const apiKey = String(body.apiKey || '').trim();
    const sourceKey = String(body.projectKey || '').trim();
    const targetKey = sanitizeProjectKey(body.targetProjectKey || sourceKey);
    if (!domain || !apiKey || !sourceKey) {
      return error('ドメイン、APIキー、移行元プロジェクトキーを指定してください', 400);
    }

    try {
      const [bProj, bTypes, bStatuses, bCategories, bVersions, bWikis] = await Promise.all([
        backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}`, apiKey),
        backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}/issueTypes`, apiKey),
        backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}/statuses`, apiKey),
        backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}/categories`, apiKey),
        backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}/versions`, apiKey),
        backlogGet(domain, `/wikis?projectIdOrKey=${encodeURIComponent(sourceKey)}`, apiKey).catch(() => []),
      ]);

      // Paginate issues (up to 500 per run for Worker subrequest safety)
      const allIssues = [];
      for (let offset = 0; offset < 500; offset += 100) {
        const batch = await backlogGet(
          domain,
          `/issues?projectId[]=${bProj.id}&count=100&offset=${offset}&sort=created&order=asc`,
          apiKey
        );
        if (!Array.isArray(batch) || batch.length === 0) break;
        allIssues.push(...batch);
        if (batch.length < 100) break;
      }

      // Fetch full wiki contents (first 50)
      const fullWikis = [];
      for (const w of (bWikis || []).slice(0, 50)) {
        try {
          const detail = await backlogGet(domain, `/wikis/${w.id}`, apiKey);
          fullWikis.push({
            name: detail.name,
            content: detail.content || '',
            tags: (detail.tags || []).map((t) => t.name),
          });
        } catch {
          // skip individual wiki failure
        }
      }

      const payload = {
        project: {
          project_key: targetKey,
          name: body.targetProjectName || bProj.name,
          description: `Imported from Backlog (${domain}/${sourceKey})`,
        },
        issueTypes: (bTypes || []).map((t) => ({ name: t.name, color: t.color || '#7EA800' })),
        statuses: (bStatuses || []).map((s, idx) => ({
          name: s.name,
          color: s.color || '#4488C5',
          is_closed: s.id === 4 || s.name === '完了' || s.name === 'Closed' ? 1 : 0,
          display_order: idx + 1,
        })),
        categories: (bCategories || []).map((c) => ({ name: c.name })),
        milestones: (bVersions || []).map((v) => ({
          name: v.name,
          description: v.description || '',
          start_date: (v.startDate || '').slice(0, 10),
          release_due_date: (v.releaseDueDate || '').slice(0, 10),
        })),
        issues: allIssues.map((i) => ({
          key_id: i.keyId,
          issue_key: i.issueKey,
          summary: i.summary,
          description: i.description || '',
          issue_type_name: i.issueType?.name,
          status_name: i.status?.name,
          priority_id: i.priority?.id || 3,
          category_name: i.category?.[0]?.name || null,
          milestone_name: i.milestone?.[0]?.name || i.versions?.[0]?.name || null,
          start_date: (i.startDate || '').slice(0, 10),
          due_date: (i.dueDate || '').slice(0, 10),
          estimated_hours: i.estimatedHours ?? null,
          actual_hours: i.actualHours ?? null,
          created_at: (i.created || '').replace('T', ' ').slice(0, 19),
        })),
        wikis: fullWikis,
      };

      const result = await importTasklogBundle(env.DB, user.id, payload);
      return json({ ok: true, ...result }, 201);
    } catch (e) {
      return error(e.message, 400, 'IMPORT_FAILED');
    }
  }

  // 3. Import portable JSON bundle (from Tasklog Chrome Extension or Tasklog JSON Export)
  if (pathname === '/api/migration/json/import' && method === 'POST') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const body = await parseBody(request);
    if (!body || !body.project) {
      return error('有効なTasklog/BacklogエクスポートJSONを指定してください', 400);
    }
    try {
      const result = await importTasklogBundle(env.DB, user.id, body);
      return json({ ok: true, ...result }, 201);
    } catch (e) {
      return error(e.message, 400, 'IMPORT_FAILED');
    }
  }

  // 4. Export full Tasklog project as JSON
  const expMatch = pathname.match(/^\/api\/projects\/([^/]+)\/export\/json$/);
  if (expMatch && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const project = await getProjectByKeyOrId(env.DB, decodeURIComponent(expMatch[1]));
    if (!project) return error('プロジェクトが見つかりません', 404);

    const [issueTypes, statuses, categories, milestones, issues, comments, wikis] = await Promise.all([
      env.DB.prepare('SELECT name, color, display_order FROM issue_types WHERE project_id = ? ORDER BY display_order').bind(project.id).all(),
      env.DB.prepare('SELECT name, color, display_order, is_closed FROM statuses WHERE project_id = ? ORDER BY display_order').bind(project.id).all(),
      env.DB.prepare('SELECT name FROM categories WHERE project_id = ?').bind(project.id).all(),
      env.DB.prepare('SELECT name, description, start_date, release_due_date FROM milestones WHERE project_id = ?').bind(project.id).all(),
      env.DB.prepare(
        `SELECT i.key_id, i.issue_key, i.summary, i.description, i.priority_id, i.start_date, i.due_date,
                i.estimated_hours, i.actual_hours, i.created_at,
                it.name as issue_type_name, st.name as status_name, c.name as category_name, m.name as milestone_name,
                pi.issue_key as parent_issue_key
         FROM issues i
         LEFT JOIN issue_types it ON it.id = i.issue_type_id
         LEFT JOIN statuses st ON st.id = i.status_id
         LEFT JOIN categories c ON c.id = i.category_id
         LEFT JOIN milestones m ON m.id = i.milestone_id
         LEFT JOIN issues pi ON pi.id = i.parent_issue_id
         WHERE i.project_id = ? ORDER BY i.key_id ASC`
      ).bind(project.id).all(),
      env.DB.prepare(
        `SELECT i.issue_key, cm.content, cm.created_at, u.name as author_name
         FROM issue_comments cm
         JOIN issues i ON i.id = cm.issue_id
         LEFT JOIN users u ON u.id = cm.created_by
         WHERE i.project_id = ? ORDER BY cm.created_at ASC`
      ).bind(project.id).all(),
      env.DB.prepare('SELECT name, content, tags_json, created_at, updated_at FROM wikis WHERE project_id = ?').bind(project.id).all(),
    ]);

    const commentsByIssue = {};
    for (const c of comments.results || []) {
      if (!commentsByIssue[c.issue_key]) commentsByIssue[c.issue_key] = [];
      commentsByIssue[c.issue_key].push({ content: c.content, author: c.author_name, created_at: c.created_at });
    }

    const bundle = {
      format: 'tasklog-export-v1',
      exported_at: new Date().toISOString(),
      project: {
        project_key: project.project_key,
        name: project.name,
        description: project.description,
      },
      issueTypes: issueTypes.results || [],
      statuses: statuses.results || [],
      categories: categories.results || [],
      milestones: milestones.results || [],
      issues: (issues.results || []).map((i) => ({ ...i, comments: commentsByIssue[i.issue_key] || [] })),
      wikis: (wikis.results || []).map((w) => ({ name: w.name, content: w.content, tags: JSON.parse(w.tags_json || '[]') })),
    };

    return new Response(JSON.stringify(bundle, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${project.project_key}-tasklog-export.json"`,
      },
    });
  }

  // 5. Import Backlog CSV into existing project
  const csvMatch = pathname.match(/^\/api\/projects\/([^/]+)\/import\/csv$/);
  if (csvMatch && method === 'POST') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const project = await getProjectByKeyOrId(env.DB, decodeURIComponent(csvMatch[1]));
    if (!project) return error('プロジェクトが見つかりません', 404);

    const body = await parseBody(request);
    const csvText = String(body.csv || '');
    if (!csvText.trim()) return error('CSVデータを入力してください', 400);

    const rows = parseCsvRows(csvText);
    if (rows.length < 2) return error('CSVにデータ行がありません', 400);

    const header = rows[0].map((h) => h.trim());
    const idx = (names) => header.findIndex((h) => names.includes(h));
    const summaryIdx = idx(['件名', 'Summary', 'summary']);
    if (summaryIdx === -1) return error('CSVに「件名」または「Summary」列が必要です', 400);

    const descIdx = idx(['詳細', 'Description', 'description']);
    const typeIdx = idx(['種別', 'Issue Type', 'issue_type']);
    const statusIdx = idx(['状態', 'Status', 'status']);
    const priorityIdx = idx(['優先度', 'Priority', 'priority']);
    const startIdx = idx(['開始日', 'Start Date', 'start_date']);
    const dueIdx = idx(['期限日', 'Due Date', 'due_date']);

    const { results: types } = await env.DB.prepare('SELECT id, name FROM issue_types WHERE project_id = ?').bind(project.id).all();
    const { results: statuses } = await env.DB.prepare('SELECT id, name FROM statuses WHERE project_id = ?').bind(project.id).all();
    const typeMap = Object.fromEntries((types || []).map((t) => [t.name, t.id]));
    const statusMap = Object.fromEntries((statuses || []).map((s) => [s.name, s.id]));
    const defaultTypeId = types?.[0]?.id || null;
    const defaultStatusId = statuses?.[0]?.id || null;

    let seq = project.issue_seq || 0;
    let imported = 0;
    const now = nowSql();

    for (const r of rows.slice(1)) {
      const summary = (r[summaryIdx] || '').trim();
      if (!summary) continue;
      seq++;
      const issueKey = `${project.project_key}-${seq}`;
      const pName = priorityIdx >= 0 ? (r[priorityIdx] || '').trim() : '';
      const priorityId = pName === '高' || pName === 'High' ? 2 : pName === '低' || pName === 'Low' ? 4 : 3;

      await env.DB.prepare(
        `INSERT INTO issues (project_id, key_id, issue_key, issue_type_id, summary, description, status_id, priority_id, start_date, due_date, created_by, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          project.id,
          seq,
          issueKey,
          (typeIdx >= 0 && typeMap[(r[typeIdx] || '').trim()]) || defaultTypeId,
          summary,
          descIdx >= 0 ? r[descIdx] || '' : '',
          (statusIdx >= 0 && statusMap[(r[statusIdx] || '').trim()]) || defaultStatusId,
          priorityId,
          startIdx >= 0 ? (r[startIdx] || '').slice(0, 10) : '',
          dueIdx >= 0 ? (r[dueIdx] || '').slice(0, 10) : '',
          user.id,
          user.id,
          now,
          now
        )
        .run();
      imported++;
    }

    await env.DB.prepare('UPDATE projects SET issue_seq = ?, updated_at = ? WHERE id = ?')
      .bind(seq, now, project.id)
      .run();

    return json({ ok: true, imported }, 201);
  }

  return null;
}

async function importTasklogBundle(db, userId, bundle) {
  let projectKey = sanitizeProjectKey(bundle.project?.project_key || 'IMPORT');
  if (projectKey.length < 2) projectKey = 'IMPORT';

  // Ensure unique project key
  let candidateKey = projectKey;
  let suffix = 1;
  while (await db.prepare('SELECT id FROM projects WHERE UPPER(project_key) = UPPER(?)').bind(candidateKey).first()) {
    suffix++;
    candidateKey = `${projectKey}_${suffix}`;
  }
  projectKey = candidateKey;

  const projName = String(bundle.project?.name || projectKey);
  const res = await db
    .prepare(
      'INSERT INTO projects (project_key, name, description, icon_color, created_by) VALUES (?, ?, ?, ?, ?)'
    )
    .bind(projectKey, projName, String(bundle.project?.description || ''), '#4CAF93', userId)
    .run();
  const projectId = res.meta.last_row_id;

  await db
    .prepare('INSERT OR IGNORE INTO project_members (project_id, user_id, role, pinned) VALUES (?, ?, ?, 0)')
    .bind(projectId, userId, 'admin')
    .run();

  // Issue types
  const typeMap = {};
  const typesToCreate =
    Array.isArray(bundle.issueTypes) && bundle.issueTypes.length > 0
      ? bundle.issueTypes
      : [
          { name: 'タスク', color: '#7EA800' },
          { name: 'バグ', color: '#990000' },
          { name: '要望', color: '#FF9200' },
          { name: 'その他', color: '#2779CA' },
        ];
  for (let i = 0; i < typesToCreate.length; i++) {
    const t = typesToCreate[i];
    const r = await db
      .prepare('INSERT INTO issue_types (project_id, name, color, display_order) VALUES (?, ?, ?, ?)')
      .bind(projectId, t.name, t.color || '#7EA800', i + 1)
      .run();
    typeMap[t.name] = r.meta.last_row_id;
  }

  // Statuses
  const statusMap = {};
  const statusesToCreate =
    Array.isArray(bundle.statuses) && bundle.statuses.length > 0
      ? bundle.statuses
      : [
          { name: '未対応', color: '#ED8077', is_closed: 0 },
          { name: '処理中', color: '#4488C5', is_closed: 0 },
          { name: '処理済み', color: '#5EB5A6', is_closed: 0 },
          { name: '完了', color: '#A1AF2F', is_closed: 1 },
        ];
  for (let i = 0; i < statusesToCreate.length; i++) {
    const s = statusesToCreate[i];
    const r = await db
      .prepare('INSERT INTO statuses (project_id, name, color, display_order, is_closed) VALUES (?, ?, ?, ?, ?)')
      .bind(projectId, s.name, s.color || '#4488C5', i + 1, s.is_closed ? 1 : 0)
      .run();
    statusMap[s.name] = r.meta.last_row_id;
  }

  // Categories
  const categoryMap = {};
  for (const c of bundle.categories || []) {
    if (!c.name) continue;
    const r = await db.prepare('INSERT INTO categories (project_id, name) VALUES (?, ?)').bind(projectId, c.name).run();
    categoryMap[c.name] = r.meta.last_row_id;
  }

  // Milestones
  const milestoneMap = {};
  for (const m of bundle.milestones || []) {
    if (!m.name) continue;
    const r = await db
      .prepare('INSERT INTO milestones (project_id, name, description, start_date, release_due_date) VALUES (?, ?, ?, ?, ?)')
      .bind(projectId, m.name, m.description || '', m.start_date || '', m.release_due_date || '')
      .run();
    milestoneMap[m.name] = r.meta.last_row_id;
  }

  const defaultTypeId = Object.values(typeMap)[0] || null;
  const defaultStatusId = Object.values(statusMap)[0] || null;

  // Issues
  let maxKeyId = 0;
  let importedIssues = 0;
  let importedComments = 0;
  const oldKeyToNewId = {};
  const parentLinks = [];
  const now = nowSql();

  for (const item of bundle.issues || []) {
    const keyId = Number(item.key_id) || maxKeyId + 1;
    if (keyId > maxKeyId) maxKeyId = keyId;
    const issueKey = `${projectKey}-${keyId}`;

    const r = await db
      .prepare(
        `INSERT INTO issues (
          project_id, key_id, issue_key, issue_type_id, summary, description,
          status_id, priority_id, category_id, milestone_id, start_date, due_date,
          estimated_hours, actual_hours, created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        projectId,
        keyId,
        issueKey,
        (item.issue_type_name && typeMap[item.issue_type_name]) || defaultTypeId,
        String(item.summary || '(件名なし)'),
        String(item.description || ''),
        (item.status_name && statusMap[item.status_name]) || defaultStatusId,
        Number(item.priority_id) || 3,
        (item.category_name && categoryMap[item.category_name]) || null,
        (item.milestone_name && milestoneMap[item.milestone_name]) || null,
        String(item.start_date || ''),
        String(item.due_date || ''),
        item.estimated_hours ?? null,
        item.actual_hours ?? null,
        userId,
        userId,
        item.created_at || now,
        now
      )
      .run();

    const newIssueId = r.meta.last_row_id;
    if (item.issue_key) oldKeyToNewId[item.issue_key] = newIssueId;
    oldKeyToNewId[issueKey] = newIssueId;
    if (item.parent_issue_key) {
      parentLinks.push({ issueId: newIssueId, parentKey: item.parent_issue_key });
    }
    importedIssues++;

    for (const cm of item.comments || []) {
      if (!cm.content) continue;
      await db
        .prepare('INSERT INTO issue_comments (issue_id, content, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .bind(newIssueId, String(cm.content), userId, cm.created_at || now, cm.created_at || now)
        .run();
      importedComments++;
    }
  }

  for (const link of parentLinks) {
    const parentId = oldKeyToNewId[link.parentKey];
    if (parentId) {
      await db.prepare('UPDATE issues SET parent_issue_id = ? WHERE id = ?').bind(parentId, link.issueId).run();
    }
  }

  await db.prepare('UPDATE projects SET issue_seq = ? WHERE id = ?').bind(maxKeyId, projectId).run();

  // Wikis
  let importedWikis = 0;
  for (const w of bundle.wikis || []) {
    if (!w.name) continue;
    const tags = Array.isArray(w.tags) ? w.tags : [];
    const wr = await db
      .prepare(
        'INSERT OR IGNORE INTO wikis (project_id, name, content, tags_json, version, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)'
      )
      .bind(projectId, String(w.name), String(w.content || ''), JSON.stringify(tags), userId, userId, now, now)
      .run();
    if (wr?.meta?.last_row_id) {
      await db
        .prepare('INSERT INTO wiki_revisions (wiki_id, version, name, content, updated_by, created_at) VALUES (?, 1, ?, ?, ?, ?)')
        .bind(wr.meta.last_row_id, String(w.name), String(w.content || ''), userId, now)
        .run();
      importedWikis++;
    }
  }

  // Ensure a Home wiki exists
  const hasHome = await db.prepare("SELECT id FROM wikis WHERE project_id = ? AND name = 'Home'").bind(projectId).first();
  if (!hasHome) {
    await db
      .prepare("INSERT INTO wikis (project_id, name, content, tags_json, version, created_by, updated_by) VALUES (?, 'Home', ?, '[]', 1, ?, ?)")
      .bind(projectId, `# ${projName}\n\nBacklogから移行されたプロジェクトです。`, userId, userId)
      .run();
  }

  return {
    project: { id: projectId, project_key: projectKey, name: projName },
    counts: { issues: importedIssues, comments: importedComments, wikis: importedWikis },
  };
}
