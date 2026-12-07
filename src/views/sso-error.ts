/** Login screen messages for the `sso_error` code the SSO callback redirects back with. */
const SSO_ERROR_MESSAGES: Record<string, string> = {
  state: 'SSO ログインの有効期限が切れたか、別のタブで始めたログインです。もう一度「SSO でログイン」からやり直してください。',
  denied: 'IdP でログインが取り消されたか、拒否されました。',
  config: 'SSO が無効になっているか、設定が足りません。スペース管理者に連絡してください。',
  token: 'IdP からトークンを受け取れませんでした。しばらくしてからやり直すか、スペース管理者に連絡してください。',
  id_token:
    'IdP から受け取った ID トークンを検証できませんでした。スペース管理者に SSO 設定（Issuer・Client ID）の確認を依頼してください。',
  email: 'IdP が確認済みのメールアドレスを返しませんでした。',
  account: 'このメールアドレスの有効な Tasklog アカウントがありません。スペース管理者にアカウントの追加を依頼してください。',
};

export function ssoErrorNotice(search: string): string {
  const code = new URLSearchParams(search).get('sso_error');
  return code ? (SSO_ERROR_MESSAGES[code] ?? SSO_ERROR_MESSAGES.token) : '';
}
