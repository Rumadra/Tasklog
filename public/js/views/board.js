import { api, state, esc, toast, navigate, priorityIconHtml, avatarHtml, isOverdue } from '../api.js';

export async function renderBoard(container, projectKey) {
  const meta = state.projectMeta;
  const filter = { assigneeId: '', issueTypeId: '', milestoneId: '', keyword: '' };
  let draggedIssueKey = null;

  async function load() {
    const q = new URLSearchParams({ limit: '200' });
    Object.entries(filter).forEach(([k, v]) => { if (v) q.set(k, v); });
    const data = await api(`/api/projects/${encodeURIComponent(projectKey)}/issues?${q.toString()}`);

    const byStatus = {};
    for (const s of meta.statuses) byStatus[s.id] = [];
    for (const i of data.issues) {
      if (byStatus[i.status_id]) byStatus[i.status_id].push(i);
      else if (meta.statuses[0]) byStatus[meta.statuses[0].id].push(i);
    }

    container.innerHTML = `
      <div class="filter-bar">
        <div class="filter-field">
          <label>担当者</label>
          <select class="form-control" id="b-assignee">
            <option value="">すべて</option>
            ${meta.members.map((m) => `<option value="${m.id}" ${String(filter.assigneeId) === String(m.id) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-field">
          <label>種別</label>
          <select class="form-control" id="b-type">
            <option value="">すべて</option>
            ${meta.issueTypes.map((t) => `<option value="${t.id}" ${String(filter.issueTypeId) === String(t.id) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-field">
          <label>マイルストーン</label>
          <select class="form-control" id="b-ms">
            <option value="">すべて</option>
            ${meta.milestones.map((m) => `<option value="${m.id}" ${String(filter.milestoneId) === String(m.id) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-field" style="flex:1;min-width:160px;">
          <label>キーワード</label>
          <input class="form-control" id="b-kw" value="${esc(filter.keyword)}" placeholder="課題を絞り込み" />
        </div>
        <a href="/projects/${esc(projectKey)}/add" data-nav="/projects/${esc(projectKey)}/add" class="btn btn-primary btn-sm">+ 課題の追加</a>
      </div>

      <div class="board-columns">
        ${meta.statuses
          .map((s) => {
            const cards = byStatus[s.id] || [];
            return `
              <div class="board-col" data-status-id="${s.id}">
                <div class="board-col-header" style="border-top-color:${esc(s.color)}">
                  <div class="flex items-center gap-2">
                    <span>${esc(s.name)}</span>
                    <span class="pill" style="background:${esc(s.color)};padding:1px 7px;">${cards.length}</span>
                  </div>
                  <a href="/projects/${esc(projectKey)}/add?statusId=${s.id}" data-nav="/projects/${esc(projectKey)}/add?statusId=${s.id}" class="icon-btn" title="この状態で課題を追加" style="width:24px;height:24px;">+</a>
                </div>
                <div class="board-col-body" data-drop-status="${s.id}">
                  ${
                    cards.length
                      ? cards
                          .map(
                            (i) => `
                        <div class="board-card" draggable="true" data-issue-key="${esc(i.issue_key)}">
                          <div class="flex justify-between items-center mb-2">
                            <span class="pill pill-type" style="background:${esc(i.issue_type_color || '#7EA800')}">${esc(i.issue_type_name || 'タスク')}</span>
                            <span class="text-xs text-muted">${esc(i.issue_key)}</span>
                          </div>
                          <div style="font-weight:600;color:#222;margin-bottom:8px;line-height:1.4;">${esc(i.summary)}</div>
                          <div class="flex justify-between items-center">
                            <div class="flex items-center gap-2">
                              ${priorityIconHtml(i.priority_id)}
                              ${i.due_date ? `<span class="text-xs ${isOverdue(i.due_date, s.is_closed) ? 'due-overdue' : 'text-muted'}">${esc(i.due_date)}</span>` : ''}
                            </div>
                            ${i.assignee_name ? avatarHtml(i.assignee_name, i.assignee_color, 'avatar-sm') : ''}
                          </div>
                        </div>
                      `
                          )
                          .join('')
                      : '<div class="text-xs text-muted" style="text-align:center;padding:18px 8px;">ここにドロップ</div>'
                  }
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    container.querySelector('#b-assignee').onchange = (e) => { filter.assigneeId = e.target.value; load(); };
    container.querySelector('#b-type').onchange = (e) => { filter.issueTypeId = e.target.value; load(); };
    container.querySelector('#b-ms').onchange = (e) => { filter.milestoneId = e.target.value; load(); };
    container.querySelector('#b-kw').onkeydown = (e) => {
      if (e.key === 'Enter') { filter.keyword = e.target.value.trim(); load(); }
    };

    // Drag and Drop
    container.querySelectorAll('.board-card').forEach((card) => {
      card.onclick = () => navigate(`/view/${card.dataset.issueKey}`);
      card.ondragstart = (e) => {
        draggedIssueKey = card.dataset.issueKey;
        card.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      };
      card.ondragend = () => {
        card.classList.remove('dragging');
      };
    });

    container.querySelectorAll('[data-drop-status]').forEach((zone) => {
      zone.ondragover = (e) => {
        e.preventDefault();
        zone.classList.add('drag-over');
      };
      zone.ondragleave = () => zone.classList.remove('drag-over');
      zone.ondrop = async (e) => {
        e.preventDefault();
        zone.classList.remove('drag-over');
        const nextStatusId = Number(zone.dataset.dropStatus);
        if (!draggedIssueKey || !nextStatusId) return;
        try {
          await api(`/api/issues/${encodeURIComponent(draggedIssueKey)}`, {
            method: 'PATCH',
            body: { status_id: nextStatusId },
          });
          toast(`${draggedIssueKey} の状態を更新しました`);
          load();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  }

  await load();
}
