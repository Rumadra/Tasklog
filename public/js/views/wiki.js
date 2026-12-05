import { api, esc, toast, formatDateTime } from '../api.js';
import { renderMarkdown } from '../markdown.js';
import { bindStarButtons } from './dashboard.js';

export async function renderWiki(container, projectKey) {
  const sp = new URLSearchParams(location.search);
  let activePageName = sp.get('page') || 'Home';
  let searchQ = '';
  let activeTag = '';
  let mode = 'view'; // view | edit | new | history
  let currentWiki = null;
  let currentRevisions = [];
  let currentAttachments = [];

  async function load() {
    const listQuery = new URLSearchParams();
    if (searchQ) listQuery.set('q', searchQ);
    if (activeTag) listQuery.set('tag', activeTag);
    const listData = await api(`/api/projects/${encodeURIComponent(projectKey)}/wikis?${listQuery.toString()}`);
    const wikis = listData.wikis || [];
    const tags = listData.tags || [];

    if (mode !== 'new') {
      const target = wikis.find((w) => w.name === activePageName) || wikis[0];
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
              <label class="form-label">ページ名 *</label>
              <input class="form-control" name="name" required value="${isNew ? '' : esc(currentWiki.name)}" placeholder="例: 開発環境セットアップ" />
            </div>
            <div class="form-group">
              <label class="form-label">タグ（カンマ区切り）</label>
              <input class="form-control" name="tags" value="${isNew ? '' : esc((currentWiki.tags || []).join(', '))}" placeholder="例: 設計, インフラ, オンボーディング" />
            </div>
            <div class="form-group">
              <div class="flex justify-between items-center mb-2">
                <label class="form-label" style="margin:0;">本文（Markdown記法）</label>
                <button type="button" class="btn btn-xs" id="wiki-preview-btn">プレビュー切替</button>
              </div>
              <textarea class="form-control" name="content" id="wiki-content-ta" style="min-height:360px;font-family:ui-monospace,Menlo,monospace;">${isNew ? '' : esc(currentWiki.content || '')}</textarea>
              <div id="wiki-preview-box" class="md-body" style="display:none;padding:14px;border:1px solid #DCDCDC;border-radius:4px;min-height:360px;background:#FAFAFA;"></div>
            </div>
            <div class="flex justify-between">
              <button type="button" class="btn" id="wiki-cancel-btn">キャンセル</button>
              <button type="submit" class="btn btn-primary">保存する</button>
            </div>
          </form>
        </div>
      `;
    } else if (mode === 'history' && currentWiki) {
      mainHtml = `
        <div class="card">
          <div class="card-header">
            <span>変更履歴: ${esc(currentWiki.name)}</span>
            <button class="btn btn-xs" id="wiki-back-view">ページに戻る</button>
          </div>
          <div>
            ${currentRevisions
              .map(
                (r) => `
              <div style="padding:12px 16px;border-bottom:1px solid #EFEFEF;">
                <div class="flex justify-between items-center mb-2">
                  <strong>v${r.version} — ${esc(r.name)}</strong>
                  <span class="text-xs text-muted">${esc(r.updated_by_name || '')} / ${esc(formatDateTime(r.created_at))}</span>
                </div>
                <pre style="margin:0;padding:8px;background:#F8F9FA;border:1px solid #EAEAEA;border-radius:4px;font-size:11px;max-height:140px;overflow:auto;">${esc((r.content || '').slice(0, 600))}</pre>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `;
    } else if (currentWiki) {
      mainHtml = `
        <div class="card">
          <div class="card-header" style="flex-wrap:wrap;">
            <div class="flex items-center gap-2">
              <span style="font-size:17px;">${esc(currentWiki.name)}</span>
              <button class="star-btn ${currentWiki.star_count > 0 ? 'starred' : ''}" data-star-type="wiki" data-star-id="${currentWiki.id}">
                ★ <span>${currentWiki.star_count || 0}</span>
              </button>
            </div>
            <div class="flex gap-2">
              <button class="btn btn-xs" id="wiki-edit-btn">✎ 編集</button>
              <label class="btn btn-xs" style="cursor:pointer;">
                📎 ファイルを添付
                <input type="file" id="wiki-attach-input" style="display:none;" />
              </label>
              <button class="btn btn-xs" id="wiki-history-btn">履歴 (v${currentWiki.version || 1})</button>
              ${currentWiki.name !== 'Home' ? `<button class="btn btn-xs" id="wiki-delete-btn" style="color:#D9534F;">削除</button>` : ''}
            </div>
          </div>
          <div class="card-body">
            ${
              currentWiki.tags?.length
                ? `<div class="flex gap-2 mb-3">${currentWiki.tags.map((t) => `<span class="filter-pill" style="cursor:default;">#${esc(t)}</span>`).join('')}</div>`
                : ''
            }
            <div class="md-body">${renderMarkdown(currentWiki.content)}</div>
            ${
              currentAttachments.length
                ? `<div class="mt-3" style="padding-top:12px;border-top:1px solid #EFEFEF;">
                    <strong class="text-xs text-muted">添付ファイル</strong>
                    <div class="flex gap-2 mt-2" style="flex-wrap:wrap;">
                      ${currentAttachments.map((a) => `<a href="/api/attachments/${a.id}/download" target="_blank" class="btn btn-xs">📎 ${esc(a.filename)}</a>`).join('')}
                    </div>
                  </div>`
                : ''
            }
            <div class="text-xs text-muted mt-3" style="padding-top:10px;border-top:1px solid #F0F0F0;">
              最終更新: ${esc(currentWiki.updated_by_name || '')} (${esc(formatDateTime(currentWiki.updated_at))})
            </div>
          </div>
        </div>
      `;
    } else {
      mainHtml = `<div class="card"><div class="empty-state">Wikiページがまだありません。「+ ページ追加」から作成してください。</div></div>`;
    }

    container.innerHTML = `
      <div class="wiki-layout">
        <div>${mainHtml}</div>

        <div class="flex" style="flex-direction:column;gap:14px;">
          <div class="card">
            <div class="card-header"><span>Wiki検索</span></div>
            <div class="card-body" style="padding:12px;">
              <form id="wiki-search-form" class="flex gap-2">
                <input class="form-control" id="wiki-search-input" value="${esc(searchQ)}" placeholder="キーワード" />
                <button type="submit" class="btn btn-primary btn-sm">Wiki検索</button>
              </form>
            </div>
          </div>

          <div class="card">
            <div class="card-header"><span>タグ一覧 (${tags.length})</span></div>
            <div class="card-body" style="padding:12px;">
              ${
                tags.length
                  ? `<div class="filter-pills">
                      ${activeTag ? `<button class="filter-pill" data-wiki-tag="">すべて</button>` : ''}
                      ${tags.map((t) => `<button class="filter-pill ${activeTag === t.name ? 'active' : ''}" data-wiki-tag="${esc(t.name)}">${esc(t.name)} (${t.count})</button>`).join('')}
                    </div>`
                  : '<span class="text-xs text-muted">タグがまだつけられていません。</span>'
              }
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <span>ページ一覧 (${wikis.length})</span>
              <button class="btn btn-primary btn-xs" id="wiki-new-btn">+ 追加</button>
            </div>
            <div style="padding:8px;">
              ${wikis
                .map(
                  (w) => `
                <a href="#" class="wiki-page-item ${w.name === activePageName && mode === 'view' ? 'active' : ''}" data-wiki-page="${esc(w.name)}">
                  ${esc(w.name)}
                </a>
              `
                )
                .join('')}
            </div>
          </div>
        </div>
      </div>
    `;

    // Bind sidebar events
    container.querySelector('#wiki-search-form').onsubmit = (e) => {
      e.preventDefault();
      searchQ = container.querySelector('#wiki-search-input').value.trim();
      mode = 'view';
      load();
    };
    container.querySelectorAll('[data-wiki-tag]').forEach((btn) => {
      btn.onclick = () => {
        activeTag = btn.dataset.wikiTag;
        mode = 'view';
        load();
      };
    });
    container.querySelectorAll('[data-wiki-page]').forEach((a) => {
      a.onclick = (e) => {
        e.preventDefault();
        activePageName = a.dataset.wikiPage;
        mode = 'view';
        load();
      };
    });
    container.querySelector('#wiki-new-btn').onclick = () => {
      mode = 'new';
      load();
    };

    // View mode actions
    const editBtn = container.querySelector('#wiki-edit-btn');
    if (editBtn) editBtn.onclick = () => { mode = 'edit'; load(); };
    const histBtn = container.querySelector('#wiki-history-btn');
    if (histBtn) histBtn.onclick = () => { mode = 'history'; load(); };
    const backBtn = container.querySelector('#wiki-back-view');
    if (backBtn) backBtn.onclick = () => { mode = 'view'; load(); };

    const delBtn = container.querySelector('#wiki-delete-btn');
    if (delBtn) {
      delBtn.onclick = async () => {
        if (!confirm(`Wikiページ「${currentWiki.name}」を削除しますか？`)) return;
        await api(`/api/projects/${encodeURIComponent(projectKey)}/wikis/${currentWiki.id}`, { method: 'DELETE' });
        toast('Wikiページを削除しました');
        activePageName = 'Home';
        load();
      };
    }

    const attInput = container.querySelector('#wiki-attach-input');
    if (attInput) {
      attInput.onchange = async (e) => {
        const file = e.target.files?.[0];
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
    const form = container.querySelector('#wiki-edit-form');
    if (form) {
      const ta = container.querySelector('#wiki-content-ta');
      const pv = container.querySelector('#wiki-preview-box');
      let showPv = false;
      container.querySelector('#wiki-preview-btn').onclick = () => {
        showPv = !showPv;
        if (showPv) {
          pv.innerHTML = renderMarkdown(ta.value);
          ta.style.display = 'none';
          pv.style.display = 'block';
        } else {
          ta.style.display = 'block';
          pv.style.display = 'none';
        }
      };
      container.querySelector('#wiki-cancel-btn').onclick = () => { mode = 'view'; load(); };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const payload = Object.fromEntries(new FormData(form).entries());
        try {
          if (mode === 'new') {
            const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/wikis`, { method: 'POST', body: payload });
            activePageName = res.wiki.name;
            toast('Wikiページを作成しました');
          } else {
            const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/wikis/${currentWiki.id}`, { method: 'PATCH', body: payload });
            activePageName = res.wiki.name;
            toast('Wikiページを更新しました');
          }
          mode = 'view';
          load();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    bindStarButtons(container);
  }

  await load();
}
