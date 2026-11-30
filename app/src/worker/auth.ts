// ログイン（設計.md「技術」）。
//
// 本番: Cloudflare Access が、taq のメールアドレスだけを通す。Worker は Access が付ける JWT を毎回確かめる（access-jwt.ts）。
//       JWT がない・確かめられない → 401。誰を通すかは Access のポリシーで決める（使うのは taq 1人なので、Worker ではメールアドレスを見ない）。
//       サービストークンで通った要求は、追加の口（POST /api/add。iPhone のショートカット）と AI の口（/mcp。Claude Code）だけに使える。
//
// 設定（wrangler.jsonc には書かない。secret で入れる）:
//   ACCESS_TEAM_DOMAIN … 例 https://xxxx.cloudflareaccess.com
//   ACCESS_AUD         … Access のアプリの AUD タグ
//   どちらかがなければ、すべて拒否する（設定を忘れても開かない）。
//
// 開発: DEV_LOGIN が設定されていて、要求の宛先が localhost のときだけ、Access なしで通す（vite の開発サーバーだけが渡す）。
import type { MiddlewareHandler } from "hono";
import { verifyAccessJwt } from "./access-jwt.ts";

export type Who = "user" | "shortcut";
export type AppEnv = { Bindings: Env; Variables: { who: Who } };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export async function identify(env: Env, request: Request): Promise<Who | null> {
  if (env.DEV_LOGIN && LOCAL_HOSTS.has(new URL(request.url).hostname)) return "user";
  const teamDomain = env.ACCESS_TEAM_DOMAIN;
  const aud = env.ACCESS_AUD;
  if (typeof teamDomain !== "string" || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain) || typeof aud !== "string" || aud === "") {
    console.error(JSON.stringify({ at: "auth", reason: "config_missing_or_format" }));
    return null;
  }
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) {
    console.error(JSON.stringify({ at: "auth", reason: "no_token" }));
    return null;
  }
  const v = await verifyAccessJwt(token, { teamDomain, aud });
  if (!v.ok) {
    console.error(JSON.stringify({ at: "auth", reason: v.reason }));
    return null;
  }
  return v.email ? "user" : "shortcut";
}

export const requireLogin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const who = await identify(c.env, c.req.raw);
  if (!who) return c.json({ error: "unauthenticated" }, 401);
  c.set("who", who);
  await next();
};

/** 画面からの API。サービストークンでは使えない */
export const userOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.var.who !== "user") return c.json({ error: "forbidden" }, 403);
  await next();
};
