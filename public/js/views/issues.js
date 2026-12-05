import {
  api, state, esc, toast, openModal, navigate,
  priorityIconHtml, avatarHtml, formatDateShort, formatDateTime, isOverdue
} from '../api.js';
import { renderMarkdown } from '../markdown.js';

export async function renderIssuesList(container, projectKey) {
  const meta = state.projectMeta;
  const sp = new URLSearchParams(location.search);

  const filter = {
    statusId: sp.get('statusId') || 'not_closed',
    issueTypeId: sp.get('issueTypeId') || '',
    categoryId: sp.get('categoryId') || '',
    milestoneId: sp.get('milestoneId') || '',
    assigneeId: sp.get('assigneeId') || '',
    keyword: sp.get('keyword') || '',
    sort: sp.get('sort') || 'key',
    order: sp.get('order') || 'desc',
  };

  let selectedIds = new Set();
  let activeIssueKey = null;

  function buildQuery() {
    const q = new URLSearchParams();
    Object.entries(filter).forEach(([k, v]) => {
      if (v) q.set(k, v);
    });
    return q.toString();
  }

  async function loadSlideover(issueKey) {
    activeIssueKey = issueKey;
    const panel = container.querySelector('#issue-slideover-host');
    if (!panel) return;
    if (!issueKey) {
      panel.innerHTML = '';
      return;
    }
    panel.innerHTML = `<div class="issue-slideover"><div class="empty-state">読み込み中...</div></div>`;
    try {
      const data = await api(`/api/issues/${encodeURIComponent(issueKey)}`);
      const i = data.issue;
      panel.innerHTML = `
        <div class="issue-slideover">
          <div class="flex justify-between items-center mb-2">
            <div class="flex items-center gap-2">
              <span class="pill pill-type" style="background:${esc(i.issue_type_color || '#7EA800')}">${esc(i.issue_type_name || 'タスク')}</span>
              <a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" style="font-weight:700;">${esc(i.issue_key)}</a>
            </div>
            <div class="flex gap-2">
              <a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" class="btn btn-xs">詳細を開く</a>
              <button class="icon-btn" id="close-slideover" title="閉じる">✕</button>
            </div>
          </div>
          <h3 style="margin:6px 0 10px;font-size:15px;">${esc(i.summary)}</h3>
          <div class="flex items-center gap-2 mb-3" style="flex-wrap:wrap;">
            <select class="form-control" id="slide-status-sel" style="width:auto;padding:4px 8px;font-size:12px;">
              ${meta.statuses.map((s) => `<option value="${s.id}" ${s.id === i.status_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
            </select>
            <span class="text-xs text-muted">担当: <strong>${esc(i.assignee_name || '未設定')}</strong></span>
            ${i.due_date ? `<span class="text-xs text-muted">期限: <strong>${esc(i.due_date)}</strong></span>` : ''}
          </div>
          <div class="md-body" style="padding:10px 12px;background:#FAFAFA;border:1px solid #EFEFEF;border-radius:4px;margin-bottom:14px;">
            ${renderMarkdown(i.description)}
          </div>
          <div style="font-weight:700;font-size:13px;margin-bottom:8px;">コメント (${data.comments.length})</div>
          <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
            ${
              data.comments.length
                ? data.comments
                    .map(
                      (c) => `
                  <div style="padding:8px 10px;border:1px solid #EFEFEF;border-radius:4px;background:#fff;">
                    <div class="flex justify-between text-xs text-muted mb-2">
                      <strong>${esc(c.user_name || 'System')}</strong>
                      <span>${esc(formatDateTime(c.created_at))}</span>
                    </div>
                    ${
                      c.change_log?.length
                        ? `<div class="comment-changelog">${c.change_log.map((ch) => `${esc(ch.label)}: ${esc(ch.old)} → <strong>${esc(ch.new)}</strong>`).join('<br/>')}</div>`
                        : ''
                    }
                    ${c.content ? `<div class="md-body">${renderMarkdown(c.content)}</div>` : ''}
                  </div>
                `
                    )
                    .join('')
                : '<div class="text-xs text-muted">コメントはまだありません</div>'
            }
          </div>
          <form id="slide-comment-form">
            <textarea class="form-control" name="content" style="min-height:64px;" placeholder="コメントを入力..."></textarea>
            <div class="flex justify-between items-center mt-2">
              <span class="text-xs text-muted">Markdown対応</span>
              <button type="submit" class="btn btn-primary btn-xs">コメント登録</button>
            </div>
          </form>
        </div>
      `;
      panel.querySelector('#close-slideover').onclick = () => loadSlideover(null);
      panel.querySelector('#slide-status-sel').onchange = async (e) => {
        await api(`/api/issues/${encodeURIComponent(i.issue_key)}`, {
          method: 'PATCH',
          body: { status_id: Number(e.target.value) },
        });
        toast('状態を更新しました');
        load();
      };
      panel.querySelector('#slide-comment-form').onsubmit = async (e) => {
        e.preventDefault();
        const content = e.target.content.value.trim();
        if (!content) return;
        await api(`/api/issues/${encodeURIComponent(i.issue_key)}/comments`, {
          method: 'POST',
          body: { content },
        });
        toast('コメントを登録しました');
        loadSlideover(i.issue_key);
      };
    } catch (err) {
      panel.innerHTML = `<div class="issue-slideover"><div class="empty-state">${esc(err.message)}</div></div>`;
    }
  }

  function openBulkModal() {
    openModal(
      `選択中の課題 (${selectedIds.size}件) を一括編集`,
      `
        <form id="bulk-form">
          <div class="form-group">
            <label class="form-label">状態</label>
            <select class="form-control" name="status_id">
              <option value="__keep__">変更しない</option>
              ${meta.statuses.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">担当者</label>
            <select class="form-control" name="assignee_id">
              <option value="__keep__">変更しない</option>
              <option value="">未設定にする</option>
              ${meta.members.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">マイルストーン</label>
            <select class="form-control" name="milestone_id">
              <option value="__keep__">変更しない</option>
              <option value="">未設定にする</option>
              ${meta.milestones.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">優先度</label>
            <select class="form-control" name="priority_id">
              <option value="__keep__">変更しない</option>
              ${state.priorities.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}
            </select>
          </div>
          <div class="modal-footer" style="padding:12px 0 0;border:none;justify-content:space-between;">
            <button type="button" class="btn btn-danger btn-sm" id="bulk-delete-btn">選択中を削除</button>
            <div class="flex gap-2">
              <button type="button" class="btn" id="bulk-cancel">キャンセル</button>
              <button type="submit" class="btn btn-primary">一括更新</button>
            </div>
          </div>
        </form>
      `,
      (box, close) => {
        box.querySelector('#bulk-cancel').onclick = close;
        box.querySelector('#bulk-delete-btn').onclick = async () => {
          if (!confirm(`${selectedIds.size}件の課題を完全に削除しますか？`)) return;
          await api(`/api/projects/${encodeURIComponent(projectKey)}/issues/bulk`, {
            method: 'POST',
            body: { action: 'delete', issueIds: [...selectedIds] },
          });
          toast('課題を削除しました');
          selectedIds.clear();
          close();
          load();
        };
        box.querySelector('#bulk-form').onsubmit = async (e) => {
          e.preventDefault();
          const payload = Object.fromEntries(new FormData(e.target).entries());
          payload.issueIds = [...selectedIds];
          await api(`/api/projects/${encodeURIComponent(projectKey)}/issues/bulk`, { method: 'POST', body: payload });
          toast(`${selectedIds.size}件の課題を一括更新しました`);
          selectedIds.clear();
          close();
          load();
        };
      }
    );
  }

  async function load() {
    const qs = buildQuery();
    const data = await api(`/api/projects/${encodeURIComponent(projectKey)}/issues?${qs}`);

    container.innerHTML = `
      <div class="filter-bar">
        <div class="filter-field">
          <label>状態</label>
          <select class="form-control" id="f-status">
            <option value="">すべて</option>
            <option value="not_closed" ${filter.statusId === 'not_closed' ? 'selected' : ''}>完了以外</option>
            ${meta.statuses.map((s) => `<option value="${s.id}" ${String(filter.statusId) === String(s.id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-field">
          <label>種別</label>
          <select class="form-control" id="f-type">
            <option value="">すべて</option>
            ${meta.issueTypes.map((t) => `<option value="${t.id}" ${String(filter.issueTypeId) === String(t.id) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-field">
          <label>カテゴリー</label>
          <select class="form-control" id="f-cat">
            <option value="">すべて</option>
            ${meta.categories.map((c) => `<option value="${c.id}" ${String(filter.categoryId) === String(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-field">
          <label>マイルストーン</label>
          <select class="form-control" id="f-ms">
            <option value="">すべて</option>
            ${meta.milestones.map((m) => `<option value="${m.id}" ${String(filter.milestoneId) === String(m.id) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-field">
          <label>担当者</label>
          <select class="form-control" id="f-assignee">
            <option value="">すべて</option>
            <option value="unassigned" ${filter.assigneeId === 'unassigned' ? 'selected' : ''}>未設定</option>
            ${meta.members.map((m) => `<option value="${m.id}" ${String(filter.assigneeId) === String(m.id) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-field" style="flex:1;min-width:170px;">
          <label>キーワード</label>
          <input class="form-control" id="f-keyword" value="${esc(filter.keyword)}" placeholder="キー・件名・詳細を検索" />
        </div>
        <div class="flex gap-2">
          <button class="btn btn-sm" id="save-filter-btn">フィルタ保存</button>
          <a class="btn btn-sm" href="/api/projects/${encodeURIComponent(projectKey)}/issues?${qs}&format=csv">CSV出力</a>
          <a class="btn btn-primary btn-sm" href="/projects/${esc(projectKey)}/add" data-nav="/projects/${esc(projectKey)}/add">+ 課題の追加</a>
        </div>
      </div>

      <div class="flex justify-between items-center mb-2">
        <div class="flex items-center gap-2">
          <span class="text-sm text-muted">全 <strong>${data.total}</strong> 件中 ${data.issues.length} 件を表示</span>
          ${
            selectedIds.size > 0
              ? `<button class="btn btn-primary btn-xs" id="open-bulk-btn">選択中の課題を編集 (${selectedIds.size})</button>`
              : ''
          }
        </div>
        <span class="text-xs text-muted">行をクリックすると右側に詳細パネルを表示します</span>
      </div>

      <div class="issues-split-wrap card">
        <div class="issues-table-pane">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width:32px;"><input type="checkbox" id="check-all-issues" /></th>
                <th data-sort="issue_type">種別</th>
                <th data-sort="key">キー</th>
                <th data-sort="summary">件名</th>
                <th data-sort="assignee">担当者</th>
                <th data-sort="status">状態</th>
                <th data-sort="priority" style="text-align:center;">優先度</th>
                <th data-sort="start_date">開始日</th>
                <th data-sort="due_date">期限日</th>
                <th data-sort="updated">更新日</th>
              </tr>
            </thead>
            <tbody>
              ${
                data.issues.length
                  ? data.issues
                      .map(
                        (i) => `
                    <tr data-issue-key="${esc(i.issue_key)}" class="${activeIssueKey === i.issue_key ? 'selected-row' : ''}" style="cursor:pointer;">
                      <td onclick="event.stopPropagation()"><input type="checkbox" class="issue-cb" value="${i.id}" ${selectedIds.has(i.id) ? 'checked' : ''} /></td>
                      <td><span class="pill pill-type" style="background:${esc(i.issue_type_color || '#7EA800')}">${esc(i.issue_type_name || 'タスク')}</span></td>
                      <td style="white-space:nowrap;"><a href="/view/${esc(i.issue_key)}" data-nav="/view/${esc(i.issue_key)}" onclick="event.stopPropagation()">${esc(i.issue_key)}</a></td>
                      <td>
                        <div style="font-weight:600;color:#222;">${esc(i.summary)}</div>
                        <div class="text-xs text-muted">
                          ${i.category_name ? `[${esc(i.category_name)}] ` : ''}
                          ${i.milestone_name ? `🚩 ${esc(i.milestone_name)} ` : ''}
                          ${i.child_count > 0 ? `↳ 子課題 ${i.child_count} ` : ''}
                          ${i.comment_count > 0 ? `💬 ${i.comment_count}` : ''}
                        </div>
                      </td>
                      <td style="white-space:nowrap;">
                        ${i.assignee_name ? `<div class="flex items-center gap-2">${avatarHtml(i.assignee_name, i.assignee_color, 'avatar-sm')}<span>${esc(i.assignee_name)}</span></div>` : '<span class="text-muted">-</span>'}
                      </td>
                      <td><span class="pill pill-status" style="background:${esc(i.status_color || '#ED8077')}">${esc(i.status_name || '未対応')}</span></td>
                      <td style="text-align:center;">${priorityIconHtml(i.priority_id)}</td>
                      <td class="text-sm text-muted" style="white-space:nowrap;">${esc(i.start_date || '-')}</td>
                      <td class="text-sm ${isOverdue(i.due_date, i.is_closed) ? 'due-overdue' : 'text-muted'}" style="white-space:nowrap;">${esc(i.due_date || '-')}</td>
                      <td class="text-xs text-muted" style="white-space:nowrap;">${esc(formatDateShort(i.updated_at))}</td>
                    </tr>
                  `
                      )
                      .join('')
                  : '<tr><td colspan="10"><div class="empty-state">条件に一致する課題がありません</div></td></tr>'
              }
            </tbody>
          </table>
        </div>
        <div id="issue-slideover-host"></div>
      </div>
    `;

    // Bind filters
    const bindSelect = (id, key) => {
      container.querySelector(`#${id}`).onchange = (e) => {
        filter[key] = e.target.value;
        load();
      };
    };
    bindSelect('f-status', 'statusId');
    bindSelect('f-type', 'issueTypeId');
    bindSelect('f-cat', 'categoryId');
    bindSelect('f-ms', 'milestoneId');
    bindSelect('f-assignee', 'assigneeId');

    const kwEl = container.querySelector('#f-keyword');
    kwEl.onkeydown = (e) => {
      if (e.key === 'Enter') {
        filter.keyword = kwEl.value.trim();
        load();
      }
    };

    container.querySelector('#save-filter-btn').onclick = async () => {
      const name = prompt('保存するフィルタ名を入力してください');
      if (!name) return;
      await api('/api/filters', {
        method: 'POST',
        body: { name, project_id: meta.project.id, query: { ...filter, projectKey } },
      });
      toast(`フィルタ「${name}」を保存しました`);
    };

    // Sort headers
    container.querySelectorAll('th[data-sort]').forEach((th) => {
      th.onclick = () => {
        const s = th.dataset.sort;
        if (filter.sort === s) filter.order = filter.order === 'asc' ? 'desc' : 'asc';
        else {
          filter.sort = s;
          filter.order = 'asc';
        }
        load();
      };
    });

    // Checkboxes
    container.querySelectorAll('.issue-cb').forEach((cb) => {
      cb.onchange = () => {
        const id = Number(cb.value);
        if (cb.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        load();
      };
    });
    const checkAll = container.querySelector('#check-all-issues');
    if (checkAll) {
      checkAll.checked = data.issues.length > 0 && data.issues.every((i) => selectedIds.has(i.id));
      checkAll.onchange = () => {
        if (checkAll.checked) data.issues.forEach((i) => selectedIds.add(i.id));
        else selectedIds.clear();
        load();
      };
    }

    const bulkBtn = container.querySelector('#open-bulk-btn');
    if (bulkBtn) bulkBtn.onclick = openBulkModal;

    // Row click -> slideover
    container.querySelectorAll('tbody tr[data-issue-key]').forEach((tr) => {
      tr.onclick = () => {
        container.querySelectorAll('tbody tr.selected-row').forEach((r) => r.classList.remove('selected-row'));
        tr.classList.add('selected-row');
        loadSlideover(tr.dataset.issueKey);
      };
    });

    if (activeIssueKey) loadSlideover(activeIssueKey);
  }

  await load();
}
