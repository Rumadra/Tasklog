/**
 * Tasklog Backlog Exporter: MV3 Service Worker (stateless; persists job state in chrome.storage.local)
 * Strictly READ-ONLY against Backlog API v2. Never creates, edits, or deletes anything in Backlog.
 */

/** JSON from the Backlog API v2 and from Tasklog's import endpoint. */
type ApiJson = any;

async function sleep(ms: number): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, ms));
}

async function backlogGet(domain: string, path: string, apiKey: string, retries = 3): Promise<ApiJson> {
  const sep = path.includes('?') ? '&' : '?';
  const url = `https://${domain}/api/v2${path}${sep}apiKey=${encodeURIComponent(apiKey)}`;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url).catch((err: unknown) => {
      if (attempt === retries) throw new Error(`Backlog API (${path}): ${(err as Error).message}`);
      return null;
    });
    if (!res) {
      await sleep(2000 * 2 ** attempt);
      continue;
    }
    if (res.status === 429 && attempt < retries) {
      await waitForRateLimitReset(res);
      continue;
    }
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Backlog API ${res.status} (${path}): ${txt.slice(0, 140)}`);
    }
    return await res.json();
  }
}

async function setProgress(progress: ExportProgress): Promise<void> {
  await chrome.storage.local.set({ exportProgress: progress });
}

/** Backlog counts requests per minute and answers 429 with the epoch second its window reopens. */
async function waitForRateLimitReset(res: Response): Promise<void> {
  const resetSec = Number(res.headers.get('X-RateLimit-Reset')) || Date.now() / 1000 + 60;
  const resumeAt = resetSec * 1000 + 1000;
  const { exportProgress: before } = await chrome.storage.local.get<{ exportProgress?: ExportProgress }>('exportProgress');
  // Chrome stops an extension service worker after 30s without an extension API call, so the wait writes progress every 20s.
  for (let left = resumeAt - Date.now(); left > 0; left = resumeAt - Date.now()) {
    await setProgress({ pct: before?.pct ?? 0, stage: `Backlog APIの利用上限に達したため待機中 (あと${Math.ceil(left / 1000)}秒)...` });
    await sleep(Math.min(left, 20_000));
  }
  if (before) await setProgress(before);
}

/** Backlog's change log fields as Tasklog records them; Tasklog reads `status_id` entries for its burndown chart. */
const CHANGE_LOG_FIELDS: Record<string, { field: string; label: string }> = {
  status: { field: 'status_id', label: '状態' },
  assigner: { field: 'assignee_id', label: '担当者' },
  issueType: { field: 'issue_type_id', label: '種別' },
  priority: { field: 'priority_id', label: '優先度' },
  resolution: { field: 'resolution_id', label: '完了理由' },
  summary: { field: 'summary', label: '件名' },
  description: { field: 'description', label: '詳細' },
  component: { field: 'category_id', label: 'カテゴリー' },
  milestone: { field: 'milestone_id', label: 'マイルストーン' },
  startDate: { field: 'start_date', label: '開始日' },
  limitDate: { field: 'due_date', label: '期限日' },
  estimatedHours: { field: 'estimated_hours', label: '予定時間' },
  actualHours: { field: 'actual_hours', label: '実績時間' },
  parentIssue: { field: 'parent_issue_id', label: '親課題' },
};

/** Issues read per project; past it the export says so instead of stopping silently. */
const MAX_ISSUES = 20000;

const backlogTime = (raw: unknown) =>
  String(raw || '')
    .replace('T', ' ')
    .slice(0, 19);

/** Every comment of an issue, oldest first; Backlog returns at most 100 per request. */
async function allComments(domain: string, apiKey: string, issueId: number): Promise<ApiJson[]> {
  const comments: ApiJson[] = [];
  for (let lastId = 0; ;) {
    const res: ApiJson = await backlogGet(domain, `/issues/${issueId}/comments?count=100&order=asc&minId=${lastId}`, apiKey);
    const batch: ApiJson[] = Array.isArray(res) ? res : [];
    // Whether minId is inclusive or not, only comments after the last one seen are new.
    const fresh = batch.filter((c) => c.id > lastId);
    comments.push(...fresh);
    if (fresh.length === 0 || batch.length < 100) return comments;
    lastId = fresh[fresh.length - 1].id;
  }
}

async function exportSingleProject(domain: string, apiKey: string, projectKey: string, includeComments: boolean, warnings: string[]) {
  await setProgress({ stage: `${projectKey}: プロジェクト設定を取得中...`, pct: 10 });
  const [proj, types, statuses, categories, versions, wikiList, members] = await Promise.all([
    backlogGet(domain, `/projects/${encodeURIComponent(projectKey)}`, apiKey),
    backlogGet(domain, `/projects/${encodeURIComponent(projectKey)}/issueTypes`, apiKey),
    backlogGet(domain, `/projects/${encodeURIComponent(projectKey)}/statuses`, apiKey),
    backlogGet(domain, `/projects/${encodeURIComponent(projectKey)}/categories`, apiKey),
    backlogGet(domain, `/projects/${encodeURIComponent(projectKey)}/versions`, apiKey),
    backlogGet(domain, `/wikis?projectIdOrKey=${encodeURIComponent(projectKey)}`, apiKey).catch((err: Error) => {
      warnings.push(`${projectKey}: Wikiの一覧を取得できなかったため、Wikiはエクスポートしていません（${err.message}）`);
      return [];
    }),
    backlogGet(domain, `/projects/${encodeURIComponent(projectKey)}/users`, apiKey),
  ]);

  // Everyone the bundle names: Tasklog links them to its users by email address.
  const users = new Map<string, BundleUser>();
  const userRef = (u: ApiJson): string | null => {
    if (!u?.id) return null;
    const ref = String(u.id);
    if (!users.has(ref)) {
      users.set(ref, {
        ref,
        name: u.name || u.userId || ref,
        email: String(u.mailAddress || '').toLowerCase(),
        role: u.roleType === 5 || u.roleType === 6 ? 'guest' : 'member',
      });
    }
    return ref;
  };
  for (const m of members || []) userRef(m);

  // Paginate ALL issues
  const allIssues: ApiJson[] = [];
  for (let offset = 0; offset < MAX_ISSUES; offset += 100) {
    await setProgress({ stage: `${projectKey}: 課題を取得中 (${allIssues.length}件)...`, pct: 30 });
    const batch = await backlogGet(domain, `/issues?projectId[]=${proj.id}&count=100&offset=${offset}&sort=created&order=asc`, apiKey);
    if (!Array.isArray(batch) || batch.length === 0) break;
    allIssues.push(...batch);
    if (batch.length < 100) break;
  }

  if (allIssues.length >= MAX_ISSUES) {
    warnings.push(`${projectKey}: 課題は作成日の古い順に${MAX_ISSUES}件までをエクスポートしました。それより新しい課題は含まれていません`);
  }

  // Map Backlog issue id -> issueKey so parent/child links survive migration!
  const idToKey: Record<string, string> = Object.fromEntries(allIssues.map((i) => [i.id, i.issueKey]));

  const issues: ApiJson[] = [];
  for (let idx = 0; idx < allIssues.length; idx++) {
    const i = allIssues[idx];
    let comments: { content: string; change_log: unknown[]; author: string; author_ref: string | null; created_at: string }[] = [];
    if (includeComments) {
      if (idx % 10 === 0) {
        const pct = 35 + Math.round((idx / Math.max(1, allIssues.length)) * 45);
        await setProgress({ stage: `${projectKey}: コメント取得中 (${idx + 1}/${allIssues.length})...`, pct });
      }
      try {
        comments = (await allComments(domain, apiKey, i.id))
          .map((c: ApiJson) => ({
            content: c.content || '',
            change_log: (c.changeLog || [])
              .filter((l: ApiJson) => CHANGE_LOG_FIELDS[l.field])
              .map((l: ApiJson) => ({ ...CHANGE_LOG_FIELDS[l.field], old: l.originalValue ?? '', new: l.newValue ?? '' })),
            author: c.createdUser?.name || '',
            author_ref: userRef(c.createdUser),
            created_at: backlogTime(c.created),
          }))
          .filter((c) => c.content || c.change_log.length > 0);
      } catch (err) {
        warnings.push(`${i.issueKey}: コメントを取得できませんでした（${(err as Error).message}）`);
      }
    }

    issues.push({
      key_id: i.keyId,
      issue_key: i.issueKey,
      parent_issue_key: i.parentIssueId ? idToKey[i.parentIssueId] || null : null,
      summary: i.summary,
      description: i.description || '',
      issue_type_name: i.issueType?.name || 'タスク',
      status_name: i.status?.name || '未対応',
      priority_id: i.priority?.id || 3,
      category_name: i.category?.[0]?.name || null,
      milestone_name: i.milestone?.[0]?.name || null,
      resolution_id: i.resolution?.id ?? null,
      start_date: (i.startDate || '').slice(0, 10),
      due_date: (i.dueDate || '').slice(0, 10),
      estimated_hours: i.estimatedHours ?? null,
      actual_hours: i.actualHours ?? null,
      assignee_ref: userRef(i.assignee),
      created_by_ref: userRef(i.createdUser),
      created_at: backlogTime(i.created),
      comments,
    });
  }

  // Tasklog keeps one category and one milestone per issue.
  const multiCategory = allIssues.filter((i) => (i.category || []).length > 1).length;
  if (multiCategory > 0) warnings.push(`${projectKey}: ${multiCategory}件の課題は複数のカテゴリーのうち最初の1つだけを移行します`);
  const multiMilestone = allIssues.filter((i) => (i.milestone || []).length > 1).length;
  if (multiMilestone > 0) warnings.push(`${projectKey}: ${multiMilestone}件の課題は複数のマイルストーンのうち最初の1つだけを移行します`);

  // Fetch full Wiki pages
  const wikis: { name: string; content: string; tags: string[]; created_at: string; updated_at: string }[] = [];
  for (let idx = 0; idx < (wikiList || []).length; idx++) {
    const w = wikiList[idx];
    await setProgress({ stage: `${projectKey}: Wiki取得中 (${idx + 1}/${wikiList.length})...`, pct: 85 });
    try {
      const detail = await backlogGet(domain, `/wikis/${w.id}`, apiKey);
      wikis.push({
        name: detail.name,
        content: detail.content || '',
        tags: (detail.tags || []).map((t: ApiJson) => t.name),
        created_at: backlogTime(detail.created),
        updated_at: backlogTime(detail.updated),
      });
    } catch (err) {
      warnings.push(`${projectKey}: Wiki「${w.name}」を取得できませんでした（${(err as Error).message}）`);
    }
  }

  return {
    format: 'tasklog-export-v1',
    exported_at: new Date().toISOString(),
    source: `https://${domain}`,
    project: {
      project_key: proj.projectKey,
      name: proj.name,
      description: `Backlog (${domain}/${proj.projectKey}) から移行`,
    },
    users: [...users.values()],
    issueTypes: (types || []).map((t: ApiJson) => ({ name: t.name, color: t.color || '#a1af2f' })),
    statuses: (statuses || []).map((s: ApiJson, idx: number) => ({
      name: s.name,
      color: s.color || '#4488c5',
      is_closed: s.id === 4 || s.name === '完了' || s.name === 'Closed' ? 1 : 0,
      display_order: idx + 1,
    })),
    categories: (categories || []).map((c: ApiJson) => ({ name: c.name })),
    milestones: (versions || []).map((v: ApiJson) => ({
      name: v.name,
      description: v.description || '',
      start_date: (v.startDate || '').slice(0, 10),
      release_due_date: (v.releaseDueDate || '').slice(0, 10),
    })),
    issues,
    wikis,
  };
}

async function triggerJsonDownload(bundle: unknown, filename: string): Promise<void> {
  const jsonText = JSON.stringify(bundle, null, 2);
  const dataUrl = 'data:application/json;charset=utf-8,' + encodeURIComponent(jsonText);
  await chrome.downloads.download({
    url: dataUrl,
    filename,
    saveAs: true,
  });
}

async function pushToTasklog(tasklogUrl: string, tasklogApiKey: string, bundle: unknown): Promise<ApiJson> {
  const cleanUrl = tasklogUrl.replace(/\/+$/, '');
  const parsed = new URL(cleanUrl);
  if (
    parsed.protocol !== 'https:' &&
    !(parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))
  ) {
    throw new Error('Tasklog URL は https://（または localhost）を指定してください');
  }
  const res = await fetch(`${cleanUrl}/api/migration/json/import`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': tasklogApiKey,
    },
    body: JSON.stringify(bundle),
  });
  const ct = res.headers.get('Content-Type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new Error(data?.error?.message || `Tasklog API HTTP ${res.status}`);
  }
  return data;
}

chrome.runtime.onMessage.addListener((message: ExporterMessage, _sender, sendResponse: (response: ExporterResponse) => void) => {
  (async () => {
    try {
      if (message.type === 'LIST_PROJECTS') {
        const { domain, apiKey } = message;
        const projects = await backlogGet(domain, '/projects', apiKey);
        sendResponse({
          ok: true,
          projects: (projects || []).map((p: ApiJson) => ({
            id: p.id,
            projectKey: p.projectKey,
            name: p.name,
            archived: p.archived,
          })),
        });
        return;
      }

      const { domain, apiKey, projectKeys, includeComments, mode, tasklogUrl, tasklogApiKey } = message;
      await setProgress({ stage: 'エクスポートを開始しています...', pct: 5 });

      const bundles = [];
      const warnings: string[] = [];
      for (const key of projectKeys) {
        bundles.push(await exportSingleProject(domain, apiKey, key, includeComments, warnings));
      }

      const payload =
        bundles.length === 1
          ? bundles[0]
          : {
              format: 'tasklog-space-export-v1',
              exported_at: new Date().toISOString(),
              source: `https://${domain}`,
              projects: bundles,
            };

      if (mode === 'push') {
        await setProgress({ stage: 'Tasklogへ直接インポート中...', pct: 95 });
        const pushRes = await pushToTasklog(tasklogUrl, tasklogApiKey, payload);
        await setProgress({ stage: '移行完了！', pct: 100 });
        sendResponse({ ok: true, mode: 'push', result: pushRes, projectCount: bundles.length, warnings });
      } else {
        await setProgress({ stage: 'JSONファイルを保存中...', pct: 95 });
        const fname =
          bundles.length === 1
            ? `${bundles[0].project.project_key}-tasklog-export.json`
            : `${domain.split('.')[0]}-all-projects-tasklog-export.json`;
        await triggerJsonDownload(payload, fname);
        await setProgress({ stage: 'ダウンロード完了！', pct: 100 });
        sendResponse({
          ok: true,
          mode: 'download',
          filename: fname,
          projectCount: bundles.length,
          totalIssues: bundles.reduce((s, b) => s + b.issues.length, 0),
          warnings,
        });
      }
    } catch (err) {
      await setProgress({ stage: `エラー: ${(err as Error).message}`, pct: 0, error: true });
      sendResponse({ ok: false, error: (err as Error).message });
    }
  })();
  return true;
});
