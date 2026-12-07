import { nowSql, sanitizeProjectKey } from './http.ts';
import type { ProjectRow, RequestBody, WikiRow } from './types.ts';

/** Backlog API v2 payloads; only the fields read by the importer are relied on. */
export type BacklogJson = any;

export interface ImportedProject {
  project: { id: number; project_key: string; name: string };
  counts: { issues: number; comments: number; wikis: number };
}

export function normalizeBacklogDomain(raw: unknown): string {
  let d = String(raw || '')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  if (!d) return '';
  return d;
}

export async function backlogGet(domain: string, path: string, apiKey: string): Promise<BacklogJson> {
  const sep = path.includes('?') ? '&' : '?';
  const url = `https://${domain}/api/v2${path}${sep}apiKey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Tasklog-Migrator/1.0' } });
  if (!res.ok) {
    throw new Error(`Backlog API Error (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  return res.json();
}

export async function importTasklogBundle(db: D1Database, userId: number, bundle: RequestBody): Promise<ImportedProject> {
  let projectKey = sanitizeProjectKey(bundle.project?.project_key || 'IMPORT');
  if (projectKey.length < 2) projectKey = 'IMPORT';

  // Ensure unique project key
  let candidateKey = projectKey;
  let suffix = 1;
  while (
    await db.prepare('SELECT id FROM projects WHERE UPPER(project_key) = UPPER(?)').bind(candidateKey).first<Pick<ProjectRow, 'id'>>()
  ) {
    suffix++;
    candidateKey = `${projectKey}_${suffix}`;
  }
  projectKey = candidateKey;

  const projName = String(bundle.project?.name || projectKey);
  const res = await db
    .prepare('INSERT INTO projects (project_key, name, description, icon_color, created_by) VALUES (?, ?, ?, ?, ?)')
    .bind(projectKey, projName, String(bundle.project?.description || ''), '#4CAF93', userId)
    .run();
  const projectId = res.meta.last_row_id;

  await db
    .prepare('INSERT OR IGNORE INTO project_members (project_id, user_id, role, pinned) VALUES (?, ?, ?, 0)')
    .bind(projectId, userId, 'admin')
    .run();

  // Issue types
  const typeMap: Record<string, number> = {};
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
  const statusMap: Record<string, number> = {};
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
  const categoryMap: Record<string, number> = {};
  for (const c of bundle.categories || []) {
    if (!c.name) continue;
    const r = await db.prepare('INSERT INTO categories (project_id, name) VALUES (?, ?)').bind(projectId, c.name).run();
    categoryMap[c.name] = r.meta.last_row_id;
  }

  // Milestones
  const milestoneMap: Record<string, number> = {};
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
  const oldKeyToNewId: Record<string, number> = {};
  const parentLinks: { issueId: number; parentKey: string }[] = [];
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
    if (wr.meta.last_row_id) {
      await db
        .prepare('INSERT INTO wiki_revisions (wiki_id, version, name, content, updated_by, created_at) VALUES (?, 1, ?, ?, ?, ?)')
        .bind(wr.meta.last_row_id, String(w.name), String(w.content || ''), userId, now)
        .run();
      importedWikis++;
    }
  }

  // Ensure a Home wiki exists
  const hasHome = await db
    .prepare("SELECT id FROM wikis WHERE project_id = ? AND name = 'Home'")
    .bind(projectId)
    .first<Pick<WikiRow, 'id'>>();
  if (!hasHome) {
    await db
      .prepare(
        "INSERT INTO wikis (project_id, name, content, tags_json, version, created_by, updated_by) VALUES (?, 'Home', ?, '[]', 1, ?, ?)"
      )
      .bind(projectId, `# ${projName}\n\nBacklogから移行されたプロジェクトです。`, userId, userId)
      .run();
  }

  return {
    project: { id: projectId, project_key: projectKey, name: projName },
    counts: { issues: importedIssues, comments: importedComments, wikis: importedWikis },
  };
}
