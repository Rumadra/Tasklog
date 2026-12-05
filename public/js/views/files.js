import { api, esc, toast, formatDateTime } from '../api.js';

export async function renderFiles(container, projectKey) {
  let currentFolder = '/';

  async function load() {
    const data = await api(`/api/projects/${encodeURIComponent(projectKey)}/files?folder=${encodeURIComponent(currentFolder)}`);
    const items = data.items || [];

    const crumbs = currentFolder === '/' ? [''] : ['', ...currentFolder.split('/').filter(Boolean)];
    const crumbHtml = crumbs
      .map((part, idx) => {
        const path = idx === 0 ? '/' : '/' + crumbs.slice(1, idx + 1).join('/');
        return `<a href="#" data-folder="${esc(path)}" style="font-weight:600;">${idx === 0 ? 'ルート' : esc(part)}</a>`;
      })
      .join(' / ');

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>📁 ${crumbHtml}</div>
          <div class="flex gap-2">
            <button class="btn btn-sm" id="file-new-folder">+ フォルダ作成</button>
            <label class="btn btn-primary btn-sm" style="cursor:pointer;">
              ⬆ ファイルをアップロード
              <input type="file" id="file-upload-input" style="display:none;" />
            </label>
          </div>
        </div>
        <div>
          <table class="data-table">
            <thead>
              <tr>
                <th>名前</th>
                <th style="width:110px;">サイズ</th>
                <th style="width:140px;">更新者</th>
                <th style="width:160px;">更新日時</th>
                <th style="width:100px;">操作</th>
              </tr>
            </thead>
            <tbody>
              ${
                currentFolder !== '/'
                  ? `<tr><td colspan="5"><a href="#" id="file-go-up">⬆ 上の階層へ</a></td></tr>`
                  : ''
              }
              ${
                items.length
                  ? items
                      .map((it) => {
                        if (it.is_folder) {
                          const nextPath = currentFolder === '/' ? `/${it.filename}` : `${currentFolder}/${it.filename}`;
                          return `
                            <tr>
                              <td>📁 <a href="#" data-folder="${esc(nextPath)}" style="font-weight:600;">${esc(it.filename)}</a></td>
                              <td class="text-muted">-</td>
                              <td class="text-sm">${esc(it.uploader_name || '')}</td>
                              <td class="text-xs text-muted">${esc(formatDateTime(it.created_at))}</td>
                              <td><button class="btn btn-xs" data-del-file="${it.id}">削除</button></td>
                            </tr>
                          `;
                        }
                        return `
                          <tr>
                            <td>📄 <a href="/api/attachments/${it.id}/download" target="_blank" rel="noopener">${esc(it.filename)}</a></td>
                            <td class="text-sm text-muted">${Math.max(1, Math.round((it.size_bytes || 0) / 1024))} KB</td>
                            <td class="text-sm">${esc(it.uploader_name || '')}</td>
                            <td class="text-xs text-muted">${esc(formatDateTime(it.created_at))}</td>
                            <td>
                              <a href="/api/attachments/${it.id}/download" target="_blank" class="btn btn-xs">DL</a>
                              <button class="btn btn-xs" data-del-file="${it.id}">削除</button>
                            </td>
                          </tr>
                        `;
                      })
                      .join('')
                  : '<tr><td colspan="5"><div class="empty-state">このフォルダにファイルはありません（Cloudflare R2に保存されます）</div></td></tr>'
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-folder]').forEach((a) => {
      a.onclick = (e) => {
        e.preventDefault();
        currentFolder = a.dataset.folder;
        load();
      };
    });
    const up = container.querySelector('#file-go-up');
    if (up) {
      up.onclick = (e) => {
        e.preventDefault();
        const parts = currentFolder.split('/').filter(Boolean);
        parts.pop();
        currentFolder = parts.length ? '/' + parts.join('/') : '/';
        load();
      };
    }

    container.querySelector('#file-new-folder').onclick = async () => {
      const name = prompt('作成するフォルダ名を入力してください');
      if (!name) return;
      await api(`/api/projects/${encodeURIComponent(projectKey)}/files/folder`, {
        method: 'POST',
        body: { name, folder: currentFolder },
      });
      toast(`フォルダ「${name}」を作成しました`);
      load();
    };

    container.querySelector('#file-upload-input').onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('file', file);
      fd.append('folder', currentFolder);
      try {
        await api(`/api/projects/${encodeURIComponent(projectKey)}/files/upload`, { method: 'POST', body: fd });
        toast(`${file.name} をアップロードしました`);
        load();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    container.querySelectorAll('[data-del-file]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('このアイテムを削除しますか？')) return;
        await api(`/api/attachments/${btn.dataset.delFile}`, { method: 'DELETE' });
        toast('削除しました');
        load();
      };
    });
  }

  await load();
}
