import { api, state, esc, toast, navigate } from '../api.js';

export async function renderProjectSettings(container, projectKey, reloadMeta) {
  let tab = 'general'; // general | members | types | statuses | categories | milestones | migration

  async function load() {
    const meta = await api(`/api/projects/${encodeURIComponent(projectKey)}`);
    state.projectMeta = meta;
    const allUsersRes = await api('/api/users');
    const allUsers = allUsersRes.users || [];

    let bodyHtml = '';
    if (tab === 'general') {
      const p = meta.project;
      bodyHtml = `
        <form id="proj-general-form" class="card">
          <div class="card-header"><span>プロジェクト基本設定</span></div>
          <div class="card-body">
            <div class="form-group">
              <label class="form-label">プロジェクト名</label>
              <input class="form-control" name="name" value="${esc(p.name)}" required />
            </div>
            <div class="form-group">
              <label class="form-label">プロジェクトキー</label>
              <input class="form-control" disabled value="${esc(p.project_key)}" />
            </div>
            <div class="form-group">
              <label class="form-label">説明</label>
              <textarea class="form-control" name="description">${esc(p.description || '')}</textarea>
            </div>
            <div class="form-group">
              <label class="form-label">アイコンカラー</label>
              <input type="color" name="icon_color" value="${esc(p.icon_color || '#4CAF93')}" />
            </div>
            <div class="flex justify-between mt-3">
              <button type="button" class="btn btn-danger btn-sm" id="del-project-btn">プロジェクトを削除</button>
              <button type="submit" class="btn btn-primary">保存する</button>
            </div>
          </div>
        </form>
      `;
    } else if (tab === 'members') {
      const memberIds = new Set(meta.members.map((m) => m.id));
      const candidates = allUsers.filter((u) => !memberIds.has(u.id));
      bodyHtml = `
        <div class="card">
          <div class="card-header"><span>参加メンバー (${meta.members.length})</span></div>
          <div class="card-body">
            ${
              candidates.length
                ? `<form id="add-member-form" class="flex gap-2 mb-3">
                    <select class="form-control" name="user_id" style="max-width:260px;">
                      ${candidates.map((u) => `<option value="${u.id}">${esc(u.name)} (${esc(u.email)})</option>`).join('')}
                    </select>
                    <select class="form-control" name="role" style="width:130px;">
                      <option value="member">メンバー</option>
                      <option value="admin">プロジェクト管理者</option>
                      <option value="guest">ゲスト</option>
                    </select>
                    <button type="submit" class="btn btn-primary btn-sm">追加</button>
                  </form>`
                : ''
            }
            <table class="data-table">
              <thead><tr><th>氏名</th><th>メール</th><th>権限</th><th style="width:80px;">操作</th></tr></thead>
              <tbody>
                ${meta.members
                  .map(
                    (m) => `
                  <tr>
                    <td><strong>${esc(m.name)}</strong></td>
                    <td class="text-muted">${esc(m.email)}</td>
                    <td>${esc(m.role)}</td>
                    <td><button class="btn btn-xs" data-rm-mem="${m.id}">外す</button></td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'types') {
      bodyHtml = `
        <div class="card">
          <div class="card-header"><span>種別の設定</span></div>
          <div class="card-body">
            <form id="add-type-form" class="flex gap-2 mb-3">
              <input class="form-control" name="name" required placeholder="新しい種別名（例: 改善）" style="max-width:240px;" />
              <input type="color" name="color" value="#7EA800" style="width:44px;height:34px;" />
              <button type="submit" class="btn btn-primary btn-sm">追加</button>
            </form>
            <table class="data-table">
              <thead><tr><th>種別</th><th style="width:80px;">操作</th></tr></thead>
              <tbody>
                ${meta.issueTypes.map((t) => `<tr><td><span class="pill pill-type" style="background:${esc(t.color)}">${esc(t.name)}</span></td><td><button class="btn btn-xs" data-del-type="${t.id}">削除</button></td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'statuses') {
      bodyHtml = `
        <div class="card">
          <div class="card-header"><span>状態の設定</span></div>
          <div class="card-body">
            <form id="add-status-form" class="flex gap-2 mb-3 items-center" style="flex-wrap:wrap;">
              <input class="form-control" name="name" required placeholder="新しい状態名（例: レビュー中）" style="max-width:240px;" />
              <input type="color" name="color" value="#8E6CEF" style="width:44px;height:34px;" />
              <label class="text-xs flex items-center gap-2"><input type="checkbox" name="is_closed" /> 完了扱い</label>
              <button type="submit" class="btn btn-primary btn-sm">追加</button>
            </form>
            <table class="data-table">
              <thead><tr><th>状態</th><th>完了扱い</th><th style="width:80px;">操作</th></tr></thead>
              <tbody>
                ${meta.statuses.map((s) => `<tr><td><span class="pill pill-status" style="background:${esc(s.color)}">${esc(s.name)}</span></td><td>${s.is_closed ? 'はい' : '-'}</td><td><button class="btn btn-xs" data-del-status="${s.id}">削除</button></td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'categories') {
      bodyHtml = `
        <div class="card">
          <div class="card-header"><span>カテゴリーの設定</span></div>
          <div class="card-body">
            <form id="add-cat-form" class="flex gap-2 mb-3">
              <input class="form-control" name="name" required placeholder="カテゴリー名" style="max-width:260px;" />
              <button type="submit" class="btn btn-primary btn-sm">追加</button>
            </form>
            <table class="data-table">
              <thead><tr><th>カテゴリー名</th><th style="width:80px;">操作</th></tr></thead>
              <tbody>
                ${meta.categories.map((c) => `<tr><td>${esc(c.name)}</td><td><button class="btn btn-xs" data-del-cat="${c.id}">削除</button></td></tr>`).join('') || '<tr><td colspan="2" class="text-muted">未登録</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'milestones') {
      bodyHtml = `
        <div class="card">
          <div class="card-header"><span>マイルストーン / バージョン</span></div>
          <div class="card-body">
            <form id="add-ms-form" class="flex gap-2 mb-3" style="flex-wrap:wrap;">
              <input class="form-control" name="name" required placeholder="マイルストーン名（例: v1.2）" style="max-width:200px;" />
              <input class="form-control" type="date" name="start_date" style="width:150px;" />
              <input class="form-control" type="date" name="release_due_date" style="width:150px;" />
              <button type="submit" class="btn btn-primary btn-sm">追加</button>
            </form>
            <table class="data-table">
              <thead><tr><th>名前</th><th>開始日</th><th>リリース予定日</th><th style="width:80px;">操作</th></tr></thead>
              <tbody>
                ${meta.milestones.map((m) => `<tr><td><strong>${esc(m.name)}</strong></td><td>${esc(m.start_date || '-')}</td><td>${esc(m.release_due_date || '-')}</td><td><button class="btn btn-xs" data-del-ms="${m.id}">削除</button></td></tr>`).join('') || '<tr><td colspan="4" class="text-muted">未登録</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'migration') {
      bodyHtml = `
        <div class="flex" style="flex-direction:column;gap:16px;">
          <div class="card">
            <div class="card-header"><span>1. Backlog API v2 から直接インポート</span></div>
            <div class="card-body">
              <p class="text-sm text-muted">BacklogのスペースURLとAPIキーを入力するだけで、プロジェクト設定・種別・状態・カテゴリー・マイルストーン・課題（キー番号維持）・Wikiを一括移行します。</p>
              <form id="mig-api-form">
                <div class="flex gap-2 mb-2" style="flex-wrap:wrap;">
                  <input class="form-control" name="domain" placeholder="example.backlog.jp" style="max-width:240px;" required />
                  <input class="form-control" name="apiKey" type="password" placeholder="Backlog APIキー" style="max-width:260px;" required />
                  <input class="form-control" name="projectKey" placeholder="移行元プロジェクトキー (例: PROJ)" style="max-width:200px;" required />
                </div>
                <button type="submit" class="btn btn-primary btn-sm">Backlog APIから新プロジェクトとして移行開始</button>
              </form>
            </div>
          </div>

          <div class="card">
            <div class="card-header"><span>2. JSONファイルからのインポート＆エクスポート</span></div>
            <div class="card-body">
              <p class="text-sm text-muted">同梱の <code>scripts/export-backlog.mjs</code> でBacklogから出力したJSONファイル、または他TasklogからのエクスポートJSONを取り込めます。</p>
              <div class="flex gap-3 items-center" style="flex-wrap:wrap;">
                <label class="btn btn-primary btn-sm" style="cursor:pointer;">
                  📥 JSONファイルをインポート
                  <input type="file" id="mig-json-file" accept=".json" style="display:none;" />
                </label>
                <a class="btn btn-sm" href="/api/projects/${encodeURIComponent(projectKey)}/export/json">📤 このプロジェクトをJSONエクスポート</a>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header"><span>3. Backlog CSVインポート（このプロジェクトに追加）</span></div>
            <div class="card-body">
              <p class="text-sm text-muted">Backlogの課題一覧から出力したCSV（件名・詳細・種別・状態・優先度・開始日・期限日）をこのプロジェクトに取り込みます。</p>
              <label class="btn btn-sm" style="cursor:pointer;">
                📄 CSVファイルを選択して取り込む
                <input type="file" id="mig-csv-file" accept=".csv" style="display:none;" />
              </label>
            </div>
          </div>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="tabs-bar">
        <button class="tab-btn ${tab === 'general' ? 'active' : ''}" data-stab="general">一般</button>
        <button class="tab-btn ${tab === 'members' ? 'active' : ''}" data-stab="members">メンバー</button>
        <button class="tab-btn ${tab === 'types' ? 'active' : ''}" data-stab="types">種別</button>
        <button class="tab-btn ${tab === 'statuses' ? 'active' : ''}" data-stab="statuses">状態</button>
        <button class="tab-btn ${tab === 'categories' ? 'active' : ''}" data-stab="categories">カテゴリー</button>
        <button class="tab-btn ${tab === 'milestones' ? 'active' : ''}" data-stab="milestones">マイルストーン</button>
        <button class="tab-btn ${tab === 'migration' ? 'active' : ''}" data-stab="migration">Backlog移行・出力</button>
      </div>
      ${bodyHtml}
    `;

    container.querySelectorAll('[data-stab]').forEach((b) => {
      b.onclick = () => { tab = b.dataset.stab; load(); };
    });

    // Bind handlers per tab
    const genForm = container.querySelector('#proj-general-form');
    if (genForm) {
      genForm.onsubmit = async (e) => {
        e.preventDefault();
        await api(`/api/projects/${encodeURIComponent(projectKey)}`, {
          method: 'PATCH',
          body: Object.fromEntries(new FormData(genForm).entries()),
        });
        toast('プロジェクト設定を保存しました');
        if (reloadMeta) await reloadMeta();
        load();
      };
      container.querySelector('#del-project-btn').onclick = async () => {
        if (!confirm(`プロジェクト ${projectKey} と全データを完全に削除しますか？`)) return;
        await api(`/api/projects/${encodeURIComponent(projectKey)}`, { method: 'DELETE' });
        toast('プロジェクトを削除しました');
        navigate('/');
      };
    }

    const bindPost = (sel, path) => {
      const f = container.querySelector(sel);
      if (!f) return;
      f.onsubmit = async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(f).entries());
        if (f.is_closed) body.is_closed = f.is_closed.checked;
        await api(`/api/projects/${encodeURIComponent(projectKey)}/${path}`, { method: 'POST', body });
        toast('追加しました');
        load();
      };
    };
    const bindDel = (attr, path) => {
      container.querySelectorAll(`[${attr}]`).forEach((b) => {
        b.onclick = async () => {
          await api(`/api/projects/${encodeURIComponent(projectKey)}/${path}/${b.getAttribute(attr)}`, { method: 'DELETE' });
          toast('削除しました');
          load();
        };
      });
    };

    bindPost('#add-member-form', 'members');
    bindDel('data-rm-mem', 'members');
    bindPost('#add-type-form', 'issue-types');
    bindDel('data-del-type', 'issue-types');
    bindPost('#add-status-form', 'statuses');
    bindDel('data-del-status', 'statuses');
    bindPost('#add-cat-form', 'categories');
    bindDel('data-del-cat', 'categories');
    bindPost('#add-ms-form', 'milestones');
    bindDel('data-del-ms', 'milestones');

    // Migration handlers
    const migApiForm = container.querySelector('#mig-api-form');
    if (migApiForm) {
      migApiForm.onsubmit = async (e) => {
        e.preventDefault();
        toast('Backlog APIからデータを移行中...');
        try {
          const res = await api('/api/migration/backlog-api/import', {
            method: 'POST',
            body: Object.fromEntries(new FormData(migApiForm).entries()),
          });
          toast(`移行完了: 課題 ${res.counts.issues}件 / Wiki ${res.counts.wikis}件`);
          navigate(`/projects/${res.project.project_key}`);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    const jsonInput = container.querySelector('#mig-json-file');
    if (jsonInput) {
      jsonInput.onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          const res = await api('/api/migration/json/import', { method: 'POST', body: parsed });
          toast(`インポート完了: ${res.project.project_key}（課題 ${res.counts.issues}件 / Wiki ${res.counts.wikis}件）`);
          navigate(`/projects/${res.project.project_key}`);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    const csvInput = container.querySelector('#mig-csv-file');
    if (csvInput) {
      csvInput.onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const res = await api(`/api/projects/${encodeURIComponent(projectKey)}/import/csv`, {
            method: 'POST',
            body: { csv: await file.text() },
          });
          toast(`CSVから ${res.imported} 件の課題を取り込みました`);
          navigate(`/projects/${projectKey}/issues`);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
  }

  await load();
}

export async function renderSpaceSettings(container) {
  const [spaceRes, usersRes] = await Promise.all([api('/api/space'), api('/api/users')]);
  const space = spaceRes.space;
  const users = usersRes.users || [];

  container.innerHTML = `
    <div style="max-width:920px;margin:0 auto;display:flex;flex-direction:column;gap:18px;">
      <h2 style="margin:0;">スペース設定・個人設定</h2>

      <div class="card">
        <div class="card-header"><span>個人プロフィール & Tasklog APIキー</span></div>
        <div class="card-body">
          <form id="me-form" class="flex gap-3 items-center" style="flex-wrap:wrap;">
            <input class="form-control" name="name" value="${esc(state.user.name)}" style="max-width:220px;" required />
            <input type="color" name="avatar_color" value="${esc(state.user.avatar_color || '#4CAF93')}" />
            <button type="submit" class="btn btn-primary btn-sm">プロフィール更新</button>
          </form>
          <div class="mt-3">
            <label class="form-label">あなたのAPIキー（Chrome拡張・CLI連携用）</label>
            <div class="flex gap-2">
              <input class="form-control" readonly value="${esc(state.user.api_key || '')}" onclick="this.select()" style="max-width:360px;font-family:monospace;" />
              <button class="btn btn-sm" id="regen-apikey-btn">再発行</button>
            </div>
          </div>
        </div>
      </div>

      ${
        state.user.role === 'admin'
          ? `
        <form id="space-form" class="card">
          <div class="card-header"><span>スペース設定（テーマ・GitHub共通トークン）</span></div>
          <div class="card-body">
            <div class="form-group">
              <label class="form-label">スペース名</label>
              <input class="form-control" name="space_name" value="${esc(space.space_name)}" required />
            </div>
            <div class="form-group">
              <label class="form-label">テーマカラー</label>
              <select class="form-control" name="theme" style="max-width:260px;">
                <option value="fresh-green" ${space.theme === 'fresh-green' ? 'selected' : ''}>フレッシュグリーン（デフォルト）</option>
                <option value="classic" ${space.theme === 'classic' ? 'selected' : ''}>クラシックグリーン</option>
                <option value="navy" ${space.theme === 'navy' ? 'selected' : ''}>ネイビー</option>
                <option value="charcoal" ${space.theme === 'charcoal' ? 'selected' : ''}>チャコール</option>
                <option value="sakura" ${space.theme === 'sakura' ? 'selected' : ''}>サクラ</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">デフォルト GitHub PAT（任意）</label>
              <input class="form-control" type="password" name="github_default_token" placeholder="${space.has_github_token ? '設定済み（変更する場合のみ入力）' : 'ghp_... / github_pat_...'}" />
            </div>
            <button type="submit" class="btn btn-primary btn-sm">スペース設定を保存</button>
          </div>
        </form>

        <div class="card">
          <div class="card-header"><span>ユーザー管理 (${users.length}名)</span></div>
          <div class="card-body">
            <form id="invite-user-form" class="flex gap-2 mb-3" style="flex-wrap:wrap;">
              <input class="form-control" name="name" placeholder="氏名" required style="max-width:160px;" />
              <input class="form-control" name="email" type="email" placeholder="メールアドレス" required style="max-width:200px;" />
              <input class="form-control" name="password" type="password" placeholder="初期パスワード" required style="max-width:150px;" />
              <select class="form-control" name="role" style="width:120px;">
                <option value="member">メンバー</option>
                <option value="admin">管理者</option>
                <option value="guest">ゲスト</option>
              </select>
              <button type="submit" class="btn btn-primary btn-sm">ユーザー追加</button>
            </form>
            <table class="data-table">
              <thead><tr><th>氏名</th><th>ユーザーID</th><th>メール</th><th>権限</th></tr></thead>
              <tbody>
                ${users.map((u) => `<tr><td><strong>${esc(u.name)}</strong></td><td>@${esc(u.user_id)}</td><td>${esc(u.email)}</td><td>${esc(u.role)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `
          : ''
      }
    </div>
  `;

  container.querySelector('#me-form').onsubmit = async (e) => {
    e.preventDefault();
    const res = await api('/api/users/me', { method: 'PATCH', body: Object.fromEntries(new FormData(e.target).entries()) });
    state.user = res.user;
    toast('プロフィールを更新しました');
  };

  container.querySelector('#regen-apikey-btn').onclick = async () => {
    const res = await api('/api/users/me', { method: 'PATCH', body: { regenerateApiKey: true } });
    state.user = res.user;
    toast('APIキーを再発行しました');
    renderSpaceSettings(container);
  };

  const spaceForm = container.querySelector('#space-form');
  if (spaceForm) {
    spaceForm.onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(spaceForm).entries());
      if (!body.github_default_token) delete body.github_default_token;
      const res = await api('/api/space', { method: 'PATCH', body });
      state.space = res.space;
      document.body.dataset.theme = res.space.theme || 'fresh-green';
      toast('スペース設定を保存しました');
    };
  }

  const invForm = container.querySelector('#invite-user-form');
  if (invForm) {
    invForm.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/users', { method: 'POST', body: Object.fromEntries(new FormData(invForm).entries()) });
        toast('ユーザーを追加しました');
        renderSpaceSettings(container);
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }
}
