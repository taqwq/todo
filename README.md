# todo

iPhone と PC で使う、自分用の todo アプリです。画面と API を1つの Cloudflare Worker で配り、データは D1 に置きます。ログインは Cloudflare Access に任せています。Claude からは MCP で読み書きできます。

## 何を解決するか

毎朝「今日」の画面を1つ見れば済むように、仕組みを絞った todo です。日付は「この日にやる」の1つだけ、時刻は持たず、繰り返しは完了したときに次の回へ進めます。入れる口は、アプリの入力欄、iPhone のショートカット、Claude（MCP）の3つで、どれも同じ「今日」に出ます。設計の考え方と決めたことは [docs/設計.md](docs/設計.md) にあります。

## 作りの工夫

- **ログインを二重に確かめる**：Access の手前で守られていても、Worker は毎回 Access の JWT を自分で検証します（`app/src/worker/access-jwt.ts`）。アルゴリズムは RS256 だけを受け付け、署名、`iss`、`aud`、期限を確かめます。公開鍵は10分覚えておき、知らない `kid` が来たときだけ取り直します。設定が欠けていたら、すべて拒否します。
- **口ごとに権限を分ける**：iPhone のショートカットと Claude Code が使うサービストークンは、追加（`POST /api/add`）と MCP（`/mcp`）にしか使えません（`app/src/worker/auth.ts`）。別のサイトから起こされた要求は、`Sec-Fetch-Site` と `Origin` で断ります（`app/src/worker/index.ts`）。
- **MCP サーバーを自前で持つ**：状態を持たない Streamable HTTP の MCP サーバーを、Hono と zod で書いています（`app/src/worker/mcp.ts`）。道具は「今日を見る・すべてを見る・検索・追加・完了」の5つで、AI に削除はさせません。
- **画面と API と MCP で同じ決まりを使う**：日付と繰り返しの計算（`app/src/shared/`）を画面と Worker で共有し、「今日」に何が出るかがどの口でも同じになるようにしています。

## 試す

Node.js 24 以上で、Cloudflare のアカウントがなくても手元で動きます。

```
cd app
npm install
npm run db:migrate:local
npm run dev
```

http://localhost:5173 を開きます。手元では Access を通さず、ローカルの D1 を使います。本番に配る手順、Access の設定、MCP とショートカットのつなぎ方は [app/README.md](app/README.md) にあります。

## 構成

```
app/
  src/client/   画面（React + Vite）
  src/worker/   API・ログイン・MCP（Hono + zod、Cloudflare Workers）
  src/shared/   画面と Worker で共有する型、日付、繰り返し
  migrations/   D1 の表
docs/           設計と、見た目を決めるときに作った見本の画面
```
