// API とのやりとり。
// - 書き込みは1本の列に並べ、順に送る（親を作る前にサブタスクが届く、のような食い違いを起こさない）。
// - 読んだ中身は端末（localStorage）に残し、圏外ではそれを出す（設計.md「圏外のとき」。圏外のあいだは書き込まない）。
// - Access のログインが切れていると、API は Access のログイン画面への転送になる。そのときは画面を開き直してログインに進める。
import type { Data, List, Task } from "../shared/types.ts";

const CACHE_KEY = "todo:data";

export class Offline extends Error {}
export class Failed extends Error {}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      // 書き込みは、送っている途中で画面を閉じても最後まで届ける
      keepalive: init.method !== undefined && init.method !== "GET",
      redirect: "manual",
      headers: init.body ? { "Content-Type": "application/json" } : {},
    });
  } catch {
    throw new Offline();
  }
  if (res.type === "opaqueredirect" || res.status === 401) {
    relogin();
    throw new Failed("login");
  }
  if (!res.ok) throw new Failed(String(res.status));
  return res;
}

/** ログインが切れたら、画面を開き直して Access のログインへ進める（続けて何度も開き直さない） */
function relogin() {
  try {
    const last = Number(sessionStorage.getItem("todo:relogin") ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem("todo:relogin", String(Date.now()));
  } catch {
    /* 保存できなくても開き直す */
  }
  location.reload();
}

export function cached(): Data | null {
  try {
    const s = localStorage.getItem(CACHE_KEY);
    return s ? (JSON.parse(s) as Data) : null;
  } catch {
    return null;
  }
}

export function saveCache(d: Data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(d));
  } catch {
    /* 保存できなくても動く */
  }
}

export async function load(): Promise<Data> {
  const d = (await (await call("/data")).json()) as Data;
  saveCache(d);
  return d;
}

type Job = { f: () => Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const waiting: Job[] = [];
let running = 0;
let pending = 0;
export const writing = () => pending > 0;

function start(j: Job) {
  running++;
  j.f()
    .then(j.resolve, j.reject)
    .finally(() => {
      running--;
      pending--;
      pump();
    });
}
function pump() {
  if (running === 0 && waiting.length) start(waiting.shift()!);
}

function write<T>(f: () => Promise<T>): Promise<T> {
  pending++;
  return new Promise<T>((resolve, reject) => {
    waiting.push({ f, resolve: resolve as (v: unknown) => void, reject });
    pump();
  });
}

/** 画面を閉じる・隠すときに、列で待っている書き込みを今すぐ送り出す（keepalive で最後まで届く） */
export function flushWrites() {
  while (waiting.length) start(waiting.shift()!);
}

const json = (method: string, path: string, body?: unknown) => write(() => call(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then((r) => r.json()));

export const api = {
  addList: (l: Pick<List, "id" | "name">) => json("POST", "/lists", l),
  addTask: (t: Pick<Task, "id" | "title" | "list_id" | "parent_id" | "date" | "sort">) => json("POST", "/tasks", t),
  patch: (id: string, p: Partial<Pick<Task, "title" | "note" | "list_id" | "date" | "repeat" | "done_at">>) => json("PATCH", `/tasks/${id}`, p),
  complete: (id: string, today: string) => json("POST", `/tasks/${id}/complete`, { today }) as Promise<{ date: string | null; done_at: string | null }>,
  remove: (id: string) => write(() => call(`/tasks/${id}`, { method: "DELETE" })),
};
