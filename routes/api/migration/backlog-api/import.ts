import { defineHandler } from 'void';
import { requireNonGuest } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody, sanitizeProjectKey } from '#server/http.ts';
import { backlogBundleUser, backlogGet, importTasklogBundle, linkBundleUsers, normalizeBacklogDomain } from '#server/import-export.ts';
import type { BacklogJson, BundleUser } from '#server/import-export.ts';

const MAX_ISSUES = 500;
const MAX_WIKIS = 50;

/** A Backlog timestamp (`2024-01-02T03:04:05Z`) as Tasklog stores it. */
const backlogTime = (raw: unknown) =>
  String(raw || '')
    .replace('T', ' ')
    .slice(0, 19);

// Direct Backlog API v2 project import
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireNonGuest(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const domain = normalizeBacklogDomain(body.domain);
  const apiKey = String(body.apiKey || '').trim();
  const sourceKey = String(body.projectKey || '').trim();
  const targetKey = sanitizeProjectKey(body.targetProjectKey || sourceKey);
  if (!domain || !apiKey || !sourceKey) {
    return error('ドメイン、APIキー、移行元プロジェクトキーを指定してください', 400);
  }

  // What the import leaves out or could not read, shown to the importer with the result.
  const warnings: string[] = [];
  try {
    const [bProj, bTypes, bStatuses, bCategories, bVersions, bWikis, bUsers] = await Promise.all([
      backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}`, apiKey),
      backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}/issueTypes`, apiKey),
      backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}/statuses`, apiKey),
      backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}/categories`, apiKey),
      backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}/versions`, apiKey),
      backlogGet(domain, `/wikis?projectIdOrKey=${encodeURIComponent(sourceKey)}`, apiKey).catch((err: Error) => {
        warnings.push(`Wikiの一覧を取得できなかったため、Wikiは移行していません（${err.message}）`);
        return [];
      }),
      backlogGet(domain, `/projects/${encodeURIComponent(sourceKey)}/users`, apiKey),
    ]);

    // One request reads at most MAX_ISSUES issues and MAX_WIKIS pages, to stay within the Worker's subrequest limit.
    const allIssues: BacklogJson[] = [];
    for (let offset = 0; offset < MAX_ISSUES; offset += 100) {
      const batch = await backlogGet(domain, `/issues?projectId[]=${bProj.id}&count=100&offset=${offset}&sort=created&order=asc`, apiKey);
      if (!Array.isArray(batch) || batch.length === 0) break;
      allIssues.push(...batch);
      if (batch.length < 100) break;
    }
    if (allIssues.length >= MAX_ISSUES) {
      const total = await backlogGet(domain, `/issues/count?projectId[]=${bProj.id}`, apiKey);
      if (Number(total?.count) > allIssues.length) {
        warnings.push(`課題は作成日の古い順に${allIssues.length}件だけ移行しました（Backlogには${total.count}件あります）`);
      }
    }

    const wikiList: BacklogJson[] = Array.isArray(bWikis) ? bWikis : [];
    if (wikiList.length > MAX_WIKIS)
      warnings.push(`Wikiは${MAX_WIKIS}ページだけ移行しました（Backlogには${wikiList.length}ページあります）`);
    const fullWikis: { name: BacklogJson; content: BacklogJson; tags: BacklogJson[]; created_at: string; updated_at: string }[] = [];
    for (const w of wikiList.slice(0, MAX_WIKIS)) {
      try {
        const detail = await backlogGet(domain, `/wikis/${w.id}`, apiKey);
        fullWikis.push({
          name: detail.name,
          content: detail.content || '',
          tags: (detail.tags || []).map((t: BacklogJson) => t.name),
          created_at: backlogTime(detail.created),
          updated_at: backlogTime(detail.updated),
        });
      } catch (err) {
        warnings.push(`Wiki「${w.name}」を取得できませんでした（${(err as Error).message}）`);
      }
    }
    warnings.push('課題のコメント・添付ファイル・共有ファイルはこの方法では移行されません');

    // Project members, then anyone an issue names who has since left the project.
    const users = new Map<string, BundleUser>();
    for (const u of [...(bUsers || []), ...allIssues.flatMap((i) => [i.assignee, i.createdUser])]) {
      if (u?.id && !users.has(String(u.id))) users.set(String(u.id), backlogBundleUser(u));
    }

    const payload = {
      users: [...users.values()],
      project: {
        project_key: targetKey,
        name: body.targetProjectName || bProj.name,
        description: `Imported from Backlog (${domain}/${sourceKey})`,
      },
      issueTypes: (bTypes || []).map((t: BacklogJson) => ({ name: t.name, color: t.color || '#7EA800' })),
      statuses: (bStatuses || []).map((s: BacklogJson, idx: number) => ({
        name: s.name,
        color: s.color || '#4488C5',
        is_closed: s.id === 4 || s.name === '完了' || s.name === 'Closed' ? 1 : 0,
        display_order: idx + 1,
      })),
      categories: (bCategories || []).map((c: BacklogJson) => ({ name: c.name })),
      milestones: (bVersions || []).map((v: BacklogJson) => ({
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
        milestone_name: i.milestone?.[0]?.name || null,
        resolution_id: i.resolution?.id ?? null,
        start_date: (i.startDate || '').slice(0, 10),
        due_date: (i.dueDate || '').slice(0, 10),
        estimated_hours: i.estimatedHours ?? null,
        actual_hours: i.actualHours ?? null,
        assignee_ref: i.assignee ? String(i.assignee.id) : null,
        created_by_ref: i.createdUser ? String(i.createdUser.id) : null,
        created_at: backlogTime(i.created),
      })),
      wikis: fullWikis,
    };

    const links = await linkBundleUsers(env.DB, user, payload.users);
    const result = await importTasklogBundle(env.DB, user, payload, links);
    return json({ ok: true, ...result, users: { linked: links.byRef.size, invited: links.invited }, warnings }, 201);
  } catch (e) {
    return error((e as Error).message, 400, 'IMPORT_FAILED');
  }
});
