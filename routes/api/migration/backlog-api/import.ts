import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody, sanitizeProjectKey } from '#server/http.ts';
import { backlogGet, importTasklogBundle, normalizeBacklogDomain } from '#server/import-export.ts';
import type { BacklogJson } from '#server/import-export.ts';

// Direct Backlog API v2 full project import
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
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
    const allIssues: BacklogJson[] = [];
    for (let offset = 0; offset < 500; offset += 100) {
      const batch = await backlogGet(domain, `/issues?projectId[]=${bProj.id}&count=100&offset=${offset}&sort=created&order=asc`, apiKey);
      if (!Array.isArray(batch) || batch.length === 0) break;
      allIssues.push(...batch);
      if (batch.length < 100) break;
    }

    // Fetch full wiki contents (first 50)
    const fullWikis: { name: BacklogJson; content: BacklogJson; tags: BacklogJson[] }[] = [];
    for (const w of (bWikis || []).slice(0, 50)) {
      try {
        const detail = await backlogGet(domain, `/wikis/${w.id}`, apiKey);
        fullWikis.push({
          name: detail.name,
          content: detail.content || '',
          tags: (detail.tags || []).map((t: BacklogJson) => t.name),
        });
      } catch (err) {
        console.warn(`Skipped Backlog wiki ${w.id}:`, err);
      }
    }

    const payload = {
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
    return error((e as Error).message, 400, 'IMPORT_FAILED');
  }
});
