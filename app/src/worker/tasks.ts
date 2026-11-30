// タスクの読み書きのうち、画面の API（api.ts）と AI の口（mcp.ts）で同じにするもの。
import { nextOcc, parseRep } from "../shared/repeat.ts";
import type { Data, Task } from "../shared/types.ts";

export const now = () => new Date().toISOString();

/** 日本の暦での今日（AI の口で、端末の日付が来ないときに使う） */
export const tokyoToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

export async function getTask(db: D1Database, id: string): Promise<Task | null> {
  return db.prepare("SELECT * FROM tasks WHERE id = ?").bind(id).first<Task>();
}

export async function readAll(db: D1Database): Promise<Data> {
  const [lists, tasks] = await db.batch([db.prepare("SELECT id, name, sort FROM lists ORDER BY sort, id"), db.prepare("SELECT * FROM tasks ORDER BY sort, id")]);
  return { lists: lists!.results as Data["lists"], tasks: tasks!.results as Task[] };
}

export async function insertTask(
  db: D1Database,
  t: { id?: string; title: string; note?: string; list_id?: string | null; parent_id?: string | null; date?: string | null; sort?: number },
): Promise<string> {
  const id = t.id ?? crypto.randomUUID();
  const stamp = now();
  await db
    .prepare("INSERT INTO tasks (id, list_id, parent_id, title, note, date, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, t.parent_id ? null : (t.list_id ?? null), t.parent_id ?? null, t.title, t.note ?? "", t.date ?? null, t.sort ?? Date.now(), stamp, stamp)
    .run();
  return id;
}

/** 完了。繰り返しがあれば、日付を今日より後の次の回に進める（完了にはしない） */
export async function completeTask(db: D1Database, t: Task, today: string): Promise<{ date: string | null; done_at: string | null }> {
  const rep = parseRep(t.repeat);
  const stamp = now();
  if (rep) {
    const date = nextOcc(rep, t.date, today);
    await db.prepare("UPDATE tasks SET date = ?, updated_at = ? WHERE id = ?").bind(date, stamp, t.id).run();
    return { date, done_at: null };
  }
  await db.prepare("UPDATE tasks SET done_at = ?, updated_at = ? WHERE id = ?").bind(stamp, stamp, t.id).run();
  return { date: t.date, done_at: stamp };
}
