# todo（アプリ）

設計は [../docs/設計.md](../docs/設計.md)、見た目は見本 [../docs/画面の3案.html](../docs/画面の3案.html) の B。構成は tochikanri と同じ（Cloudflare Workers に画面と API を1つで配る。React＋Vite＋TypeScript、Hono＋zod、D1、Cloudflare Access）。

- 住所: https://todo.<サブドメイン>.workers.dev
- D1: `todo`（database_id は wrangler.jsonc）
- Access: Zero Trust → Access コントロール → アプリケーション →「todo - Cloudflare Workers」。ポリシーは「taq（todo）」（許可、持ち1年）と「todo のショートカット」（サービス認証、どのサービストークンでも可）。アプリの持ちも1年。Cookie の SameSite は Lax。
- Worker の secret: `ACCESS_TEAM_DOMAIN`（`https://<チーム名>.cloudflareaccess.com`）、`ACCESS_AUD`（上のアプリの AUD タグ）。どちらも秘密ではないが、tochikanri に合わせて secret にしてある。

## 手元で動かす

```
npm install
npm run db:migrate:local
npm run dev
```

http://localhost:5173 を開く。手元では Access を通さず、ローカルの D1（`.wrangler/state`）を使う。

## 配る

```
npm run deploy
```

型チェック → ビルド → `wrangler deploy` の順に流れる。表を変えたときは、先に `npm run db:migrate:remote`。

## API

| | |
|---|---|
| GET /api/data | リストとタスクを全部 |
| POST /api/lists | `{id, name}` |
| POST /api/tasks | `{id, title, list_id, parent_id, date, sort}` |
| PATCH /api/tasks/:id | `{title, note, list_id, date, repeat, done_at}` のどれか |
| POST /api/tasks/:id/complete | `{today}`。繰り返しがあれば日付を次の回に進める |
| DELETE /api/tasks/:id | サブタスクも消える |
| POST /api/add | `{title, note?}`。ショートカット用。リストなし・日付なしで入る |

サービストークンで通った要求は POST /api/add と /mcp だけに使える（src/worker/auth.ts）。

## AI から使う口（MCP）

`https://todo.<サブドメイン>.workers.dev/mcp`（src/worker/mcp.ts）。道具は today・all・search・add・complete。
ログインは Access の「マネージド OAuth」（Zero Trust → Access コントロール → アプリケーション → todo → 追加設定 → OAuth）。戻り先として claude.ai と claude.com の `/api/mcp/auth_callback` と localhost を許している。

- claude.ai：設定 → コネクタ →「カスタムコネクタを追加」で、URL に上の住所を入れて追加し、「連携」を押す。Access のログイン（メールのコード）が出るので通す。スマホの Claude アプリにも同じコネクタが出る。
- Claude Code：`claude mcp add --transport http todo https://todo.<サブドメイン>.workers.dev/mcp` のあと、Claude Code の中で `/mcp` → todo → Authenticate。ブラウザで Access のログインが出る。
- サービストークンで通す場合：`claude mcp add --transport http todo https://todo.<サブドメイン>.workers.dev/mcp --header "CF-Access-Client-Id: <ID>" --header "CF-Access-Client-Secret: <Secret>"`。

## iPhone のショートカット「todo に追加」の作り方

先にサービストークンを作る（iPhone の Safari で行うと、値をそのままショートカットに貼れる）。

1. Safari で dash.cloudflare.com を開いてログインし、左のメニューの Zero Trust → Access コントロール → サービス資格情報 → 「サービストークン」のタブ →「サービストークンを作成」。
2. 名前に `todo-shortcut`、期間は「期限なし」（Non-expiring）を選んで「トークンを生成」。
3. 「Client ID」と「Client Secret」が出る。Client Secret はこの画面でしか見られないので、画面を閉じずに次へ進む（閉じてしまったら、そのトークンを消して作り直す）。

ショートカットを作る。

4. ショートカット App →「＋」→ 名前を「todo に追加」にする。
5. 「アクションを追加」→「入力を要求」を足す。種類は「テキスト」、プロンプトは「todo に追加」。
6. 「URL の内容を取得」を足し、URL に `https://todo.<サブドメイン>.workers.dev/api/add` を入れる。「表示を増やす」を押して:
   - 方法: POST
   - ヘッダ: 「新規ヘッダを追加」を2回。キー `CF-Access-Client-Id` に 3 の Client ID、キー `CF-Access-Client-Secret` に 3 の Client Secret を貼る。
   - 本文を要求: JSON。「新規フィールドを追加」→「テキスト」、キーは `title`、値は 5 の「指定された入力」を選ぶ。
7. 右下の「完了」。実行して1行打ち、アプリの「今日」のいちばん上（未分類）に出れば済み。

共有メニュー（Safari で見ているページを送る）からも使うときは、ショートカットの詳細（下の ⓘ）で「共有シートに表示」を入れ、5 の「入力を要求」の前に「もし（ショートカットの入力 に値がある）」で分けて、値があればそれを `title` に入れる。Safari のページを送ったときに題名と URL のどちらが入るかは、まだ確かめていない。
