const domainEl = document.getElementById('domain') as HTMLInputElement;
const apiKeyEl = document.getElementById('apiKey') as HTMLInputElement;
const tasklogUrlEl = document.getElementById('tasklogUrl') as HTMLInputElement;
const tasklogApiKeyEl = document.getElementById('tasklogApiKey') as HTMLInputElement;
const projectsSec = document.getElementById('projects-section') as HTMLElement;
const projectListEl = document.getElementById('project-list') as HTMLElement;
const statusBox = document.getElementById('status-box') as HTMLElement;
const btnLoad = document.getElementById('btn-load-projects') as HTMLButtonElement;
const btnDownload = document.getElementById('btn-download-json') as HTMLButtonElement;
const btnPush = document.getElementById('btn-push-tasklog') as HTMLButtonElement;
const btnSelectAll = document.getElementById('btn-select-all') as HTMLButtonElement;
const chkComments = document.getElementById('chk-comments') as HTMLInputElement;
const openApiLink = document.getElementById('open-api-settings') as HTMLAnchorElement;

let detectedProjectKey = '';

function showStatus(text: string, isError = false): void {
  statusBox.textContent = text;
  statusBox.classList.remove('hidden', 'error');
  if (isError) statusBox.classList.add('error');
}

function escapeHtml(str: unknown): string {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function init(): Promise<void> {
  const saved = await chrome.storage.local.get<SavedSettings>(['backlogDomain', 'backlogApiKey', 'tasklogUrl', 'tasklogApiKey']);
  if (saved.backlogDomain) domainEl.value = saved.backlogDomain;
  if (saved.backlogApiKey) apiKeyEl.value = saved.backlogApiKey;
  if (saved.tasklogUrl) tasklogUrlEl.value = saved.tasklogUrl;
  if (saved.tasklogApiKey) tasklogApiKeyEl.value = saved.tasklogApiKey;

  // Auto-detect active Backlog tab domain & current project key
  const tab = (await chrome.tabs.query({ active: true, currentWindow: true })).at(0);
  if (tab?.url && URL.canParse(tab.url)) {
    const u = new URL(tab.url);
    if (u.hostname.endsWith('.backlog.com') || u.hostname.endsWith('.backlog.jp')) {
      domainEl.value = u.hostname;
      const m = u.pathname.match(/^\/(?:projects|find|add|board|gantt|wiki|file|git)\/([^/?]+)/);
      if (m) detectedProjectKey = m[1];
    }
  }
}

function normalizeDomain(raw: string): string {
  const host = raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host) ? host : '';
}

function isAllowedTasklogUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

openApiLink.addEventListener('click', async (e) => {
  e.preventDefault();
  const domain = normalizeDomain(domainEl.value);
  if (!domain) {
    showStatus('先に正しいBacklogドメインを入力してください（例: your-space.backlog.com）', true);
    return;
  }
  await chrome.tabs.create({ url: `https://${domain}/EditApiSettings.action` });
});

btnLoad.addEventListener('click', async () => {
  const domain = normalizeDomain(domainEl.value);
  const apiKey = apiKeyEl.value.trim();
  if (!domain || !apiKey) {
    showStatus('BacklogドメインとAPIキーを正しく入力してください。', true);
    return;
  }
  await chrome.storage.local.set({ backlogDomain: domain, backlogApiKey: apiKey });
  btnLoad.disabled = true;
  showStatus('Backlogからプロジェクト一覧を取得中（読取専用）...');

  try {
    const res = await chrome.runtime.sendMessage<ExporterMessage, ListProjectsResponse | undefined>({
      type: 'LIST_PROJECTS',
      domain,
      apiKey,
    });
    if (!res?.ok) throw new Error(res?.error || '取得に失敗しました');
    const { projects } = res;
    if (projects.length === 0) {
      showStatus('参照可能なプロジェクトが見つかりませんでした。', true);
      return;
    }

    projectListEl.innerHTML = projects
      .map((p) => {
        const checked = detectedProjectKey ? p.projectKey === detectedProjectKey : true;
        return `
          <label class="proj-item">
            <input type="checkbox" class="proj-chk" value="${escapeHtml(p.projectKey)}" ${checked ? 'checked' : ''} />
            <div>
              <div><strong>${escapeHtml(p.name)}</strong></div>
              <div class="proj-key">${escapeHtml(p.projectKey)}${p.archived ? ' (アーカイブ)' : ''}</div>
            </div>
          </label>
        `;
      })
      .join('');

    projectsSec.classList.remove('hidden');
    showStatus(`${projects.length}件のプロジェクトを取得しました。移行対象を選んで実行してください。`);
  } catch (err) {
    showStatus((err as Error).message, true);
  } finally {
    btnLoad.disabled = false;
  }
});

btnSelectAll.addEventListener('click', () => {
  const boxes = [...projectListEl.querySelectorAll<HTMLInputElement>('.proj-chk')];
  const allChecked = boxes.every((b) => b.checked);
  boxes.forEach((b) => {
    b.checked = !allChecked;
  });
});

async function runExport(mode: ExportMode): Promise<void> {
  const domain = normalizeDomain(domainEl.value);
  const apiKey = apiKeyEl.value.trim();
  if (!domain || !apiKey) {
    showStatus('BacklogドメインとAPIキーを正しく入力してください。', true);
    return;
  }
  const projectKeys = [...projectListEl.querySelectorAll<HTMLInputElement>('.proj-chk:checked')].map((b) => b.value);
  if (projectKeys.length === 0) {
    showStatus('エクスポートするプロジェクトを1つ以上選択してください。', true);
    return;
  }

  const tasklogUrl = tasklogUrlEl.value.trim();
  const tasklogApiKey = tasklogApiKeyEl.value.trim();
  if (mode === 'push' && (!isAllowedTasklogUrl(tasklogUrl) || !tasklogApiKey)) {
    showStatus('直接移行するには有効な HTTPS の Tasklog URL（または localhost）と APIキー (pk_...) を入力してください。', true);
    return;
  }

  await chrome.storage.local.set({ tasklogUrl, tasklogApiKey });
  btnDownload.disabled = true;
  btnPush.disabled = true;
  showStatus(`${projectKeys.length}プロジェクトのエクスポートを実行中...`);

  const onStorageChanged = (changes: { [key: string]: chrome.storage.StorageChange | undefined }) => {
    const progress = changes.exportProgress?.newValue as ExportProgress | undefined;
    if (progress?.stage) showStatus(`${progress.stage} (${progress.pct}%)`, Boolean(progress.error));
  };
  chrome.storage.onChanged.addListener(onStorageChanged);

  try {
    const res = await chrome.runtime.sendMessage<ExporterMessage, ExportProjectsResponse | undefined>({
      type: 'EXPORT_PROJECTS',
      domain,
      apiKey,
      projectKeys,
      includeComments: chkComments.checked,
      mode,
      tasklogUrl,
      tasklogApiKey,
    });
    if (!res?.ok) throw new Error(res?.error || 'エクスポートに失敗しました');

    const done =
      mode === 'push'
        ? `${res.projectCount}プロジェクトをTasklogにインポートしました。`
        : `${res.projectCount}プロジェクト（計 ${res.totalIssues}課題）を ${res.filename} に保存しました。`;
    showStatus(
      res.warnings.length > 0 ? `${done}\n注意 (${res.warnings.length}件):\n${res.warnings.join('\n')}` : done,
      res.warnings.length > 0
    );
  } catch (err) {
    showStatus(`エラー: ${(err as Error).message}`, true);
  } finally {
    chrome.storage.onChanged.removeListener(onStorageChanged);
    btnDownload.disabled = false;
    btnPush.disabled = false;
  }
}

btnDownload.addEventListener('click', () => runExport('download'));
btnPush.addEventListener('click', () => runExport('push'));

init();
