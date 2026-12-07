import { api, state, esc, safeColor, toast, openModal, navigate, avatarHtml, ICONS } from '../api.ts';
import type { ApiData } from '../api.ts';
import { renderMarkdown } from '../markdown.ts';
import { runAiReview } from './ai-panel.ts';
import { customFieldRowsHtml, takeCustomFieldValues } from './custom-fields.ts';

interface UploadOpts {
  projectKey?: string;
  issueId?: ApiData;
  wikiId?: ApiData;
  onUploaded?: (att: ApiData) => void;
}

export function insertMarkdownSyntax(ta: HTMLTextAreaElement, before: string, after = '') {
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const sel = ta.value.slice(start, end);
  ta.value = ta.value.slice(0, start) + before + sel + after + ta.value.slice(end);
  ta.focus();
  ta.selectionStart = start + before.length;
  ta.selectionEnd = start + before.length + sel.length;
}

export function renderNotifyChipsHtml(members: ApiData[] = [], selectedIds: Set<number> = new Set(), prefix = 'notify') {
  const list = members.filter((m: ApiData) => m.id !== state.user?.id);
  if (list.length === 0) {
    return `<span class="text-xs text-muted">通知可能な他メンバーがいません</span>`;
  }
  return `
    <div class="notify-chips" data-notify-group="${esc(prefix)}">
      ${list
        .map(
          (m: ApiData) => `
        <button type="button" class="notify-chip ${selectedIds.has(m.id) ? 'selected' : ''}" data-notify-uid="${m.id}">
          ${avatarHtml(m.name, m.avatar_color, 'avatar-sm')}
          <span>${esc(m.name)}</span>
        </button>
      `
        )
        .join('')}
    </div>
  `;
}

export function bindNotifyChips(root: HTMLElement, selectedIds: Set<number>) {
  root.querySelectorAll<HTMLElement>('[data-notify-uid]').forEach((btn) => {
    btn.onclick = () => {
      const uid = Number(btn.dataset.notifyUid);
      if (selectedIds.has(uid)) {
        selectedIds.delete(uid);
        btn.classList.remove('selected');
      } else {
        selectedIds.add(uid);
        btn.classList.add('selected');
      }
    };
  });
}

async function uploadEditorFile(file: File, { projectKey, issueId = null, wikiId = null }: UploadOpts) {
  if (!projectKey) {
    toast('アップロード先のプロジェクトが特定できません', 'error');
    return null;
  }
  const fd = new FormData();
  fd.append('file', file);
  if (issueId) fd.append('issue_id', String(issueId));
  if (wikiId) fd.append('wiki_id', String(wikiId));
  // Without an issue or page yet, the file is kept out of the shared files and attached when the issue or page is saved.
  if (!issueId && !wikiId) fd.append('inline', '1');
  toast(`${file.name} をアップロード中...`);
  const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/files/upload`, {
    method: 'POST',
    body: fd,
  });
  return res.attachment;
}

function attachMentionAutocomplete(root: HTMLElement, ta: HTMLTextAreaElement, members: ApiData[] = []) {
  if (members.length === 0) return { openPicker: () => {} };
  let popup: HTMLDivElement | null = null;
  let activeIdx = 0;
  let currentMatches: ApiData[] = [];
  let triggerStart = -1;

  const closePopup = () => {
    if (popup) {
      popup.remove();
      popup = null;
    }
    triggerStart = -1;
    currentMatches = [];
  };

  const applySelection = (member: ApiData) => {
    if (!member) return;
    const pos = ta.selectionStart;
    const start = triggerStart >= 0 ? triggerStart : pos;
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(pos);
    const inserted = `@${member.user_id} `;
    ta.value = before + inserted + after;
    const nextPos = before.length + inserted.length;
    ta.focus();
    ta.selectionStart = nextPos;
    ta.selectionEnd = nextPos;
    closePopup();
  };

  const renderPopup = (query: string) => {
    const q = query.toLowerCase();
    currentMatches = members
      .filter(
        (m: ApiData) =>
          (m.name || '').toLowerCase().includes(q) ||
          (m.user_id || '').toLowerCase().includes(q) ||
          (m.email || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
    if (currentMatches.length === 0) {
      closePopup();
      return;
    }
    if (activeIdx >= currentMatches.length) activeIdx = 0;
    if (!popup) {
      popup = document.createElement('div');
      popup.className = 'mention-popup';
      root.appendChild(popup);
    }
    popup.innerHTML = currentMatches
      .map(
        (m: ApiData, idx: number) => `
      <button type="button" class="mention-option ${idx === activeIdx ? 'active' : ''}" data-mention-idx="${idx}">
        ${avatarHtml(m.name, m.avatar_color, 'avatar-sm')}
        <div style="min-width:0;flex:1;">
          <div style="font-weight:600;line-height:1.2;">${esc(m.name)}</div>
          <div class="text-xs text-muted">@${esc(m.user_id)}</div>
        </div>
      </button>
    `
      )
      .join('');
    popup.querySelectorAll<HTMLElement>('[data-mention-idx]').forEach((btn) => {
      btn.onmousedown = (ev: MouseEvent) => {
        ev.preventDefault();
        applySelection(currentMatches[Number(btn.dataset.mentionIdx)]);
      };
    });
  };

  const checkTrigger = () => {
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, pos);
    const m = before.match(/(^|[\s(])@([a-zA-Z0-9_.-]*)$/);
    if (m) {
      triggerStart = pos - m[2].length - 1;
      activeIdx = 0;
      renderPopup(m[2]);
    } else {
      closePopup();
    }
  };

  ta.addEventListener('input', checkTrigger);
  ta.addEventListener('blur', () => setTimeout(closePopup, 150));
  ta.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!popup || currentMatches.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % currentMatches.length;
      renderPopup(ta.value.slice(triggerStart + 1, ta.selectionStart));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + currentMatches.length) % currentMatches.length;
      renderPopup(ta.value.slice(triggerStart + 1, ta.selectionStart));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      applySelection(currentMatches[activeIdx]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closePopup();
    }
  });

  return {
    openPicker: () => {
      insertMarkdownSyntax(ta, '@');
      checkTrigger();
    },
  };
}

/** What `runAiReview` is told it reviews, by toolbar prefix. */
const AI_REVIEW_TARGETS: Record<string, string> = { issue: 'issue', cm: 'comment', wiki: 'wiki', doc: 'document' };

/** `mention` adds the @ button; only issues and comments notify the users they mention. */
export function renderMarkdownToolbarHtml(prefix = 'md', { mention = true } = {}) {
  return `
    <div class="md-toolbar">
      <div class="md-toolbar-group">
        ${mention ? '<button type="button" class="md-tool-btn" data-md-act="mention" title="メンバーにメンション (@)">@</button>' : ''}
        <button type="button" class="md-tool-btn" data-md-act="image" title="画像・ファイルをアップロード挿入（コピペ/D&Dも対応）">${ICONS.image}</button>
        <input type="file" id="${prefix}-inline-upload" style="display:none;" multiple />
        <button type="button" class="md-tool-btn" data-md-act="toggle" title="折りたたみトグル (:::details)">${ICONS.sliders}</button>
      </div>
      <div class="md-toolbar-group">
        <button type="button" class="btn-pill ai-pill" style="height:24px;padding:0 9px;font-size:11px;margin-right:4px;" id="${prefix}-ai-review-btn">${ICONS.sparkle} AIレビュー</button>
        <button type="button" class="md-tool-btn" data-md-act="bold" title="太字"><strong>B</strong></button>
        <button type="button" class="md-tool-btn" data-md-act="italic" title="斜体"><em>I</em></button>
        <button type="button" class="md-tool-btn" data-md-act="strike" title="打ち消し線"><s>S</s></button>
        <button type="button" class="md-tool-btn" data-md-act="ul" title="箇条書き">•≡</button>
        <button type="button" class="md-tool-btn" data-md-act="ol" title="番号付きリスト">1.</button>
        <button type="button" class="md-tool-btn" data-md-act="task" title="チェックリスト">${ICONS.checkSquare}</button>
        <button type="button" class="md-tool-btn" data-md-act="table" title="テーブル">⊞</button>
        <button type="button" class="md-tool-btn" data-md-act="quote" title="引用">${ICONS.quote}</button>
        <button type="button" class="md-tool-btn" data-md-act="code" title="コードブロック">{}</button>
        <button type="button" class="md-tool-btn" data-md-act="link" title="リンク">${ICONS.link}</button>
        <button type="button" class="btn btn-xs" style="margin-left:4px;" id="${prefix}-toggle-preview">プレビュー</button>
      </div>
    </div>
  `;
}

export function bindMarkdownToolbar(
  root: HTMLElement,
  ta: HTMLTextAreaElement,
  previewEl: HTMLElement | null,
  prefix = 'md',
  members: ApiData[] = [],
  uploadOpts: UploadOpts = {}
) {
  let previewMode = false;
  const projectKey = uploadOpts.projectKey || state.projectMeta?.project?.project_key || '';
  const mentionCtrl = attachMentionAutocomplete(root, ta, members);

  const handleFilesInsert = async (files: File[]) => {
    for (const file of files) {
      try {
        const att = await uploadEditorFile(file, {
          projectKey,
          issueId: uploadOpts.issueId || null,
          wikiId: uploadOpts.wikiId || null,
        });
        if (!att) continue;
        const url = `/api/attachments/${att.id}/download`;
        const isImg = (file.type || '').startsWith('image/');
        insertMarkdownSyntax(ta, isImg ? `\n![${att.filename}](${url})\n` : `\n[${att.filename}](${url})\n`);
        toast(`${att.filename} をアップロードしました`);
        if (uploadOpts.onUploaded) uploadOpts.onUploaded(att);
      } catch (err) {
        toast((err as Error).message, 'error');
      }
    }
  };

  // Clipboard image paste (Cmd+V / Ctrl+V)
  ta.addEventListener('paste', (e: ClipboardEvent) => {
    const items = [...(e.clipboardData?.items || [])];
    const imageFiles = items
      .filter((it: DataTransferItem) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it: DataTransferItem) => it.getAsFile())
      .filter(Boolean) as File[];
    if (imageFiles.length > 0 && projectKey) {
      e.preventDefault();
      handleFilesInsert(imageFiles);
    }
  });

  // Drag & drop files/images onto editor box
  root.addEventListener('dragover', (e: DragEvent) => {
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault();
      root.classList.add('drop-active');
    }
  });
  root.addEventListener('dragleave', () => root.classList.remove('drop-active'));
  root.addEventListener('drop', (e: DragEvent) => {
    root.classList.remove('drop-active');
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length > 0 && projectKey) {
      e.preventDefault();
      handleFilesInsert(files);
    }
  });

  const fileIn = root.querySelector<HTMLInputElement>(`#${prefix}-inline-upload`);
  if (fileIn) {
    fileIn.onchange = async () => {
      const files = [...(fileIn.files || [])];
      if (files.length > 0) await handleFilesInsert(files);
      fileIn.value = '';
    };
  }

  root.querySelectorAll<HTMLElement>('[data-md-act]').forEach((btn) => {
    btn.onclick = () => {
      const act = btn.dataset.mdAct;
      if (act === 'bold') insertMarkdownSyntax(ta, '**', '**');
      else if (act === 'italic') insertMarkdownSyntax(ta, '*', '*');
      else if (act === 'strike') insertMarkdownSyntax(ta, '~~', '~~');
      else if (act === 'ul') insertMarkdownSyntax(ta, '\n- ');
      else if (act === 'ol') insertMarkdownSyntax(ta, '\n1. ');
      else if (act === 'task') insertMarkdownSyntax(ta, '\n- [ ] ');
      else if (act === 'quote') insertMarkdownSyntax(ta, '\n> ');
      else if (act === 'code') insertMarkdownSyntax(ta, '\n```\n', '\n```\n');
      else if (act === 'link') insertMarkdownSyntax(ta, '[リンクテキスト](https://', ')');
      else if (act === 'table') insertMarkdownSyntax(ta, '\n| 列1 | 列2 |\n| --- | --- |\n| 値1 | 値2 |\n');
      else if (act === 'toggle') insertMarkdownSyntax(ta, '\n:::details 詳細タイトル\n', '\n:::\n');
      else if (act === 'image') fileIn?.click();
      else if (act === 'mention') mentionCtrl.openPicker();
    };
  });

  const aiBtn = root.querySelector<HTMLElement>(`#${prefix}-ai-review-btn`);
  if (aiBtn) aiBtn.onclick = () => runAiReview(ta, AI_REVIEW_TARGETS[prefix] || 'comment');

  const toggleBtn = root.querySelector<HTMLElement>(`#${prefix}-toggle-preview`);
  if (toggleBtn && previewEl) {
    toggleBtn.onclick = () => {
      previewMode = !previewMode;
      if (previewMode) {
        previewEl.innerHTML = renderMarkdown(ta.value || '（内容なし）');
        ta.style.display = 'none';
        previewEl.style.display = 'block';
        toggleBtn.textContent = '編集に戻る';
      } else {
        ta.style.display = 'block';
        previewEl.style.display = 'none';
        toggleBtn.textContent = 'プレビュー';
      }
    };
  }
}

export async function renderIssueForm(container: HTMLElement, projectKey: string, editIssueKey: string | null = null) {
  const meta = state.projectMeta;
  let existing: ApiData = null;
  let existingParent: ApiData = null;
  if (editIssueKey) {
    const res = await api(`/api/issues/${encodeURIComponent(editIssueKey)}`);
    existing = res.issue;
    existingParent = res.parent || null;
  }

  const sp = new URLSearchParams(location.search);
  let selectedParentId = sp.get('parentId') || existing?.parent_issue_id || '';
  let selectedParentLabel = existingParent
    ? `${existingParent.issue_key} ${existingParent.summary}`
    : selectedParentId
      ? `#${selectedParentId}`
      : '';
  const presetStatusId = sp.get('statusId') || existing?.status_id || meta.statuses[0]?.id || '';
  let relatedIssueKeys: string[] = [];
  const notifyUserIds = new Set<number>();
  const pendingFiles: File[] = [];
  const templates = meta.templates || [];

  function draw() {
    const currentStatusObj = meta.statuses.find((s: ApiData) => String(s.id) === String(presetStatusId)) || meta.statuses[0];

    container.innerHTML = `
      <div style="max-width:1080px;margin:0 auto;">
        <div class="bl-section-head" style="margin-bottom:12px;">
          <div>
            <h2 class="bl-section-h2" style="margin-bottom:6px;">${existing ? `課題の編集 (${esc(existing.issue_key)})` : '課題の追加'}</h2>
            ${
              meta.project.subtasking_enabled
                ? `<button type="button" id="pick-parent-btn" style="background:none;border:none;padding:0;color:var(--link);font-size:12px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:5px;">
              ${ICONS.subtask}
              <span id="parent-label-text">${selectedParentLabel ? `親課題: ${esc(selectedParentLabel)} (変更)` : '親課題を設定する'}</span>
            </button>`
                : ''
            }
          </div>
          <div class="flex gap-2">
            <button type="button" class="btn" id="top-preview-btn">プレビュー</button>
            <button type="button" class="btn btn-dark" id="top-submit-btn" style="min-width:86px;">${existing ? '保存' : '追加'}</button>
          </div>
        </div>

        <form id="issue-form">
          <input type="hidden" name="parent_issue_id" id="parent-issue-id-in" value="${esc(selectedParentId)}" />

          <div class="flex items-center gap-3 mb-2" style="flex-wrap:wrap;">
            <div style="width:210px;">
              <select class="form-control" name="issue_type_id" id="form-type-sel" aria-label="種別">
                ${meta.issueTypes
                  .map(
                    (t: ApiData) =>
                      `<option value="${t.id}" ${Number(existing?.issue_type_id) === t.id ? 'selected' : ''}>${esc(t.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            ${
              !existing && templates.length > 0
                ? `<div class="flex items-center gap-2">
                    <span class="text-xs text-muted" style="display:inline-flex;align-items:center;gap:4px;">${ICONS.template} テンプレート:</span>
                    <select class="form-control" id="form-template-sel" style="width:220px;">
                      <option value="">テンプレートを選択して適用...</option>
                      ${templates.map((t: ApiData) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}
                    </select>
                  </div>`
                : ''
            }
          </div>

          <div class="mb-3">
            <input class="form-control" name="summary" id="issue-summary-in" required value="${esc(existing?.summary || '')}" placeholder="件名" style="height:38px;font-size:14px;" />
          </div>

          <div class="card">
            <div class="card-body" style="padding:18px 20px;">
              <div class="md-editor-box mb-3" id="issue-md-editor">
                <textarea name="description" id="issue-desc-input" style="min-height:210px;" placeholder="課題の詳細（@を入力してメンバーに通知 / 画像の貼り付け・ドラッグ＆ドロップ対応）">${esc(existing?.description || '')}</textarea>
                <div id="issue-desc-preview" class="md-body" style="display:none;padding:14px;min-height:210px;background:#fafafa;"></div>
                ${renderMarkdownToolbarHtml('issue')}
              </div>

              <!-- Related issues bar -->
              <div style="border:1px solid #e0e0e0;border-radius:4px;padding:9px 14px;background:#fafafa;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <div class="flex items-center gap-2" style="flex-wrap:wrap;">
                  <button type="button" id="add-related-btn" style="background:none;border:none;padding:0;font-weight:700;color:#333;cursor:pointer;font-size:12px;">+ 関連課題を追加</button>
                </div>
                <div id="related-chips" class="flex gap-1" style="flex-wrap:wrap;">
                  ${relatedIssueKeys.map((k) => `<span class="subtask-badge">${esc(k)}</span>`).join('')}
                </div>
              </div>

              <!-- 2-Column Metadata Grid -->
              <div class="issue-meta-table" style="margin-top:8px;">
                <div class="issue-meta-row">
                  <span class="issue-meta-label">状態</span>
                  <div class="issue-meta-val">
                    <span class="status-dot" id="status-preview-dot" style="background:${safeColor(currentStatusObj?.color, '#ed8077')}"></span>
                    <select class="form-control" name="status_id" id="form-status-sel">
                      ${meta.statuses
                        .map(
                          (s: ApiData) =>
                            `<option value="${s.id}" data-color="${esc(s.color)}" ${Number(presetStatusId) === s.id ? 'selected' : ''}>${esc(s.name)}</option>`
                        )
                        .join('')}
                    </select>
                  </div>
                </div>

                <div class="issue-meta-row">
                  <span class="issue-meta-label">担当者</span>
                  <div class="issue-meta-val">
                    <select class="form-control" name="assignee_id" id="form-assignee-sel">
                      <option value=""></option>
                      ${meta.members
                        .map(
                          (m: ApiData) =>
                            `<option value="${m.id}" ${Number(existing?.assignee_id) === m.id ? 'selected' : ''}>${esc(m.name)}</option>`
                        )
                        .join('')}
                    </select>
                    <button type="button" class="btn-pill" id="assign-me-btn" style="flex-shrink:0;">${ICONS.me} 私が担当</button>
                  </div>
                </div>

                <div class="issue-meta-row">
                  <span class="issue-meta-label">優先度</span>
                  <div class="issue-meta-val">
                    <select class="form-control" name="priority_id" id="form-priority-sel">
                      ${state.priorities
                        .map(
                          (p) =>
                            `<option value="${p.id}" ${(existing?.priority_id || 3) === p.id ? 'selected' : ''}>${esc(p.name)}</option>`
                        )
                        .join('')}
                    </select>
                  </div>
                </div>

                <div class="issue-meta-row">
                  <span class="issue-meta-label">マイルストーン</span>
                  <div class="issue-meta-val">
                    <select class="form-control" name="milestone_id" id="form-ms-sel">
                      <option value=""></option>
                      ${meta.milestones
                        .map(
                          (m: ApiData) =>
                            `<option value="${m.id}" ${Number(existing?.milestone_id) === m.id ? 'selected' : ''}>${esc(m.name)}</option>`
                        )
                        .join('')}
                    </select>
                    <button type="button" class="btn-circle" id="quick-add-ms" title="マイルストーンを追加">+</button>
                  </div>
                </div>

                <div class="issue-meta-row">
                  <span class="issue-meta-label">カテゴリー</span>
                  <div class="issue-meta-val">
                    <select class="form-control" name="category_id" id="form-cat-sel">
                      <option value=""></option>
                      ${meta.categories
                        .map(
                          (c: ApiData) =>
                            `<option value="${c.id}" ${Number(existing?.category_id) === c.id ? 'selected' : ''}>${esc(c.name)}</option>`
                        )
                        .join('')}
                    </select>
                    <button type="button" class="btn-circle" id="quick-add-cat" title="カテゴリーを追加">+</button>
                  </div>
                </div>

                <div class="issue-meta-row">
                  <span class="issue-meta-label">開始日 / 期限日</span>
                  <div class="issue-meta-val">
                    <input class="form-control" type="date" name="start_date" value="${esc(existing?.start_date || '')}" aria-label="開始日" />
                    <span class="text-muted">〜</span>
                    <input class="form-control" type="date" name="due_date" value="${esc(existing?.due_date || '')}" aria-label="期限日" />
                  </div>
                </div>

                <div class="issue-meta-row">
                  <span class="issue-meta-label">予定時間 (h)</span>
                  <div class="issue-meta-val">
                    <input class="form-control" type="number" step="0.5" min="0" name="estimated_hours" value="${esc(existing?.estimated_hours ?? '')}" placeholder="例: 4.0" />
                  </div>
                </div>

                <div class="issue-meta-row">
                  <span class="issue-meta-label">実績時間 (h)</span>
                  <div class="issue-meta-val">
                    <input class="form-control" type="number" step="0.5" min="0" name="actual_hours" value="${esc(existing?.actual_hours ?? '')}" placeholder="例: 2.5" />
                  </div>
                </div>
                ${customFieldRowsHtml(meta.customFields || [], existing?.custom_fields || {})}
              </div>

              <!-- Notify Users Multi-Select (in-app + email notification) -->
              <div class="mt-3" style="padding:12px 14px;border:1px solid #e4e4e4;border-radius:4px;background:#fafafa;">
                <div class="text-xs" style="font-weight:700;color:#444;margin-bottom:8px;display:flex;align-items:center;gap:5px;">
                  ${ICONS.bell} お知らせするユーザー（アプリ内通知＆メール通知）
                </div>
                <div id="issue-notify-host">${renderNotifyChipsHtml(meta.members, notifyUserIds, 'issue-notify')}</div>
              </div>

              ${
                !existing
                  ? `<div class="mt-3" id="issue-dropzone" style="padding:14px;border:1px dashed #bdbdbd;border-radius:4px;background:#fafafa;text-align:center;">
                      <label style="cursor:pointer;color:var(--link);font-weight:600;font-size:12px;display:inline-flex;align-items:center;gap:5px;">
                        ${ICONS.paperclip} ファイル・画像を添付する（複数選択・ドラッグ＆ドロップ対応 / Cloudflare R2保存）
                        <input type="file" id="issue-attach-input" multiple style="display:none;" />
                      </label>
                      <div id="attach-file-list" class="flex gap-2 mt-2" style="justify-content:center;flex-wrap:wrap;"></div>
                    </div>`
                  : ''
              }

              <div class="flex justify-between items-center mt-3" style="padding-top:14px;border-top:1px solid #ececec;">
                <button type="button" class="btn" id="cancel-issue-btn">キャンセル</button>
                <div class="flex gap-2">
                  <button type="button" class="btn" id="bottom-preview-btn">プレビュー</button>
                  <button type="submit" class="btn btn-dark" style="min-width:96px;">${existing ? '保存' : '追加'}</button>
                </div>
              </div>
            </div>
          </div>
        </form>
      </div>
    `;

    const descInput = container.querySelector<HTMLTextAreaElement>('#issue-desc-input')!;
    const descPreview = container.querySelector<HTMLElement>('#issue-desc-preview')!;
    const editorRoot = container.querySelector<HTMLElement>('#issue-md-editor')!;
    bindMarkdownToolbar(editorRoot, descInput, descPreview, 'issue', meta.members, {
      projectKey,
      issueId: existing?.id || null,
    });
    bindNotifyChips(container.querySelector<HTMLElement>('#issue-notify-host')!, notifyUserIds);

    const togglePreview = () => container.querySelector<HTMLElement>('#issue-toggle-preview')?.click();
    container.querySelector<HTMLElement>('#top-preview-btn')!.onclick = togglePreview;
    container.querySelector<HTMLElement>('#bottom-preview-btn')!.onclick = togglePreview;
    container.querySelector<HTMLElement>('#top-submit-btn')!.onclick = () =>
      container.querySelector<HTMLFormElement>('#issue-form')!.requestSubmit();
    container.querySelector<HTMLElement>('#cancel-issue-btn')!.onclick = () => history.back();

    // Template apply
    const tplSel = container.querySelector<HTMLSelectElement>('#form-template-sel');
    if (tplSel) {
      tplSel.onchange = () => {
        const tpl = templates.find((t: ApiData) => String(t.id) === tplSel.value);
        if (!tpl) return;
        if (tpl.issue_type_id) container.querySelector<HTMLSelectElement>('#form-type-sel')!.value = String(tpl.issue_type_id);
        if (tpl.summary_template) container.querySelector<HTMLInputElement>('#issue-summary-in')!.value = tpl.summary_template;
        if (tpl.description_template) descInput.value = tpl.description_template;
        if (tpl.default_priority_id)
          container.querySelector<HTMLSelectElement>('#form-priority-sel')!.value = String(tpl.default_priority_id);
        if (tpl.default_assignee_id)
          container.querySelector<HTMLSelectElement>('#form-assignee-sel')!.value = String(tpl.default_assignee_id);
        toast(`テンプレート「${tpl.name}」を適用しました`);
      };
    }

    // Status color dot sync
    container.querySelector<HTMLSelectElement>('#form-status-sel')!.onchange = (e: Event) => {
      const opt = (e.target as HTMLSelectElement).selectedOptions.item(0);
      const dot = container.querySelector<HTMLElement>('#status-preview-dot');
      if (dot && opt?.dataset.color) dot.style.background = opt.dataset.color;
    };

    // "私が担当" quick button
    container.querySelector<HTMLElement>('#assign-me-btn')!.onclick = () => {
      const sel = container.querySelector<HTMLSelectElement>('#form-assignee-sel')!;
      if (state.user?.id) sel.value = String(state.user.id);
    };

    // Multi-file attachment preview & drag-drop
    const renderPendingFiles = () => {
      const listEl = container.querySelector<HTMLElement>('#attach-file-list');
      if (!listEl) return;
      listEl.innerHTML = pendingFiles
        .map(
          (f: File, idx: number) =>
            `<span class="subtask-badge" style="padding:3px 8px;">${ICONS.paperclip} ${esc(f.name)} <button type="button" data-rm-pf="${idx}" style="border:none;background:none;cursor:pointer;padding:0 2px;color:#888;">×</button></span>`
        )
        .join('');
      listEl.querySelectorAll<HTMLElement>('[data-rm-pf]').forEach((b) => {
        b.onclick = () => {
          pendingFiles.splice(Number(b.dataset.rmPf), 1);
          renderPendingFiles();
        };
      });
    };
    const fileIn = container.querySelector<HTMLInputElement>('#issue-attach-input');
    if (fileIn) {
      fileIn.onchange = () => {
        for (const f of fileIn.files || []) pendingFiles.push(f);
        fileIn.value = '';
        renderPendingFiles();
      };
    }
    const dz = container.querySelector<HTMLElement>('#issue-dropzone');
    if (dz) {
      dz.addEventListener('dragover', (e: DragEvent) => {
        e.preventDefault();
        dz.style.borderColor = '#4caf93';
      });
      dz.addEventListener('dragleave', () => {
        dz.style.borderColor = '#bdbdbd';
      });
      dz.addEventListener('drop', (e: DragEvent) => {
        e.preventDefault();
        dz.style.borderColor = '#bdbdbd';
        for (const f of e.dataTransfer?.files || []) pendingFiles.push(f);
        renderPendingFiles();
      });
    }

    // Parent issue interactive picker
    const pickParentBtn = container.querySelector<HTMLElement>('#pick-parent-btn');
    if (pickParentBtn)
      pickParentBtn.onclick = () => {
        const fetchCandidates = async (keyword: string) => {
          const q = new URLSearchParams({ limit: '50', keyword });
          const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/issues?${q.toString()}`);
          return (res.issues || []).filter((it: ApiData) => !existing || (it.id !== existing.id && it.parent_issue_id !== existing.id));
        };
        const candidateRows = (list: ApiData[]) =>
          list
            .map(
              (it: ApiData) => `<div class="dropdown-item" data-pid="${it.id}" data-plbl="${esc(it.issue_key)} ${esc(it.summary)}">
              <strong style="color:var(--link);">${esc(it.issue_key)}</strong>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(it.summary)}</span>
            </div>`
            )
            .join('') || '<div class="dropdown-empty">該当する課題はありません</div>';
        openModal(
          '親課題を選択',
          `
          <input class="form-control mb-2" id="parent-search" placeholder="課題キーまたは件名で検索..." autofocus />
          <div style="max-height:320px;overflow-y:auto;border:1px solid #e5e5e5;border-radius:4px;">
            <div class="dropdown-item" data-pid="" data-plbl=""><em>（親課題を設定しない）</em></div>
            <div id="parent-list"><div class="dropdown-empty">読み込み中...</div></div>
          </div>
        `,
          (box, close) => {
            const listEl = box.querySelector<HTMLElement>('#parent-list')!;
            const bindRows = () => {
              box.querySelectorAll<HTMLElement>('[data-pid]').forEach((el) => {
                el.onclick = () => {
                  selectedParentId = el.dataset.pid!;
                  selectedParentLabel = el.dataset.plbl!;
                  container.querySelector<HTMLInputElement>('#parent-issue-id-in')!.value = selectedParentId;
                  container.querySelector<HTMLElement>('#parent-label-text')!.textContent = selectedParentLabel
                    ? `親課題: ${selectedParentLabel} (変更)`
                    : '親課題を設定する';
                  close();
                };
              });
            };
            let latest = '';
            const search = async (keyword: string) => {
              latest = keyword;
              try {
                const list = await fetchCandidates(keyword);
                if (latest !== keyword) return;
                listEl.innerHTML = candidateRows(list);
                bindRows();
              } catch (err) {
                toast((err as Error).message, 'error');
              }
            };
            let timer: ReturnType<typeof setTimeout> | undefined;
            box.querySelector<HTMLInputElement>('#parent-search')!.oninput = (ev: Event) => {
              clearTimeout(timer);
              const keyword = (ev.target as HTMLInputElement).value.trim();
              timer = setTimeout(() => search(keyword), 250);
            };
            bindRows();
            search('');
          }
        );
      };

    // Related issue quick add
    container.querySelector<HTMLElement>('#add-related-btn')!.onclick = () => {
      const key = prompt(`関連付ける課題キーを入力（例: ${projectKey}-1）`);
      if (key && !relatedIssueKeys.includes(key.trim().toUpperCase())) {
        relatedIssueKeys.push(key.trim().toUpperCase());
        container.querySelector<HTMLElement>('#related-chips')!.innerHTML = relatedIssueKeys
          .map((k) => `<span class="subtask-badge">${esc(k)}</span>`)
          .join('');
      }
    };

    // Quick add milestone / category
    container.querySelector<HTMLElement>('#quick-add-ms')!.onclick = async () => {
      const name = prompt('新しいマイルストーン名');
      if (!name) return;
      const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/milestones`, { method: 'POST', body: { name } });
      meta.milestones.push(res.milestone);
      const sel = container.querySelector<HTMLElement>('#form-ms-sel')!;
      sel.insertAdjacentHTML('beforeend', `<option value="${res.milestone.id}" selected>${esc(res.milestone.name)}</option>`);
      toast(`マイルストーン「${name}」を追加しました`);
    };
    container.querySelector<HTMLElement>('#quick-add-cat')!.onclick = async () => {
      const name = prompt('新しいカテゴリー名');
      if (!name) return;
      const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/categories`, { method: 'POST', body: { name } });
      meta.categories.push(res.category);
      const sel = container.querySelector<HTMLElement>('#form-cat-sel')!;
      sel.insertAdjacentHTML('beforeend', `<option value="${res.category.id}" selected>${esc(res.category.name)}</option>`);
      toast(`カテゴリー「${name}」を追加しました`);
    };

    // Submit form
    container.querySelector<HTMLFormElement>('#issue-form')!.onsubmit = async (e: SubmitEvent) => {
      e.preventDefault();
      const fd = new FormData(e.target as HTMLFormElement);
      const payload: Record<string, unknown> = Object.fromEntries(fd.entries());
      payload.notify_user_ids = [...notifyUserIds];
      payload.custom_fields = takeCustomFieldValues(payload);
      const addRelations = async (issueKey: string) => {
        const failed: string[] = [];
        for (const rk of relatedIssueKeys) {
          try {
            await api(`/api/issues/${encodeURIComponent(issueKey)}/relations`, { method: 'POST', body: { related_issue_key: rk } });
          } catch (err) {
            failed.push(`${rk} (${(err as Error).message})`);
          }
        }
        if (failed.length > 0) toast(`関連課題を追加できませんでした: ${failed.join(', ')}`, 'error');
      };
      try {
        if (existing) {
          const res = await api(`/api/issues/${encodeURIComponent(existing.issue_key)}`, { method: 'PATCH', body: payload });
          await addRelations(existing.issue_key);
          toast(res.commentId ? `${existing.issue_key} を更新しました` : '変更はありません');
          navigate(`/view/${existing.issue_key}`);
        } else {
          const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/issues`, { method: 'POST', body: payload });
          await addRelations(res.issue.issue_key);
          for (const f of pendingFiles) {
            const up = new FormData();
            up.append('file', f);
            up.append('issue_id', String(res.issue.id));
            await api(`/api/projects/${encodeURIComponent(projectKey)}/files/upload`, { method: 'POST', body: up });
          }
          toast(`課題 ${res.issue.issue_key} を登録しました`);
          navigate(`/view/${res.issue.issue_key}`);
        }
      } catch (err) {
        toast((err as Error).message, 'error');
      }
    };
  }

  draw();
}
