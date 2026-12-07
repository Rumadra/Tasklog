import {
  api,
  state,
  esc,
  toast,
  openModal,
  openImageLightbox,
  navigate,
  avatarHtml,
  ICONS,
  isOverdue,
  flameIconHtml,
  formatDateShort,
  type ApiData,
  type ApiError,
} from './api.ts';
import { renderDashboard, openNewProjectModal } from './views/dashboard.ts';
import { renderProjectHome } from './views/project-home.ts';
import { renderIssueForm } from './views/issue-form.ts';
import { renderIssuesList } from './views/issues.ts';
import { renderIssueDetail } from './views/issue-detail.ts';
import { renderBoard } from './views/board.ts';
import { renderGantt } from './views/gantt.ts';
import { renderDocuments } from './views/documents.ts';
import { renderWiki } from './views/wiki.ts';
import { renderFiles } from './views/files.ts';
import { renderGit } from './views/git.ts';
import { renderProjectSettings, renderSpaceSettings } from './views/settings.ts';
import { renderOrgSettings } from './views/org-settings.ts';
import { toggleAiDrawer } from './views/ai-panel.ts';

const appEl = document.getElementById('app')!;
let openDropdownId: string | null = null;

function renderAuthScreen() {
  let mode = state.needsSetup ? 'register' : 'login';

  function draw() {
    appEl.innerHTML = `
      <div class="auth-page">
        <div class="auth-card">
          <div class="auth-brand">
            <div class="auth-brand-icon">T</div>
            <h1>Tasklog</h1>
          </div>
          <div class="auth-tabs">
            <button type="button" class="auth-tab ${mode === 'login' ? 'active' : ''}" id="tab-login">ログイン</button>
            <button type="button" class="auth-tab ${mode === 'register' ? 'active' : ''}" id="tab-register">新規登録</button>
          </div>
          <form id="auth-form">
            ${
              mode === 'register'
                ? `<div class="form-group">
                    <label class="form-label">氏名 *</label>
                    <input class="form-control" name="name" required autocomplete="name" placeholder="山田 太郎" />
                  </div>`
                : ''
            }
            <div class="form-group">
              <label class="form-label">メールアドレス${mode === 'login' ? ' または ユーザーID' : ' *'}</label>
              <input class="form-control" name="email" required autocomplete="username" placeholder="you@example.com" />
            </div>
            <div class="form-group">
              <label class="form-label">パスワード *</label>
              <input class="form-control" name="password" type="password" required minlength="6" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" placeholder="6文字以上" />
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;height:38px;font-size:14px;">
              ${mode === 'login' ? 'ログイン' : state.needsSetup ? '初期管理者アカウントを作成' : 'アカウントを作成'}
            </button>
          </form>
          ${
            state.ssoEnabled && mode === 'login'
              ? `<div style="margin-top:12px;">
                  <a href="/api/auth/sso/login" class="btn" style="width:100%;height:36px;">
                    ${ICONS.shield} ${esc(state.ssoProviderName || 'SSO')} でログイン
                  </a>
                </div>`
              : ''
          }
          ${
            state.needsSetup
              ? `<div class="auth-hint">
                  初回セットアップ: 最初に作成されたアカウントに管理者権限が付与されます。
                </div>`
              : ''
          }
        </div>
      </div>
    `;

    appEl.querySelector<HTMLElement>('#tab-login')!.onclick = () => {
      mode = 'login';
      draw();
    };
    appEl.querySelector<HTMLElement>('#tab-register')!.onclick = () => {
      mode = 'register';
      draw();
    };
    appEl.querySelector<HTMLFormElement>('#auth-form')!.onsubmit = async (e: SubmitEvent) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target as HTMLFormElement).entries());
      try {
        await api(mode === 'login' ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body });
        await bootstrap();
      } catch (err) {
        toast((err as ApiError).message, 'error');
      }
    };
  }
  draw();
}

function closeDropdowns() {
  document.querySelectorAll('.dropdown-menu').forEach((el) => el.remove());
  openDropdownId = null;
}

function mountDropdown(id: string, anchorEl: HTMLElement, html: string, alignRight = false) {
  closeDropdowns();
  openDropdownId = id;
  const menu = document.createElement('div');
  menu.className = `dropdown-menu ${alignRight ? 'align-right' : ''}`;
  menu.innerHTML = html;
  anchorEl.style.position = 'relative';
  anchorEl.appendChild(menu);
  return menu;
}

function openHelpShortcutsModal() {
  openModal(
    'ショートカットキー & ヘルプ',
    `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">
        <div>
          <h3 style="margin:0 0 8px;font-size:13px;">キーボードショートカット</h3>
          <table class="data-table">
            <tbody>
              <tr><td><code>/</code></td><td>全体からキーワード検索</td></tr>
              <tr><td><code>p</code></td><td>プロジェクト一覧を開く</td></tr>
              <tr><td><code>c</code></td><td>現在のプロジェクトに課題を追加</td></tr>
              <tr><td><code>?</code></td><td>このヘルプを表示</td></tr>
            </tbody>
          </table>
        </div>
        <div>
          <h3 style="margin:0 0 8px;font-size:13px;">記法・GitHub連携</h3>
          <ul style="margin:0;padding-left:18px;font-size:12px;line-height:1.8;">
            <li><code>@ユーザーID</code> で通知メンション</li>
            <li><code>TASK-12</code> で課題へ自動リンク</li>
            <li>GitHubコミット/PRに <code>fixes TASK-12</code> で自動完了</li>
            <li>Backlogからの移行は「プロジェクト設定 → Backlog移行・出力」またはChrome拡張から実行できます</li>
          </ul>
        </div>
      </div>
    `
  );
}

async function renderGlobalSearch(container: HTMLElement, q: string) {
  const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
  container.innerHTML = `
    <div style="max-width:1080px;margin:0 auto;">
      <div class="bl-section-head">
        <h2 style="margin:0;font-size:16px;">全体検索結果: 「${esc(q)}」</h2>
        <span class="text-xs text-muted">課題 ${data.issues.length}件 / Wiki ${data.wikis.length}件</span>
      </div>
      <div class="card mb-3">
        <div class="card-header"><span>課題 (${data.issues.length})</span></div>
        <div class="table-scroll-region">
          ${
            data.issues.length
              ? `<table class="data-table">
                  <thead><tr><th style="width:90px;">種別</th><th style="width:120px;">キー</th><th>件名</th><th style="width:100px;">状態</th></tr></thead>
                  <tbody>${data.issues
                    .map(
                      (i: ApiData) => `
                    <tr>
                      <td><span class="pill pill-type" style="background:${esc(i.issue_type_color || '#a1af2f')}">${esc(i.issue_type_name || '')}</span></td>
                      <td><a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" style="font-weight:700;">${esc(i.issue_key)}</a></td>
                      <td><a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" style="color:#222;font-weight:600;">${esc(i.summary)}</a></td>
                      <td><span class="pill pill-status" style="background:${esc(i.status_color || '#ed8077')}">${esc(i.status_name || '')}</span></td>
                    </tr>
                  `
                    )
                    .join('')}</tbody></table>`
              : '<div class="empty-state">該当する課題はありません</div>'
          }
        </div>
      </div>
      <div class="card">
        <div class="card-header"><span>Wiki (${data.wikis.length})</span></div>
        <div class="card-body">
          ${
            data.wikis.length
              ? data.wikis
                  .map(
                    (w: ApiData) =>
                      `<div style="padding:7px 0;border-bottom:1px solid #efefef;"><a href="/projects/${esc(w.project_key)}/wiki?page=${encodeURIComponent(w.name)}" data-nav="/projects/${esc(w.project_key)}/wiki?page=${encodeURIComponent(w.name)}"><strong>${esc(w.name)}</strong></a> <span class="text-xs text-muted">(${esc(w.project_name)})</span></div>`
                  )
                  .join('')
              : '<div class="text-muted text-sm">該当するWikiページはありません</div>'
          }
        </div>
      </div>
    </div>
  `;
}

interface ShellOptions {
  spaceSubnav?: string;
  flush?: boolean;
}

function buildShell(projectMeta: ApiData | null, activeSidebar: string | null, options: ShellOptions = {}) {
  const proj = projectMeta?.project || null;
  const projectTheme = proj?.theme || state.space?.theme || 'fresh-green';
  const spaceSubnav = options.spaceSubnav || null; // 'gantt' | 'space-settings' | 'org' | 'search'
  const flush = Boolean(options.flush);

  const sidebarItems = proj
    ? [
        { id: 'home', label: 'ホーム', icon: ICONS.home, href: `/projects/${proj.project_key}` },
        { id: 'add', label: '課題の追加', icon: ICONS.plus, href: `/projects/${proj.project_key}/add` },
        { id: 'issues', label: '課題', icon: ICONS.issues, href: `/projects/${proj.project_key}/issues` },
        { id: 'board', label: 'ボード', icon: ICONS.board, href: `/projects/${proj.project_key}/board` },
        ...(proj.chart_enabled !== 0
          ? [{ id: 'gantt', label: 'ガントチャート', icon: ICONS.gantt, href: `/projects/${proj.project_key}/gantt` }]
          : []),
        { id: 'docs', label: 'ドキュメント', icon: ICONS.docs, href: `/projects/${proj.project_key}/docs` },
        ...(proj.wiki_enabled !== 0 ? [{ id: 'wiki', label: 'Wiki', icon: ICONS.wiki, href: `/projects/${proj.project_key}/wiki` }] : []),
        ...(proj.files_enabled !== 0
          ? [{ id: 'files', label: 'ファイル', icon: ICONS.files, href: `/projects/${proj.project_key}/files` }]
          : []),
        ...(proj.git_enabled !== 0 ? [{ id: 'git', label: 'Git', icon: ICONS.git, href: `/projects/${proj.project_key}/git` }] : []),
        { id: 'settings', label: 'プロジェクト設定', icon: ICONS.settings, href: `/projects/${proj.project_key}/settings` },
      ]
    : [];

  const members = projectMeta?.members || [];
  const memberAvatarsHtml =
    activeSidebar === 'home' && proj
      ? `
        <div class="avatar-stack" title="参加メンバー (${members.length}名)">
          ${members
            .slice(0, 5)
            .map((m: ApiData) => avatarHtml(m.name, m.avatar_color, 'avatar-sm'))
            .join('')}
          ${members.length > 5 ? `<span class="avatar-more">+${members.length - 5}</span>` : ''}
        </div>
        <a href="/projects/${esc(proj.project_key)}/settings?tab=members" data-nav="/projects/${esc(proj.project_key)}/settings?tab=members" class="btn btn-dark btn-sm">ユーザーを招待する</a>
      `
      : '';

  appEl.innerHTML = `
    <div class="app-shell" data-project-theme="${esc(projectTheme)}">
      <header class="topbar">
        <div class="topbar-left">
          <a href="/" data-nav="/" class="space-logo-btn" title="${esc(state.space?.space_name || 'Tasklog')} ダッシュボード">
            ${ICONS.building}
          </a>
          <a href="/" data-nav="/" class="topbar-nav-item ${location.pathname === '/' ? 'active' : ''}">ダッシュボード</a>
          <div style="position:relative;"><button type="button" class="topbar-nav-item" id="nav-projects-btn">プロジェクト</button></div>
          <div style="position:relative;"><button type="button" class="topbar-nav-item" id="nav-recent-btn">最近見た項目</button></div>
          <div style="position:relative;"><button type="button" class="topbar-nav-item" id="nav-filters-btn">フィルタ</button></div>
          <div style="position:relative;"><button type="button" class="topbar-plus-btn" id="nav-quick-add" title="課題・プロジェクトを追加" aria-label="クイック追加">${ICONS.plus}</button></div>
        </div>

        <div class="topbar-right">
          <form class="global-search" id="global-search-form">
            <span class="search-icon">${ICONS.search}</span>
            <input id="global-search-input" placeholder="全体からキーワード検索" aria-label="全体からキーワード検索" />
            <button type="button" class="global-search-ai-btn" id="nav-ai-btn" title="AIアシスタントを開く" aria-label="AIアシスタント">${ICONS.sparkle}</button>
          </form>
          <div style="position:relative;">
            <button type="button" class="icon-btn" id="nav-more-btn" title="スペースメニュー" aria-label="スペースメニュー">${ICONS.dots}</button>
          </div>
          <div style="position:relative;">
            <button type="button" class="icon-btn" id="nav-watch-btn" title="ウォッチリスト" aria-label="ウォッチリスト">${ICONS.eye}</button>
          </div>
          <div style="position:relative;">
            <button type="button" class="icon-btn" id="nav-notif-btn" title="お知らせ" aria-label="お知らせ">
              ${ICONS.bell}
              ${state.unreadNotifications > 0 ? `<span class="badge-dot">${state.unreadNotifications}</span>` : ''}
            </button>
          </div>
          <button type="button" class="icon-btn" id="nav-help-btn" title="ヘルプ・ショートカット" aria-label="ヘルプ">${ICONS.help}</button>
          <div style="position:relative;">
            <button type="button" class="user-menu-btn" id="nav-user-btn" title="${esc(state.user?.name || '')}">
              ${avatarHtml(state.user?.name, state.user?.avatar_color, 'avatar-sm')}
              <span style="font-size:10px;">▾</span>
            </button>
          </div>
          <a href="/space-settings" data-nav="/space-settings" class="space-pill-btn" title="スペース設定">
            ${ICONS.building}
            <span>${esc(state.space?.space_name || 'Tasklog')}</span>
          </a>
          <div style="position:relative;">
            <button type="button" class="icon-btn" id="nav-apps-btn" title="アプリ・管理メニュー" aria-label="アプリ切替">${ICONS.grid}</button>
          </div>
        </div>
      </header>

      <div class="workspace-body">
        ${
          proj
            ? `
          <aside class="project-sidebar ${state.sidebarCollapsed ? 'collapsed' : ''}" id="project-sidebar">
            <div class="sidebar-toggle-row">
              <button type="button" class="sidebar-toggle-btn" id="sidebar-collapse-btn" title="メニューを開閉" aria-label="メニューを開閉">${ICONS.menu}</button>
            </div>
            <nav class="sidebar-nav" aria-label="プロジェクトナビゲーション">
              ${sidebarItems
                .map(
                  (it) => `
                <a href="${esc(it.href)}" data-nav="${esc(it.href)}" class="sidebar-item ${activeSidebar === it.id ? 'active' : ''}" title="${esc(it.label)}">
                  ${it.icon}
                  <span class="sidebar-label">${esc(it.label)}</span>
                </a>
              `
                )
                .join('')}
            </nav>
            <div class="sidebar-footer">
              <button type="button" class="sidebar-ai-pill" id="sidebar-ai-btn" title="AIで作業を効率化">
                ${ICONS.sparkle}
                <span>AIで作業を効率化</span>
              </button>
            </div>
          </aside>
        `
            : ''
        }

        <div class="main-column">
          ${
            proj
              ? `
            <div class="project-subheader" id="project-subheader">
              <div class="project-title-group" id="subheader-left">
                <span class="proj-icon" style="background:${esc(proj.icon_color || '#4CAF93')}">${esc(proj.project_key.slice(0, 2))}</span>
                <h2>${esc(proj.name)} <span class="project-key-muted">(${esc(proj.project_key)})</span></h2>
              </div>
              <div class="subheader-right" id="subheader-right">
                ${memberAvatarsHtml}
                <form class="subheader-quick-search" id="proj-quick-search-form" style="display:none;">
                  <input id="proj-quick-search-input" placeholder="このプロジェクトの課題を検索..." />
                </form>
                <button type="button" class="btn-circle" id="proj-quick-search-toggle" title="プロジェクト内を検索" aria-label="プロジェクト内を検索">${ICONS.search}</button>
              </div>
            </div>
          `
              : spaceSubnav
                ? `
            <div class="space-subheader">
              <div class="space-subnav">
                <span class="space-subnav-title">${esc(state.space?.space_name || 'Tasklog')}</span>
                <a href="/space-settings?tab=users" data-nav="/space-settings?tab=users" class="${spaceSubnav === 'members' ? 'active' : ''}">メンバー</a>
                <a href="/search?q=" data-nav="/search?q=" class="${spaceSubnav === 'search' ? 'active' : ''}">課題の検索</a>
                <a href="/gantt" data-nav="/gantt" class="${spaceSubnav === 'gantt' ? 'active' : ''}">ガントチャート</a>
                <a href="/org" data-nav="/org" class="${spaceSubnav === 'org' ? 'active' : ''}">組織管理</a>
              </div>
              <a href="/space-settings" data-nav="/space-settings" class="btn-circle" title="スペース設定">${ICONS.settings}</a>
            </div>
          `
                : ''
          }
          <main class="page-content ${flush ? 'flush' : ''}" id="page-content"></main>
        </div>
      </div>
    </div>
  `;

  // Sidebar collapse
  const collapseBtn = appEl.querySelector<HTMLElement>('#sidebar-collapse-btn');
  if (collapseBtn) {
    collapseBtn.onclick = () => {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      appEl.querySelector('#project-sidebar')!.classList.toggle('collapsed', state.sidebarCollapsed);
    };
  }

  // Project inline quick search toggle
  const qToggle = appEl.querySelector<HTMLElement>('#proj-quick-search-toggle');
  const qForm = appEl.querySelector<HTMLFormElement>('#proj-quick-search-form');
  const qInput = appEl.querySelector<HTMLInputElement>('#proj-quick-search-input');
  if (qToggle && qForm && proj) {
    qToggle.onclick = () => {
      const open = qForm.style.display !== 'none';
      qForm.style.display = open ? 'none' : 'inline-flex';
      if (!open) qInput!.focus();
    };
    qForm.onsubmit = (e: SubmitEvent) => {
      e.preventDefault();
      const kw = qInput!.value.trim();
      navigate(`/projects/${proj.project_key}/issues${kw ? `?keyword=${encodeURIComponent(kw)}` : ''}`);
    };
  }

  // AI Assistant triggers
  appEl.querySelector<HTMLElement>('#nav-ai-btn')!.onclick = () => toggleAiDrawer();
  const sideAiBtn = appEl.querySelector<HTMLElement>('#sidebar-ai-btn');
  if (sideAiBtn) sideAiBtn.onclick = () => toggleAiDrawer();

  // Help modal
  appEl.querySelector<HTMLElement>('#nav-help-btn')!.onclick = () => openHelpShortcutsModal();

  // Global search
  appEl.querySelector<HTMLFormElement>('#global-search-form')!.onsubmit = (e: SubmitEvent) => {
    e.preventDefault();
    const q = appEl.querySelector<HTMLInputElement>('#global-search-input')!.value.trim();
    if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
  };

  // Dropdown: プロジェクト (with search filter + quick links)
  appEl.querySelector<HTMLElement>('#nav-projects-btn')!.onclick = async (e: MouseEvent) => {
    e.stopPropagation();
    const anchor = (e.currentTarget as HTMLElement).parentElement!;
    if (openDropdownId === 'projects') {
      closeDropdowns();
      return;
    }
    mountDropdown('projects', anchor, '<div class="dropdown-empty">読み込み中...</div>');
    try {
      const res = await api('/api/projects');
      state.projects = res.projects || [];
      const renderProjItems = (q = '') => {
        const list = q
          ? state.projects.filter((p) => (p.name + ' ' + p.project_key).toLowerCase().includes(q.toLowerCase()))
          : state.projects;
        return list.length
          ? list
              .map(
                (p) => `
              <a href="/projects/${esc(p.project_key)}" data-nav="/projects/${esc(p.project_key)}" class="dropdown-item">
                <span class="proj-icon proj-icon-sm" style="background:${esc(p.icon_color || '#4CAF93')}">${esc(p.project_key.slice(0, 2))}</span>
                <div style="min-width:0;flex:1;">
                  <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.name)}</div>
                  <div class="text-xs text-muted">${esc(p.project_key)}</div>
                </div>
                ${p.pinned ? `<span style="color:#f5b400;display:inline-flex;">${ICONS.starFilled}</span>` : ''}
              </a>
            `
              )
              .join('')
          : '<div class="dropdown-empty">一致するプロジェクトがありません</div>';
      };

      const html = `
        <div class="dropdown-header">
          <span>プロジェクト (${state.projects.length})</span>
          <button type="button" class="btn btn-primary btn-xs" id="dd-new-proj">+ 追加</button>
        </div>
        <div class="dropdown-search"><input id="dd-proj-search" placeholder="プロジェクトを絞り込み..." /></div>
        <div id="dd-proj-list">${renderProjItems()}</div>
      `;
      const menu = mountDropdown('projects', anchor, html);
      menu.querySelector<HTMLElement>('#dd-new-proj')!.onclick = () => {
        closeDropdowns();
        openNewProjectModal((p) => navigate(`/projects/${p.project_key}`));
      };
      const searchIn = menu.querySelector<HTMLInputElement>('#dd-proj-search')!;
      searchIn.onclick = (ev: MouseEvent) => ev.stopPropagation();
      searchIn.oninput = (ev: Event) => {
        menu.querySelector<HTMLElement>('#dd-proj-list')!.innerHTML = renderProjItems((ev.target as HTMLInputElement).value.trim());
      };
    } catch (err) {
      toast((err as ApiError).message, 'error');
    }
  };

  // Dropdown: 最近見た項目
  appEl.querySelector<HTMLElement>('#nav-recent-btn')!.onclick = async (e: MouseEvent) => {
    e.stopPropagation();
    const anchor = (e.currentTarget as HTMLElement).parentElement!;
    if (openDropdownId === 'recent') {
      closeDropdowns();
      return;
    }
    mountDropdown('recent', anchor, '<div class="dropdown-empty">読み込み中...</div>');
    try {
      const data = await api('/api/recent');
      const items = [
        ...(data.issues || []).map(
          (i: ApiData) => `<a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" class="dropdown-item">
            <span class="pill pill-status" style="min-width:58px;height:18px;font-size:10px;background:${esc(i.status_color || '#ed8077')}">${esc(i.status_name || '')}</span>
            <div style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              <strong style="color:#00836b;">${esc(i.issue_key)}</strong> ${esc(i.summary)}
            </div>
          </a>`
        ),
        ...(data.wikis || []).map(
          (
            w: ApiData
          ) => `<a href="/projects/${esc(w.project_key)}/wiki?page=${encodeURIComponent(w.name)}" data-nav="/projects/${esc(w.project_key)}/wiki?page=${encodeURIComponent(w.name)}" class="dropdown-item">
            <span class="icon-inline">${ICONS.wiki}</span> <span>${esc(w.name)} <span class="text-xs text-muted">(${esc(w.project_key)})</span></span>
          </a>`
        ),
      ];
      mountDropdown(
        'recent',
        anchor,
        `<div class="dropdown-header"><span>最近見た課題・Wiki</span></div>${items.join('') || '<div class="dropdown-empty">閲覧履歴はまだありません</div>'}`
      );
    } catch (err) {
      toast((err as ApiError).message, 'error');
    }
  };

  // Dropdown: フィルタ
  appEl.querySelector<HTMLElement>('#nav-filters-btn')!.onclick = async (e: MouseEvent) => {
    e.stopPropagation();
    const anchor = (e.currentTarget as HTMLElement).parentElement!;
    if (openDropdownId === 'filters') {
      closeDropdowns();
      return;
    }
    mountDropdown('filters', anchor, '<div class="dropdown-empty">読み込み中...</div>');
    try {
      const data = await api('/api/filters');
      const list = data.filters || [];
      const html = `
        <div class="dropdown-header"><span>保存済みフィルタ (${list.length})</span></div>
        ${
          list.length
            ? list
                .map((f: ApiData) => {
                  const qs = new URLSearchParams(f.query || {}).toString();
                  const target = f.project_key ? `/projects/${f.project_key}/issues?${qs}` : `/`;
                  return `<div class="dropdown-item" style="justify-content:space-between;">
                    <a href="${esc(target)}" data-nav="${esc(target)}" style="flex:1;color:#222;font-weight:600;">${esc(f.name)}</a>
                    <button type="button" class="btn btn-xs" data-del-filter="${f.id}">削除</button>
                  </div>`;
                })
                .join('')
            : '<div class="dropdown-empty">課題一覧の「検索条件を保存」から追加できます</div>'
        }
      `;
      const menu = mountDropdown('filters', anchor, html);
      menu.querySelectorAll<HTMLElement>('[data-del-filter]').forEach((b) => {
        b.onclick = async (ev: MouseEvent) => {
          ev.stopPropagation();
          await api(`/api/filters/${b.dataset.delFilter}`, { method: 'DELETE' });
          toast('フィルタを削除しました');
          closeDropdowns();
        };
      });
    } catch (err) {
      toast((err as ApiError).message, 'error');
    }
  };

  // Dropdown: + Quick Add
  appEl.querySelector<HTMLElement>('#nav-quick-add')!.onclick = (e: MouseEvent) => {
    e.stopPropagation();
    const anchor = (e.currentTarget as HTMLElement).parentElement!;
    if (openDropdownId === 'quick') {
      closeDropdowns();
      return;
    }
    const addHref = proj ? `/projects/${proj.project_key}/add` : state.projects[0] ? `/projects/${state.projects[0].project_key}/add` : '/';
    const menu = mountDropdown(
      'quick',
      anchor,
      `
        <div class="dropdown-header"><span>クイック追加</span></div>
        <a href="${esc(addHref)}" data-nav="${esc(addHref)}" class="dropdown-item"><span class="dd-icon">${ICONS.plusCircle}</span>課題の追加</a>
        <div class="dropdown-item" id="qa-new-proj"><span class="dd-icon">${ICONS.folderPlus}</span>プロジェクトの追加</div>
        <a href="/space-settings?tab=users" data-nav="/space-settings?tab=users" class="dropdown-item"><span class="dd-icon">${ICONS.user}</span>ユーザーの追加</a>
      `
    );
    menu.querySelector<HTMLElement>('#qa-new-proj')!.onclick = () => {
      closeDropdowns();
      openNewProjectModal((p) => navigate(`/projects/${p.project_key}`));
    };
  };

  // Dropdown: ... More Space Menu
  appEl.querySelector<HTMLElement>('#nav-more-btn')!.onclick = (e: MouseEvent) => {
    e.stopPropagation();
    const anchor = (e.currentTarget as HTMLElement).parentElement!;
    if (openDropdownId === 'more') {
      closeDropdowns();
      return;
    }
    mountDropdown(
      'more',
      anchor,
      `
        <div class="dropdown-header"><span>スペースメニュー</span></div>
        <a href="/gantt" data-nav="/gantt" class="dropdown-item"><span class="dd-icon">${ICONS.gantt}</span>ガントチャート（プロジェクト横断）</a>
        <a href="/space-settings" data-nav="/space-settings" class="dropdown-item"><span class="dd-icon">${ICONS.settings}</span>スペース設定</a>
        <a href="/space-settings?tab=users" data-nav="/space-settings?tab=users" class="dropdown-item"><span class="dd-icon">${ICONS.users}</span>ユーザー・チーム管理</a>
        <a href="/org" data-nav="/org" class="dropdown-item"><span class="dd-icon">${ICONS.building}</span>組織管理・SSO・監査ログ</a>
      `,
      true
    );
  };

  // Dropdown: Watchlist (Eye icon)
  appEl.querySelector<HTMLElement>('#nav-watch-btn')!.onclick = async (e: MouseEvent) => {
    e.stopPropagation();
    const anchor = (e.currentTarget as HTMLElement).parentElement!;
    if (openDropdownId === 'watch') {
      closeDropdowns();
      return;
    }
    mountDropdown('watch', anchor, '<div class="dropdown-empty">読み込み中...</div>', true);
    try {
      const data = await api('/api/watchlist');
      const items = data.items || [];
      mountDropdown(
        'watch',
        anchor,
        `
          <div class="dropdown-header"><span>ウォッチリスト (${items.length})</span></div>
          ${
            items.length
              ? items
                  .map(
                    (i: ApiData) => `
                  <a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" class="dropdown-item" style="flex-direction:column;align-items:flex-start;gap:3px;">
                    <div class="flex items-center justify-between" style="width:100%;">
                      <strong style="color:#00836b;font-size:12px;">${esc(i.issue_key)}</strong>
                      <span class="pill pill-status" style="min-width:60px;height:18px;font-size:10px;background:${esc(i.status_color || '#ed8077')}">${esc(i.status_name || '')}</span>
                    </div>
                    <div style="font-size:12px;color:#222;">${esc(i.summary)}</div>
                    ${i.due_date ? `<div class="text-xs ${isOverdue(i.due_date, i.is_closed) ? 'due-overdue' : 'text-muted'}">期限: ${esc(formatDateShort(i.due_date))}${isOverdue(i.due_date, i.is_closed) ? flameIconHtml() : ''}</div>` : ''}
                  </a>
                `
                  )
                  .join('')
              : '<div class="dropdown-empty">ウォッチ中の課題はありません</div>'
          }
        `,
        true
      );
    } catch (err) {
      toast((err as ApiError).message, 'error');
    }
  };

  // Dropdown: Notifications
  appEl.querySelector<HTMLElement>('#nav-notif-btn')!.onclick = async (e: MouseEvent) => {
    e.stopPropagation();
    const anchor = (e.currentTarget as HTMLElement).parentElement!;
    if (openDropdownId === 'notif') {
      closeDropdowns();
      return;
    }
    mountDropdown('notif', anchor, '<div class="dropdown-empty">読み込み中...</div>', true);
    try {
      const data = await api('/api/notifications');
      state.unreadNotifications = data.unreadCount || 0;
      const list = data.notifications || [];
      const html = `
        <div class="dropdown-header">
          <span>お知らせ (${state.unreadNotifications}件未読)</span>
          <button type="button" class="btn btn-xs" id="notif-read-all">すべて既読</button>
        </div>
        ${
          list.length
            ? list
                .map(
                  (n: ApiData) => `
                <a href="${n.issue_key ? `/view/${esc(n.issue_key)}` : '/'}" data-nav="${n.issue_key ? `/view/${esc(n.issue_key)}` : '/'}" class="dropdown-item" style="${n.is_read ? '' : 'background:#fffde7;'}">
                  ${avatarHtml(n.sender_name || 'S', n.sender_color || '#4CAF93', 'avatar-sm')}
                  <div style="min-width:0;flex:1;">
                    <div class="text-sm"><strong>${esc(n.sender_name || 'System')}</strong> → ${esc(n.issue_key || '')}</div>
                    <div class="text-xs text-muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(n.issue_summary || n.reason)}</div>
                  </div>
                </a>
              `
                )
                .join('')
            : '<div class="dropdown-empty">お知らせはありません</div>'
        }
      `;
      const menu = mountDropdown('notif', anchor, html, true);
      menu.querySelector<HTMLElement>('#notif-read-all')!.onclick = async (ev: MouseEvent) => {
        ev.stopPropagation();
        await api('/api/notifications/read-all', { method: 'POST' });
        state.unreadNotifications = 0;
        const dot = appEl.querySelector('#nav-notif-btn .badge-dot');
        if (dot) dot.remove();
        closeDropdowns();
      };
    } catch (err) {
      toast((err as ApiError).message, 'error');
    }
  };

  // Dropdown: User Menu
  appEl.querySelector<HTMLElement>('#nav-user-btn')!.onclick = (e: MouseEvent) => {
    e.stopPropagation();
    const anchor = (e.currentTarget as HTMLElement).parentElement!;
    if (openDropdownId === 'user') {
      closeDropdowns();
      return;
    }
    const menu = mountDropdown(
      'user',
      anchor,
      `
        <div class="dropdown-header"><span>${esc(state.user?.name || '')} (${esc(state.user?.user_id || '')})</span></div>
        <a href="/space-settings?tab=api" data-nav="/space-settings?tab=api" class="dropdown-item"><span class="dd-icon">${ICONS.key}</span>個人設定・APIキー（Chrome拡張連携）</a>
        <a href="/space-settings" data-nav="/space-settings" class="dropdown-item"><span class="dd-icon">${ICONS.settings}</span>スペース設定</a>
        <a href="/org" data-nav="/org" class="dropdown-item"><span class="dd-icon">${ICONS.building}</span>組織設定・セキュリティ</a>
        <div class="dropdown-divider"></div>
        <div class="dropdown-item" id="logout-btn" style="color:#d9383a;"><span class="dd-icon">${ICONS.logout}</span>ログアウト</div>
      `,
      true
    );
    menu.querySelector<HTMLElement>('#logout-btn')!.onclick = async () => {
      await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      closeDropdowns();
      renderAuthScreen();
    };
  };

  // Dropdown: 9-dot App Switcher
  appEl.querySelector<HTMLElement>('#nav-apps-btn')!.onclick = (e: MouseEvent) => {
    e.stopPropagation();
    const anchor = (e.currentTarget as HTMLElement).parentElement!;
    if (openDropdownId === 'apps') {
      closeDropdowns();
      return;
    }
    mountDropdown(
      'apps',
      anchor,
      `
        <div class="dropdown-header"><span>Tasklog スイート</span></div>
        <a href="/" data-nav="/" class="dropdown-item"><span class="dd-icon">${ICONS.issues}</span>Tasklog ダッシュボード</a>
        <a href="/gantt" data-nav="/gantt" class="dropdown-item"><span class="dd-icon">${ICONS.gantt}</span>プロジェクト横断ガントチャート</a>
        <a href="/org" data-nav="/org" class="dropdown-item"><span class="dd-icon">${ICONS.building}</span>組織管理 (SSO / SCIM / 監査ログ)</a>
        <a href="/space-settings" data-nav="/space-settings" class="dropdown-item"><span class="dd-icon">${ICONS.settings}</span>スペース管理・容量</a>
      `,
      true
    );
  };

  return appEl.querySelector<HTMLElement>('#page-content')!;
}

async function route() {
  closeDropdowns();
  if (!state.user) {
    renderAuthScreen();
    return;
  }

  const path = location.pathname;
  const sp = new URLSearchParams(location.search);

  try {
    // 1. Dashboard
    if (path === '/' || path === '/dashboard') {
      state.currentProject = null;
      state.projectMeta = null;
      const content = buildShell(null, null);
      await renderDashboard(content);
      return;
    }

    // 2. Cross-project Gantt
    if (path === '/gantt') {
      state.currentProject = null;
      state.projectMeta = null;
      if (state.projects.length === 0) {
        const res = await api('/api/projects');
        state.projects = res.projects || [];
      }
      const content = buildShell(null, null, { spaceSubnav: 'gantt' });
      await renderGantt(content, null);
      return;
    }

    // 3. Space Settings
    if (path === '/space-settings') {
      state.currentProject = null;
      state.projectMeta = null;
      const content = buildShell(null, null, { spaceSubnav: sp.get('tab') === 'users' ? 'members' : 'space-settings', flush: true });
      await renderSpaceSettings(content, sp.get('tab') || 'space');
      return;
    }

    // 3b. Organization Settings
    if (path === '/org' || path === '/org-settings') {
      state.currentProject = null;
      state.projectMeta = null;
      const content = buildShell(null, null, { spaceSubnav: 'org' });
      await renderOrgSettings(content);
      return;
    }

    // 4. Global Search
    if (path === '/search') {
      const content = buildShell(null, null, { spaceSubnav: 'search' });
      await renderGlobalSearch(content, sp.get('q') || '');
      return;
    }

    // 5. Issue Detail (/view/:issueKey)
    const viewMatch = path.match(/^\/view\/([^/]+)$/);
    if (viewMatch) {
      const issueKey = decodeURIComponent(viewMatch[1]);
      const projKey = issueKey.split('-')[0];
      const meta = await api(`/api/projects/${encodeURIComponent(projKey)}`);
      state.projectMeta = meta;
      state.currentProject = meta.project;
      const content = buildShell(meta, 'issues');
      await renderIssueDetail(content, issueKey);
      return;
    }

    // 6. Project Routes (/projects/:key/...)
    const projMatch = path.match(/^\/projects\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?$/);
    if (projMatch) {
      const projKey = decodeURIComponent(projMatch[1]);
      const section = projMatch[2] || 'home';
      const extra = projMatch[3] ? decodeURIComponent(projMatch[3]) : null;
      const meta = await api(`/api/projects/${encodeURIComponent(projKey)}`);
      state.projectMeta = meta;
      state.currentProject = meta.project;

      const sidebarMap: Record<string, string> = {
        home: 'home',
        add: 'add',
        edit: 'issues',
        issues: 'issues',
        board: 'board',
        gantt: 'gantt',
        docs: 'docs',
        wiki: 'wiki',
        files: 'files',
        git: 'git',
        settings: 'settings',
      };
      const isFlush = section === 'settings';
      const content = buildShell(meta, sidebarMap[section] || 'home', { flush: isFlush });

      if (section === 'home') await renderProjectHome(content, projKey);
      else if (section === 'add') await renderIssueForm(content, projKey, null);
      else if (section === 'edit' && extra) await renderIssueForm(content, projKey, extra);
      else if (section === 'issues') await renderIssuesList(content, projKey);
      else if (section === 'board') await renderBoard(content, projKey);
      else if (section === 'gantt') await renderGantt(content, projKey);
      else if (section === 'docs') await renderDocuments(content, projKey);
      else if (section === 'wiki') await renderWiki(content, projKey);
      else if (section === 'files') await renderFiles(content, projKey);
      else if (section === 'git') await renderGit(content, projKey);
      else if (section === 'settings') {
        await renderProjectSettings(
          content,
          projKey,
          async () => {
            const refreshed = await api(`/api/projects/${encodeURIComponent(projKey)}`);
            state.projectMeta = refreshed;
            state.currentProject = refreshed.project;
            const shell = document.querySelector('.app-shell');
            if (shell && refreshed.project?.theme) {
              shell.setAttribute('data-project-theme', refreshed.project.theme);
            }
          },
          sp.get('tab') || 'general'
        );
      } else await renderProjectHome(content, projKey);
      return;
    }

    navigate('/');
  } catch (err) {
    toast((err as ApiError).message || 'ページの読み込みに失敗しました', 'error');
    const content = appEl.querySelector<HTMLElement>('#page-content') || appEl;
    content.innerHTML = `<div class="card"><div class="empty-state">${esc((err as ApiError).message)}</div></div>`;
  }
}

async function bootstrap() {
  try {
    const me = await api('/api/bootstrap');
    state.space = me.space;
    state.user = me.user;
    state.needsSetup = me.needsSetup;
    state.ssoEnabled = !!me.ssoEnabled;
    state.ssoProviderName = me.ssoProviderName || 'SSO';
    state.unreadNotifications = me.unreadNotifications || 0;
    if (me.space?.theme) {
      document.body.setAttribute('data-theme', me.space.theme);
    }
    if (state.user) {
      const projRes = await api('/api/projects');
      state.projects = projRes.projects || [];
    }
  } catch (err) {
    toast((err as ApiError).message, 'error');
  }
  await route();
}

// Global SPA link interception + image lightbox
document.addEventListener('click', (e: MouseEvent) => {
  const lb = (e.target as HTMLElement).closest<HTMLElement>('[data-lightbox-src]');
  if (lb) {
    e.preventDefault();
    openImageLightbox(lb.dataset.lightboxSrc, lb.dataset.lightboxTitle || '');
    return;
  }
  const mdImg = (e.target as HTMLElement).closest<HTMLImageElement>('.md-body img');
  if (mdImg && mdImg.src) {
    e.preventDefault();
    openImageLightbox(mdImg.src, mdImg.alt || '');
    return;
  }
  const link = (e.target as HTMLElement).closest<HTMLElement>('a[data-nav]');
  if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
    e.preventDefault();
    navigate(link.dataset.nav!);
    return;
  }
  if (!(e.target as HTMLElement).closest('.dropdown-menu')) {
    closeDropdowns();
  }
});

// Keyboard Shortcuts (/, p, c, ?)
document.addEventListener('keydown', (e: KeyboardEvent) => {
  if (!state.user) return;
  const tag = ((e.target as HTMLElement).tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target as HTMLElement).isContentEditable) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  if (e.key === '/') {
    e.preventDefault();
    document.getElementById('global-search-input')?.focus();
  } else if (e.key === 'p') {
    e.preventDefault();
    document.getElementById('nav-projects-btn')?.click();
  } else if (e.key === 'c' && state.currentProject) {
    e.preventDefault();
    navigate(`/projects/${state.currentProject.project_key}/add`);
  } else if (e.key === '?') {
    e.preventDefault();
    openHelpShortcutsModal();
  }
});

window.addEventListener('popstate', route);
window.addEventListener('tasklog:navigate', route);

bootstrap();
