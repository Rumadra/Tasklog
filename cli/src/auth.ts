import { UsageError, send } from '../../spec/client.ts';
import { flagOn, flagValue, parseArgs } from './args.ts';
import { configPath, loadConfig, removeConfig, resolveSettings, saveConfig } from './config.ts';
import type { Io } from './io.ts';

const HELP = [
  '接続先の Tasklog と API キーを設定します。',
  '',
  '使い方:',
  '  tasklog auth login [--url <URL>] [--with-token] [--project <キー>]',
  '  tasklog auth status',
  '  tasklog auth logout',
  '',
  'login のオプション:',
  '  --url <URL>        Tasklog の URL（例: https://tasklog.example.com）',
  '  --with-token       API キーを標準入力から読み込む（例: tasklog auth login --url <URL> --with-token < key.txt）',
  '  --project <キー>   -p を省略したときに使うプロジェクト',
  '',
  'API キーは画面右上のメニュー「個人設定・APIキー」で確認できます。',
  '環境変数 TASKLOG_URL / TASKLOG_API_KEY / TASKLOG_PROJECT を設定している場合は、そちらが優先されます。',
].join('\n');

interface Me {
  user: { user_id: string; name: string; role: string } | null;
}

const maskKey = (key: string): string => `${key.slice(0, 7)}${'*'.repeat(8)}`;

async function login(argv: readonly string[], io: Io): Promise<number> {
  const parsed = parseArgs(argv, [{ name: 'url' }, { name: 'with-token', boolean: true }, { name: 'project', short: 'p' }]);
  const saved = loadConfig(io.env);

  let url = flagValue(parsed, 'url') ?? io.env.TASKLOG_URL ?? saved.url;
  if (!url && io.interactive) url = (await io.ask('Tasklog の URL: ')).trim();
  if (!url) throw new UsageError('--url で Tasklog の URL を指定してください');
  if (!/^https?:\/\//.test(url)) url = `https://${url}`;
  url = url.replace(/\/+$/, '');

  let apiKey: string;
  if (flagOn(parsed, 'with-token')) apiKey = (await io.readInput()).trim();
  else if (io.interactive) apiKey = (await io.ask('API キー（入力は表示されません）: ', true)).trim();
  else throw new UsageError('端末以外から実行するときは --with-token を付けて、API キーを標準入力から渡してください');
  if (!apiKey) throw new UsageError('API キーが空です');

  const me = (await send(io.connect({ url, apiKey }), { method: 'GET', path: '/api/auth/me', query: {} })) as Me;
  if (!me.user) throw new UsageError('API キーが正しくありません。画面右上のメニュー「個人設定・APIキー」で確認してください');

  saveConfig(io.env, { url, apiKey, project: flagValue(parsed, 'project') ?? saved.project });
  io.out(`${url} に ${me.user.name}（${me.user.user_id}）としてログインしました`);
  io.out(`設定を保存しました: ${configPath(io.env)}`);
  return 0;
}

async function status(io: Io): Promise<number> {
  const { url, apiKey, project } = resolveSettings(io.env);
  if (!url || !apiKey) {
    io.err('ログインしていません。tasklog auth login を実行してください');
    return 1;
  }
  const me = (await send(io.connect({ url, apiKey }), { method: 'GET', path: '/api/auth/me', query: {} })) as Me;
  io.out(`URL: ${url}`);
  io.out(`API キー: ${maskKey(apiKey)}（${io.env.TASKLOG_API_KEY ? '環境変数 TASKLOG_API_KEY' : configPath(io.env)}）`);
  if (project) io.out(`既定のプロジェクト: ${project}`);
  if (!me.user) {
    io.err('この API キーでは認証できません');
    return 1;
  }
  io.out(`ユーザー: ${me.user.name}（${me.user.user_id}、${me.user.role}）`);
  return 0;
}

export async function auth(argv: readonly string[], io: Io): Promise<number> {
  const action = argv.at(0);
  const rest = argv.slice(1);
  if (action === 'login' && !rest.includes('--help') && !rest.includes('-h')) return login(rest, io);
  if (action === 'status') return status(io);
  if (action === 'logout') {
    removeConfig(io.env);
    io.out('保存した接続先と API キーを削除しました');
    return 0;
  }
  if (action !== undefined && action !== 'login' && action !== '--help' && action !== '-h') {
    throw new UsageError(`不明なサブコマンドです: auth ${action}。login / status / logout のいずれかを指定してください`);
  }
  io.out(HELP);
  return 0;
}
