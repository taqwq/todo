// wrangler.jsonc に書かない値（src/worker/auth.ts）。
// 本番: ACCESS_TEAM_DOMAIN・ACCESS_AUD は secret で入れる。DEV_LOGIN は vite の開発サーバーだけが渡す。
interface Env {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  DEV_LOGIN?: string;
}
