import {
  api, state, esc, toast, openModal, navigate,
  priorityIconHtml, avatarHtml, activityBadge, formatDateTime, isOverdue
} from '../api.js';

export function renderActivityList(activities) {
  if (!activities || activities.length === 0) {
    return '<div class="empty-state">最近の更新はまだありません</div>';
  }
  const byDate = {};
  for (const a of activities) {
    const day = (a.created_at || '').slice(0, 10);
    if (!byDate[day]) byDate[day] = [];
    byDate[day].push(a);
  }
  return Object.entries(byDate)
    .map(([day, list]) => {
      const itemsHtml = list
        .map((a) => {
          const c = a.content || {};
          let targetHtml = '';
          if (a.issue_key) {
            targetHtml = `<a href="/view/${esc(a.issue_key)}" data-nav="/view/${esc(a.issue_key)}"><strong>${esc(a.issue_key)}</strong> ${esc(a.issue_summary || c.summary || '')}</a>`;
          } else if (a.wiki_name) {
            targetHtml = `<a href="/projects/${esc(a.project_key)}/wiki?page=${encodeURIComponent(a.wiki_name)}" data-nav="/projects/${esc(a.project_key)}/wiki?page=${encodeURIComponent(a.wiki_name)}">Wiki: <strong>${esc(a.wiki_name)}</strong></a>`;
          } else if (c.repo) {
            targetHtml = `<span>${esc(c.repo)} — ${esc(c.message || c.title || '')}</span>`;
          } else if (c.filename) {
            targetHtml = `<span>ファイル: <strong>${esc(c.filename)}</strong></span>`;
          } else if (c.issue_key) {
            targetHtml = `<span>${esc(c.issue_key)} ${esc(c.summary || '')}</span>`;
          }

          const commentPreview = c.comment ? `<div class="text-sm text-muted mt-2">${esc(c.comment)}</div>` : '';
          return `
            <div class="activity-item">
              ${avatarHtml(a.user_name || 'System', a.user_color || '#888', 'avatar-lg')}
              <div class="activity-body">
                <div class="activity-meta">
                  <div>
                    <strong>${esc(a.user_name || 'GitHub')}</strong>
                    ${activityBadge(a.type)}
                    <span class="text-xs text-muted">${esc(a.project_name || '')}</span>
                  </div>
                  <div class="flex items-center gap-2">
                    <span class="activity-time">${esc(formatDateTime(a.created_at))}</span>
                    <button class="star-btn ${a.star_count > 0 ? 'starred' : ''}" data-star-type="activity" data-star-id="${a.id}" title="スターを付ける">
                      ★ <span>${a.star_count || 0}</span>
                    </button>
                  </div>
                </div>
                <div>${targetHtml}</div>
                ${commentPreview}
              </div>
            </div>
          `;
        })
        .join('');
      return `<div class="activity-date-group">${esc(day)}</div>${itemsHtml}`;
    })
    .join('');
}

export function openNewProjectModal(onCreated) {
  openModal(
    'プロジェクトの追加',
    `
      <form id="new-proj-form">
        <div class="form-group">
          <label class="form-label">プロジェクト名 *</label>
          <input class="form-control" name="name" required placeholder="例: 新規プロダクト開発" />
        </div>
        <div class="form-group">
          <label class="form-label">プロジェクトキー *（半角英大文字・数字・アンダースコア）</label>
          <input class="form-control" name="project_key" required placeholder="例: PROD" style="text-transform:uppercase" />
        </div>
        <div class="form-group">
          <label class="form-label">説明</label>
          <textarea class="form-control" name="description" style="min-height:70px" placeholder="プロジェクトの概要"></textarea>
        </div>
        <div class="form-group">
          <label class="form-label">アイコンカラー</label>
          <input type="color" name="icon_color" value="#4CAF93" style="width:54px;height:32px;border:1px solid #ccc;border-radius:4px;" />
        </div>
        <div class="modal-footer" style="padding:12px 0 0;border:none;">
          <button type="button" class="btn" id="cancel-proj-btn">キャンセル</button>
          <button type="submit" class="btn btn-primary">追加</button>
        </div>
      </form>
    `,
    (box, close) => {
      box.querySelector('#cancel-proj-btn').onclick = close;
      box.querySelector('#new-proj-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const res = await api('/api/projects', {
            method: 'POST',
            body: Object.fromEntries(fd.entries()),
          });
          toast(`プロジェクト「${res.project.name}」を作成しました`);
          close();
          if (onCreated) onCreated(res.project);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
  );
}

export async function renderDashboard(container) {
  let myFilter = 'assigned';
  let dueFilter = 'all';

  async function load() {
    const data = await api(`/api/dashboard?myFilter=${myFilter}&dueFilter=${dueFilter}`);
    state.projects = data.projects;

    const projRows = data.projects.length
      ? data.projects
          .map(
            (p) => `
        <div class="project-list-row">
          <div class="project-row-main">
            <span class="proj-icon" style="background:${esc(p.icon_color || '#4CAF93')}">${esc(p.project_key.slice(0, 2))}</span>
            <div style="min-width:0;flex:1;">
              <div class="flex items-center gap-2">
                <a href="/projects/${esc(p.project_key)}" data-nav="/projects/${esc(p.project_key)}" style="font-weight:700;color:#222;font-size:14px;">${esc(p.name)}</a>
                <span class="text-xs text-muted">${esc(p.project_key)}</span>
              </div>
              <div class="project-row-links">
                <a href="/projects/${esc(p.project_key)}/add" data-nav="/projects/${esc(p.project_key)}/add">課題の追加</a>
                <a href="/projects/${esc(p.project_key)}/issues" data-nav="/projects/${esc(p.project_key)}/issues">課題</a>
                <a href="/projects/${esc(p.project_key)}/board" data-nav="/projects/${esc(p.project_key)}/board">ボード</a>
                <a href="/projects/${esc(p.project_key)}/gantt" data-nav="/projects/${esc(p.project_key)}/gantt">ガントチャート</a>
                <a href="/projects/${esc(p.project_key)}/wiki" data-nav="/projects/${esc(p.project_key)}/wiki">Wiki</a>
                <a href="/projects/${esc(p.project_key)}/git" data-nav="/projects/${esc(p.project_key)}/git">Git</a>
              </div>
            </div>
          </div>
          <button class="icon-btn" data-pin-key="${esc(p.project_key)}" title="${p.pinned ? 'ピン留め解除' : 'ピン留め'}" style="color:${p.pinned ? '#F5B400' : '#BBB'}">
            ${p.pinned ? '★' : '☆'}
          </button>
        </div>
      `
          )
          .join('')
      : '<div class="empty-state">プロジェクトがありません。「+ 追加」から作成してください。</div>';

    const issueRows = data.myIssues.length
      ? `<table class="data-table">
          <thead>
            <tr>
              <th>キー</th>
              <th>件名</th>
              <th style="width:48px;text-align:center;">優先度</th>
              <th style="width:88px;">状態</th>
              <th style="width:86px;">期限日</th>
            </tr>
          </thead>
          <tbody>
            ${data.myIssues
              .map(
                (i) => `
              <tr>
                <td style="white-space:nowrap;"><a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}">${esc(i.issue_key)}</a></td>
                <td><a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" style="color:#222;">${esc(i.summary)}</a></td>
                <td style="text-align:center;">${priorityIconHtml(i.priority_id)}</td>
                <td><span class="pill pill-status" style="background:${esc(i.status_color || '#ED8077')}">${esc(i.status_name || '未対応')}</span></td>
                <td class="text-sm ${isOverdue(i.due_date, false) ? 'due-overdue' : 'text-muted'}">${esc(i.due_date || '-')}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>`
      : '<div class="empty-state">該当する課題はありません</div>';

    container.innerHTML = `
      <div class="space-hero">
        <div class="space-hero-badge">T</div>
        <h1>${esc(state.space?.space_name || 'Tasklog Space')}</h1>
      </div>
      <div class="dashboard-grid">
        <div class="flex" style="flex-direction:column;gap:16px;">
          <div class="card">
            <div class="card-header">
              <span>プロジェクト</span>
              <div class="flex gap-2">
                <a href="/gantt" data-nav="/gantt" class="btn btn-xs">横断ガント</a>
                <button class="btn btn-primary btn-xs" id="dash-add-proj">+ プロジェクト追加</button>
              </div>
            </div>
            <div>${projRows}</div>
          </div>

          <div class="card">
            <div class="card-header">
              <span>自分の課題 (${data.myIssues.length})</span>
            </div>
            <div style="padding:10px 14px;border-bottom:1px solid #EFEFEF;display:flex;flex-direction:column;gap:8px;">
              <div class="filter-pills">
                <span class="text-xs text-muted" style="margin-right:4px;">フィルタ:</span>
                <button class="filter-pill ${myFilter === 'assigned' ? 'active' : ''}" data-my="assigned">自分が担当</button>
                <button class="filter-pill ${myFilter === 'created' ? 'active' : ''}" data-my="created">自分が登録</button>
                <button class="filter-pill ${myFilter === 'watching' ? 'active' : ''}" data-my="watching">ウォッチ</button>
              </div>
              <div class="filter-pills">
                <span class="text-xs text-muted" style="margin-right:4px;">期限日:</span>
                <button class="filter-pill ${dueFilter === 'all' ? 'active' : ''}" data-due="all">すべて</button>
                <button class="filter-pill ${dueFilter === 'today' ? 'active' : ''}" data-due="today">今日期限</button>
                <button class="filter-pill ${dueFilter === 'overdue' ? 'active' : ''}" data-due="overdue">期限切れ</button>
              </div>
            </div>
            <div style="overflow-x:auto;">${issueRows}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span>最近の更新</span>
            <span class="text-xs text-muted">全プロジェクト</span>
          </div>
          <div>${renderActivityList(data.activities)}</div>
        </div>
      </div>
    `;

    container.querySelector('#dash-add-proj').onclick = () =>
      openNewProjectModal((proj) => navigate(`/projects/${proj.project_key}`));

    container.querySelectorAll('[data-pin-key]').forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/projects/${btn.dataset.pinKey}/pin`, { method: 'POST' });
        load();
      };
    });

    container.querySelectorAll('[data-my]').forEach((btn) => {
      btn.onclick = () => {
        myFilter = btn.dataset.my;
        load();
      };
    });
    container.querySelectorAll('[data-due]').forEach((btn) => {
      btn.onclick = () => {
        dueFilter = btn.dataset.due;
        load();
      };
    });
    bindStarButtons(container);
  }

  await load();
}

export function bindStarButtons(root) {
  root.querySelectorAll('[data-star-type]').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      try {
        const res = await api('/api/stars', {
          method: 'POST',
          body: { target_type: btn.dataset.starType, target_id: Number(btn.dataset.starId) },
        });
        btn.classList.add('starred');
        const span = btn.querySelector('span');
        if (span) span.textContent = res.count;
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });
}
