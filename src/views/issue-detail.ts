import {
  api,
  state,
  esc,
  safeColor,
  safeHttpUrl,
  toast,
  navigate,
  copyText,
  ICONS,
  priorityIconHtml,
  priorityLabel,
  avatarHtml,
  formatDateTime,
  formatDateShort,
  isOverdue,
  flameIconHtml,
  canManageProject,
} from '../api.ts';
import type { ApiData } from '../api.ts';
import { renderMarkdown } from '../markdown.ts';
import { bindStarButtons } from './dashboard.ts';
import { customFieldDetailRowsHtml } from './custom-fields.ts';
import { renderMarkdownToolbarHtml, bindMarkdownToolbar, renderNotifyChipsHtml, bindNotifyChips } from './issue-form.ts';

/**
 * Toggles the menu under the clicked button: removes the open one and returns null,
 * or returns a new, empty menu for the caller to fill and append to `parent`.
 */
function toggleDropdown(e: MouseEvent): { parent: HTMLElement; menu: HTMLElement } | null {
  e.stopPropagation();
  const parent = (e.currentTarget as HTMLElement).parentElement!;
  const open = parent.querySelector('.dropdown-menu');
  if (open) {
    open.remove();
    return null;
  }
  const menu = document.createElement('div');
  menu.className = 'dropdown-menu align-right';
  return { parent, menu };
}
export async function renderIssueDetail(container: HTMLElement, issueKey: string) {
  let commentFilter = 'all'; // all | comments_only
  let commentAsc = true;
  let metaCollapsed = false;
  let subtasksOpen = false;
  let dockExpanded = false;
  let scrollHandler: (() => void) | null = null;

  function cleanupScroll() {
    if (scrollHandler) {
      window.removeEventListener('scroll', scrollHandler);
      scrollHandler = null;
    }
  }

  async function load() {
    cleanupScroll();
    const data = await api(`/api/issues/${encodeURIComponent(issueKey)}`);
    const i = data.issue;
    const meta = state.projectMeta;
    const overdue = isOverdue(i.due_date, i.is_closed);
    const doneChildren = (data.children || []).filter((c: ApiData) => c.is_closed).length;
    if ((data.children || []).length > 0 && subtasksOpen === false) {
      // collapsed by default, expands on click
    }

    const filteredComments = (data.comments || []).filter((c: ApiData) =>
      commentFilter === 'comments_only' ? Boolean((c.content || '').trim()) : true
    );
    const orderedComments = commentAsc ? filteredComments : [...filteredComments].reverse();

    const childRows = data.children.length
      ? `<table class="data-table">
          <tbody>
            ${data.children
              .map(
                (c: ApiData) => `
              <tr>
                <td style="width:82px;"><span class="pill pill-type" style="background:${safeColor(c.issue_type_color, '#a1af2f')}">${esc(c.issue_type_name || 'タスク')}</span></td>
                <td style="width:118px;"><a href="/view/${esc(c.issue_key)}" data-nav="/view/${esc(c.issue_key)}" style="font-weight:700;">${esc(c.issue_key)}</a></td>
                <td><a href="/view/${esc(c.issue_key)}" data-nav="/view/${esc(c.issue_key)}" style="color:#222;">${esc(c.summary)}</a></td>
                <td style="width:120px;">${c.assignee_name ? `<div class="flex items-center gap-1">${avatarHtml(c.assignee_name, c.assignee_color, 'avatar-sm')} <span class="text-xs">${esc(c.assignee_name)}</span></div>` : ''}</td>
                <td style="width:94px;text-align:center;"><span class="pill pill-status" style="min-width:74px;background:${esc(c.status_color || '#ed8077')}">${esc(c.status_name || '未対応')}</span></td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>`
      : '<div class="text-sm text-muted" style="padding:12px 16px;">子課題はまだありません</div>';

    const imageAtts = data.attachments.filter(
      (a: ApiData) => (a.content_type || '').startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(a.filename || '')
    );
    const otherAtts = data.attachments.filter((a: ApiData) => !imageAtts.includes(a));
    const attachRows = data.attachments.length
      ? `${
          imageAtts.length
            ? `<div class="attachment-thumbs">${imageAtts
                .map(
                  (a: ApiData) => `
                <div class="attachment-thumb-card">
                  <img src="/api/attachments/${a.id}/download" alt="${esc(a.filename)}" data-lightbox-src="/api/attachments/${a.id}/download" data-lightbox-title="${esc(a.filename)}" loading="lazy" />
                  <div class="attachment-thumb-meta">
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(a.filename)}">${esc(a.filename)}</span>
                    <button type="button" class="icon-btn" style="width:20px;height:20px;" data-del-att="${a.id}" title="削除">${ICONS.close}</button>
                  </div>
                </div>
              `
                )
                .join('')}</div>`
            : ''
        }${
          otherAtts.length
            ? otherAtts
                .map(
                  (a: ApiData) => `
                <div class="flex justify-between items-center" style="padding:6px 10px;border:1px solid #e8e8e8;border-radius:4px;background:#fafafa;">
                  <div class="flex items-center gap-2">
                    <span class="icon-inline">${ICONS.paperclip}</span>
                    <a href="/api/attachments/${a.id}/download" target="_blank" rel="noopener" style="font-weight:600;">${esc(a.filename)}</a>
                    <span class="text-xs text-muted">(${Math.max(1, Math.round((a.size_bytes || 0) / 1024))} KB)</span>
                  </div>
                  <button type="button" class="btn btn-xs" data-del-att="${a.id}">削除</button>
                </div>
              `
                )
                .join('')
            : ''
        }`
      : '<span class="text-xs text-muted">なし</span>';

    const relationsHtml = (data.relations || []).length
      ? `<div class="card mb-3">
          <div class="card-header"><span>関連課題 (${data.relations.length})</span></div>
          <div>
            ${data.relations
              .map(
                (r: ApiData) => `
              <div class="flex justify-between items-center" style="padding:8px 16px;border-bottom:1px solid #ececec;">
                <div class="flex items-center gap-2">
                  <span class="pill pill-type" style="background:${safeColor(r.issue_type_color, '#a1af2f')}">${esc(r.issue_type_name || 'タスク')}</span>
                  <a href="/view/${esc(r.issue_key)}" data-nav="/view/${esc(r.issue_key)}" style="font-weight:700;">${esc(r.issue_key)}</a>
                  <a href="/view/${esc(r.issue_key)}" data-nav="/view/${esc(r.issue_key)}" style="color:#222;">${esc(r.summary)}</a>
                </div>
                <div class="flex items-center gap-2">
                  <span class="pill pill-status" style="min-width:74px;background:${esc(r.status_color || '#ed8077')}">${esc(r.status_name || '')}</span>
                  <button type="button" class="btn btn-xs" data-del-rel="${r.relation_id}">解除</button>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>`
      : '';

    const ghRows = data.githubEvents.length
      ? `<div class="card mb-3">
          <div class="card-header"><span>GitHub 連携コミット / プルリクエスト (${data.githubEvents.length})</span></div>
          <div>
            ${data.githubEvents
              .map((ev: ApiData) => {
                const prState = ev.state === 'merged' ? 'merged' : ev.state === 'closed' ? 'closed' : 'open';
                const safeUrl = safeHttpUrl(ev.url);
                return `
              <div class="flex justify-between items-center" style="padding:9px 16px;border-bottom:1px solid #ececec;">
                <div class="flex items-center gap-2">
                  <span class="pill ${ev.event_type === 'pull_request' ? 'pill-pr-' + prState : ''}" style="${ev.event_type === 'push' ? 'background:#6754b5;height:20px;padding:0 9px;' : ''}">
                    ${ev.event_type === 'pull_request' ? `PR #${esc(ev.ref_number || '')}` : `Commit ${esc(ev.sha || '')}`}
                  </span>
                  <strong>${esc(ev.title)}</strong>
                  <span class="text-xs text-muted">by ${esc(ev.author)}</span>
                </div>
                ${safeUrl ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener" class="btn-pill" style="height:26px;font-size:11px;">GitHubで開く ${ICONS.externalLink}</a>` : ''}
              </div>
            `;
              })
              .join('')}
          </div>
        </div>`
      : '';

    const commentsHtml = orderedComments.length
      ? orderedComments
          .map(
            (c: ApiData) => `
          <div class="comment-item" data-comment-id="${c.id}">
            <div class="flex justify-between items-start gap-2">
              <div class="flex items-center gap-3">
                ${avatarHtml(c.user_name || 'GitHub', c.user_color || '#4CAF93', 'avatar-lg')}
                <div>
                  <div style="font-weight:700;font-size:13px;color:#222;">${esc(c.user_name || 'GitHub連携')}</div>
                  <div class="text-xs text-muted">${esc(formatDateTime(c.created_at))}</div>
                </div>
              </div>
              <div class="flex items-center gap-1" style="position:relative;">
                <button type="button" class="star-btn ${c.star_count > 0 ? 'starred' : ''}" data-star-type="comment" data-star-id="${c.id}">
                  ${c.star_count > 0 ? ICONS.starFilled : ICONS.star} <span>${c.star_count || 0}</span>
                </button>
                <button type="button" class="btn-circle" style="width:26px;height:26px;" data-cm-quote="${esc(c.content || '')}" title="このコメントを引用">${ICONS.quote}</button>
                ${
                  c.created_by === state.user?.id || canManageProject(state.projectMeta?.project)
                    ? `<button type="button" class="btn-circle" style="width:26px;height:26px;color:#888;" data-cm-del="${c.id}" title="コメントを削除">${ICONS.close}</button>`
                    : ''
                }
              </div>
            </div>
            ${
              c.change_log?.length
                ? `<div class="comment-changelog">${c.change_log
                    .map(
                      (ch: ApiData) =>
                        `<div><span class="comment-changelog-bullet"></span><strong>${esc(ch.label)}:</strong> ${esc(ch.old)} → <strong>${esc(ch.new)}</strong></div>`
                    )
                    .join('')}</div>`
                : ''
            }
            ${c.content ? `<div class="md-body" style="margin:8px 0 0 50px;">${renderMarkdown(c.content)}</div>` : ''}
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

        <!-- Row 1: Type pill + Key + Copy | Start/Due + Clickable Status Pill -->
        <div class="issue-top-meta">
          <div class="flex items-center gap-2">
            <span class="pill pill-type" style="background:${safeColor(i.issue_type_color, '#a1af2f')}">${esc(i.issue_type_name || 'タスク')}</span>
            <strong style="font-size:14px;color:#333;">${esc(i.issue_key)}</strong>
            <button type="button" class="btn-circle" id="copy-issue-key" title="課題キーと件名をコピー">${ICONS.copy}</button>
          </div>
          <div class="flex items-center gap-3" style="position:relative;">
            <span class="text-xs text-muted">開始日 <strong style="color:#333;">${esc(formatDateShort(i.start_date) || '-')}</strong></span>
            <span class="text-xs ${overdue ? 'due-overdue' : 'text-muted'}">期限日 <strong>${esc(formatDateShort(i.due_date) || '-')}</strong>${overdue ? flameIconHtml() : ''}</span>
            <button type="button" class="pill pill-status-lg" id="inline-status-btn" style="border:none;cursor:pointer;background:${esc(i.status_color || '#ed8077')}" title="クリックして状態を変更">
              ${esc(i.status_name || '未対応')}
            </button>
          </div>
        </div>

        <!-- Row 2: Issue Title + Action Pills -->
        <div class="issue-title-bar" id="issue-title-anchor">
          <h1 class="flex items-center gap-2">
            ${data.children.length > 0 ? `<span class="text-muted">${ICONS.subtask}</span>` : ''}
            <span>${esc(i.summary)}</span>
          </h1>
          <div class="flex items-center gap-2" style="position:relative;">
            <button type="button" class="btn-pill ai-pill" id="ai-summarize-issue-btn">${ICONS.sparkle} AI要約</button>
            <button type="button" class="btn-pill ${i.is_watching ? 'active' : ''}" id="watch-issue-btn">
              ${ICONS.eye} ${i.is_watching ? 'ウォッチ中' : 'ウォッチ'}
            </button>
            <a href="/projects/${esc(i.project_key)}/edit/${esc(i.issue_key)}" data-nav="/projects/${esc(i.project_key)}/edit/${esc(i.issue_key)}" class="btn-pill">${ICONS.edit} 編集</a>
            <button type="button" class="btn-circle" id="issue-more-btn" title="その他の操作">${ICONS.dots}</button>
          </div>
        </div>

        <div id="ai-summary-host"></div>

        <!-- Main Issue Card -->
        <div class="issue-card-main mb-3">
          <div class="issue-reporter-row">
            <div class="flex items-center gap-3">
              ${avatarHtml(i.creator_name || 'User', i.creator_color || '#4CAF93', 'avatar-lg')}
              <div>
                <div style="font-weight:700;font-size:14px;color:#222;">${esc(i.creator_name || '')}</div>
                <div class="text-xs text-muted">登録日 ${esc(formatDateTime(i.created_at))}</div>
              </div>
            </div>
            <div class="flex items-center gap-2">
              <button type="button" class="btn-pill" id="quote-desc-btn" style="height:28px;">${ICONS.quote} 引用</button>
              <button type="button" class="star-btn ${i.star_count > 0 ? 'starred' : ''}" data-star-type="issue" data-star-id="${i.id}" style="height:28px;">
                ${i.star_count > 0 ? ICONS.starFilled : ICONS.star} <span>${i.star_count || 0}</span>
              </button>
            </div>
          </div>

          <div class="md-body" style="min-height:44px;">${renderMarkdown(i.description || '（詳細はまだ入力されていません）')}</div>

          <div class="issue-meta-table" id="issue-meta-body" style="${metaCollapsed ? 'display:none;' : ''}">
            <div class="issue-meta-row">
              <span class="issue-meta-label">優先度</span>
              <span class="issue-meta-val">${priorityIconHtml(i.priority_id)} <span style="padding:1px 6px;background:#edf4f0;color:#00836b;border-radius:3px;font-size:11px;font-weight:600;">${priorityLabel(i.priority_id)}</span></span>
            </div>
            <div class="issue-meta-row">
              <span class="issue-meta-label">担当者</span>
              <span class="issue-meta-val">${i.assignee_name ? `${avatarHtml(i.assignee_name, i.assignee_color, 'avatar-sm')} <span>${esc(i.assignee_name)}</span>` : '<span class="text-muted">未設定</span>'}</span>
            </div>
            <div class="issue-meta-row">
              <span class="issue-meta-label">カテゴリー</span>
              <span class="issue-meta-val">${esc(i.category_name || '')}</span>
            </div>
            <div class="issue-meta-row">
              <span class="issue-meta-label">マイルストーン</span>
              <span class="issue-meta-val">${esc(i.milestone_name || '')}</span>
            </div>
            <div class="issue-meta-row">
              <span class="issue-meta-label">予定時間</span>
              <span class="issue-meta-val">${i.estimated_hours != null ? `${i.estimated_hours} h` : ''}</span>
            </div>
            <div class="issue-meta-row">
              <span class="issue-meta-label">実績時間</span>
              <span class="issue-meta-val">${i.actual_hours != null ? `${i.actual_hours} h` : ''}</span>
            </div>
            <div class="issue-meta-row">
              <span class="issue-meta-label">完了理由</span>
              <span class="issue-meta-val">${i.resolution_id != null ? esc(state.resolutions.find((r) => r.id === i.resolution_id)?.name || '') : ''}</span>
            </div>
            ${customFieldDetailRowsHtml(meta?.customFields || [], i.custom_fields || {})}
            <div class="issue-meta-row">
              <span class="issue-meta-label">添付ファイル (${data.attachments.length})</span>
              <div class="issue-meta-val" style="flex-direction:column;align-items:stretch;">
                <div style="display:flex;flex-direction:column;gap:5px;">${attachRows}</div>
                <label style="margin-top:6px;color:var(--link);font-size:12px;font-weight:600;cursor:pointer;display:inline-block;">
                  + ファイルを添付
                  <input type="file" id="detail-upload-input" style="display:none;" />
                </label>
              </div>
            </div>
          </div>

          <div style="text-align:center;margin-top:8px;">
            <button type="button" id="toggle-meta-btn" style="background:none;border:none;color:#666;cursor:pointer;font-size:14px;padding:4px 16px;" title="属性を開閉">
              ${metaCollapsed ? '⌄' : '⌃'}
            </button>
          </div>
        </div>

        <!-- Parent/Child Subtasks Pill & Expandable Panel -->
        <div class="mb-3">
          <div class="flex items-center gap-2 mb-2">
            <button type="button" class="issue-subtasks-toggle" id="toggle-subtasks-btn">
              ${ICONS.subtask}
              <span>親子課題</span>
              <span class="board-count-pill">${doneChildren}/${data.children.length}</span>
            </button>
            ${meta?.project.subtasking_enabled ? `<a href="/projects/${esc(i.project_key)}/add?parentId=${i.id}" data-nav="/projects/${esc(i.project_key)}/add?parentId=${i.id}" class="btn-pill" style="height:30px;">+ 子課題を追加</a>` : ''}
          </div>
          ${subtasksOpen ? `<div class="card">${childRows}</div>` : ''}
        </div>

        ${relationsHtml}
        ${ghRows}

        <!-- Comments Section -->
        <div class="comments-section-head">
          <strong style="font-size:14px;">コメント <span class="text-muted">(${data.comments.length})</span></strong>
          <div class="flex items-center gap-2">
            <span class="text-xs text-muted">表示:</span>
            <button type="button" class="bl-chip ${commentFilter === 'all' ? 'active' : ''}" data-cm-f="all">すべて表示</button>
            <button type="button" class="bl-chip ${commentFilter === 'comments_only' ? 'active' : ''}" data-cm-f="comments_only">コメントのみ表示</button>
            <button type="button" class="btn-circle" id="cm-sort-toggle" title="並び順を切替 (${commentAsc ? '古い順' : '新しい順'})">⇅</button>
          </div>
        </div>

        <div class="card">${commentsHtml}</div>
      </div>

      <!-- Sticky Bottom Comment Dock -->
      <div class="sticky-comment-dock" id="sticky-comment-dock">
        <div class="comment-dock-collapsed" id="dock-collapsed" style="${dockExpanded ? 'display:none;' : ''}">
          <label class="btn-circle" title="ファイルを添付" style="cursor:pointer;">
            ${ICONS.paperclip}
            <input type="file" id="dock-upload-input" style="display:none;" />
          </label>
          <div class="comment-dock-input-trigger" id="dock-expand-input">コメント（@を入力してメンバーに通知）</div>
          <button type="button" class="btn" id="dock-expand-status" style="border:none;background:transparent;color:#444;">${ICONS.editBox} 状態の変更</button>
        </div>

        <form id="detail-comment-form" class="comment-dock-expanded" style="${dockExpanded ? '' : 'display:none;'}">
          <div class="comment-composer-grid">
            <div>
              <div class="md-editor-box" id="comment-md-editor">
                <textarea name="content" id="comment-ta" style="min-height:110px;" placeholder="コメントを入力...（@でメンション候補、画像の貼付/D&D対応、${esc(i.project_key)}-1 で課題リンク）"></textarea>
                <div id="comment-preview" class="md-body" style="display:none;padding:12px;min-height:110px;background:#fafafa;"></div>
                ${renderMarkdownToolbarHtml('cm')}
              </div>
              <div class="mt-2">
                <div class="text-xs text-muted" style="font-weight:600;margin-bottom:4px;display:flex;align-items:center;gap:4px;">${ICONS.bell} お知らせするユーザー</div>
                <div id="cm-notify-host">${renderNotifyChipsHtml(meta?.members || [], new Set<number>(), 'cm-notify')}</div>
              </div>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              <div class="flex gap-2">
                <div style="flex:1;">
                  <label class="form-label" style="margin-bottom:2px;">状態</label>
                  <select class="form-control" name="status_id" style="height:30px;font-size:12px;">
                    ${(meta?.statuses || []).map((s: ApiData) => `<option value="${s.id}" ${s.id === i.status_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
                  </select>
                </div>
                <div style="flex:1;">
                  <label class="form-label" style="margin-bottom:2px;">担当者</label>
                  <select class="form-control" name="assignee_id" style="height:30px;font-size:12px;">
                    <option value="">未設定</option>
                    ${(meta?.members || []).map((m: ApiData) => `<option value="${m.id}" ${m.id === i.assignee_id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="flex gap-2">
                <div style="flex:1;">
                  <label class="form-label" style="margin-bottom:2px;">完了理由</label>
                  <select class="form-control" name="resolution_id" style="height:30px;font-size:12px;">
                    <option value="">未設定</option>
                    ${state.resolutions.map((r) => `<option value="${r.id}" ${i.resolution_id === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}
                  </select>
                </div>
                <div style="flex:1;">
                  <label class="form-label" style="margin-bottom:2px;">マイルストーン</label>
                  <select class="form-control" name="milestone_id" style="height:30px;font-size:12px;">
                    <option value="">未設定</option>
                    ${(meta?.milestones || []).map((m: ApiData) => `<option value="${m.id}" ${m.id === i.milestone_id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="flex gap-2">
                <div style="flex:1;">
                  <label class="form-label" style="margin-bottom:2px;">期限日</label>
                  <input class="form-control" type="date" name="due_date" value="${esc(i.due_date || '')}" style="height:30px;font-size:12px;" />
                </div>
                <div style="width:92px;">
                  <label class="form-label" style="margin-bottom:2px;">実績(h)</label>
                  <input class="form-control" type="number" step="0.5" name="actual_hours" value="${esc(i.actual_hours ?? '')}" style="height:30px;font-size:12px;" />
                </div>
              </div>
              <div class="flex justify-between items-center mt-2">
                <button type="button" class="btn btn-sm" id="dock-collapse-btn">閉じる</button>
                <button type="submit" class="btn btn-primary btn-sm" style="min-width:96px;">登録</button>
              </div>
            </div>
          </div>
        </form>
      </div>
    `;

    // Scroll-aware Sticky Issue Subheader
    const subLeft = document.getElementById('subheader-left');
    const subRight = document.getElementById('subheader-right');
    const origLeftHtml = subLeft?.innerHTML || '';
    const origRightHtml = subRight?.innerHTML || '';
    let isCompact = false;
    scrollHandler = () => {
      if (!document.getElementById('issue-title-anchor')) {
        cleanupScroll();
        return;
      }
      const passed = window.scrollY > 140;
      if (passed !== isCompact && subLeft && subRight) {
        isCompact = passed;
        if (passed) {
          subLeft.innerHTML = `<strong style="font-size:13px;color:#333;">${esc(i.issue_key)}</strong> <span style="font-weight:700;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(i.summary)}</span>`;
          subRight.innerHTML = `
            ${i.due_date ? `<span class="text-xs ${overdue ? 'due-overdue' : 'text-muted'}">期限日 ${esc(formatDateShort(i.due_date))}${overdue ? flameIconHtml() : ''}</span>` : ''}
            <span class="pill pill-status" style="background:${safeColor(i.status_color, '#ed8077')}">${esc(i.status_name || '')}</span>
            <a href="/projects/${esc(i.project_key)}/edit/${esc(i.issue_key)}" data-nav="/projects/${esc(i.project_key)}/edit/${esc(i.issue_key)}" class="btn-circle" title="編集">${ICONS.edit}</a>
          `;
        } else {
          subLeft.innerHTML = origLeftHtml;
          subRight.innerHTML = origRightHtml;
        }
      }
    };
    window.addEventListener('scroll', scrollHandler, { passive: true });

    // Bind Markdown toolbar + @mention autocomplete + image paste/D&D + notify chips inside dock
    const cmNotifyIds = new Set<number>();
    const cmTa = container.querySelector<HTMLTextAreaElement>('#comment-ta')!;
    const cmPrev = container.querySelector<HTMLElement>('#comment-preview');
    bindMarkdownToolbar(container.querySelector<HTMLElement>('#comment-md-editor')!, cmTa, cmPrev, 'cm', meta?.members || [], {
      projectKey: i.project_key,
      issueId: i.id,
    });
    bindNotifyChips(container.querySelector<HTMLElement>('#cm-notify-host')!, cmNotifyIds);

    const expandDock = (prefillText: string | null = null) => {
      dockExpanded = true;
      container.querySelector<HTMLElement>('#dock-collapsed')!.style.display = 'none';
      container.querySelector<HTMLFormElement>('#detail-comment-form')!.style.display = 'block';
      if (prefillText !== null) {
        cmTa.value = (cmTa.value ? cmTa.value + '\n' : '') + prefillText;
      }
      cmTa.focus();
    };
    container.querySelector<HTMLElement>('#dock-expand-input')!.onclick = () => expandDock();
    container.querySelector<HTMLElement>('#dock-expand-status')!.onclick = () => expandDock();
    container.querySelector<HTMLElement>('#dock-collapse-btn')!.onclick = () => {
      dockExpanded = false;
      container.querySelector<HTMLElement>('#dock-collapsed')!.style.display = 'flex';
      container.querySelector<HTMLFormElement>('#detail-comment-form')!.style.display = 'none';
    };

    // Quote buttons
    container.querySelector<HTMLElement>('#quote-desc-btn')!.onclick = () => {
      const quoted =
        (i.description || '')
          .split('\n')
          .map((l: string) => `> ${l}`)
          .join('\n') + '\n\n';
      expandDock(quoted);
    };
    container.querySelectorAll<HTMLElement>('[data-cm-quote]').forEach((b) => {
      b.onclick = () => {
        const quoted =
          (b.dataset.cmQuote || '')
            .split('\n')
            .map((l) => `> ${l}`)
            .join('\n') + '\n\n';
        expandDock(quoted);
      };
    });

    // Inline status quick change dropdown
    container.querySelector<HTMLElement>('#inline-status-btn')!.onclick = (e: MouseEvent) => {
      const dropdown = toggleDropdown(e);
      if (!dropdown) return;
      const { parent, menu } = dropdown;
      menu.style.minWidth = '165px';
      menu.innerHTML = `
        <div class="dropdown-header"><span>状態を変更</span></div>
        ${(meta?.statuses || [])
          .map(
            (s: ApiData) => `<div class="dropdown-item" data-set-st="${s.id}">
              <span class="status-dot" style="background:${safeColor(s.color, '#4488C5')}"></span>
              <span>${esc(s.name)}</span>
            </div>`
          )
          .join('')}
      `;
      parent.appendChild(menu);
      menu.querySelectorAll<HTMLElement>('[data-set-st]').forEach((el) => {
        el.onclick = async () => {
          menu.remove();
          await api(`/api/issues/${encodeURIComponent(i.issue_key)}`, {
            method: 'PATCH',
            body: { status_id: Number(el.dataset.setSt) },
          });
          toast('状態を更新しました');
          load();
        };
      });
    };

    // More menu (Delete, Add Relation, Print)
    container.querySelector<HTMLElement>('#issue-more-btn')!.onclick = (e: MouseEvent) => {
      const dropdown = toggleDropdown(e);
      if (!dropdown) return;
      const { parent, menu } = dropdown;
      menu.style.minWidth = '195px';
      menu.innerHTML = `
        <div class="dropdown-item" id="im-add-rel"><span class="dd-icon">${ICONS.link}</span>関連課題を追加</div>
        ${state.projectMeta?.project.subtasking_enabled ? `<a href="/projects/${esc(i.project_key)}/add?parentId=${i.id}" data-nav="/projects/${esc(i.project_key)}/add?parentId=${i.id}" class="dropdown-item"><span class="dd-icon">${ICONS.plusCircle}</span>子課題を追加</a>` : ''}
        <div class="dropdown-item" id="im-print"><span class="dd-icon">${ICONS.printer}</span>印刷</div>
        <div class="dropdown-divider"></div>
        <div class="dropdown-item" id="im-delete" style="color:#d9383a;"><span class="dd-icon">${ICONS.trash}</span>この課題を削除</div>
      `;
      parent.appendChild(menu);
      menu.querySelector<HTMLElement>('#im-add-rel')!.onclick = async () => {
        menu.remove();
        const key = prompt(`関連付ける課題キー（例: ${i.project_key}-1）`);
        if (!key) return;
        try {
          await api(`/api/issues/${encodeURIComponent(i.issue_key)}/relations`, {
            method: 'POST',
            body: { related_issue_key: key.trim() },
          });
          toast('関連課題を追加しました');
          load();
        } catch (err) {
          toast((err as Error).message, 'error');
        }
      };
      menu.querySelector<HTMLElement>('#im-print')!.onclick = () => {
        menu.remove();
        window.print();
      };
      menu.querySelector<HTMLElement>('#im-delete')!.onclick = async () => {
        menu.remove();
        if (!confirm(`課題 ${i.issue_key} を削除しますか？`)) return;
        await api(`/api/issues/${encodeURIComponent(i.issue_key)}`, { method: 'DELETE' });
        toast(`${i.issue_key} を削除しました`);
        navigate(`/projects/${i.project_key}/issues`);
      };
    };

    // Other bindings
    container.querySelector<HTMLElement>('#copy-issue-key')!.onclick = () => {
      void copyText(`${i.issue_key} ${i.summary}`, '課題キーと件名をコピーしました');
    };
    container.querySelector<HTMLElement>('#toggle-meta-btn')!.onclick = () => {
      metaCollapsed = !metaCollapsed;
      load();
    };
    container.querySelector<HTMLElement>('#toggle-subtasks-btn')!.onclick = () => {
      subtasksOpen = !subtasksOpen;
      load();
    };

    container.querySelectorAll<HTMLElement>('[data-cm-f]').forEach((b) => {
      b.onclick = () => {
        commentFilter = b.dataset.cmF!;
        load();
      };
    });
    container.querySelector<HTMLElement>('#cm-sort-toggle')!.onclick = () => {
      commentAsc = !commentAsc;
      load();
    };

    container.querySelectorAll<HTMLElement>('[data-cm-del]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('このコメントを削除しますか？')) return;
        await api(`/api/issues/${encodeURIComponent(i.issue_key)}/comments/${b.dataset.cmDel}`, { method: 'DELETE' });
        toast('コメントを削除しました');
        load();
      };
    });
    container.querySelectorAll<HTMLElement>('[data-del-rel]').forEach((b) => {
      b.onclick = async () => {
        await api(`/api/issues/${encodeURIComponent(i.issue_key)}/relations/${b.dataset.delRel}`, { method: 'DELETE' });
        toast('関連付けを解除しました');
        load();
      };
    });

    container.querySelector<HTMLElement>('#ai-summarize-issue-btn')!.onclick = async () => {
      const host = container.querySelector<HTMLElement>('#ai-summary-host')!;
      host.innerHTML = `<div class="ai-review-card mb-3 flex items-center gap-2">${ICONS.sparkle} AIが課題とコメントを要約しています...</div>`;
      try {
        const res = await api('/api/ai/summarize-issue', { method: 'POST', body: { issueKey: i.issue_key } });
        host.innerHTML = `<div class="ai-review-card mb-3"><div class="flex justify-between items-center mb-2"><strong style="color:var(--ai-purple);display:inline-flex;align-items:center;gap:5px;">${ICONS.sparkle} AI要約</strong><button type="button" class="btn btn-xs" id="close-ai-sum">閉じる</button></div><div class="md-body">${renderMarkdown(res.summary)}</div></div>`;
        host.querySelector<HTMLElement>('#close-ai-sum')!.onclick = () => {
          host.innerHTML = '';
        };
      } catch (err) {
        host.innerHTML = '';
        toast((err as Error).message, 'error');
      }
    };

    container.querySelector<HTMLElement>('#watch-issue-btn')!.onclick = async () => {
      await api(`/api/issues/${encodeURIComponent(i.issue_key)}/watch`, { method: 'POST' });
      load();
    };

    const handleUpload = async (e: Event) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('file', file);
      fd.append('issue_id', String(i.id));
      try {
        await api(`/api/projects/${encodeURIComponent(i.project_key)}/files/upload`, { method: 'POST', body: fd });
        toast('ファイルを添付しました');
        load();
      } catch (err) {
        toast((err as Error).message, 'error');
      }
    };
    container.querySelector<HTMLElement>('#detail-upload-input')!.onchange = handleUpload;
    container.querySelector<HTMLElement>('#dock-upload-input')!.onchange = handleUpload;

    container.querySelectorAll<HTMLElement>('[data-del-att]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('添付ファイルを削除しますか？')) return;
        await api(`/api/attachments/${btn.dataset.delAtt}`, { method: 'DELETE' });
        toast('添付ファイルを削除しました');
        load();
      };
    });

    container.querySelector<HTMLFormElement>('#detail-comment-form')!.onsubmit = async (e: SubmitEvent) => {
      e.preventDefault();
      const payload: Record<string, unknown> = Object.fromEntries(new FormData(e.target as HTMLFormElement).entries());
      payload.notify_user_ids = [...cmNotifyIds];
      try {
        await api(`/api/issues/${encodeURIComponent(i.issue_key)}/comments`, { method: 'POST', body: payload });
        toast('更新しました');
        dockExpanded = false;
        load();
      } catch (err) {
        toast((err as Error).message, 'error');
      }
    };

    bindStarButtons(container);
  }

  await load();
}
