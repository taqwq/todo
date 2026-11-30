// Cloudflare Access が付ける JWT（Cf-Access-Jwt-Assertion）を確かめる。tochikanri の src/worker/access-jwt.ts の写し。
// 変えた所: email の代わりに common_name（Access のサービストークンの Client ID）があるものも、サービストークンとして通す（iPhone のショートカット用）。
//
// Access の手前で守られていても、Worker でも毎回確かめる（Access の設定を誤ったときの二重の備え）。
// 確かめること:
//   - 形: 3つに分かれた base64url。ヘッダーの alg は RS256 だけ（none や HS256 は受け付けない）、kid があること
//   - 署名: チームのドメインの公開鍵（/cdn-cgi/access/certs）で、RSASSA-PKCS1-v1_5 / SHA-256 を確かめる
//   - 中身: iss がチームのドメイン、aud に Access のアプリの AUD タグを含む、期限（exp）が切れていない、nbf・iat が未来でない、email か common_name（サービストークン）がある
// 公開鍵は Worker の中で 10 分だけ覚えておく。知らない kid が来たら1回だけ取り直す（鍵の入れ替えに追いつくため）。

export type AccessConfig = {
  /** 例: https://example.cloudflareaccess.com（末尾の / なし） */
  teamDomain: string;
  /** Access のアプリの AUD タグ */
  aud: string;
};

export type Jwk = { kid: string; kty: string; n: string; e: string; alg?: string };
export type KeyFetcher = (teamDomain: string) => Promise<Jwk[]>;

/** email: ログインした人。serviceToken: サービストークンで通ったときの Client ID（このときは email が null） */
export type VerifyResult = { ok: true; email: string | null; serviceToken: string | null } | { ok: false; reason: string };

/** 時計のずれを許す幅（秒） */
const LEEWAY_SECONDS = 60;

function base64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("base64url ではない");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJson(part: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(base64urlToBytes(part)));
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 既定の公開鍵の取り方（Access のチームのドメインから取る） */
export const fetchAccessKeys: KeyFetcher = async (teamDomain) => {
  const res = await fetch(`${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access の公開鍵を取れない: ${res.status}`);
  const body = (await res.json()) as { keys?: unknown };
  if (!Array.isArray(body.keys)) throw new Error("Access の公開鍵の形が違う");
  return body.keys.filter(
    (k): k is Jwk =>
      typeof k === "object" && k !== null && typeof (k as Jwk).kid === "string" && (k as Jwk).kty === "RSA" && typeof (k as Jwk).n === "string" && typeof (k as Jwk).e === "string",
  );
};

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { keys: Jwk[]; at: number }>();

async function keyFor(teamDomain: string, kid: string, fetcher: KeyFetcher, now: number): Promise<Jwk | null> {
  const cached = cache.get(teamDomain);
  if (cached && now - cached.at < CACHE_MS) {
    const hit = cached.keys.find((k) => k.kid === kid);
    if (hit) return hit;
  }
  const keys = await fetcher(teamDomain);
  cache.set(teamDomain, { keys, at: now });
  return keys.find((k) => k.kid === kid) ?? null;
}

/** テストで、覚えている公開鍵を空にする */
export function clearAccessKeyCache(): void {
  cache.clear();
}

export async function verifyAccessJwt(
  token: string,
  config: AccessConfig,
  options: { fetcher?: KeyFetcher; nowMs?: number } = {},
): Promise<VerifyResult> {
  const nowMs = options.nowMs ?? Date.now();
  const now = Math.floor(nowMs / 1000);
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "形が違う" };
  const [h, p, s] = parts as [string, string, string];
  const header = decodeJson(h);
  const payload = decodeJson(p);
  if (!header || !payload) return { ok: false, reason: "読めない" };
  if (header["alg"] !== "RS256") return { ok: false, reason: "署名の方式が RS256 でない" };
  if (typeof header["kid"] !== "string" || header["kid"] === "") return { ok: false, reason: "kid がない" };

  let jwk: Jwk | null;
  try {
    jwk = await keyFor(config.teamDomain, header["kid"], options.fetcher ?? fetchAccessKeys, nowMs);
  } catch {
    return { ok: false, reason: "公開鍵を取れない" };
  }
  if (!jwk) return { ok: false, reason: "知らない kid" };

  let valid = false;
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
  } catch {
    return { ok: false, reason: "署名を確かめられない" };
  }
  if (!valid) return { ok: false, reason: "署名が合わない" };

  if (payload["iss"] !== config.teamDomain) return { ok: false, reason: "発行元が違う" };
  const aud = payload["aud"];
  const auds = Array.isArray(aud) ? aud : [aud];
  if (!auds.includes(config.aud)) return { ok: false, reason: "宛先（aud）が違う" };
  const exp = payload["exp"];
  if (typeof exp !== "number" || exp + LEEWAY_SECONDS < now) return { ok: false, reason: "期限切れ" };
  for (const claim of ["nbf", "iat"] as const) {
    const v = payload[claim];
    if (v !== undefined && (typeof v !== "number" || v - LEEWAY_SECONDS > now)) return { ok: false, reason: `${claim} が未来` };
  }
  const email = payload["email"];
  if (typeof email === "string" && /^[^\s@]+@[^\s@]+$/.test(email)) return { ok: true, email: email.trim().toLowerCase(), serviceToken: null };
  const cn = payload["common_name"];
  if (typeof cn === "string" && cn !== "") return { ok: true, email: null, serviceToken: cn };
  return { ok: false, reason: "メールアドレスもサービストークンもない" };
}
