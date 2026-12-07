# Tasklog

**Cloudflare にセルフホストする、オープンソースのプロジェクト管理ツール。Backlog の代わりに使えます**

Cloudflare Workers + D1 + R2 のみで完結する軽量構成を採用し、**月額 $5（Workers Paid プラン / 小規模チームなら Free プラン）** で無制限ユーザー・無制限プロジェクトを高速運用できます。アプリ全体を TypeScript で記述し、[Void](https://void.cloud)（Vite プラグイン）でビルド・ローカル実行・デプロイします。フロントエンドは `vite` + `lucide`（アイコン）+ `marked` + `dompurify` + `dayjs` で最小バンドル化しています。

Backlog のような使い勝手で、**自分の GitHub リポジトリ連携** と **Backlog データ移行 Chrome 拡張機能（Manifest V3）** を同梱しています。

[![Tasklog デモ動画（36秒）](docs/media/tasklog-demo-poster.jpg)](docs/media/tasklog-demo.mp4)

---

## 主な機能

- **画面と操作**:
  - 50px ペールミントのグローバルバー (`#edf4f0`)、プロジェクト別テーマ切替対応の 200px サイドバー（9色: フレッシュグリーン / クラシック / チャコール / ローズ / ネイビー / スカイ / フォレスト / ラベンダー / ウォームオレンジ）
  - 課題詳細の**画面下部固定コメントドック**＆スクロール連動スティッキーヘッダー
  - 期限切れ赤い炎アイコン、種別／状態ピル、キーボードショートカット (`/`, `p`, `c`, `?`)
- **複数プロジェクト＆横断ビュー**:
  - プロジェクトピン留め、プロジェクト横断検索、**プロジェクト横断ガントチャート (`/gantt`)**
  - プロジェクト別権限・種別・状態（ICEBOX 等カスタム追加可）・カテゴリー・マイルストーン・カスタム属性
- **ダッシュボード & プロジェクトホーム**:
  - 自分の課題（担当／登録／ウォッチ＋件数、4日以内／今日まで／期限切れフィルタ、`.ics` カレンダー取込）
  - 日付グループ別「最近の更新」（新着クリームハイライト、フィルタ、スター `★`）
  - プロジェクトホームの状態進捗バー＆ピルグリッド、**バーンダウンチャート**、マイルストーン進捗
- **課題管理**:
  - 親子課題（サブタスク展開・進捗バッジ `X/Y`）、関連課題、Markdown ツールバー＋ライブプレビュー＋`@メンション`＋`TASK-123` 自動リンク
  - 課題一覧の右スライド詳細パネル、一括編集（まとめて操作）、**一括登録**、列表示設定、保存済みフィルタ、CSV 出力
- **ボード（カンバン）**:
  - ステータス列ごとのドラッグ＆ドロップ状態更新、列内クイック課題追加、担当者／種別／カテゴリー／マイルストーン絞り込み
- **ガントチャート（単体 & プロジェクト横断）**:
  - バーの水平ドラッグ移動＆左右端リサイズによる開始日・期限日更新、日／週／月スケール切替、マイルストーン旗表示、親課題ブラケットバー、未設定課題一覧モーダル
- **ドキュメント & Wiki**:
  - 階層ツリー型 **ドキュメント**、タグ・全文検索・バージョン履歴・添付ファイル対応の **Wiki**
- **ファイル共有**:
  - Cloudflare R2 バックエンドのフォルダ階層管理、一括操作（名前変更／削除／ダウンロード）、最近更新されたファイル＆検索サイドバー
- **GitHub 連携（Git タブ）**:
  - プロジェクトごとに自分の GitHub リポジトリを接続し（複数可）、ファイルブラウザ・コミット履歴・ブランチ・タグ・プルリクエストを閲覧
  - GitHub Webhook（HMAC-SHA256 署名検証）により、`TASK-12` の自動コメントリンクおよび `fixes TASK-12` での課題自動完了に対応
- **公開 API・CLI・AI エージェント連携**:
  - API キーで呼び出せる REST API（OpenAPI 3.1 の定義と API リファレンスをサーバーが配信）
  - コマンドラインから操作する `tasklog` CLI、AI エージェント向けの MCP サーバー（リモート / 標準入出力）と Agent Skill
- **AI アシスタント & 組織管理**:
  - Cloudflare Workers AI 対応チャット／課題要約／文章レビュー、組織設定（SSO / SCIM / IP 制限 / 監査ログ / 容量使用状況）

---

## Backlog からのデータ移行（4通りの方法）

全プロジェクト・全課題・全コメント・全 Wiki をまとめて移せるように、Tasklog では **公式 Chrome 拡張機能** を含む 4 通りの移行手段を提供しています。

### 1. 同梱 Chrome 拡張機能（おすすめ・1クリック移行）

`bun run build:extension` でビルドした [`chrome-extension/`](chrome-extension/README.md) を Chrome / Edge / Brave に「パッケージ化されていない拡張機能を読み込む」で追加します。

- ログイン中の Backlog タブからドメイン・プロジェクトを自動検出（**完全読取専用**）
- 複数プロジェクト一括エクスポート（課題・親子関係・コメント・状態・種別・カテゴリー・マイルストーン・Wiki）
- ローカル JSON 保存、または Tasklog API キー (`pk_...`) による **1クリック直接移行** に対応

### 2. Backlog API v2 直接インポート（Web UI から）

Tasklog の **プロジェクト設定 → Backlog移行・出力** からドメイン＋Backlog API キーを入力して直接移行。

### 3. CLI エクスポーター (`scripts/export-backlog.ts`)

```bash
BACKLOG_DOMAIN=example.backlog.com \
BACKLOG_API_KEY=your_backlog_api_key \
BACKLOG_PROJECT_KEY=PROJ \
node scripts/export-backlog.ts proj-export.json
```

出力された JSON を **プロジェクト設定 → Backlog移行・出力** からインポート。

### 4. Backlog CSV インポート

Backlog 課題一覧から出力した CSV をプロジェクトに追加取り込み可能。

---

## API・CLI・AI エージェント連携

REST API、`tasklog` CLI、MCP サーバーは、すべて同じ API 定義（`spec/operations.ts`）から作られています。認証にはユーザーごとの API キー（`pk_...`）を使います。API キーは画面右上のメニュー **個人設定・APIキー** で確認できます。

### REST API

画面が使っている API を、そのまま外部のプログラムから呼び出せます。

| URL                 | 内容                                          |
| ------------------- | --------------------------------------------- |
| `/api/docs`         | API リファレンス（認証不要）                  |
| `/api/openapi.json` | OpenAPI 3.1 の定義（認証不要）                |
| `/api/mcp`          | MCP サーバー（Streamable HTTP、API キー必須） |

API キーは `X-API-Key: pk_...` ヘッダー、`Authorization: Bearer pk_...` ヘッダー、または `?apiKey=pk_...`で送ります。

```bash
curl -H "X-API-Key: $TASKLOG_API_KEY" "https://<your-tasklog-domain>/api/projects/TASK/issues?statusId=not_closed"

curl -X POST -H "X-API-Key: $TASKLOG_API_KEY" -H "Content-Type: application/json" \
  -d '{"summary": "API から登録した課題"}' "https://<your-tasklog-domain>/api/projects/TASK/issues"
```

### tasklog CLI

依存パッケージのない Node.js（20 以降）製のコマンドです。リポジトリから 1 ファイルにビルドして使います。

```bash
bun run build:cli            # cli/dist/tasklog.mjs を生成
npm install -g ./cli         # tasklog コマンドとして登録（cli/dist/tasklog.mjs を直接実行しても動きます）

tasklog auth login --url https://<your-tasklog-domain>   # API キーを入力して保存（~/.config/tasklog/config.json）
```

`tasklog auth login` の代わりに、環境変数 `TASKLOG_URL` / `TASKLOG_API_KEY` / `TASKLOG_PROJECT` でも設定できます（CI や AI エージェント向け。環境変数が優先されます）。

```bash
tasklog issue list -p TASK --status 未対応,処理中 --assignee me
tasklog issue create -p TASK --summary "ログインできない" --issue-type バグ --priority 高 --assignee me
tasklog issue comment TASK-12 --body "対応しました" --status 完了 --resolution 対応済み
tasklog issue view TASK-12 --json
tasklog wiki edit -p TASK "設計/認証" --content - < auth.md
tasklog repo list -p TASK
tasklog api /api/projects/TASK/templates                   # 専用コマンドのない API も呼び出せる
```

- 状態・種別・カテゴリー・マイルストーン・優先度・担当者は、ID のほか名前で指定できます。
- `--json` で JSON、`--fields a,b` で必要な項目だけを出力します。削除など元に戻せない操作には `--yes` が必要です。
- コマンドの一覧は `tasklog --help`、引数とオプションは `tasklog <コマンド> --help` で確認できます。

### MCP サーバー

AI エージェントから Tasklog を操作するための [Model Context Protocol](https://modelcontextprotocol.io/) サーバーです。課題・Wiki・ドキュメント・GitHub 連携などのツールを提供し、CLI と同じく名前での指定に対応しています。

Tasklog のサーバー自身が `/api/mcp` で提供しているので、インストールは不要です（Streamable HTTP、API キーを Bearer トークンとして送ります）。

```bash
claude mcp add --transport http tasklog https://<your-tasklog-domain>/api/mcp \
  --header "Authorization: Bearer $TASKLOG_API_KEY"
```

標準入出力で接続するクライアントでは、CLI の `tasklog mcp` を使います。

```json
{
  "mcpServers": {
    "tasklog": {
      "command": "tasklog",
      "args": ["mcp"],
      "env": { "TASKLOG_URL": "https://<your-tasklog-domain>", "TASKLOG_API_KEY": "pk_..." }
    }
  }
}
```

- ツールセット（`issue` / `project` / `wiki` / `document` / `file` / `git` / `space` / `notification` / `auth`）を絞るには、URL に `?toolsets=issue,wiki`、または `tasklog mcp --toolsets issue,wiki` を指定します。
- 読み取り専用にするには、URL に `?readOnly=1`、または `tasklog mcp --read-only` を指定します。
- ツールは API キーの持ち主として実行されます。

### Agent Skill

`skills/using-tasklog/SKILL.md` は、AI エージェントが `tasklog` CLI を使うための手順書（Agent Skill）です。Claude Code では `.claude/skills/using-tasklog/` にコピーすると使えます。

```bash
npx skills add natsumeaurlia/tasklog --skill using-tasklog
```

---

## ローカル起動・開発

[Bun](https://bun.com) 1.4 以降と Node.js `^24.22.0` または `>=26.12.0`（Void の要件）で開発サーバーを起動できます。D1・R2 は Void がローカルに再現し、`db/migrations/` のマイグレーションは起動時に自動適用されます。

```bash
bun install
bun run dev        # http://localhost:8787 でクリーン起動（初回アクセス時に初期管理者を作成）
# サンプルデータ付きで試したい場合（データが空のときだけ投入）:
bun run dev:seed
```

テスト・型チェック・リント・整形・本番ビルド:

```bash
bun test           # API・ビルド成果物・メール・シード・リントルールのテスト（開発サーバーを一時DBで自動起動）
bun check          # サーバー / フロントエンド / Chrome 拡張機能の型チェック
bun lint           # oxlint（型情報を使うルールと lint/ の独自ルール）
bun fmt            # 整形（確認だけなら bun fmt --check）
bun run build      # 本番ビルド（bun run preview でビルド結果を確認）
bun run build:cli  # tasklog CLI を 1 ファイルにビルド（開発中は bun run cli -- issue list のように直接実行できる）
```

### リントの独自ルール

`lint/plugin.ts` が oxlint のプラグインとして次のルールを提供します。各ルールの通る例と通らない例は `lint/cases.ts` にあり、`bun test` が検証します。

| ルール                           | 通さないもの                                                                |
| -------------------------------- | --------------------------------------------------------------------------- |
| `tasklog/no-silent-catch`        | エラーを記録も再送出もせずに握りつぶす `catch`                              |
| `tasklog/require-route-auth`     | 認証ガードを通らない API ハンドラー（公開ルートは `.oxlintrc.json` に列挙） |
| `tasklog/use-route-guard`        | `requireProject` / `requireIssue` を使わずに URL のキーから直接引く処理     |
| `tasklog/no-repeated-statements` | 同じファイル内で繰り返される 5 文以上の並び                                 |
| `tasklog/no-history-comments`    | 過去の実装や移行の経緯を語るコメント                                        |
| `tasklog/no-emoji-or-em-dash`    | 絵文字と全角ダッシュ                                                        |
| `tasklog/no-feature-flag-env`    | 機能の切り替えに使う環境変数                                                |
| `tasklog/no-unused-env`          | 定義されているのにどこからも読まれない環境変数                              |

### CI

`.github/workflows/ci.yml` が、プルリクエストと main への push で `bun lint`・`bun fmt --check`・`bun check`・ビルド・`bun test` を並列に実行します。

- テストは 2 シャードに分かれ、main で記録したファイルごとの実行時間が均等になるように振り分けます。
- プルリクエストでは、変更が import の追跡だけで影響を判定できるファイル（`tests/unit/`、`scripts/`、`chrome-extension/`、ドキュメント、`.oxlintrc.json`）に収まるときに限り、`bun test --changed` で影響するテストだけを実行します。それ以外の変更では全テストを実行します。
- `tests/api` と `tests/build` は、テストプロセスごとに開発サーバーと本番ビルドを 1 回だけ用意して共有します（`tests/helpers/server.ts`）。

### ディレクトリ構成

| パス                           | 役割                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------- |
| `routes/api/**`                | API エンドポイント（ファイルパスが URL に対応する Void のファイルベースルーティング） |
| `middleware/01.api.ts`         | API 共通処理（CORS・IP 制限・認証・エラー整形）                                       |
| `server/`                      | ルートから使う共通ロジックと型                                                        |
| `spec/`                        | API 定義（OpenAPI・API リファレンス・CLI・MCP ツールの元になるカタログ）              |
| `cli/`                         | `tasklog` CLI（標準入出力の MCP サーバーを含む）                                      |
| `skills/`                      | AI エージェント向けの Agent Skill                                                     |
| `email/_default.ts`            | 受信メールからの課題登録・コメント追記                                                |
| `db/migrations/`, `db/seed.ts` | D1 マイグレーションとサンプルデータ                                                   |
| `index.html`, `src/`           | フロントエンド（SPA）                                                                 |
| `env.ts`, `void.config.ts`     | 環境変数の定義、Worker・Cloudflare の設定                                             |

### 環境変数

ローカルの秘密値はプロジェクト直下の `.env` に書きます（キーは `env.ts` に定義、すべて任意）。Void は `.env` 以外の env ファイル（`.env.*`、`.dev.vars`、`.dev.vars.*`）が直下にあると起動しません。

```bash
# .env
GITHUB_TOKEN=...
GITHUB_WEBHOOK_SECRET=...
RESEND_API_KEY=...
```

`APP_URL` や `EMAIL_FROM` などの公開設定値は `void.config.ts` の `worker.vars` で変更します。

---

## Cloudflare Workers へのデプロイ（月額 $5 / Free プラン）

`void deploy` が、ビルド → 利用リソース（D1・R2・Workers AI）の検出とバインディング作成 → マイグレーション適用 → Workers デプロイまでを1コマンドで実行します。

```bash
# 1. 初回のみ Cloudflare にログイン
bunx void cloudflare login

# 2. デプロイ前検証（ビルドのみ・リモート変更なし）
bun run deploy:dry-run

# 3. 本番デプロイ（自分の Cloudflare アカウントへ）
bun run deploy
```

本番のシークレット（任意。GitHub プライベートリポジトリ連携など）:

```bash
bunx void secret put GITHUB_TOKEN
bunx void secret put GITHUB_WEBHOOK_SECRET
bunx void secret put RESEND_API_KEY
```

Void がリソース ID を記録した `void.lock.json` が生成された場合はコミットしてください。

> **既存の Tasklog 環境（`wrangler deploy` で運用中の Worker）へ初めてデプロイする場合**
> 先に `void.config.ts` の `cloudflare.d1_databases` / `r2_buckets` のコメントを外し、運用中の D1 の `database_id`（`migrations_dir: 'db/migrations'` を指定）と R2 バケット名を設定してください。未設定のままデプロイすると、Void が新しい空の D1・R2 を作成してバインドします。マイグレーションのファイル名は従来と同じなので、適用履歴（`d1_migrations`）はそのまま引き継がれます。念のため事前に D1 のバックアップを取得してください。

### Cloudflare 運用コスト目安

| サービス                | Free プラン            | Workers Paid ($5/月)                      |
| ----------------------- | ---------------------- | ----------------------------------------- |
| Workers                 | 10万リクエスト/日      | 1,000万リクエスト/月                      |
| D1 (SQLite)             | 500万行読取/日・5GB    | 250億行読取/月・5,000万行書込/月          |
| R2 (添付・共有ファイル) | 10GB・転送料 $0        | 10GB 無料・以降 $0.015/GB・転送料 $0      |
| Workers AI (`env.AI`)   | 10,000 Neurons/日 無料 | 従量課金（外部 OpenAI 互換 API も利用可） |

---

## GitHub 連携セットアップ

リポジトリはプロジェクトごとに連携します。1 つのプロジェクトに複数のリポジトリを連携できます。

1. Tasklog のプロジェクト画面から **Git → + GitHubリポジトリを連携** をクリックし、`owner/repo` と（プライベートリポジトリの場合）GitHub Personal Access Token を登録
2. GitHub リポジトリの **Settings → Webhooks → Add webhook** を設定:
   - **Payload URL**: `https://<your-tasklog-domain>/api/webhooks/github`
   - **Content type**: `application/json`
   - **Secret**: Tasklog 側で設定した Webhook Secret
   - **Events**: `Pushes`, `Pull requests`
3. コミットメッセージや PR タイトルに `TASK-12` で自動リンク、`fixes TASK-12` / `closes TASK-12` で自動完了。

連携後の設定（表示名、デフォルトブランチ、トークン、Webhook Secret、自動完了の有効・無効）は、Git タブの **連携設定** から変更できます。CLI では `tasklog repo add -p TASK owner/repo` / `tasklog repo edit -p TASK <ID> --default-branch main`、API では `PATCH /api/projects/{project}/git/repos/{repo}` です。トークンと Secret は保存後に画面や API へ返されません。

---

## ライセンス

MIT License
