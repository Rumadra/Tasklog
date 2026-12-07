import { nowSql, sanitizeProjectKey } from './http.ts';
import type { AuthUser, ProjectRow, RequestBody, UserRole, UserRow, WikiRow } from './types.ts';
import { AVATAR_COLORS, validEmail } from './users.ts';

/** Backlog API v2 payloads; only the fields read by the importer are relied on. */
export type BacklogJson = any;

export interface ImportedProject {
  project: { id: number; project_key: string; name: string };
  counts: { issues: number; comments: number; wikis: number };
}

/** A person an export names. Its issues and comments point at them by `ref`, an id only the export uses. */
export interface BundleUser {
  ref: string;
  name: string;
  email: string;
  role: Exclude<UserRole, 'admin'>;
  /** Their role in the exported project; the import gives them the same role in the new one. */
  project_role?: UserRole;
}

/** The Tasklog user each bundle user stands for, and how many accounts the import added. */
export interface UserLinks {
  byRef: Map<string, number>;
  invited: number;
}

/** A Backlog API v2 user as a bundle user. Backlog's guest roles (5 and 6) become Tasklog guests. */
export function backlogBundleUser(u: BacklogJson): BundleUser {
  return {
    ref: String(u.id),
    name: u.name || u.userId || String(u.id),
    email: String(u.mailAddress || '').toLowerCase(),
    role: u.roleType === 5 || u.roleType === 6 ? 'guest' : 'member',
  };
}

/** Reads the `users` of one project bundle. Entries without a ref are dropped. */
export function parseBundleUsers(raw: unknown): BundleUser[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((u: RequestBody | null) => {
    const ref = String(u?.ref ?? '').trim();
    if (!u || !ref) return [];
    return [
      {
        ref,
        name: String(u.name || '').trim() || ref,
        email: String(u.email || '')
          .trim()
          .toLowerCase(),
        role: u.role === 'guest' ? 'guest' : 'member',
        project_role: ['admin', 'member', 'guest'].includes(u.project_role) ? u.project_role : undefined,
      },
    ];
  });
}

/**
 * Decides the Tasklog user behind each bundle user. `choices` holds what the importer picked for a ref:
 * a user id, or null for no link. A ref without a choice links to the user with the same email address,
 * and gets an invite-pending account when there is none, but only a space admin's import adds accounts.
 */
export async function linkBundleUsers(
  db: D1Database,
  importer: AuthUser,
  users: BundleUser[],
  choices: Record<string, unknown> = {}
): Promise<UserLinks> {
  const byRef = new Map<string, number>();
  let invited = 0;
  for (const u of users) {
    if (byRef.has(u.ref)) continue;
    const choice = choices[u.ref];
    if (choice === null) continue;
    if (typeof choice === 'number') {
      const chosen = await db.prepare('SELECT id FROM users WHERE id = ?').bind(choice).first<Pick<UserRow, 'id'>>();
      if (chosen) byRef.set(u.ref, chosen.id);
      continue;
    }
    // Sign-in reads one field as an email address or a user ID, so an address with no `@` could shadow a user ID.
    if (!validEmail(u.email)) continue;
    const existing = await db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').bind(u.email).first<Pick<UserRow, 'id'>>();
    if (existing) {
      byRef.set(u.ref, existing.id);
    } else if (importer.role === 'admin') {
      byRef.set(u.ref, await addInvitedUser(db, u));
      invited++;
    }
  }
  return { byRef, invited };
}

/** An account with no password, which its owner takes over through an invite link. */
async function addInvitedUser(db: D1Database, u: BundleUser): Promise<number> {
  const base =
    (u.email.split('@')[0] || '')
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '')
      .slice(0, 28) || 'user';
  let userId = base;
  for (let n = 2; await db.prepare('SELECT id FROM users WHERE user_id = ?').bind(userId).first(); n++) userId = `${base}${n}`;
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const res = await db
    .prepare("INSERT INTO users (user_id, email, name, password_hash, role, status, avatar_color) VALUES (?, ?, ?, '', ?, 'invited', ?)")
    .bind(userId, u.email, u.name, u.role, color)
    .run();
  return res.meta.last_row_id;
}

/** Display name to user id, for exports whose comments name their author but carry no ref. Shared names are left out. */
async function usersByUniqueName(db: D1Database): Promise<Map<string, number>> {
  const { results } = await db.prepare('SELECT id, name FROM users').all<Pick<UserRow, 'id' | 'name'>>();
  const byName = new Map<string, number>();
  const shared = new Set<string>();
  for (const r of results) {
    if (byName.has(r.name)) shared.add(r.name);
    byName.set(r.name, r.id);
  }
  for (const name of shared) byName.delete(name);
  return byName;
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

export async function importTasklogBundle(
  db: D1Database,
  importer: AuthUser,
  bundle: RequestBody,
  links: UserLinks
): Promise<ImportedProject> {
  const userId = importer.id;
  const linked = (ref: unknown) => (ref === null || ref === undefined ? undefined : links.byRef.get(String(ref)));
  // A record says who wrote it. Only a space administrator's import may say that of other people; in anyone else's,
  // what the bundle gives to others is recorded as written by the importer.
  const author = (ref: unknown) => {
    const id = linked(ref);
    return importer.role === 'admin' || id === userId ? id : undefined;
  };
  let projectKey = sanitizeProjectKey(bundle.project?.project_key || 'IMPORT');
  if (projectKey.length < 2) projectKey = 'IMPORT';

  // Ensure unique project key
  let candidateKey = projectKey;
  let suffix = 1;
  while (
    await db.prepare('SELECT id FROM projects WHERE project_key = UPPER(?)').bind(candidateKey).first<Pick<ProjectRow, 'id'>>()
  ) {
    suffix++;
    candidateKey = `${projectKey}_${suffix}`;
  }
  projectKey = candidateKey;

  const projName = String(bundle.project?.name || projectKey);
  const p = bundle.project || {};
  const flag = (v: unknown) => (v === 0 || v === false ? 0 : 1);
  const res = await db
    .prepare(
      `INSERT INTO projects (project_key, name, description, icon_color, theme, chart_enabled, subtasking_enabled, wiki_enabled, files_enabled, git_enabled, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      projectKey,
      projName,
      String(p.description || ''),
      /^#[0-9a-fA-F]{6}$/.test(String(p.icon_color)) ? p.icon_color : '#4CAF93',
      typeof p.theme === 'string' && p.theme ? p.theme : 'fresh-green',
      flag(p.chart_enabled),
      flag(p.subtasking_enabled),
      flag(p.wiki_enabled),
      flag(p.files_enabled),
      flag(p.git_enabled),
      userId
    )
    .run();
  const projectId = res.meta.last_row_id;

  await db
    .prepare('INSERT OR IGNORE INTO project_members (project_id, user_id, role, pinned) VALUES (?, ?, ?, 0)')
    .bind(projectId, userId, 'admin')
    .run();
  for (const u of parseBundleUsers(bundle.users)) {
    const memberId = linked(u.ref);
    if (memberId === undefined || memberId === userId) continue;
    await db
      .prepare(
        `INSERT OR IGNORE INTO project_members (project_id, user_id, role, pinned)
           SELECT ?, id, CASE WHEN role = 'guest' THEN 'member' ELSE ? END, 0 FROM users WHERE id = ?`
      )
      .bind(projectId, u.project_role === 'admin' ? 'admin' : 'member', memberId)
      .run();
  }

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

  // Custom fields, by name
  const customFieldIds = new Map<string, number>();
  for (const [i, f] of (Array.isArray(bundle.customFields) ? bundle.customFields : []).entries()) {
    if (!f?.name || customFieldIds.has(String(f.name))) continue;
    const fieldType = ['text', 'textarea', 'number', 'date', 'select'].includes(f.field_type) ? f.field_type : 'text';
    const r = await db
      .prepare('INSERT INTO custom_fields (project_id, name, field_type, options_json, required, display_order) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(
        projectId,
        String(f.name),
        fieldType,
        JSON.stringify(Array.isArray(f.options) ? f.options.map(String) : []),
        f.required ? 1 : 0,
        i + 1
      )
      .run();
    customFieldIds.set(String(f.name), r.meta.last_row_id);
  }
  const customFieldValues = (raw: unknown) =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(raw && typeof raw === 'object' ? raw : {})
          .filter(([name]) => customFieldIds.has(name))
          .map(([name, value]) => [String(customFieldIds.get(name)), value])
      )
    );

  const defaultTypeId = Object.values(typeMap)[0] || null;
  const defaultStatusId = Object.values(statusMap)[0] || null;

  // Issues
  let maxKeyId = 0;
  let importedIssues = 0;
  let importedComments = 0;
  const oldKeyToNewId: Record<string, number> = {};
  const parentLinks: { issueId: number; parentKey: string }[] = [];
  const now = nowSql();

  const byName = importer.role === 'admin' ? await usersByUniqueName(db) : new Map<string, number>();

  for (const item of bundle.issues || []) {
    const keyId = Number(item.key_id) || maxKeyId + 1;
    const creatorId = author(item.created_by_ref) ?? userId;
    if (keyId > maxKeyId) maxKeyId = keyId;
    const issueKey = `${projectKey}-${keyId}`;

    const r = await db
      .prepare(
        `INSERT INTO issues (
          project_id, key_id, issue_key, issue_type_id, summary, description,
          status_id, priority_id, category_id, milestone_id, assignee_id, start_date, due_date,
          estimated_hours, actual_hours, resolution_id, custom_fields_json, created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        linked(item.assignee_ref) ?? null,
        String(item.start_date || ''),
        String(item.due_date || ''),
        item.estimated_hours ?? null,
        item.actual_hours ?? null,
        [0, 1, 2, 3, 4].includes(item.resolution_id) ? item.resolution_id : null,
        customFieldValues(item.custom_fields),
        creatorId,
        creatorId,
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
      const changeLog = Array.isArray(cm.change_log) ? cm.change_log : [];
      if (!cm.content && changeLog.length === 0) continue;
      const authorId = author(cm.author_ref) ?? (cm.author ? byName.get(String(cm.author)) : undefined) ?? userId;
      await db
        .prepare(
          'INSERT INTO issue_comments (issue_id, content, change_log_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .bind(newIssueId, String(cm.content || ''), JSON.stringify(changeLog), authorId, cm.created_at || now, cm.created_at || now)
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

  for (const rel of Array.isArray(bundle.relations) ? bundle.relations : []) {
    const a = oldKeyToNewId[String(rel?.issue_key)];
    const b = oldKeyToNewId[String(rel?.related_issue_key)];
    if (a && b && a !== b) {
      await db.prepare('INSERT OR IGNORE INTO issue_relations (issue_id, related_issue_id) VALUES (?, ?)').bind(a, b).run();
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
      .bind(
        projectId,
        String(w.name),
        String(w.content || ''),
        JSON.stringify(tags),
        userId,
        userId,
        w.created_at || now,
        w.updated_at || now
      )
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
