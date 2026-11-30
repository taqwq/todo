// API（/api の下）。画面は中身をまとめて読み（GET /api/data）、変えるたびに1件ずつ書く。
// id は画面が作る（crypto.randomUUID）。書く前に画面に出せるようにするため。
import { Hono, type Context } from "hono";
import { z } from "zod";
import { YMD_RE } from "../shared/dates.ts";
import { REPEAT_RE } from "../shared/repeat.ts";
import { requireLogin, userOnly, type AppEnv } from "./auth.ts";
import { completeTask, getTask, insertTask, now, readAll } from "./tasks.ts";

const id = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const ymd = z.string().regex(YMD_RE);
const title = z.string().trim().min(1).max(500);
const iso = z.string().datetime();

const newList = z.object({ id, name: z.string().trim().min(1).max(100) });
const newTask = z.object({
  id,
  title,
  list_id: id.nullable().default(null),
  parent_id: id.nullable().default(null),
  date: ymd.nullable().default(null),
  sort: z.number().int().optional(),
});
const patch = z
  .object({
    title,
    note: z.string().max(20000),
    list_id: id.nullable(),
    date: ymd.nullable(),
    repeat: z.string().regex(REPEAT_RE).nullable(),
    done_at: iso.nullable(),
  })
  .partial();
const complete = z.object({ today: ymd });
const add = z.object({ title, note: z.string().max(20000).optional() });

export const api = new Hono<AppEnv>();

api.use("*", requireLogin);

/** 書き込みは JSON だけを受け付ける（別のサイトのフォームから送らせない。tochikanri と同じ） */
api.use("*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.method !== "DELETE") {
    if (!/^application\/json(\s*;|$)/i.test(c.req.header("content-type") ?? "")) return c.json({ error: "unsupported_media_type" }, 415);
  }
  await next();
});

async function body<T extends z.ZodType>(c: Context<AppEnv>, schema: T): Promise<z.infer<T> | null> {
  try {
    const r = schema.safeParse(await c.req.json());
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** iPhone のショートカットからの追加。リストなし・日付なしで入れる（「今日」のいちばん上に出る） */
api.post("/add", async (c) => {
  const b = await body(c, add);
  if (!b) return c.json({ error: "bad_request" }, 400);
  await insertTask(c.env.DB, { title: b.title, note: b.note ?? "" });
  return c.json({ ok: true });
});

api.use("*", userOnly);

api.get("/data", async (c) => {
  return c.json(await readAll(c.env.DB));
});

api.post("/lists", async (c) => {
  const b = await body(c, newList);
  if (!b) return c.json({ error: "bad_request" }, 400);
  await c.env.DB.prepare("INSERT INTO lists (id, name, sort) VALUES (?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM lists))").bind(b.id, b.name).run();
  return c.json({ ok: true });
});

api.post("/tasks", async (c) => {
  const b = await body(c, newTask);
  if (!b) return c.json({ error: "bad_request" }, 400);
  if (b.parent_id) {
    // サブタスクの下にはもう付けられない（設計.md）
    const p = await getTask(c.env.DB, b.parent_id);
    if (!p || p.parent_id) return c.json({ error: "bad_parent" }, 400);
  }
  await insertTask(c.env.DB, { id: b.id, title: b.title, list_id: b.list_id, parent_id: b.parent_id, date: b.date, ...(b.sort === undefined ? {} : { sort: b.sort }) });
  return c.json({ ok: true });
});

api.patch("/tasks/:id", async (c) => {
  const taskId = c.req.param("id");
  const b = await body(c, patch);
  if (!b || !id.safeParse(taskId).success) return c.json({ error: "bad_request" }, 400);
  const cols = Object.keys(b) as (keyof typeof b)[];
  if (!cols.length) return c.json({ ok: true });
  const r = await c.env.DB.prepare(`UPDATE tasks SET ${cols.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`)
    .bind(...cols.map((k) => b[k] ?? null), now(), taskId)
    .run();
  if (!r.meta.changes) return c.json({ error: "not_found" }, 404);
  return c.json({ ok: true });
});

/** 完了。繰り返しがあれば、日付を次の回に進める（完了にはしない） */
api.post("/tasks/:id/complete", async (c) => {
  const b = await body(c, complete);
  const t = await getTask(c.env.DB, c.req.param("id"));
  if (!b) return c.json({ error: "bad_request" }, 400);
  if (!t) return c.json({ error: "not_found" }, 404);
  return c.json(await completeTask(c.env.DB, t, b.today));
});

api.delete("/tasks/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM tasks WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});
