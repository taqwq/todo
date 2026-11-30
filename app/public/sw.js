// 圏外でも画面を開けるようにする（設計.md「圏外のとき」）。中身（タスク）は画面が端末に残す（src/client/api.ts）。ここでは画面のファイルだけを持つ。
// - 画面の入口（/）: まずネットから取り、取れなければ持っている写しを出す。Access のログインへの転送はそのままブラウザに渡す。
// - /assets/ の下（名前に中身の印が付いたファイル）: 持っていれば写しを出し、なければ取って持つ。
// - /api/ には触らない。
const CACHE = "todo-v1";

async function cacheShell() {
  const c = await caches.open(CACHE);
  const res = await fetch("/", { cache: "no-store" });
  if (!res.ok || res.type !== "basic") return;
  const html = await res.clone().text();
  await c.put("/", res);
  const urls = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  await Promise.all(urls.map((u) => c.add(u).catch(() => {})));
}

self.addEventListener("install", (e) => {
  e.waitUntil(cacheShell().catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put("/", copy));
          }
          return res;
        })
        .catch(() => caches.match("/").then((r) => r || Response.error())),
    );
    return;
  }
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok && res.type === "basic") {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});
