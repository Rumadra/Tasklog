import { api, state, esc, toast, formatDateTime, ICONS } from '../api.ts';
import type { ApiData } from '../api.ts';

function toggleSwitch(name: string, checked: unknown, label: string, hint = '') {
  return `
    <div class="toggle-row">
      <div>
        <div style="font-weight:600;color:#222;">${esc(label)}</div>
        ${hint ? `<div class="text-xs text-muted">${esc(hint)}</div>` : ''}
      </div>
      <label class="toggle-switch">
        <input type="checkbox" name="${esc(name)}" ${checked ? 'checked' : ''} />
        <span class="toggle-slider"></span>
      </label>
    </div>
  `;
}

export async function renderOrgSettings(container: HTMLElement) {
  let section = 'profile'; // profile | access | sso | users | provisioning | audit | email
  let auditCategory = '';
  let auditQ = '';

  const navItems = [
    { id: 'profile', label: 'プロフィール' },
    { id: 'access', label: 'アクセス管理' },
    { id: 'sso', label: 'シングルサインオン' },
    { id: 'users', label: 'ユーザー' },
    { id: 'provisioning', label: 'プロビジョニング' },
    { id: 'audit', label: '監査ログ' },
    { id: 'email', label: 'メールセキュリティ設定' },
  ];

  async function saveOrgPatch(payload: Record<string, unknown>) {
    try {
      const res = await api('/api/org', { method: 'PATCH', body: payload });
      toast('組織設定を保存しました');
      return res.org;
    } catch (err) {
      toast((err as Error).message, 'error');
      return null;
    }
  }

  async function load() {
    const [orgRes, spaceRes, usersRes] = await Promise.all([api('/api/org'), api('/api/space'), api('/api/users')]);
    const org = orgRes.org;
    const space = spaceRes.space;
    const users = usersRes.users || [];

    let contentHtml = '';

    if (section === 'profile') {
      contentHtml = `
        <h2 class="org-section-title">プロフィール</h2>
        <form id="org-profile-form" class="card mb-3">
          <div class="card-header"><span>組織プロフィール・スペーステーマ</span></div>
          <div class="card-body">
            <div class="form-group">
              <label class="form-label">組織名</label>
              <input class="form-control" name="org_name" value="${esc(org.org_name)}" required />
            </div>
            <div class="form-group">
              <label class="form-label">組織ドメイン</label>
              <input class="form-control" name="org_domain" value="${esc(org.org_domain)}" />
            </div>
            <div class="flex gap-3" style="flex-wrap:wrap;">
              <div class="form-group" style="flex:1;min-width:180px;">
                <label class="form-label">業種</label>
                <input class="form-control" name="industry" value="${esc(org.industry || '')}" />
              </div>
              <div class="form-group" style="flex:1;min-width:180px;">
                <label class="form-label">タイムゾーン</label>
                <select class="form-control" name="timezone">
                  <option value="Asia/Tokyo" ${org.timezone === 'Asia/Tokyo' ? 'selected' : ''}>Asia/Tokyo (GMT+09:00)</option>
                  <option value="UTC" ${org.timezone === 'UTC' ? 'selected' : ''}>UTC (GMT+00:00)</option>
                  <option value="America/Los_Angeles" ${org.timezone === 'America/Los_Angeles' ? 'selected' : ''}>America/Los_Angeles</option>
                </select>
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">スペーステーマカラー</label>
              <select class="form-control" name="theme" style="max-width:260px;">
                <option value="fresh-green" ${space.theme === 'fresh-green' ? 'selected' : ''}>フレッシュグリーン</option>
                <option value="classic" ${space.theme === 'classic' ? 'selected' : ''}>クラシックグリーン</option>
                <option value="navy" ${space.theme === 'navy' ? 'selected' : ''}>ネイビー</option>
                <option value="charcoal" ${space.theme === 'charcoal' ? 'selected' : ''}>チャコール</option>
                <option value="sakura" ${space.theme === 'sakura' ? 'selected' : ''}>サクラ</option>
              </select>
            </div>
            <button type="submit" class="btn btn-primary btn-sm">保存する</button>
          </div>
        </form>

        <form id="org-ai-form" class="card">
          <div class="card-header"><span style="display:inline-flex;align-items:center;gap:6px;">${ICONS.sparkle} AIアシスタント設定</span></div>
          <div class="card-body">
            ${toggleSwitch('ai_enabled', org.ai_enabled, 'AIアシスタントを有効にする', '課題のAI要約、AIレビュー、横断AIチャットを有効化します')}
            <div class="flex gap-3 mt-3" style="flex-wrap:wrap;">
              <div class="form-group" style="flex:1;min-width:180px;">
                <label class="form-label">AIプロバイダー</label>
                <select class="form-control" name="ai_provider">
                  <option value="cloudflare" ${!org.ai_provider || org.ai_provider === 'builtin' || org.ai_provider === 'cloudflare' ? 'selected' : ''}>Cloudflare Workers AI（env.AI バインディング）</option>
                  <option value="openai" ${org.ai_provider === 'openai' ? 'selected' : ''}>OpenAI / 互換エンドポイント</option>
                  <option value="custom" ${org.ai_provider === 'custom' ? 'selected' : ''}>カスタム OpenAI互換 (Cloudflare AI Gateway 等)</option>
                </select>
              </div>
              <div class="form-group" style="flex:1;min-width:180px;">
                <label class="form-label">モデル名</label>
                <input class="form-control" name="ai_model" value="${esc(org.ai_model || 'gpt-4o-mini')}" />
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">API エンドポイントURL（カスタム時）</label>
              <input class="form-control" name="ai_api_url" value="${esc(org.ai_api_url || '')}" placeholder="https://api.openai.com/v1/chat/completions" />
            </div>
            <div class="form-group">
              <label class="form-label">API キー（${org.has_ai_api_key ? '設定済み' : '未設定'}）</label>
              <input class="form-control" type="password" name="ai_api_key" placeholder="${org.has_ai_api_key ? '変更する場合のみ入力' : '任意'}" />
            </div>
            <button type="submit" class="btn btn-primary btn-sm">AI設定を保存</button>
          </div>
        </form>
      `;
    } else if (section === 'access') {
      contentHtml = `
        <h2 class="org-section-title">アクセス管理</h2>
        <form id="org-access-form" class="card">
          <div class="card-header"><span>アクセス制御・パスワードポリシー</span></div>
          <div class="card-body">
            ${toggleSwitch('ip_restriction_enabled', org.ip_restriction_enabled, 'IPアドレス制限を有効にする', '指定したIPアドレス/CIDR以外からのアクセスをブロックします')}
            <div class="form-group mt-2">
              <label class="form-label">許可するIPアドレス / CIDR（1行に1つ）</label>
              <textarea class="form-control" name="allowed_ips" style="min-height:80px;font-family:monospace;" placeholder="203.0.113.0/24&#10;198.51.100.42">${esc((org.allowed_ips || []).join('\n'))}</textarea>
            </div>
            ${toggleSwitch('require_mfa', org.require_mfa, '2段階認証（MFA）を全メンバーに強制する', '次回ログイン時にMFA設定を必須にします')}
            ${toggleSwitch('allow_signup', space.allow_signup, '新規アカウントのセルフ登録を許可する', '無効にすると管理者招待またはSCIMプロビジョニングのみ許可されます')}
            <div class="flex gap-3 mt-3" style="flex-wrap:wrap;">
              <div class="form-group" style="width:200px;">
                <label class="form-label">パスワード最小文字数</label>
                <input class="form-control" type="number" min="6" max="32" name="password_min_length" value="${org.password_min_length || 8}" />
              </div>
              <div class="form-group" style="width:200px;">
                <label class="form-label">セッション有効期間（日）</label>
                <input class="form-control" type="number" min="1" max="365" name="session_timeout_days" value="${org.session_timeout_days || 30}" />
              </div>
            </div>
            <button type="submit" class="btn btn-primary btn-sm">アクセス設定を保存</button>
          </div>
        </form>
      `;
    } else if (section === 'sso') {
      const acsUrl = `${location.origin}/api/auth/sso/callback`;
      contentHtml = `
        <h2 class="org-section-title">シングルサインオン</h2>
        <form id="org-sso-form" class="card">
          <div class="card-header"><span>SAML 2.0 / OpenID Connect (SSO)</span></div>
          <div class="card-body">
            ${toggleSwitch('sso_enabled', org.sso_enabled, 'シングルサインオン（SSO）を有効にする', 'Okta / Microsoft Entra ID / Google Workspace / HENNGE One 等と連携します')}
            ${toggleSwitch('sso_enforce', org.sso_enforce, 'SSOログインを強制する（管理者以外）', 'パスワードログインを無効化しIdP経由ログインのみ許可します')}
            <div class="auth-hint mt-3 mb-3">
              <div><strong>SP Entity ID:</strong> <code>${esc(location.origin)}</code></div>
              <div><strong>ACS (Callback) URL:</strong> <code>${esc(acsUrl)}</code></div>
            </div>
            <div class="flex gap-3" style="flex-wrap:wrap;">
              <div class="form-group" style="width:200px;">
                <label class="form-label">認証プロトコル</label>
                <select class="form-control" name="sso_protocol">
                  <option value="saml" ${org.sso_protocol === 'saml' ? 'selected' : ''}>SAML 2.0</option>
                  <option value="oidc" ${org.sso_protocol === 'oidc' ? 'selected' : ''}>OpenID Connect</option>
                </select>
              </div>
              <div class="form-group" style="flex:1;min-width:220px;">
                <label class="form-label">IdP プロバイダー名</label>
                <input class="form-control" name="sso_provider_name" value="${esc(org.sso_provider_name || '')}" placeholder="例: Google Workspace / Okta / Entra ID" />
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">IdP エンティティID / Issuer URL</label>
              <input class="form-control" name="sso_entity_id" value="${esc(org.sso_entity_id || '')}" placeholder="https://accounts.google.com/o/saml2?idpid=..." />
            </div>
            <div class="form-group">
              <label class="form-label">IdP 認可エンドポイント / SSO ログインURL</label>
              <input class="form-control" name="sso_login_url" value="${esc(org.sso_login_url || '')}" placeholder="https://accounts.google.com/o/oauth2/v2/auth" />
            </div>
            <div class="flex gap-3" style="flex-wrap:wrap;">
              <div class="form-group" style="flex:1;min-width:200px;">
                <label class="form-label">OIDC Client ID</label>
                <input class="form-control" name="sso_client_id" value="${esc(org.sso_client_id || '')}" placeholder="client_id..." />
              </div>
              <div class="form-group" style="flex:1;min-width:200px;">
                <label class="form-label">OIDC Client Secret ${org.has_sso_client_secret ? '(設定済み)' : ''}</label>
                <input class="form-control" name="sso_client_secret" type="password" placeholder="${org.has_sso_client_secret ? '変更する場合のみ入力' : 'client_secret...'}" />
              </div>
            </div>
            <div class="flex gap-3" style="flex-wrap:wrap;">
              <div class="form-group" style="flex:1;min-width:220px;">
                <label class="form-label">OIDC Token URL</label>
                <input class="form-control" name="sso_token_url" value="${esc(org.sso_token_url || '')}" placeholder="https://oauth2.googleapis.com/token" />
              </div>
              <div class="form-group" style="flex:1;min-width:220px;">
                <label class="form-label">OIDC UserInfo URL</label>
                <input class="form-control" name="sso_userinfo_url" value="${esc(org.sso_userinfo_url || '')}" placeholder="https://openidconnect.googleapis.com/v1/userinfo" />
              </div>
            </div>
            <div class="auth-hint mb-3">
              <strong>リダイレクト URI (Callback URL):</strong> <code>${esc(location.origin)}/api/auth/sso/callback</code>
            </div>
            <div class="form-group">
              <label class="form-label">X.509 公開鍵証明書（SAML PEM / 任意）</label>
              <textarea class="form-control" name="sso_certificate" style="min-height:80px;font-family:monospace;" placeholder="-----BEGIN CERTIFICATE-----">${esc(org.sso_certificate || '')}</textarea>
            </div>
            <button type="submit" class="btn btn-primary btn-sm">SSO設定を保存</button>
          </div>
        </form>
      `;
    } else if (section === 'users') {
      contentHtml = `
        <h2 class="org-section-title">ユーザー (${users.length}名)</h2>
        <div class="card">
          <div class="card-header"><span>組織メンバー管理</span></div>
          <div class="card-body">
            <form id="org-invite-form" class="flex gap-2 mb-3" style="flex-wrap:wrap;">
              <input class="form-control" name="name" placeholder="氏名" required style="max-width:150px;" />
              <input class="form-control" name="email" type="email" placeholder="メールアドレス" required style="max-width:210px;" />
              <input class="form-control" name="password" type="password" placeholder="初期パスワード" required style="max-width:140px;" />
              <select class="form-control" name="role" style="width:120px;">
                <option value="member">一般</option>
                <option value="admin">管理者</option>
                <option value="guest">ゲスト</option>
              </select>
              <button type="submit" class="btn btn-primary btn-sm">+ ユーザー追加</button>
            </form>
            <table class="data-table">
              <thead><tr><th>氏名</th><th>ユーザーID</th><th>メール</th><th>権限</th><th style="width:80px;">操作</th></tr></thead>
              <tbody>
                ${users
                  .map(
                    (u: ApiData) => `
                  <tr>
                    <td><strong>${esc(u.name)}</strong></td>
                    <td>@${esc(u.user_id)}</td>
                    <td class="text-muted">${esc(u.email)}</td>
                    <td>
                      <select class="form-control" data-user-role="${u.id}" style="width:110px;padding:3px 6px;">
                        <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>管理者</option>
                        <option value="member" ${u.role === 'member' ? 'selected' : ''}>一般</option>
                        <option value="guest" ${u.role === 'guest' ? 'selected' : ''}>ゲスト</option>
                      </select>
                    </td>
                    <td>${u.id !== state.user.id ? `<button class="btn btn-xs" data-del-user="${u.id}" style="color:#D9534F;">削除</button>` : '<span class="text-xs text-muted">自分</span>'}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (section === 'provisioning') {
      const scimUrl = `${location.origin}/api/scim/v2`;
      contentHtml = `
        <h2 class="org-section-title">プロビジョニング (SCIM 2.0)</h2>
        <div class="card">
          <div class="card-header"><span>ユーザープロビジョニング設定</span></div>
          <div class="card-body">
            <form id="org-scim-form">
              ${toggleSwitch('scim_enabled', org.scim_enabled, 'SCIM 2.0 ユーザープロビジョニングを有効にする', 'Okta / Microsoft Entra ID 等からユーザーの追加・更新・退職時の自動無効化を同期します')}
              <div class="form-group mt-3">
                <label class="form-label">SCIM ベースURL</label>
                <input class="form-control" readonly value="${esc(scimUrl)}" onclick="this.select()" style="font-family:monospace;" />
              </div>
              <div class="form-group">
                <label class="form-label">SCIM Bearer トークン</label>
                <div class="flex gap-2 items-center">
                  <input class="form-control" id="scim-token-display" readonly value="${org.has_scim_token ? esc(org.scim_token_prefix) : '未発行'}" style="max-width:320px;font-family:monospace;" />
                  <button type="button" class="btn btn-primary btn-sm" id="gen-scim-token-btn">トークンを発行 / 再発行</button>
                </div>
              </div>
              <button type="submit" class="btn btn-sm">有効化設定を保存</button>
            </form>
          </div>
        </div>
      `;
    } else if (section === 'audit') {
      const q = new URLSearchParams();
      if (auditCategory) q.set('category', auditCategory);
      if (auditQ) q.set('q', auditQ);
      const aRes = await api(`/api/org/audit-logs?${q.toString()}`);
      const logs = aRes.logs || [];
      contentHtml = `
        <h2 class="org-section-title">監査ログ</h2>
        <div class="card">
          <div class="card-header">
            <span>アクティビティ・セキュリティ監査ログ (${logs.length}件)</span>
            <a class="btn btn-primary btn-xs" href="/api/org/audit-logs?${q.toString()}&format=csv">CSVダウンロード</a>
          </div>
          <div class="card-body">
            <div class="flex gap-2 mb-3" style="flex-wrap:wrap;">
              <select class="form-control" id="audit-cat-sel" style="width:160px;">
                <option value="">すべてのカテゴリ</option>
                <option value="auth" ${auditCategory === 'auth' ? 'selected' : ''}>認証 (auth)</option>
                <option value="org" ${auditCategory === 'org' ? 'selected' : ''}>組織設定 (org)</option>
                <option value="security" ${auditCategory === 'security' ? 'selected' : ''}>セキュリティ (security)</option>
                <option value="user" ${auditCategory === 'user' ? 'selected' : ''}>ユーザー (user)</option>
                <option value="ai" ${auditCategory === 'ai' ? 'selected' : ''}>AI利用 (ai)</option>
              </select>
              <input class="form-control" id="audit-q-input" value="${esc(auditQ)}" placeholder="操作ユーザー・アクション・対象を検索" style="max-width:280px;" />
            </div>
            <table class="data-table">
              <thead><tr><th style="width:150px;">日時</th><th style="width:90px;">カテゴリ</th><th>操作ユーザー</th><th>アクション</th><th>対象</th><th style="width:110px;">IPアドレス</th></tr></thead>
              <tbody>
                ${
                  logs.length
                    ? logs
                        .map(
                          (l: ApiData) => `
                      <tr>
                        <td class="text-xs text-muted">${esc(formatDateTime(l.created_at))}</td>
                        <td><span class="pill" style="background:#5E7CB2;">${esc(l.category)}</span></td>
                        <td><strong>${esc(l.actor_name)}</strong></td>
                        <td>${esc(l.action)}</td>
                        <td class="text-xs text-muted">${esc(l.target || '-')}</td>
                        <td class="text-xs text-muted"><code>${esc(l.ip_address)}</code></td>
                      </tr>
                    `
                        )
                        .join('')
                    : '<tr><td colspan="6"><div class="empty-state">監査ログはまだ記録されていません</div></td></tr>'
                }
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (section === 'email') {
      contentHtml = `
        <h2 class="org-section-title">メール通知・セキュリティ設定</h2>
        <form id="org-email-form" class="card">
          <div class="card-header"><span>送信プロバイダー &amp; 情報漏洩防止設定</span></div>
          <div class="card-body">
            <div class="flex gap-3 mb-3" style="flex-wrap:wrap;">
              <div class="form-group" style="flex:1;min-width:200px;">
                <label class="form-label">メール送信プロバイダー</label>
                <select class="form-control" name="email_provider">
                  <option value="cloudflare" ${(org.email_provider || 'cloudflare') === 'cloudflare' ? 'selected' : ''}>Cloudflare Email Service (env.EMAIL バインディング)</option>
                  <option value="resend" ${org.email_provider === 'resend' ? 'selected' : ''}>Resend HTTP API (Cloudflare Freeプラン対応)</option>
                </select>
              </div>
              <div class="form-group" style="flex:1;min-width:220px;">
                <label class="form-label">Resend APIキー ${org.has_resend_api_key ? '(設定済み)' : '(Resend利用時)'}</label>
                <input class="form-control" name="resend_api_key" type="password" placeholder="${org.has_resend_api_key ? '変更する場合のみ入力' : 're_...'}" />
              </div>
            </div>
            ${toggleSwitch('email_restrict_content', org.email_restrict_content, '通知メールの内容を必要最低限に制限する', 'ONにすると、誤招待やメール転送による課題内容・機密情報の流出を防止します')}
            ${toggleSwitch('email_hide_issue_body', org.email_hide_issue_body, '課題の件名・詳細本文をメールから除外する', 'メール内には課題キーとTasklogへのリンクのみ記載します')}
            ${toggleSwitch('email_hide_comment_body', org.email_hide_comment_body, 'コメント本文をメールから除外する')}
            ${toggleSwitch('email_hide_attachments', org.email_hide_attachments, '添付ファイル名をメールから除外する')}
            <div class="form-group mt-3">
              <label class="form-label">招待・通知を許可するメールドメイン（空欄の場合は全ドメイン許可・1行1ドメイン）</label>
              <textarea class="form-control" name="email_allowed_domains" style="min-height:70px;font-family:monospace;" placeholder="example.co.jp&#10;partner.co.jp">${esc((org.email_allowed_domains || []).join('\n'))}</textarea>
            </div>
            <div class="auth-hint mb-3">
              <strong>通知メールプレビュー（${org.email_restrict_content ? '内容制限 ON' : '通常モード'}）:</strong><br/>
              ${
                org.email_restrict_content
                  ? '件名: [Tasklog] TASK-3 が更新されました<br/>本文: 課題の詳細は Tasklog にログインして確認してください。'
                  : '件名: [Tasklog] TASK-3 ガントチャートの実装<br/>本文: 担当者やコメント全文がメール本文に表示されます。'
              }
            </div>
            <div class="flex gap-2 items-center" style="flex-wrap:wrap;">
              <button type="submit" class="btn btn-primary btn-sm">メール設定を保存</button>
              <button type="button" class="btn btn-sm" id="send-test-email-btn">${ICONS.send} 自分 (${esc(state.user?.email || '')}) へテストメール送信</button>
            </div>
          </div>
        </form>
      `;
    }

    container.innerHTML = `
      <div class="org-layout">
        <aside class="org-sidebar card">
          <div class="org-sidebar-title">組織設定</div>
          ${navItems
            .map((n) => `<button class="org-nav-item ${section === n.id ? 'active' : ''}" data-org-nav="${n.id}">${esc(n.label)}</button>`)
            .join('')}
        </aside>
        <div class="org-main">${contentHtml}</div>
      </div>
    `;

    container.querySelectorAll<HTMLElement>('[data-org-nav]').forEach((b) => {
      b.onclick = () => {
        section = b.dataset.orgNav!;
        load();
      };
    });

    // Bind forms per section
    const profForm = container.querySelector<HTMLFormElement>('#org-profile-form');
    if (profForm) {
      profForm.onsubmit = async (e: SubmitEvent) => {
        e.preventDefault();
        const fd: Record<string, unknown> = Object.fromEntries(new FormData(profForm).entries());
        await api('/api/space', { method: 'PATCH', body: { theme: fd.theme, space_name: fd.org_name } });
        document.body.dataset.theme = fd.theme as string;
        delete fd.theme;
        await saveOrgPatch(fd);
        load();
      };
    }

    const aiForm = container.querySelector<HTMLFormElement>('#org-ai-form');
    if (aiForm) {
      aiForm.onsubmit = async (e: SubmitEvent) => {
        e.preventDefault();
        const fd: Record<string, unknown> = Object.fromEntries(new FormData(aiForm).entries());
        fd.ai_enabled = aiForm.ai_enabled.checked;
        await saveOrgPatch(fd);
        load();
      };
    }

    const accessForm = container.querySelector<HTMLFormElement>('#org-access-form');
    if (accessForm) {
      accessForm.onsubmit = async (e: SubmitEvent) => {
        e.preventDefault();
        const fd: Record<string, unknown> = Object.fromEntries(new FormData(accessForm).entries());
        fd.ip_restriction_enabled = accessForm.ip_restriction_enabled.checked;
        fd.require_mfa = accessForm.require_mfa.checked;
        await api('/api/space', { method: 'PATCH', body: { allow_signup: accessForm.allow_signup.checked } });
        delete fd.allow_signup;
        await saveOrgPatch(fd);
        load();
      };
    }

    const ssoForm = container.querySelector<HTMLFormElement>('#org-sso-form');
    if (ssoForm) {
      ssoForm.onsubmit = async (e: SubmitEvent) => {
        e.preventDefault();
        const fd: Record<string, unknown> = Object.fromEntries(new FormData(ssoForm).entries());
        fd.sso_enabled = ssoForm.sso_enabled.checked;
        fd.sso_enforce = ssoForm.sso_enforce.checked;
        await saveOrgPatch(fd);
        load();
      };
    }

    const invForm = container.querySelector<HTMLFormElement>('#org-invite-form');
    if (invForm) {
      invForm.onsubmit = async (e: SubmitEvent) => {
        e.preventDefault();
        try {
          await api('/api/users', { method: 'POST', body: Object.fromEntries(new FormData(invForm).entries()) });
          toast('ユーザーを追加しました');
          load();
        } catch (err) {
          toast((err as Error).message, 'error');
        }
      };
    }
    container.querySelectorAll<HTMLSelectElement>('[data-user-role]').forEach((sel) => {
      sel.onchange = async () => {
        await api(`/api/org/users/${sel.dataset.userRole}`, { method: 'PATCH', body: { role: sel.value } });
        toast('権限を変更しました');
      };
    });
    container.querySelectorAll<HTMLElement>('[data-del-user]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('このユーザーを削除しますか？')) return;
        await api(`/api/org/users/${btn.dataset.delUser}`, { method: 'DELETE' });
        toast('ユーザーを削除しました');
        load();
      };
    });

    const scimForm = container.querySelector<HTMLFormElement>('#org-scim-form');
    if (scimForm) {
      scimForm.onsubmit = async (e: SubmitEvent) => {
        e.preventDefault();
        await saveOrgPatch({ scim_enabled: scimForm.scim_enabled.checked });
        load();
      };
      container.querySelector<HTMLElement>('#gen-scim-token-btn')!.onclick = async () => {
        const res = await api('/api/org/scim-token', { method: 'POST' });
        container.querySelector<HTMLInputElement>('#scim-token-display')!.value = res.token;
        toast('SCIMトークンを発行しました（この画面でコピーしてください）');
      };
    }

    const auditCatSel = container.querySelector<HTMLSelectElement>('#audit-cat-sel');
    if (auditCatSel) {
      auditCatSel.onchange = (e: Event) => {
        auditCategory = (e.target as HTMLSelectElement).value;
        load();
      };
      container.querySelector<HTMLElement>('#audit-q-input')!.onkeydown = (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
          auditQ = (e.target as HTMLInputElement).value.trim();
          load();
        }
      };
    }

    const emailForm = container.querySelector<HTMLFormElement>('#org-email-form');
    if (emailForm) {
      emailForm.onsubmit = async (e: SubmitEvent) => {
        e.preventDefault();
        const fd: Record<string, unknown> = Object.fromEntries(new FormData(emailForm).entries());
        fd.email_restrict_content = emailForm.email_restrict_content.checked;
        fd.email_hide_issue_body = emailForm.email_hide_issue_body.checked;
        fd.email_hide_comment_body = emailForm.email_hide_comment_body.checked;
        fd.email_hide_attachments = emailForm.email_hide_attachments.checked;
        await saveOrgPatch(fd);
        load();
      };
      const testEmailBtn = container.querySelector<HTMLElement>('#send-test-email-btn');
      if (testEmailBtn) {
        testEmailBtn.onclick = async () => {
          toast('テストメールを送信中...');
          try {
            const res = await api('/api/org/email-test', { method: 'POST', body: { to: state.user?.email } });
            toast(`テストメールを送信しました (${res.provider})`);
          } catch (err) {
            toast((err as Error).message, 'error');
          }
        };
      }
    }
  }

  await load();
}
