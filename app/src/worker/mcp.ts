// AI から使う口（設計.md「AI から使う」）。リモート MCP サーバー（Streamable HTTP、状態を持たない形）を /mcp に置く。
// 道具は5つ：今日を見る、すべてを見る、検索、追加、完了。削除と、リストの作成・削除は置かない。
// ログインは画面と同じ Access（claude.ai などのコネクタは Access の Managed OAuth、Claude Code はサービストークンでも可）。
import { Hono } from "hono";
import { z } from "zod";
import { diffDays, YMD_RE } from "../shared/dates.ts";
import { parseRep, repText } from "../shared/repeat.ts";
import { BUCKET, type Data, type Task } from "../shared/types.ts";
import { requireLogin, type AppEnv } from "./auth.ts";
import { completeTask, getTask, insertTask, readAll, tokyoToday } from "./tasks.ts";

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const ymd = z.string().regex(YMD_RE);
const tools = {
  today: {
    description: "「今日」の画面と同じものを返す：まだリストに入っていないもの、期限切れ、今日のもの。各行に完了に使う id が付く。",
    input: z.object({ today: ymd.optional().describe("今日の日付（YYYY-MM-DD）。省くと日本の今日") }),
  },
  all: {
    description: "「すべて」の画面と同じものを返す：リストごとの未完了のタスク（サブタスク、日付、繰り返しつき）と、完了済みの件数。バケットリストは最後。",
    input: z.object({}),
  },
  search: {
    description: "題名とメモに語を含むタスクを探す。完了済みも含める。",
    input: z.object({ query: z.string().trim().min(1).describe("探す語") }),
  },
  add: {
    description: "タスクを追加する。リストを指定しなければ、リストなしで「今日」のいちばん上に出る。日付は「この日にやる」の意味（時刻は付けない）。",
    input: z.object({
      title: z.string().trim().min(1).max(500).describe("題名"),
      list: z.string().optional().describe("入れるリストの名前（all で見える名前）。省くとリストなし"),
      date: ymd.optional().describe("やる日（YYYY-MM-DD）"),
      note: z.string().max(20000).optional().describe("メモ（締切やリンクもここに書く）"),
      parent_id: z.string().optional().describe("サブタスクにするときの親タスクの id"),
    }),
  },
  complete: {
    description: "タスクを完了にする。繰り返しがあるものは、完了にせず日付を次の回に進める。",
    input: z.object({ id: z.string().min(1).describe("today・all・search の結果に出る id"), today: ymd.optional().describe("今日の日付。省くと日本の今日") }),
  },
} as const;
type ToolName = keyof typeof tools;

/* ---------- 文にする ---------- */
function line(t: Task, d: Data, today: string, indent = "", where = ""): string {
  const bits: string[] = where ? [where] : [];
  if (t.date) bits.push(!t.done_at && diffDays(t.date, today) < 0 ? `${t.date} 期限切れ` : t.date);
  const r = parseRep(t.repeat);
  if (r) bits.push(repText(r));
  if (t.done_at) bits.push(`完了 ${t.done_at.slice(0, 10)}`);
  const subs = d.tasks.filter((s) => s.parent_id === t.id);
  if (subs.length) bits.push(`サブタスク ${subs.filter((s) => s.done_at).length}/${subs.length}`);
  const note = t.note ? `\n${indent}  メモ: ${t.note.replace(/\n/g, " / ")}` : "";
  return `${indent}- ${t.title}${bits.length ? `（${bits.join("、")}）` : ""} [id: ${t.id}]${note}`;
}
const listName = (d: Data, id: string | null) => d.lists.find((l) => l.id === id)?.name ?? "リストなし";
const byDate = (a: Task, b: Task) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.sort - b.sort;

function todayText(d: Data, today: string): string {
  const op = d.tasks.filter((t) => !t.done_at);
  const filed = (t: Task) => t.list_id !== null || t.parent_id !== null;
  const groups: [string, Task[]][] = [
    ["未分類（リストなし）", op.filter((t) => !filed(t))],
    ["期限切れ", op.filter((t) => filed(t) && t.date && diffDays(t.date, today) < 0).sort(byDate)],
    ["今日", op.filter((t) => filed(t) && t.date === today)],
  ];
  const out = groups.filter((g) => g[1].length).map(([h, ts]) => `## ${h}\n${ts.map((t) => line(t, d, today, "", t.list_id ? listName(d, t.list_id) : "")).join("\n")}`);
  return `今日は ${today}。\n\n${out.length ? out.join("\n\n") : "今日のタスクはありません。"}`;
}

function allText(d: Data, today: string): string {
  const top = d.tasks.filter((t) => t.parent_id === null);
  const lists = [{ id: "", name: "未分類（リストなし）", sort: -1 }, ...d.lists.filter((l) => l.id !== BUCKET).sort((a, b) => a.sort - b.sort), ...d.lists.filter((l) => l.id === BUCKET)];
  return lists
    .map((l) => {
      const ts = top.filter((t) => (t.list_id ?? "") === l.id);
      const op = ts.filter((t) => !t.done_at).sort(byDate);
      const done = ts.length - op.length;
      if (!l.id && !op.length) return "";
      const rows = op.map((t) => [line(t, d, today), ...d.tasks.filter((s) => s.parent_id === t.id).map((s) => line(s, d, today, "  "))].join("\n"));
      return `## ${l.name}\n${rows.join("\n") || "（未完了なし）"}${done ? `\n完了済み ${done}件` : ""}`;
    })
    .filter(Boolean)
    .join("\n\n");
}

/* ---------- 道具 ---------- */
async function call(db: D1Database, name: ToolName, args: unknown): Promise<string> {
  const d = name === "complete" || name === "add" ? null : await readAll(db);
  switch (name) {
    case "today": {
      const a = tools.today.input.parse(args);
      return todayText(d!, a.today ?? tokyoToday());
    }
    case "all":
      return allText(d!, tokyoToday());
    case "search": {
      const a = tools.search.input.parse(args);
      const hits = d!.tasks.filter((t) => t.title.includes(a.query) || t.note.includes(a.query));
      if (!hits.length) return `「${a.query}」に一致するタスクはありません。`;
      return hits.map((t) => line(t, d!, tokyoToday(), "", t.parent_id ? "サブタスク" : listName(d!, t.list_id))).join("\n");
    }
    case "add": {
      const a = tools.add.input.parse(args);
      let list_id: string | null = null;
      if (a.list && !a.parent_id) {
        const all = await readAll(db);
        const l = all.lists.find((x) => x.name === a.list || x.id === a.list);
        if (!l) throw new UserError(`リスト「${a.list}」はありません。あるリスト: ${all.lists.map((x) => x.name).join("、")}`);
        list_id = l.id;
      }
      if (a.parent_id) {
        const p = await getTask(db, a.parent_id);
        if (!p) throw new UserError("親タスクが見つかりません。");
        if (p.parent_id) throw new UserError("サブタスクの下にはサブタスクを付けられません。");
      }
      const id = await insertTask(db, { title: a.title, note: a.note ?? "", list_id, parent_id: a.parent_id ?? null, date: a.date ?? null });
      return `追加しました: ${a.title} [id: ${id}]`;
    }
    case "complete": {
      const a = tools.complete.input.parse(args);
      const t = await getTask(db, a.id);
      if (!t) throw new UserError("その id のタスクはありません。");
      if (t.done_at) return `「${t.title}」はもう完了しています。`;
      const r = await completeTask(db, t, a.today ?? tokyoToday());
      return r.done_at ? `完了にしました: ${t.title}` : `繰り返しのタスクなので、次の回（${r.date}）に進めました: ${t.title}`;
    }
  }
}
class UserError extends Error {}

/* ---------- JSON-RPC ---------- */
type Msg = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const ok = (id: Msg["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const err = (id: Msg["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function handle(db: D1Database, m: Msg): Promise<object | null> {
  if (m.id === undefined) return null; // 通知には返さない
  switch (m.method) {
    case "initialize": {
      const asked = String(m.params?.["protocolVersion"] ?? "");
      return ok(m.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "todo", version: "1.0.0" },
        instructions: "taq の todo。today で今日やることを、all でリスト全体を見る。完了には各行の id を使う。",
      });
    }
    case "ping":
      return ok(m.id, {});
    case "tools/list":
      return ok(m.id, {
        tools: Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: z.toJSONSchema(t.input, { io: "input" }) })),
      });
    case "tools/call": {
      const name = String(m.params?.["name"] ?? "");
      if (!(name in tools)) return err(m.id, -32602, `知らない道具: ${name}`);
      try {
        const text = await call(db, name as ToolName, m.params?.["arguments"] ?? {});
        return ok(m.id, { content: [{ type: "text", text }] });
      } catch (e) {
        if (e instanceof UserError || e instanceof z.ZodError) return ok(m.id, { content: [{ type: "text", text: e instanceof z.ZodError ? `入力が正しくありません: ${e.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` : e.message }], isError: true });
        throw e;
      }
    }
    default:
      return err(m.id, -32601, `知らない要求: ${m.method}`);
  }
}

export const mcp = new Hono<AppEnv>();

mcp.use("*", requireLogin);

mcp.post("/", async (c) => {
  // 別のサイトのページから呼ばせない（MCP の仕様が求める Origin の確かめ）
  const origin = c.req.header("origin");
  if (origin && origin !== new URL(c.req.url).origin) return c.json(err(null, -32600, "cross_site"), 403);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(err(null, -32700, "JSON として読めません"), 400);
  }
  const msgs = (Array.isArray(body) ? body : [body]) as Msg[];
  const out = (await Promise.all(msgs.map((m) => handle(c.env.DB, m)))).filter((x) => x !== null);
  if (!out.length) return c.body(null, 202);
  return c.json(Array.isArray(body) ? out : out[0]);
});

// 状態を持たない形なので、サーバーから流す口（GET）と、セッションの終わり（DELETE）は無い
mcp.on(["GET", "DELETE"], "/", (c) => c.body(null, 405, { Allow: "POST" }));
