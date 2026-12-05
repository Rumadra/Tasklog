import { api, state, esc, toast, avatarHtml, navigate } from '../api.js';
import { renderMarkdown } from '../markdown.js';

function parseYmd(s) {
  if (!s) return null;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function formatYmd(dt) {
  return dt.toISOString().slice(0, 10);
}
function diffDays(a, b) {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}
function addDaysDate(dt, n) {
  return new Date(dt.getTime() + n * 86400000);
}

/**
 * Supports BOTH Project Gantt (/projects/:key/gantt) AND
 * Cross-Project Gantt (/gantt, プロジェクト横断ガントチャート).
 */
export async function renderGantt(container, projectKey = null) {
  const isCrossProject = !projectKey;
  let scale = 'day'; // day | week
  let grouping = isCrossProject ? 'project' : 'none'; // none | assignee | milestone | category | project
  let hideLeft = false;
  let includeClosed = true;
  let selectedProjects = projectKey ? [projectKey] : state.projects.slice(0, 5).map((p) => p.project_key);
  let assigneeFilter = '';
  let sideIssueKey = null;

  const today = new Date();
  const todayUtc = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  let rangeStart = addDaysDate(todayUtc, -12);
  const totalDays = 48;

  async function loadSidePanel(issueKey) {
    sideIssueKey = issueKey;
    const host = container.querySelector('#gantt-sidepanel-host');
    if (!host) return;
    if (!issueKey) { host.innerHTML = ''; return; }
    host.innerHTML = `<div class="issue-slideover"><div class="empty-state">読み込み中...</div></div>`;
    try {
      const data = await api(`/api/issues/${encodeURIComponent(issueKey)}`);
      const i = data.issue;
      host.innerHTML = `
        <div class="issue-slideover" style="width:380px;">
          <div class="flex justify-between items-center mb-2">
            <a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" style="font-weight:700;">${esc(i.issue_key)}</a>
            <button class="icon-btn" id="gantt-close-side">✕</button>
          </div>
          <h3 style="margin:0 0 8px;font-size:15px;">${esc(i.summary)}</h3>
          <div class="flex gap-2 items-center mb-3">
            <span class="pill pill-status" style="background:${esc(i.status_color || '#ED8077')}">${esc(i.status_name || '')}</span>
            <span class="text-xs text-muted">担当: ${esc(i.assignee_name || '未設定')}</span>
          </div>
          <div class="text-xs text-muted mb-3">期間: <strong>${esc(i.start_date || '未設定')}</strong> 〜 <strong>${esc(i.due_date || '未設定')}</strong></div>
          <div class="md-body" style="padding:10px;background:#FAFAFA;border-radius:4px;border:1px solid #EFEFEF;margin-bottom:12px;">
            ${renderMarkdown(i.description)}
          </div>
          <a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" class="btn btn-primary btn-sm" style="width:100%;">課題詳細ページを開く</a>
        </div>
      `;
      host.querySelector('#gantt-close-side').onclick = () => loadSidePanel(null);
    } catch {
      host.innerHTML = '';
    }
  }

  async function load() {
    const q = new URLSearchParams();
    if (selectedProjects.length > 0) q.set('projects', selectedProjects.join(','));
    if (assigneeFilter) q.set('assigneeId', assigneeFilter);
    q.set('includeClosed', String(includeClosed));

    const data = await api(`/api/gantt?${q.toString()}`);
    const issues = data.issues || [];

    const colWidth = scale === 'day' ? 28 : 16;
    const timelineWidth = totalDays * colWidth;

    const days = [];
    for (let i = 0; i < totalDays; i++) {
      const dt = addDaysDate(rangeStart, i);
      const dow = dt.getUTCDay();
      days.push({
        dt,
        ymd: formatYmd(dt),
        day: dt.getUTCDate(),
        month: dt.getUTCMonth() + 1,
        isWeekend: dow === 0 || dow === 6,
        isToday: diffDays(todayUtc, dt) === 0,
      });
    }

    const todayOffset = diffDays(rangeStart, todayUtc);
    const todayLineLeft = todayOffset >= 0 && todayOffset < totalDays ? todayOffset * colWidth + colWidth / 2 : -1;

    // Group issues
    const groups = new Map();
    for (const iss of issues) {
      let gName = 'すべての課題';
      if (grouping === 'project') gName = `${iss.project_name} (${iss.project_key})`;
      else if (grouping === 'assignee') gName = iss.assignee_name || '担当者なし';
      else if (grouping === 'milestone') gName = iss.milestone_name || 'マイルストーンなし';
      else if (grouping === 'category') gName = iss.category_name || 'カテゴリーなし';
      if (!groups.has(gName)) groups.set(gName, []);
      groups.get(gName).push(iss);
    }

    let leftRowsHtml = '';
    let rightRowsHtml = '';

    for (const [gName, list] of groups.entries()) {
      if (grouping !== 'none') {
        leftRowsHtml += `<div class="gantt-group-row">${esc(gName)} (${list.length})</div>`;
        rightRowsHtml += `<div class="gantt-group-row" style="width:${timelineWidth}px;"></div>`;
      }
      for (const iss of list) {
        const sDt = parseYmd(iss.start_date) || parseYmd(iss.due_date);
        const eDt = parseYmd(iss.due_date) || parseYmd(iss.start_date);
        let barHtml = '';
        if (sDt && eDt) {
          const startIdx = diffDays(rangeStart, sDt);
          const spanDays = Math.max(1, diffDays(sDt, eDt) + 1);
          const leftPx = startIdx * colWidth;
          const widthPx = Math.max(colWidth, spanDays * colWidth - 2);
          barHtml = `
            <div class="gantt-bar"
                 data-bar-key="${esc(iss.issue_key)}"
                 data-start="${esc(formatYmd(sDt))}"
                 data-end="${esc(formatYmd(eDt))}"
                 style="left:${leftPx}px;width:${widthPx}px;background:${esc(iss.status_color || '#4488C5')};"
                 title="${esc(iss.issue_key)} ${esc(iss.summary)} (${esc(formatYmd(sDt))} 〜 ${esc(formatYmd(eDt))}) ドラッグで日程変更">
              ${esc(iss.issue_key)} ${esc(iss.summary)}
            </div>
          `;
        }

        leftRowsHtml += `
          <div class="gantt-row" data-row-key="${esc(iss.issue_key)}" style="padding:0 10px;gap:8px;cursor:pointer;">
            <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              ${iss.parent_issue_id ? '<span class="text-muted">↳ </span>' : ''}
              <strong class="text-xs" style="color:var(--link);">${esc(iss.issue_key)}</strong>
              <span>${esc(iss.summary)}</span>
            </span>
            <span style="width:26px;flex-shrink:0;">${iss.assignee_name ? avatarHtml(iss.assignee_name, iss.assignee_color, 'avatar-sm') : ''}</span>
            <span class="pill pill-status" style="background:${esc(iss.status_color || '#ED8077')};min-width:56px;font-size:10px;padding:1px 6px;">${esc(iss.status_name || '')}</span>
          </div>
        `;

        rightRowsHtml += `
          <div class="gantt-row" style="width:${timelineWidth}px;">
            ${barHtml}
          </div>
        `;
      }
    }

    container.innerHTML = `
      ${
        isCrossProject
          ? `<div class="mb-3 flex justify-between items-center" style="flex-wrap:wrap;gap:8px;">
              <div>
                <h2 style="margin:0;font-size:17px;">プロジェクト横断ガントチャート</h2>
                <span class="text-xs text-muted">複数プロジェクトの課題スケジュールと担当者稼働を一画面で把握</span>
              </div>
              <div class="filter-pills">
                ${state.projects
                  .map(
                    (p) => `
                  <button class="filter-pill ${selectedProjects.includes(p.project_key) ? 'active' : ''}" data-toggle-proj="${esc(p.project_key)}">
                    ${esc(p.project_key)}
                  </button>
                `
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }

      <div class="gantt-toolbar">
        <div class="flex items-center gap-2" style="flex-wrap:wrap;">
          <button class="btn btn-sm" id="g-prev">◀ 2週間前</button>
          <button class="btn btn-sm" id="g-today">今日</button>
          <button class="btn btn-sm" id="g-next">2週間後 ▶</button>
          <select class="form-control" id="g-scale" style="width:auto;padding:4px 8px;">
            <option value="day" ${scale === 'day' ? 'selected' : ''}>スケール: 日</option>
            <option value="week" ${scale === 'week' ? 'selected' : ''}>スケール: 週 (広域)</option>
          </select>
          <select class="form-control" id="g-group" style="width:auto;padding:4px 8px;">
            <option value="none" ${grouping === 'none' ? 'selected' : ''}>グルーピング: なし</option>
            ${isCrossProject ? `<option value="project" ${grouping === 'project' ? 'selected' : ''}>プロジェクト別</option>` : ''}
            <option value="assignee" ${grouping === 'assignee' ? 'selected' : ''}>担当者別</option>
            <option value="milestone" ${grouping === 'milestone' ? 'selected' : ''}>マイルストーン別</option>
            <option value="category" ${grouping === 'category' ? 'selected' : ''}>カテゴリー別</option>
          </select>
          <label class="text-xs flex items-center gap-2" style="cursor:pointer;">
            <input type="checkbox" id="g-closed" ${includeClosed ? 'checked' : ''} /> 完了も表示
          </label>
        </div>
        <div class="flex items-center gap-2">
          <button class="btn btn-sm" id="g-toggle-left">${hideLeft ? '一覧を表示' : '一覧を隠す'}</button>
          ${projectKey ? `<a href="/projects/${esc(projectKey)}/add" data-nav="/projects/${esc(projectKey)}/add" class="btn btn-primary btn-sm">+ 課題の追加</a>` : ''}
        </div>
      </div>

      <div class="issues-split-wrap">
        <div class="gantt-container" style="flex:1;min-width:0;">
          <div class="gantt-left ${hideLeft ? 'hidden' : ''}">
            <div class="gantt-header-row" style="padding:0 10px;justify-content:space-between;">
              <span>件名</span>
              <span>担当 / 状態</span>
            </div>
            ${leftRowsHtml || '<div class="empty-state">表示する課題がありません</div>'}
          </div>
          <div class="gantt-right">
            <div class="gantt-header-row" style="width:${timelineWidth}px;">
              ${days
                .map(
                  (d) => `
                <div class="gantt-day-cell ${d.isWeekend ? 'weekend' : ''} ${d.isToday ? 'today' : ''}" style="width:${colWidth}px;">
                  <span style="font-size:9px;opacity:0.75;">${d.day === 1 || d === days[0] ? `${d.month}月` : '&nbsp;'}</span>
                  <span>${d.day}</span>
                </div>
              `
                )
                .join('')}
            </div>
            <div style="position:relative;">
              ${todayLineLeft >= 0 ? `<div class="gantt-today-line" style="left:${todayLineLeft}px;"></div>` : ''}
              ${rightRowsHtml}
            </div>
          </div>
        </div>
        <div id="gantt-sidepanel-host"></div>
      </div>
    `;

    // Bind controls
    container.querySelector('#g-prev').onclick = () => { rangeStart = addDaysDate(rangeStart, -14); load(); };
    container.querySelector('#g-next').onclick = () => { rangeStart = addDaysDate(rangeStart, 14); load(); };
    container.querySelector('#g-today').onclick = () => { rangeStart = addDaysDate(todayUtc, -12); load(); };
    container.querySelector('#g-scale').onchange = (e) => { scale = e.target.value; load(); };
    container.querySelector('#g-group').onchange = (e) => { grouping = e.target.value; load(); };
    container.querySelector('#g-closed').onchange = (e) => { includeClosed = e.target.checked; load(); };
    container.querySelector('#g-toggle-left').onclick = () => { hideLeft = !hideLeft; load(); };

    container.querySelectorAll('[data-toggle-proj]').forEach((btn) => {
      btn.onclick = () => {
        const k = btn.dataset.toggleProj;
        if (selectedProjects.includes(k)) selectedProjects = selectedProjects.filter((x) => x !== k);
        else selectedProjects.push(k);
        load();
      };
    });

    // Click left row -> side panel
    container.querySelectorAll('[data-row-key]').forEach((row) => {
      row.onclick = () => loadSidePanel(row.dataset.rowKey);
    });

    // Horizontal bar drag-to-reschedule
    container.querySelectorAll('.gantt-bar').forEach((bar) => {
      bar.onmousedown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const startX = e.clientX;
        const origLeft = parseFloat(bar.style.left);
        let movedDays = 0;

        const onMove = (ev) => {
          const dx = ev.clientX - startX;
          movedDays = Math.round(dx / colWidth);
          bar.style.left = `${origLeft + movedDays * colWidth}px`;
        };
        const onUp = async () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          if (movedDays === 0) {
            loadSidePanel(bar.dataset.barKey);
            return;
          }
          const newStart = formatYmd(addDaysDate(parseYmd(bar.dataset.start), movedDays));
          const newEnd = formatYmd(addDaysDate(parseYmd(bar.dataset.end), movedDays));
          try {
            await api(`/api/issues/${encodeURIComponent(bar.dataset.barKey)}`, {
              method: 'PATCH',
              body: { start_date: newStart, due_date: newEnd },
            });
            toast(`${bar.dataset.barKey} の日程を ${newStart} 〜 ${newEnd} に変更しました`);
            load();
          } catch (err) {
            toast(err.message, 'error');
            load();
          }
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      };
    });

    if (sideIssueKey) loadSidePanel(sideIssueKey);
  }

  await load();
}
