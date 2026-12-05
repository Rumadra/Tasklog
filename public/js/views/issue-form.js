import { api, state, esc, toast, navigate } from '../api.js';
import { renderMarkdown } from '../markdown.js';

export async function renderIssueForm(container, projectKey, editIssueKey = null) {
  const meta = state.projectMeta;
  let existing = null;
  if (editIssueKey) {
    const res = await api(`/api/issues/${encodeURIComponent(editIssueKey)}`);
    existing = res.issue;
  }

  const sp = new URLSearchParams(location.search);
  const presetParentId = sp.get('parentId') || existing?.parent_issue_id || '';
  const presetStatusId = sp.get('statusId') || existing?.status_id || meta.statuses[0]?.id || '';

  container.innerHTML = `
    <div style="max-width:960px;margin:0 auto;">
      <h2 style="margin:0 0 14px;font-size:17px;">${existing ? `課題の編集 (${esc(existing.issue_key)})` : '課題の追加'}</h2>
      <form id="issue-form" class="card">
        <div class="card-body">
          <div class="flex gap-3 mb-3" style="flex-wrap:wrap;">
            <div style="width:180px;">
              <label class="form-label">種別</label>
              <select class="form-control" name="issue_type_id">
                ${meta.issueTypes
                  .map(
                    (t) =>
                      `<option value="${t.id}" ${Number(existing?.issue_type_id) === t.id ? 'selected' : ''}>${esc(t.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div style="flex:1;min-width:260px;">
              <label class="form-label">件名 *</label>
              <input class="form-control" name="summary" required value="${esc(existing?.summary || '')}" placeholder="課題の件名を入力" />
            </div>
          </div>

          <div class="form-group">
            <div class="flex justify-between items-center mb-2">
              <label class="form-label" style="margin:0;">詳細（Markdown対応 / @メンション / 課題キー自動リンク）</label>
              <div class="flex gap-2">
                <button type="button" class="btn btn-xs" id="md-toggle-preview">プレビュー</button>
              </div>
            </div>
            <textarea class="form-control" name="description" id="issue-desc-input" style="min-height:180px;" placeholder="課題の詳細を入力...">${esc(existing?.description || '')}</textarea>
            <div id="issue-desc-preview" class="md-body" style="display:none;padding:12px;border:1px solid #DCDCDC;border-radius:4px;background:#FAFAFA;min-height:180px;"></div>
          </div>

          <div class="issue-meta-grid">
            <div class="form-group" style="margin:0;">
              <label class="form-label">状態</label>
              <select class="form-control" name="status_id">
                ${meta.statuses
                  .map((s) => `<option value="${s.id}" ${Number(presetStatusId) === s.id ? 'selected' : ''}>${esc(s.name)}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="form-group" style="margin:0;">
              <label class="form-label">担当者</label>
              <select class="form-control" name="assignee_id">
                <option value="">未設定</option>
                ${meta.members
                  .map((m) => `<option value="${m.id}" ${Number(existing?.assignee_id) === m.id ? 'selected' : ''}>${esc(m.name)}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="form-group" style="margin:0;">
              <label class="form-label">優先度</label>
              <select class="form-control" name="priority_id">
                ${state.priorities
                  .map((p) => `<option value="${p.id}" ${(existing?.priority_id || 3) === p.id ? 'selected' : ''}>${esc(p.name)}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="form-group" style="margin:0;">
              <label class="form-label">カテゴリー</label>
              <select class="form-control" name="category_id">
                <option value="">未設定</option>
                ${meta.categories
                  .map((c) => `<option value="${c.id}" ${Number(existing?.category_id) === c.id ? 'selected' : ''}>${esc(c.name)}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="form-group" style="margin:0;">
              <label class="form-label">マイルストーン</label>
              <select class="form-control" name="milestone_id">
                <option value="">未設定</option>
                ${meta.milestones
                  .map((m) => `<option value="${m.id}" ${Number(existing?.milestone_id) === m.id ? 'selected' : ''}>${esc(m.name)}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="form-group" style="margin:0;">
              <label class="form-label">親課題ID（子課題にする場合）</label>
              <input class="form-control" type="number" name="parent_issue_id" value="${esc(presetParentId)}" placeholder="任意" />
            </div>
            <div class="form-group" style="margin:0;">
              <label class="form-label">開始日</label>
              <input class="form-control" type="date" name="start_date" value="${esc(existing?.start_date || '')}" />
            </div>
            <div class="form-group" style="margin:0;">
              <label class="form-label">期限日</label>
              <input class="form-control" type="date" name="due_date" value="${esc(existing?.due_date || '')}" />
            </div>
            <div class="form-group" style="margin:0;">
              <label class="form-label">予定時間 (h)</label>
              <input class="form-control" type="number" step="0.5" min="0" name="estimated_hours" value="${esc(existing?.estimated_hours ?? '')}" />
            </div>
            <div class="form-group" style="margin:0;">
              <label class="form-label">実績時間 (h)</label>
              <input class="form-control" type="number" step="0.5" min="0" name="actual_hours" value="${esc(existing?.actual_hours ?? '')}" />
            </div>
          </div>

          ${
            !existing
              ? `<div class="form-group">
                  <label class="form-label">添付ファイル（R2ストレージに保存）</label>
                  <input type="file" id="issue-attach-input" class="form-control" />
                </div>`
              : ''
          }

          <div class="flex justify-between items-center mt-3" style="padding-top:12px;border-top:1px solid #EFEFEF;">
            <button type="button" class="btn" onclick="history.back()">キャンセル</button>
            <div class="flex gap-2">
              <button type="submit" class="btn btn-primary">${existing ? '保存する' : '追加'}</button>
            </div>
          </div>
        </div>
      </form>
    </div>
  `;

  const descInput = container.querySelector('#issue-desc-input');
  const descPreview = container.querySelector('#issue-desc-preview');
  const toggleBtn = container.querySelector('#md-toggle-preview');
  let previewMode = false;
  toggleBtn.onclick = () => {
    previewMode = !previewMode;
    if (previewMode) {
      descPreview.innerHTML = renderMarkdown(descInput.value);
      descInput.style.display = 'none';
      descPreview.style.display = 'block';
      toggleBtn.textContent = '編集に戻る';
    } else {
      descInput.style.display = 'block';
      descPreview.style.display = 'none';
      toggleBtn.textContent = 'プレビュー';
    }
  };

  container.querySelector('#issue-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());
    try {
      if (existing) {
        await api(`/api/issues/${encodeURIComponent(existing.issue_key)}`, { method: 'PATCH', body: payload });
        toast(`${existing.issue_key} を更新しました`);
        navigate(`/view/${existing.issue_key}`);
      } else {
        const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/issues`, { method: 'POST', body: payload });
        const fileInput = container.querySelector('#issue-attach-input');
        if (fileInput?.files?.length > 0) {
          const up = new FormData();
          up.append('file', fileInput.files[0]);
          up.append('issue_id', String(res.issue.id));
          await api(`/api/projects/${encodeURIComponent(projectKey)}/files/upload`, { method: 'POST', body: up });
        }
        toast(`課題 ${res.issue.issue_key} を登録しました`);
        navigate(`/view/${res.issue.issue_key}`);
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}
