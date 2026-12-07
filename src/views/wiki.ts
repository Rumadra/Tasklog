import { api, esc, toast, copyText, ICONS, formatDateTime } from '../api.ts';
import type { ApiData } from '../api.ts';
import { renderMarkdown } from '../markdown.ts';
import { bindStarButtons } from './dashboard.ts';
import { renderMarkdownToolbarHtml, bindMarkdownToolbar } from './issue-form.ts';

export async function renderWiki(container: HTMLElement, projectKey: string) {
  const sp = new URLSearchParams(location.search);
  let activePageName = sp.get('page') || 'Home';
  let linkedPageName = sp.get('page');
  let newPageName = '';
  let searchQ = '';
  let activeTag = '';
  let mode = 'view'; // view | edit | new | history
  let tagsOpen = true;
  let pagesOpen = true;
  let currentWiki: ApiData = null;
  let currentRevisions: ApiData[] = [];
  let currentAttachments: ApiData[] = [];

  async function load() {
    const listQuery = new URLSearchParams();
    if (searchQ) listQuery.set('q', searchQ);
    if (activeTag) listQuery.set('tag', activeTag);
    const listData = await api(`/api/projects/${encodeURIComponent(projectKey)}/wikis?${listQuery.toString()}`);
    const wikis = listData.wikis || [];
    const tags = listData.tags || [];

    if (linkedPageName && !wikis.some((w: ApiData) => w.name === linkedPageName)) {
      mode = 'new';
      newPageName = linkedPageName;
    }
    linkedPageName = null;

    if (mode !== 'new') {
      const target = wikis.find((w: ApiData) => w.name === activePageName) || wikis[0];
      if (target) {
        activePageName = target.name;
        const detail = await api(`/api/projects/${encodeURIComponent(projectKey)}/wikis/${encodeURIComponent(target.name)}`);
        currentWiki = detail.wiki;
        currentRevisions = detail.revisions || [];
        currentAttachments = detail.attachments || [];
      } else {
        currentWiki = null;
      }
    }

    let mainHtml = '';
    if (mode === 'new' || mode === 'edit') {
      const isNew = mode === 'new';
      mainHtml = `
        <div class="card">
          <div class="card-header">
            <span>${isNew ? '新しいWikiページの作成' : `Wiki編集: ${esc(currentWiki.name)}`}</span>
          </div>
          <form id="wiki-edit-form" class="card-body">
            <div class="form-group">
              <label class="form-label">ページ名 *（スラッシュ区切りで階層表示可能 例: 設計/API仕様）</label>
              <input class="form-control" name="name" required value="${isNew ? esc(newPageName) : esc(currentWiki.name)}" placeholder="例: 開発環境セットアップ" />
            </div>
            <div class="form-group">
              <label class="form-label">タグ（カンマ区切り）</label>
              <input class="form-control" name="tags" value="${isNew ? '' : esc((currentWiki.tags || []).join(', '))}" placeholder="例: 設計, インフラ, オンボーディング" />
            </div>
            <div class="form-group">
              <label class="form-label">本文（Markdown記法）</label>
              <div class="md-editor-box" id="wiki-md-editor">
                <textarea name="content" id="wiki-content-ta" style="min-height:360px;font-family:ui-monospace,Menlo,monospace;">${isNew ? '' : esc(currentWiki.content || '')}</textarea>
                <div id="wiki-preview-box" class="md-body" style="display:none;padding:16px;min-height:360px;background:#fafafa;"></div>
                ${renderMarkdownToolbarHtml('wiki', { mention: false })}
              </div>
            </div>
            <div class="flex justify-between">
              <button type="button" class="btn" id="wiki-cancel-btn">キャンセル</button>
              <button type="submit" class="btn btn-primary" style="min-width:96px;">保存する</button>
            </div>
          </form>
        </div>
      `;
    } else if (mode === 'history' && currentWiki) {
      mainHtml = `
        <div class="card">
          <div class="card-header">
            <span>変更履歴: ${esc(currentWiki.name)}</span>
            <button type="button" class="btn-pill" id="wiki-back-view">ページに戻る</button>
          </div>
          <div>
            ${currentRevisions
              .map(
                (r) => `
              <div style="padding:14px 18px;border-bottom:1px solid #ececec;">
                <div class="flex justify-between items-center mb-2">
                  <strong>v${r.version} - ${esc(r.name)}</strong>
                  <span class="text-xs text-muted">${esc(r.updated_by_name || '')} / ${esc(formatDateTime(r.created_at))}</span>
                </div>
                <pre style="margin:0;padding:10px;background:#f7f7f7;border:1px solid #e5e5e5;border-radius:4px;font-size:11px;max-height:160px;overflow:auto;">${esc((r.content || '').slice(0, 700))}</pre>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `;
    } else if (currentWiki) {
      mainHtml = `
        <div>
          <div class="flex justify-between items-center" style="margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid #dcdcdc;flex-wrap:wrap;gap:10px;">
            <div class="flex items-center gap-2">
              <h2 style="margin:0;font-size:17px;font-weight:700;color:#222;">${esc(currentWiki.name)}</h2>
              <button type="button" class="btn-circle" id="wiki-copy-btn" title="ページ名とURLをコピー">${ICONS.copy}</button>
              <button type="button" class="star-btn ${currentWiki.star_count > 0 ? 'starred' : ''}" data-star-type="wiki" data-star-id="${currentWiki.id}">
                ${currentWiki.star_count > 0 ? ICONS.starFilled : ICONS.star} <span>${currentWiki.star_count || 0}</span>
              </button>
            </div>
          </div>

          <div class="flex justify-end items-center gap-2 mb-3" style="position:relative;">
            <button type="button" class="btn-pill" id="wiki-edit-btn">${ICONS.edit} 編集</button>
            <label class="btn-pill" style="cursor:pointer;">
              ${ICONS.paperclip} ファイルを添付
              <input type="file" id="wiki-attach-input" style="display:none;" />
            </label>
            <button type="button" class="btn-circle" id="wiki-more-btn" title="履歴・削除">${ICONS.dots}</button>
          </div>

          <div class="card">
            <div class="card-body" style="padding:24px 28px;">
              ${
                currentWiki.tags?.length
                  ? `<div class="flex gap-2 mb-3">${currentWiki.tags.map((t: ApiData) => `<span class="bl-chip" style="background:color-mix(in srgb, var(--link) 9%, #fff);color:var(--link);">#${esc(t)}</span>`).join('')}</div>`
                  : ''
              }
              <div class="md-body">${renderMarkdown(currentWiki.content)}</div>
              ${
                currentAttachments.length
                  ? `<div class="mt-3" style="padding-top:14px;border-top:1px solid #ececec;">
                      <strong class="text-xs text-muted">添付ファイル (${currentAttachments.length})</strong>
                      <div class="flex gap-2 mt-2" style="flex-wrap:wrap;">
                        ${currentAttachments.map((a) => `<a href="/api/attachments/${a.id}/download" target="_blank" rel="noopener" class="btn-pill" style="height:26px;font-size:11px;">${ICONS.paperclip} ${esc(a.filename)}</a>`).join('')}
                      </div>
                    </div>`
                  : ''
              }
              <div class="text-xs text-muted mt-3" style="padding-top:12px;border-top:1px solid #ececec;">
                最終更新: ${esc(currentWiki.updated_by_name || '')} (${esc(formatDateTime(currentWiki.updated_at))}) ・ v${currentWiki.version || 1}
              </div>
            </div>
          </div>
        </div>
      `;
    } else {
      mainHtml =
        searchQ || activeTag
          ? `<div class="card"><div class="empty-state">条件に一致するWikiページはありません。</div></div>`
          : `<div class="card"><div class="empty-state">Wikiページがまだありません。「+ Wikiの追加」から作成してください。</div></div>`;
    }

    container.innerHTML = `
      <div class="wiki-layout">
        <div>
          <div class="bl-section-head">
            <strong style="font-size:15px;">Wiki</strong>
            <button type="button" class="btn-pill" id="wiki-new-btn">+ Wikiの追加</button>
          </div>
          ${mainHtml}
        </div>

        <!-- Right Sidebar -->
        <div class="flex" style="flex-direction:column;gap:18px;">
          <section>
            <div class="bl-section-head"><strong style="font-size:13px;">Wiki検索</strong></div>
            <div class="card card-body" style="padding:12px;">
              <form id="wiki-search-form" class="flex gap-2">
                <input class="form-control" id="wiki-search-input" value="${esc(searchQ)}" style="height:32px;" />
                <button type="submit" class="btn btn-dark btn-sm" style="height:32px;">Wiki検索</button>
              </form>
            </div>
          </section>

          <section>
            <div class="bl-section-head">
              <button type="button" class="bl-section-title" style="font-size:13px;" id="wiki-toggle-tags">
                <span>${tagsOpen ? '⌃' : '⌄'}</span> タグ一覧 (${tags.length})
              </button>
            </div>
            <div class="card card-body" style="padding:12px;${tagsOpen ? '' : 'display:none;'}">
              ${
                tags.length
                  ? `<div class="filter-strip">
                      ${activeTag ? `<button type="button" class="bl-chip" data-wiki-tag="">すべて</button>` : ''}
                      ${tags.map((t: ApiData) => `<button type="button" class="bl-chip-green ${activeTag === t.name ? 'active' : ''}" data-wiki-tag="${esc(t.name)}">${esc(t.name)} (${t.count})</button>`).join('')}
                    </div>`
                  : '<span class="text-xs text-muted">タグがまだつけられていません。</span>'
              }
            </div>
          </section>

          <section>
            <div class="bl-section-head">
              <button type="button" class="bl-section-title" style="font-size:13px;" id="wiki-toggle-pages">
                <span>${pagesOpen ? '⌃' : '⌄'}</span> ページ一覧 (${wikis.length})
              </button>
            </div>
            <div class="card" style="padding:8px;${pagesOpen ? '' : 'display:none;'}">
              ${wikis
                .map((w: ApiData) => {
                  const depth = (w.name.match(/\//g) || []).length;
                  return `
                    <a href="#" class="wiki-page-item ${w.name === activePageName && mode === 'view' ? 'active' : ''}" style="padding-left:${12 + depth * 14}px;" data-wiki-page="${esc(w.name)}">
                      ${esc(w.name)}
                    </a>
                  `;
                })
                .join('')}
            </div>
          </section>
        </div>
      </div>
    `;

    // Bind sidebar events
    container.querySelector<HTMLElement>('#wiki-toggle-tags')!.onclick = () => {
      tagsOpen = !tagsOpen;
      load();
    };
    container.querySelector<HTMLElement>('#wiki-toggle-pages')!.onclick = () => {
      pagesOpen = !pagesOpen;
      load();
    };
    container.querySelector<HTMLFormElement>('#wiki-search-form')!.onsubmit = (e) => {
      e.preventDefault();
      searchQ = container.querySelector<HTMLInputElement>('#wiki-search-input')!.value.trim();
      mode = 'view';
      load();
    };
    container.querySelectorAll<HTMLElement>('[data-wiki-tag]').forEach((btn) => {
      btn.onclick = () => {
        activeTag = btn.dataset.wikiTag!;
        mode = 'view';
        load();
      };
    });
    container.querySelectorAll<HTMLElement>('[data-wiki-page]').forEach((a) => {
      a.onclick = (e) => {
        e.preventDefault();
        activePageName = a.dataset.wikiPage!;
        mode = 'view';
        load();
      };
    });
    container.querySelector<HTMLElement>('#wiki-new-btn')!.onclick = () => {
      mode = 'new';
      newPageName = '';
      load();
    };

    // View mode actions
    const copyBtn = container.querySelector<HTMLElement>('#wiki-copy-btn');
    if (copyBtn && currentWiki) {
      copyBtn.onclick = () => {
        void copyText(
          `${currentWiki.name} ${location.origin}/projects/${encodeURIComponent(projectKey)}/wiki?page=${encodeURIComponent(currentWiki.name)}`,
          'Wikiページ情報をコピーしました'
        );
      };
    }
    const editBtn = container.querySelector<HTMLElement>('#wiki-edit-btn');
    if (editBtn)
      editBtn.onclick = () => {
        mode = 'edit';
        load();
      };
    const backBtn = container.querySelector<HTMLElement>('#wiki-back-view');
    if (backBtn)
      backBtn.onclick = () => {
        mode = 'view';
        load();
      };

    const moreBtn = container.querySelector<HTMLElement>('#wiki-more-btn');
    if (moreBtn && currentWiki) {
      moreBtn.onclick = (e: MouseEvent) => {
        e.stopPropagation();
        const host = (e.currentTarget as HTMLElement).parentElement!;
        const ex = host.querySelector('.dropdown-menu');
        if (ex) {
          ex.remove();
          return;
        }
        const menu = document.createElement('div');
        menu.className = 'dropdown-menu align-right';
        menu.style.minWidth = '170px';
        menu.innerHTML = `
          <div class="dropdown-item" id="wm-hist"><span class="dd-icon">${ICONS.clock}</span>更新履歴 (v${currentWiki.version || 1})</div>
          ${currentWiki.name !== 'Home' ? `<div class="dropdown-divider"></div><div class="dropdown-item" id="wm-del" style="color:#d9383a;"><span class="dd-icon">${ICONS.trash}</span>ページを削除</div>` : ''}
        `;
        host.appendChild(menu);
        menu.querySelector<HTMLElement>('#wm-hist')!.onclick = () => {
          menu.remove();
          mode = 'history';
          load();
        };
        const delEl = menu.querySelector<HTMLElement>('#wm-del');
        if (delEl) {
          delEl.onclick = async () => {
            menu.remove();
            if (!confirm(`Wikiページ「${currentWiki.name}」を削除しますか？`)) return;
            await api(`/api/projects/${encodeURIComponent(projectKey)}/wikis/${currentWiki.id}`, { method: 'DELETE' });
            toast('Wikiページを削除しました');
            activePageName = 'Home';
            load();
          };
        }
      };
    }

    const attInput = container.querySelector<HTMLInputElement>('#wiki-attach-input');
    if (attInput && currentWiki) {
      attInput.onchange = async (e: Event) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (!file) return;
        const fd = new FormData();
        fd.append('file', file);
        fd.append('wiki_id', String(currentWiki.id));
        await api(`/api/projects/${encodeURIComponent(projectKey)}/files/upload`, { method: 'POST', body: fd });
        toast('Wikiにファイルを添付しました');
        load();
      };
    }

    // Edit/New form
    const form = container.querySelector<HTMLFormElement>('#wiki-edit-form');
    if (form) {
      const ta = container.querySelector<HTMLTextAreaElement>('#wiki-content-ta')!;
      const prev = container.querySelector<HTMLElement>('#wiki-preview-box');
      bindMarkdownToolbar(container.querySelector<HTMLElement>('#wiki-md-editor')!, ta, prev, 'wiki', [], {
        projectKey,
        wikiId: mode === 'edit' ? currentWiki?.id || null : null,
      });
      container.querySelector<HTMLElement>('#wiki-cancel-btn')!.onclick = () => {
        mode = 'view';
        load();
      };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(form).entries());
        try {
          if (mode === 'new') {
            const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/wikis`, { method: 'POST', body });
            activePageName = res.wiki.name;
            toast(`Wiki「${res.wiki.name}」を作成しました`);
          } else {
            const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/wikis/${currentWiki.id}`, {
              method: 'PATCH',
              body,
            });
            activePageName = res.wiki.name;
            toast('Wikiを保存しました');
          }
          mode = 'view';
          load();
        } catch (err) {
          toast((err as Error).message, 'error');
        }
      };
    }

    bindStarButtons(container);
  }

  await load();
}
