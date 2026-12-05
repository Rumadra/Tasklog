import { api, state, esc, toast, navigate, avatarHtml, ICONS } from './api.js';
import { renderDashboard, openNewProjectModal } from './views/dashboard.js';
import { renderProjectHome } from './views/project-home.js';
import { renderIssueForm } from './views/issue-form.js';
import { renderIssuesList } from './views/issues.js';
import { renderIssueDetail } from './views/issue-detail.js';
import { renderBoard } from './views/board.js';
import { renderGantt } from './views/gantt.js';
import { renderWiki } from './views/wiki.js';
import { renderFiles } from './views/files.js';
import { renderGit } from './views/git.js';
import { renderProjectSettings, renderSpaceSettings } from './views/settings.js';

const appEl = document.getElementById('app');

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
            <button class="auth-tab ${mode === 'login' ? 'active' : ''}" id="tab-login">ログイン</button>
            <button class="auth-tab ${mode === 'register' ? 'active' : ''}" id="tab-register">新規登録</button>
          </div>
          <form id="auth-form">
            ${
              mode === 'register'
                ? `<div class="form-group">
                    <label class="form-label">氏名 *</label>
                    <input class="form-control" name="name" required placeholder="山田 太郎" />
                  </div>`
                : ''
            }
            <div class="form-group">
              <label class="form-label">メールアドレス${mode === 'login' ? ' または ユーザーID' : ' *'}</label>
              <input class="form-control" name="email" required placeholder="admin@tasklog.example" />
            </div>
            <div class="form-group">
              <label class="form-label">パスワード *</label>
              <input class="form-control" name="password" type="password" required minlength="6" placeholder="6文字以上" />
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;padding:9px;">
              ${mode === 'login' ? 'ログイン' : 'アカウントを作成'}
            </button>
          </form>
          ${
            !state.needsSetup && mode === 'login'
              ? `<div class="auth-hint">
                  ローカルデモ用アカウント: <code>admin@tasklog.example</code> / <code>tasklog123</code>
                </div>`
              : ''
          }
        </div>
      </div>
    `;

    appEl.querySelector('#tab-login').onclick = () => { mode = 'login'; draw(); };
    appEl.querySelector('#tab-register').onclick = () => { mode = 'register'; draw(); };
    appEl.querySelector('#auth-form').onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await api(mode === 'login' ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body });
        await bootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }
  draw();
}

function closeDropdowns() {
  document.querySelectorAll('.dropdown-menu').forEach((el) => el.remove());
}

function mountDropdown(anchorEl, html, alignRight = false) {
  closeDropdowns();
  const menu = document.createElement('div');
  menu.className = `dropdown-menu ${alignRight ? 'align-right' : ''}`;
  menu.innerHTML = html;
  anchorEl.style.position = 'relative';
  anchorEl.appendChild(menu);
  return menu;
}

async function renderGlobalSearch(container, q) {
  const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
  container.innerHTML = `
    <div style="max-width:1000px;margin:0 auto;">
      <h2 style="margin:0 0 14px;">検索結果: 「${esc(q)}」</h2>
      <div class="card mb-3">
        <div class="card-header"><span>課題 (${data.issues.length})</span></div>
        <div>
          ${
            data.issues.length
              ? `<table class="data-table"><tbody>${data.issues
                  .map(
                    (i) => `
                  <tr>
                    <td style="width:80px;"><span class="pill pill-type" style="background:${esc(i.issue_type_color || '#7EA800')}">${esc(i.issue_type_name || '')}</span></td>
                    <td style="width:100px;"><a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}">${esc(i.issue_key)}</a></td>
                    <td><a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" style="color:#222;font-weight:600;">${esc(i.summary)}</a></td>
                    <td style="width:90px;"><span class="pill pill-status" style="background:${esc(i.status_color || '#ED8077')}">${esc(i.status_name || '')}</span></td>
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
                    (w) =>
                      `<div style="padding:6px 0;border-bottom:1px solid #EFEFEF;"><a href="/projects/${esc(w.project_key)}/wiki?page=${encodeURIComponent(w.name)}" data-nav="/projects/${esc(w.project_key)}/wiki?page=${encodeURIComponent(w.name)}"><strong>${esc(w.name)}</strong></a> <span class="text-xs text-muted">(${esc(w.project_name)})</span></div>`
                  )
                  .join('')
              : '<div class="text-muted text-sm">該当するWikiページはありません</div>'
          }
        </div>
      </div>
    </div>
  `;
}

function buildShell(projectMeta, activeSidebar) {
  const proj = projectMeta?.project || null;
  const sidebarItems = proj
    ? [
        { id: 'home', label: 'ホーム', icon: ICONS.home, href: `/projects/${proj.project_key}` },
        { id: 'add', label: '課題の追加', icon: ICONS.plus, href: `/projects/${proj.project_key}/add` },
        { id: 'issues', label: '課題', icon: ICONS.issues, href: `/projects/${proj.project_key}/issues` },
        { id: 'board', label: 'ボード', icon: ICONS.board, href: `/projects/${proj.project_key}/board` },
        { id: 'gantt', label: 'ガントチャート', icon: ICONS.gantt, href: `/projects/${proj.project_key}/gantt` },
        { id: 'wiki', label: 'Wiki', icon: ICONS.wiki, href: `/projects/${proj.project_key}/wiki` },
        { id: 'files', label: 'ファイル', icon: ICONS.files, href: `/projects/${proj.project_key}/files` },
        { id: 'git', label: 'Git', icon: ICONS.git, href: `/projects/${proj.project_key}/git` },
        { id: 'settings', label: 'プロジェクト設定', icon: ICONS.settings, href: `/projects/${proj.project_key}/settings` },
      ]
    : [];

  appEl.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar-left">
          <a href="/" data-nav="/" class="brand-btn" title="Tasklog ダッシュボード">T</a>
          <a href="/" data-nav="/" class="topbar-nav-item ${location.pathname === '/' ? 'active' : ''}">ダッシュボード</a>
          <div style="position:relative;"><button class="topbar-nav-item" id="nav-projects-btn">プロジェクト ▾</button></div>
          <div style="position:relative;"><button class="topbar-nav-item" id="nav-recent-btn">最近見た項目 ▾</button></div>
          <div style="position:relative;"><button class="topbar-nav-item" id="nav-filters-btn">フィルタ ▾</button></div>
          <a href="/gantt" data-nav="/gantt" class="topbar-nav-item ${location.pathname === '/gantt' ? 'active' : ''}">横断ガント</a>
          <div style="position:relative;"><button class="topbar-plus-btn" id="nav-quick-add" title="クイック追加">+</button></div>
        </div>
        <div class="topbar-right">
          <form class="global-search" id="global-search-form">
            <span class="search-icon">${ICONS.search}</span>
            <input id="global-search-input" placeholder="全体からキーワード検索" />
          </form>
          <div style="position:relative;">
            <button class="icon-btn" id="nav-notif-btn" title="お知らせ">
              ${ICONS.bell}
              ${state.unreadNotifications > 0 ? `<span class="badge-dot">${state.unreadNotifications}</span>` : ''}
            </button>
          </div>
          <a href="/settings" data-nav="/settings" class="icon-btn" title="スペース・個人設定">${ICONS.settings}</a>
          <div style="position:relative;">
            <button class="icon-btn" id="nav-user-btn" title="${esc(state.user?.name || '')}">
              ${avatarHtml(state.user?.name, state.user?.avatar_color)}
            </button>
          </div>
        </div>
      </header>

      <div class="workspace-body">
        ${
          proj
            ? `
          <aside class="project-sidebar ${state.sidebarCollapsed ? 'collapsed' : ''}" id="project-sidebar">
            <div class="sidebar-toggle-row">
              <button class="sidebar-toggle-btn" id="sidebar-collapse-btn" title="サイドバー切替">${ICONS.menu}</button>
            </div>
            <nav class="sidebar-nav">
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
          </aside>
        `
            : ''
        }

        <div class="main-column">
          ${
            proj
              ? `
            <div class="project-subheader">
              <div class="project-title-group">
                <span class="proj-icon" style="background:${esc(proj.icon_color || '#4CAF93')}">${esc(proj.project_key.slice(0, 2))}</span>
                <h2>${esc(proj.name)} <span class="project-key-muted">(${esc(proj.project_key)})</span></h2>
              </div>
              <div class="flex items-center gap-2">
                <a href="/projects/${esc(proj.project_key)}/add" data-nav="/projects/${esc(proj.project_key)}/add" class="btn btn-primary btn-xs">+ 課題の追加</a>
              </div>
            </div>
          `
              : ''
          }
          <main class="page-content" id="page-content"></main>
        </div>
      </div>
    </div>
  `;

  // Bind sidebar collapse
  const collapseBtn = appEl.querySelector('#sidebar-collapse-btn');
  if (collapseBtn) {
    collapseBtn.onclick = () => {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      appEl.querySelector('#project-sidebar').classList.toggle('collapsed', state.sidebarCollapsed);
    };
  }

  // Global search
  appEl.querySelector('#global-search-form').onsubmit = (e) => {
    e.preventDefault();
    const q = appEl.querySelector('#global-search-input').value.trim();
    if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
  };

  // Topbar Dropdowns
  appEl.querySelector('#nav-projects-btn').onclick = async (e) => {
    e.stopPropagation();
    const res = await api('/api/projects');
    state.projects = res.projects || [];
    const html = `
      <div class="dropdown-header">
        <span>プロジェクト一覧</span>
        <button class="btn btn-primary btn-xs" id="dd-new-proj">+ 追加</button>
      </div>
      ${
        state.projects.length
          ? state.projects
              .map(
                (p) => `
            <a href="/projects/${esc(p.project_key)}" data-nav="/projects/${esc(p.project_key)}" class="dropdown-item">
              <span class="proj-icon" style="width:22px;height:22px;font-size:10px;background:${esc(p.icon_color || '#4CAF93')}">${esc(p.project_key.slice(0, 2))}</span>
              <div><strong>${esc(p.name)}</strong><div class="text-xs text-muted">${esc(p.project_key)}</div></div>
            </a>
          `
              )
              .join('')
          : '<div class="dropdown-empty">プロジェクトがありません</div>'
      }
    `;
    const menu = mountDropdown(e.currentTarget.parentElement, html);
    menu.querySelector('#dd-new-proj').onclick = () => {
      closeDropdowns();
      openNewProjectModal((p) => navigate(`/projects/${p.project_key}`));
    };
  };

  appEl.querySelector('#nav-recent-btn').onclick = async (e) => {
    e.stopPropagation();
    const res = await api('/api/recent');
    const html = `
      <div class="dropdown-header"><span>最近見た課題</span></div>
      ${
        res.issues.length
          ? res.issues
              .map(
                (i) =>
                  `<a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" class="dropdown-item"><strong>${esc(i.issue_key)}</strong> <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(i.summary)}</span></a>`
              )
              .join('')
          : '<div class="dropdown-empty">履歴がありません</div>'
      }
      <div class="dropdown-header"><span>最近見たWiki</span></div>
      ${
        res.wikis.length
          ? res.wikis
              .map(
                (w) =>
                  `<a href="/projects/${esc(w.project_key)}/wiki?page=${encodeURIComponent(w.name)}" data-nav="/projects/${esc(w.project_key)}/wiki?page=${encodeURIComponent(w.name)}" class="dropdown-item">📄 ${esc(w.name)}</a>`
              )
              .join('')
          : '<div class="dropdown-empty">履歴がありません</div>'
      }
    `;
    mountDropdown(e.currentTarget.parentElement, html);
  };

  appEl.querySelector('#nav-filters-btn').onclick = async (e) => {
    e.stopPropagation();
    const res = await api('/api/filters');
    const html = `
      <div class="dropdown-header"><span>保存済みフィルタ</span></div>
      ${
        res.filters.length
          ? res.filters
              .map((f) => {
                const pk = f.query?.projectKey || f.project_key || state.projects[0]?.project_key || '';
                const qs = new URLSearchParams(f.query || {}).toString();
                return `<a href="/projects/${esc(pk)}/issues?${qs}" data-nav="/projects/${esc(pk)}/issues?${qs}" class="dropdown-item">🔖 ${esc(f.name)}</a>`;
              })
              .join('')
          : '<div class="dropdown-empty">保存済みフィルタはありません</div>'
      }
    `;
    mountDropdown(e.currentTarget.parentElement, html);
  };

  appEl.querySelector('#nav-quick-add').onclick = (e) => {
    e.stopPropagation();
    const defaultProj = proj?.project_key || state.projects[0]?.project_key;
    const html = `
      <div class="dropdown-header"><span>クイック追加</span></div>
      ${defaultProj ? `<a href="/projects/${esc(defaultProj)}/add" data-nav="/projects/${esc(defaultProj)}/add" class="dropdown-item">＋ 課題の追加 (${esc(defaultProj)})</a>` : ''}
      <div class="dropdown-item" id="qa-add-proj">＋ プロジェクトの追加</div>
    `;
    const menu = mountDropdown(e.currentTarget.parentElement, html);
    menu.querySelector('#qa-add-proj').onclick = () => {
      closeDropdowns();
      openNewProjectModal((p) => navigate(`/projects/${p.project_key}`));
    };
  };

  appEl.querySelector('#nav-notif-btn').onclick = async (e) => {
    e.stopPropagation();
    const res = await api('/api/notifications');
    const list = res.notifications || [];
    const html = `
      <div class="dropdown-header">
        <span>お知らせ</span>
        <button class="btn btn-xs" id="notif-read-all">すべて既読</button>
      </div>
      ${
        list.length
          ? list
              .map(
                (n) => `
            <a href="${n.issue_key ? `/view/${esc(n.issue_key)}` : '/'}" data-nav="${n.issue_key ? `/view/${esc(n.issue_key)}` : '/'}" class="dropdown-item" style="${n.is_read ? 'opacity:0.65;' : 'background:#F0FAF6;'}">
              ${avatarHtml(n.sender_name || 'S', n.sender_color || '#4CAF93', 'avatar-sm')}
              <div style="min-width:0;">
                <div class="text-sm"><strong>${esc(n.sender_name || 'System')}</strong> が ${esc(n.issue_key || '')} を更新</div>
                <div class="text-xs text-muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(n.issue_summary || '')}</div>
              </div>
            </a>
          `
              )
              .join('')
          : '<div class="dropdown-empty">お知らせはありません</div>'
      }
    `;
    const menu = mountDropdown(e.currentTarget.parentElement, html, true);
    menu.querySelector('#notif-read-all').onclick = async () => {
      await api('/api/notifications/read-all', { method: 'POST' });
      state.unreadNotifications = 0;
      closeDropdowns();
      route();
    };
  };

  appEl.querySelector('#nav-user-btn').onclick = (e) => {
    e.stopPropagation();
    const html = `
      <div class="dropdown-header"><span>${esc(state.user?.name)} (@${esc(state.user?.user_id)})</span></div>
      <a href="/settings" data-nav="/settings" class="dropdown-item">⚙ スペース・個人設定 / APIキー</a>
      <div class="dropdown-item" id="dd-logout" style="color:#D9534F;">ログアウト</div>
    `;
    const menu = mountDropdown(e.currentTarget.parentElement, html, true);
    menu.querySelector('#dd-logout').onclick = async () => {
      await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      closeDropdowns();
      renderAuthScreen();
    };
  };

  return appEl.querySelector('#page-content');
}

async function ensureProjectMeta(projectKey) {
  if (state.projectMeta?.project?.project_key?.toUpperCase() === projectKey.toUpperCase()) {
    return state.projectMeta;
  }
  const meta = await api(`/api/projects/${encodeURIComponent(projectKey)}`);
  state.projectMeta = meta;
  return meta;
}

async function route() {
  closeDropdowns();
  if (!state.user) {
    renderAuthScreen();
    return;
  }

  const p = location.pathname;

  try {
    // 1. Dashboard
    if (p === '/' || p === '/dashboard') {
      const content = buildShell(null, null);
      await renderDashboard(content);
      return;
    }

    // 2. Cross-project Gantt
    if (p === '/gantt') {
      const res = await api('/api/projects');
      state.projects = res.projects || [];
      const content = buildShell(null, null);
      await renderGantt(content, null);
      return;
    }

    // 3. Global Search
    if (p === '/search') {
      const q = new URLSearchParams(location.search).get('q') || '';
      const content = buildShell(null, null);
      await renderGlobalSearch(content, q);
      return;
    }

    // 4. Space & Personal Settings
    if (p === '/settings') {
      const content = buildShell(null, null);
      await renderSpaceSettings(content);
      return;
    }

    // 5. Issue Detail: /view/:issueKey
    const viewMatch = p.match(/^\/view\/([^/]+)$/);
    if (viewMatch) {
      const issueKey = decodeURIComponent(viewMatch[1]);
      const projKey = issueKey.split('-')[0];
      const meta = await ensureProjectMeta(projKey);
      const content = buildShell(meta, 'issues');
      await renderIssueDetail(content, issueKey);
      return;
    }

    // 6. Project Routes: /projects/:key[/sub]
    const projMatch = p.match(/^\/projects\/([^/]+)(?:\/(.*))?$/);
    if (projMatch) {
      const projectKey = decodeURIComponent(projMatch[1]);
      const sub = projMatch[2] || '';
      const meta = await ensureProjectMeta(projectKey);

      if (!sub) {
        const content = buildShell(meta, 'home');
        await renderProjectHome(content, projectKey);
      } else if (sub === 'add') {
        const content = buildShell(meta, 'add');
        await renderIssueForm(content, projectKey);
      } else if (sub.startsWith('edit/')) {
        const issueKey = decodeURIComponent(sub.slice(5));
        const content = buildShell(meta, 'issues');
        await renderIssueForm(content, projectKey, issueKey);
      } else if (sub === 'issues') {
        const content = buildShell(meta, 'issues');
        await renderIssuesList(content, projectKey);
      } else if (sub === 'board') {
        const content = buildShell(meta, 'board');
        await renderBoard(content, projectKey);
      } else if (sub === 'gantt') {
        const content = buildShell(meta, 'gantt');
        await renderGantt(content, projectKey);
      } else if (sub === 'wiki') {
        const content = buildShell(meta, 'wiki');
        await renderWiki(content, projectKey);
      } else if (sub === 'files') {
        const content = buildShell(meta, 'files');
        await renderFiles(content, projectKey);
      } else if (sub === 'git') {
        const content = buildShell(meta, 'git');
        await renderGit(content, projectKey);
      } else if (sub === 'settings') {
        const content = buildShell(meta, 'settings');
        await renderProjectSettings(content, projectKey, async () => {
          state.projectMeta = null;
          await ensureProjectMeta(projectKey);
        });
      } else {
        const content = buildShell(meta, 'home');
        await renderProjectHome(content, projectKey);
      }
      return;
    }

    // Fallback to dashboard
    navigate('/');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function bootstrap() {
  try {
    const data = await api('/api/bootstrap');
    state.space = data.space;
    state.user = data.user;
    state.needsSetup = data.needsSetup;
    state.unreadNotifications = data.unreadNotifications || 0;
    document.body.dataset.theme = data.space?.theme || 'fresh-green';
    document.title = `${data.space?.space_name || 'Tasklog'} — Tasklog`;
    if (state.user) {
      const pRes = await api('/api/projects');
      state.projects = pRes.projects || [];
    }
    await route();
  } catch (err) {
    appEl.innerHTML = `<div class="loading-splash"><p>読み込みエラー: ${esc(err.message)}</p></div>`;
  }
}

// SPA link delegation
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[data-nav]');
  if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
    e.preventDefault();
    navigate(link.dataset.nav);
    return;
  }
  if (!e.target.closest('.dropdown-menu')) {
    closeDropdowns();
  }
});

window.addEventListener('popstate', route);
window.addEventListener('tasklog:navigate', route);

bootstrap();
