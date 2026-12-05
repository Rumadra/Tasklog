import {
  api, state, esc, toast, navigate,
  priorityIconHtml, priorityLabel, avatarHtml, formatDateTime, isOverdue
} from '../api.js';
import { renderMarkdown } from '../markdown.js';
import { bindStarButtons } from './dashboard.js';

export async function renderIssueDetail(container, issueKey) {
  async function load() {
    const data = await api(`/api/issues/${encodeURIComponent(issueKey)}`);
    const i = data.issue;
    const meta = state.projectMeta;

    const childRows = data.children.length
      ? data.children
          .map(
            (c) => `
          <div class="flex justify-between items-center" style="padding:7px 10px;border-bottom:1px solid #F0F0F0;">
            <div class="flex items-center gap-2">
              <span class="pill pill-type" style="background:${esc(c.issue_type_color || '#7EA800')}">${esc(c.issue_type_name || 'タスク')}</span>
              <a href="/view/${esc(c.issue_key)}" data-nav="/view/${esc(c.issue_key)}" style="font-weight:700;">${esc(c.issue_key)}</a>
              <a href="/view/${esc(c.issue_key)}" data-nav="/view/${esc(c.issue_key)}" style="color:#222;">${esc(c.summary)}</a>
            </div>
            <div class="flex items-center gap-2">
              ${c.assignee_name ? `<span class="text-xs text-muted">${esc(c.assignee_name)}</span>` : ''}
              <span class="pill pill-status" style="background:${esc(c.status_color || '#ED8077')}">${esc(c.status_name || '未対応')}</span>
            </div>
          </div>
        `
          )
          .join('')
      : '<div class="text-sm text-muted" style="padding:10px;">子課題はまだありません</div>';

    const attachRows = data.attachments.length
      ? data.attachments
          .map(
            (a) => `
          <div class="flex justify-between items-center" style="padding:6px 10px;border:1px solid #EFEFEF;border-radius:4px;background:#FAFAFA;">
            <div>
              📎 <a href="/api/attachments/${a.id}/download" target="_blank" rel="noopener">${esc(a.filename)}</a>
              <span class="text-xs text-muted">(${Math.max(1, Math.round((a.size_bytes || 0) / 1024))} KB)</span>
            </div>
            <button class="btn btn-xs" data-del-att="${a.id}">削除</button>
          </div>
        `
          )
          .join('')
      : '';

    const ghRows = data.githubEvents.length
      ? `<div class="card mb-3">
          <div class="card-header"><span>連携されたGitHubコミット / プルリクエスト (${data.githubEvents.length})</span></div>
          <div>
            ${data.githubEvents
              .map(
                (ev) => `
              <div class="flex justify-between items-center" style="padding:8px 14px;border-bottom:1px solid #F0F0F0;">
                <div>
                  <span class="pill ${ev.event_type === 'pull_request' ? 'pill-pr-' + (ev.state || 'open') : ''}" style="${ev.event_type === 'push' ? 'background:#8E6CEF' : ''}">
                    ${ev.event_type === 'pull_request' ? `PR #${ev.ref_number || ''}` : `Commit ${esc(ev.sha || '')}`}
                  </span>
                  <strong style="margin-left:6px;">${esc(ev.title)}</strong>
                  <span class="text-xs text-muted">by ${esc(ev.author)}</span>
                </div>
                ${ev.url ? `<a href="${esc(ev.url)}" target="_blank" rel="noopener" class="btn btn-xs">GitHubで開く</a>` : ''}
              </div>
            `
              )
              .join('')}
          </div>
        </div>`
      : '';

    const commentsHtml = data.comments.length
      ? data.comments
          .map(
            (c) => `
          <div class="comment-card">
            <div class="flex justify-between items-center mb-2">
              <div class="flex items-center gap-2">
                ${avatarHtml(c.user_name || 'GitHub', c.user_color || '#888')}
                <strong>${esc(c.user_name || 'GitHub連携')}</strong>
                <span class="text-xs text-muted">${esc(formatDateTime(c.created_at))}</span>
              </div>
              <button class="star-btn ${c.star_count > 0 ? 'starred' : ''}" data-star-type="comment" data-star-id="${c.id}">
                ★ <span>${c.star_count || 0}</span>
              </button>
            </div>
            ${
              c.change_log?.length
                ? `<div class="comment-changelog">${c.change_log
                    .map((ch) => `<div>・<strong>${esc(ch.label)}</strong>: ${esc(ch.old)} → <strong>${esc(ch.new)}</strong></div>`)
                    .join('')}</div>`
                : ''
            }
            ${c.content ? `<div class="md-body mt-2">${renderMarkdown(c.content)}</div>` : ''}
          </div>
        `
          )
          .join('')
      : '<div class="empty-state">コメントはまだありません</div>';

    container.innerHTML = `
      <div class="issue-detail-container">
        ${
          data.parent
            ? `<div class="text-sm mb-2">親課題: <a href="/view/${esc(data.parent.issue_key)}" data-nav="/view/${esc(data.parent.issue_key)}"><strong>${esc(data.parent.issue_key)}</strong> ${esc(data.parent.summary)}</a></div>`
            : ''
        }

        <div class="flex justify-between items-center mb-3" style="flex-wrap:wrap;gap:10px;">
          <div class="flex items-center gap-2">
            <span class="pill pill-type" style="background:${esc(i.issue_type_color || '#7EA800')}">${esc(i.issue_type_name || 'タスク')}</span>
            <strong style="font-size:15px;color:#555;">${esc(i.issue_key)}</strong>
            <button class="btn btn-xs" id="copy-issue-key" title="キーと件名をコピー">📋 コピー</button>
          </div>
          <div class="flex items-center gap-2">
            <span class="pill pill-status" style="background:${esc(i.status_color || '#ED8077')}">${esc(i.status_name || '未対応')}</span>
            <button class="star-btn ${i.star_count > 0 ? 'starred' : ''}" data-star-type="issue" data-star-id="${i.id}">
              ★ <span>${i.star_count || 0}</span>
            </button>
            <button class="btn btn-xs ${i.is_watching ? 'btn-primary' : ''}" id="watch-issue-btn">
              👁 ${i.is_watching ? 'ウォッチ中' : 'ウォッチ'} (${data.watchers.length})
            </button>
            <a href="/projects/${esc(i.project_key)}/edit/${esc(i.issue_key)}" data-nav="/projects/${esc(i.project_key)}/edit/${esc(i.issue_key)}" class="btn btn-xs">編集</a>
            <button class="btn btn-xs" id="delete-issue-btn" style="color:#D9534F;">削除</button>
          </div>
        </div>

        <h1 style="margin:0 0 14px;font-size:20px;line-height:1.35;">${esc(i.summary)}</h1>

        <div class="card mb-3">
          <div class="card-body">
            <div class="flex items-center gap-2 mb-3 text-sm text-muted">
              ${avatarHtml(i.creator_name || 'User', i.creator_color || '#4CAF93')}
              <span><strong>${esc(i.creator_name || '')}</strong> が ${esc(formatDateTime(i.created_at))} に登録</span>
              <span>・更新: ${esc(formatDateTime(i.updated_at))}</span>
            </div>

            <div class="md-body" style="min-height:48px;">${renderMarkdown(i.description)}</div>

            <div class="issue-meta-grid">
              <div class="issue-meta-row"><span class="issue-meta-label">優先度</span><span class="issue-meta-val">${priorityIconHtml(i.priority_id)} ${priorityLabel(i.priority_id)}</span></div>
              <div class="issue-meta-row"><span class="issue-meta-label">担当者</span><span class="issue-meta-val">${i.assignee_name ? `${avatarHtml(i.assignee_name, i.assignee_color, 'avatar-sm')} ${esc(i.assignee_name)}` : '未設定'}</span></div>
              <div class="issue-meta-row"><span class="issue-meta-label">カテゴリー</span><span class="issue-meta-val">${esc(i.category_name || '未設定')}</span></div>
              <div class="issue-meta-row"><span class="issue-meta-label">マイルストーン</span><span class="issue-meta-val">${esc(i.milestone_name || '未設定')}</span></div>
              <div class="issue-meta-row"><span class="issue-meta-label">開始日</span><span class="issue-meta-val">${esc(i.start_date || '未設定')}</span></div>
              <div class="issue-meta-row"><span class="issue-meta-label">期限日</span><span class="issue-meta-val ${isOverdue(i.due_date, i.is_closed) ? 'due-overdue' : ''}">${esc(i.due_date || '未設定')}</span></div>
              <div class="issue-meta-row"><span class="issue-meta-label">予定時間</span><span class="issue-meta-val">${i.estimated_hours != null ? `${i.estimated_hours} h` : '未設定'}</span></div>
              <div class="issue-meta-row"><span class="issue-meta-label">実績時間</span><span class="issue-meta-val">${i.actual_hours != null ? `${i.actual_hours} h` : '未設定'}</span></div>
            </div>

            <div class="mt-3">
              <div class="flex justify-between items-center mb-2">
                <strong class="text-sm">添付ファイル (${data.attachments.length})</strong>
                <label class="btn btn-xs" style="cursor:pointer;">
                  + ファイル添付
                  <input type="file" id="detail-upload-input" style="display:none;" />
                </label>
              </div>
              <div style="display:flex;flex-direction:column;gap:6px;">${attachRows}</div>
            </div>
          </div>
        </div>

        <div class="card mb-3">
          <div class="card-header">
            <span>子課題 (${data.children.length})</span>
            <a href="/projects/${esc(i.project_key)}/add?parentId=${i.id}" data-nav="/projects/${esc(i.project_key)}/add?parentId=${i.id}" class="btn btn-xs">+ 子課題を追加</a>
          </div>
          <div>${childRows}</div>
        </div>

        ${ghRows}

        <div class="card">
          <div class="card-header"><span>コメント (${data.comments.length})</span></div>
          <div>${commentsHtml}</div>
        </div>

        <form id="detail-comment-form" class="sticky-comment-box">
          <div class="form-group mb-2">
            <textarea class="form-control" name="content" style="min-height:80px;" placeholder="コメントを入力...（@ユーザーID でメンション、TASK-1 で課題リンク）"></textarea>
          </div>
          <div class="flex gap-2 items-center" style="flex-wrap:wrap;justify-content:space-between;">
            <div class="flex gap-2 items-center" style="flex-wrap:wrap;">
              <select class="form-control" name="status_id" style="width:auto;padding:4px 8px;">
                ${(meta?.statuses || []).map((s) => `<option value="${s.id}" ${s.id === i.status_id ? 'selected' : ''}>状態: ${esc(s.name)}</option>`).join('')}
              </select>
              <select class="form-control" name="assignee_id" style="width:auto;padding:4px 8px;">
                <option value="">担当: 未設定</option>
                ${(meta?.members || []).map((m) => `<option value="${m.id}" ${m.id === i.assignee_id ? 'selected' : ''}>担当: ${esc(m.name)}</option>`).join('')}
              </select>
              <select class="form-control" name="resolution_id" style="width:auto;padding:4px 8px;">
                <option value="">完了理由: 未設定</option>
                ${state.resolutions.map((r) => `<option value="${r.id}" ${i.resolution_id === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}
              </select>
              <input class="form-control" type="date" name="due_date" value="${esc(i.due_date || '')}" style="width:auto;padding:4px 8px;" title="期限日" />
              <input class="form-control" type="number" step="0.5" name="actual_hours" value="${esc(i.actual_hours ?? '')}" placeholder="実績(h)" style="width:90px;padding:4px 8px;" />
            </div>
            <button type="submit" class="btn btn-primary">登録</button>
          </div>
        </form>
      </div>
    `;

    container.querySelector('#copy-issue-key').onclick = () => {
      navigator.clipboard?.writeText(`${i.issue_key} ${i.summary}`);
      toast('課題キーと件名をコピーしました');
    };

    container.querySelector('#watch-issue-btn').onclick = async () => {
      await api(`/api/issues/${encodeURIComponent(i.issue_key)}/watch`, { method: 'POST' });
      load();
    };

    container.querySelector('#delete-issue-btn').onclick = async () => {
      if (!confirm(`課題 ${i.issue_key} を削除しますか？`)) return;
      await api(`/api/issues/${encodeURIComponent(i.issue_key)}`, { method: 'DELETE' });
      toast(`${i.issue_key} を削除しました`);
      navigate(`/projects/${i.project_key}/issues`);
    };

    container.querySelector('#detail-upload-input').onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('file', file);
      fd.append('issue_id', String(i.id));
      try {
        await api(`/api/projects/${encodeURIComponent(i.project_key)}/files/upload`, { method: 'POST', body: fd });
        toast('ファイルを添付しました');
        load();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    container.querySelectorAll('[data-del-att]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('添付ファイルを削除しますか？')) return;
        await api(`/api/attachments/${btn.dataset.delAtt}`, { method: 'DELETE' });
        toast('添付ファイルを削除しました');
        load();
      };
    });

    container.querySelector('#detail-comment-form').onsubmit = async (e) => {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.target).entries());
      try {
        await api(`/api/issues/${encodeURIComponent(i.issue_key)}/comments`, { method: 'POST', body: payload });
        toast('更新しました');
        load();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    bindStarButtons(container);
  }

  await load();
}
