# Tasklog

**Cloudflare にセルフホストする、オープンソースのプロジェクト管理ツール。Backlog の代わりに使えます**

Cloudflare Workers + D1 + R2 のみで完結するゼロ依存アーキテクチャを採用し、**月額 $5（Workers Paid プラン / 小規模チームなら Free プラン）** で無制限ユーザー・無制限プロジェクトを高速運用できます。

---

## 主な機能

- **デザイン**: サイドバー、グローバルバー、ステータス／種別ピル、5種類のテーマカラー切替（Fresh Green / Classic / Navy / Charcoal / Sakura）
- **複数プロジェクト対応**: プロジェクトピン留め、プロジェクト横断検索、プロジェクト別権限・種別・状態・カテゴリー・マイルストーン・カスタム属性
- **ダッシュボード & プロジェクトホーム**: 自分の課題（担当／登録／ウォッチ、今日期限／期限切れフィルタ）、日付別「最近の更新」フィード、スター (`★`)、進捗スタックバー
- **課題管理**: 親子課題（サブタスク）、Markdown記法 + `@メンション` + `PROJ-123` 自動リンク、右スライド詳細パネル、一括編集（ステータス／担当者／マイルストーン／一括削除）、保存済みフィルタ、ウォッチ、CSV出力
- **ボード（カンバン）**: ステータス列ごとのドラッグ＆ドロップ状態更新、担当者／種別／マイルストーン絞り込み
- **ガントチャート（単体 & プロジェクト横断）**: バーの水平ドラッグで開始日・期限日を変更、日／週スケール切替、担当者／マイルストーン／カテゴリー／プロジェクト別グルーピング、サイドパネル詳細表示
- **Wiki**: タグ・全文検索・Markdownライブプレビュー・バージョン履歴・添付ファイル
- **ファイル共有**: Cloudflare R2 バックエンドのフォルダ階層管理・アップロード／ダウンロード
- **GitHub 連携（Gitタブ）**: 自分のGitHubリポジトリを接続し、ファイルブラウザ・コミット履歴・ブランチ・タグ・プルリクエストを閲覧。Webhook連携により `PROJ-123` の自動コメントリンクおよび `fixes PROJ-123` での課題自動完了に対応
- **Backlog からの3通りのデータ移行**:
  1. **Backlog API v2 直接移行**（管理画面からドメイン＋APIキー入力で一括移行）
  2. **同梱 CLI エクスポーター (`scripts/export-backlog.mjs`) + JSONインポート**（大規模プロジェクトの全課題・全コメント・全WikiをローカルJSON出力して取り込み）
  3. **CSV インポート**（Backlog の課題一覧 CSV の取り込み）

---

## ローカル起動（今すぐ試す・外部パッケージ不要）

Node.js v22.5+（組み込み `node:sqlite` 対応）があれば、`npm install` すら不要ですぐに起動できます。

```bash
npm run dev
```

`http://localhost:8787` を開くと、デモデータ付きのワークスペースが起動します。
- デモアカウント: `admin@tasklog.example` / `tasklog123`

テスト実行:
```bash
npm test
```

---

## Cloudflare Workers へのデプロイ（月額 $5 / Freeプラン対応）

1. **D1データベースとR2バケットを作成**
   ```bash
   npx wrangler d1 create tasklog-db
   npx wrangler r2 bucket create tasklog-storage
   ```
2. **`wrangler.toml` の `database_id` を出力されたIDに書き換え**
3. **スキーママイグレーションを適用**
   ```bash
   npm run db:migrate:remote
   ```
4. **シークレットを設定（任意）**
   ```bash
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put GITHUB_TOKEN
   npx wrangler secret put GITHUB_WEBHOOK_SECRET
   ```
5. **デプロイ**
   ```bash
   npm run deploy
   ```

### 運用コスト目安（Cloudflare）
| サービス | Freeプラン | Workers Paid ($5/月) |
|---|---|---|
| Workers | 10万リクエスト/日 | 1,000万リクエスト/月 |
| D1 (SQLite) | 500万行読取/日・5GB | 250億行読取/月・5,000万行書込/月 |
| R2 (添付ファイル) | 10GB・転送料$0 | 10GB無料・以降 $0.015/GB・転送料$0 |

---

## GitHub 連携セットアップ

1. Tasklogのプロジェクト画面から **Git → + GitHubリポジトリを連携** をクリックし、`owner/repo` と（プライベートリポジトリの場合）GitHub Personal Access Token を登録
2. GitHubリポジトリの **Settings → Webhooks → Add webhook** を設定:
   - **Payload URL**: `https://<your-tasklog-domain>/api/webhooks/github`
   - **Content type**: `application/json`
   - **Secret**: Tasklog側で設定した Webhook Secret
   - **Events**: `Pushes`, `Pull requests`
3. コミットメッセージやPRタイトルに `TASK-12` と書くと自動リンク、`fixes TASK-12` / `closes TASK-12` と書くと自動で「完了」へ更新されます。

---

## Backlog データエクスポート CLI の使い方

```bash
BACKLOG_DOMAIN=example.backlog.jp \
BACKLOG_API_KEY=your_backlog_api_key \
BACKLOG_PROJECT_KEY=PROJ \
node scripts/export-backlog.mjs proj-export.json
```

出力された `proj-export.json` を Tasklog の **プロジェクト設定 → Backlog移行・出力 → JSONファイルをインポート** から読み込むだけで、課題番号・コメント・種別・状態・マイルストーン・Wikiを丸ごと移行できます。

---

## ライセンス

MIT License
