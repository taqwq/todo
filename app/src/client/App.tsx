// 画面。見本「画面の3案.html」の B と同じ要素・同じクラス名で組み、動きも見本に合わせる（設計.md「画面」「見た目」）。
// - 「今日」と「すべて」。iPhone は下の切り替えで左右に移り、詳細は下から出す。PC（860px 以上）は左右に並べ、詳細は右に出す。
// - 書き込みは画面に先に出してから API に送る（api.ts）。圏外では最後に読んだ中身を出し、書き込まない。
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { addDays, addMonths, diffDays, localToday, weekend, weekday, type Ymd } from "../shared/dates.ts";
import { formatRep, mkRep, nextOcc, parseRep, repText, REPS, UNIT, WD, type RepKey, type Unit } from "../shared/repeat.ts";
import { BUCKET, type Data, type List, type Task } from "../shared/types.ts";
import { api, cached, flushWrites, load, Offline, saveCache, writing } from "./api.ts";
import { doneDay, fDate, fLong, fShort, rel } from "./format.ts";
import { grow, makeSheet, shrink, wait, type Sheet } from "./sheet.ts";

type Pane = "today" | "lists";
type Sel = { pane: Pane; id: string } | null;
type UI = {
  screen: Pane;
  /** 開いている詳細の id */
  open: string | null;
  /** 詳細の面に出している id（閉じる動きのあいだも中身を残す） */
  shown: string | null;
  sel: Sel;
  kb: boolean;
  q: string;
  showDone: Set<string>;
  adding: string | null;
  cal: Ymd | null;
  repOpen: boolean;
};
type Patch = Partial<Pick<Task, "title" | "note" | "list_id" | "date" | "repeat" | "done_at">>;

const RING = (
  <svg viewBox="0 0 22 22">
    <circle className="rc" cx="11" cy="11" r="9.25" />
    <circle className="rf" cx="11" cy="11" r="10" />
    <path d="M6.8 11.3l2.9 2.9 5.5-5.8" />
  </svg>
);
const PREV = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 3.5 5.5 8l4.5 4.5" />
  </svg>
);
const NEXT = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </svg>
);
const SCR: Record<Pane, string> = { today: "今日", lists: "すべて" };
const P = (p: number) => ({ "--p": p }) as CSSProperties;

const byDate = (a: Task, b: Task) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.sort - b.sort || a.id.localeCompare(b.id);
const bySort = (a: Task, b: Task) => a.sort - b.sort || a.id.localeCompare(b.id);
const firstOfMonth = (s: Ymd) => s.slice(0, 8) + "01";

function autosize(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  el.style.height = el.scrollHeight + "px";
}

/** 日付を変えたとき、繰り返しの曜日や日をその日に合わせる（見本の reanchor） */
function reanchor(repeat: string | null, date: Ymd): string | null {
  const r = parseRep(repeat);
  if (!r || r.k === "every" || ("days" in r && r.days.length > 1)) return repeat;
  return formatRep(mkRep(r.k, date));
}

export function App() {
  const [data, setData] = useState<Data>(() => cached() ?? { lists: [], tasks: [] });
  const [ready, setReady] = useState(() => cached() !== null);
  const [today, setToday] = useState(localToday);
  const [offline, setOffline] = useState(false);
  const [ui, setUi] = useState<UI>({ screen: "today", open: null, shown: null, sel: null, kb: false, q: "", showDone: new Set(), adding: null, cal: null, repOpen: false });
  const [completing, setCompleting] = useState<Set<string>>(new Set());
  const [undo, setUndo] = useState<{ text: ReactNode; on: boolean; can: boolean }>({ text: null, on: false, can: false });

  const appRef = useRef<HTMLDivElement>(null);
  const dtRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const sheet = useRef<Sheet | null>(null);
  const R = useRef({ data, ui, today, offline });
  R.current = { data, ui, today, offline };

  const $ = <E extends Element = HTMLElement>(s: string) => appRef.current?.querySelector<E>(s) ?? null;
  const $$ = <E extends Element = HTMLElement>(s: string) => [...(appRef.current?.querySelectorAll<E>(s) ?? [])];
  const isPC = () => (appRef.current?.clientWidth ?? 0) >= 860;
  const task = (id: string) => R.current.data.tasks.find((t) => t.id === id);

  /* ---------- データ ---------- */
  const pendingDel = useRef(new Set<string>());
  const setTask = (id: string, p: Patch) => setData((d) => ({ ...d, tasks: d.tasks.map((t) => (t.id === id ? { ...t, ...p } : t)) }));

  async function refresh() {
    flushEdits();
    if (writing()) return;
    try {
      const d = await load();
      if (writing()) return;
      setData({ ...d, tasks: d.tasks.filter((t) => !pendingDel.current.has(t.id) && !pendingDel.current.has(t.parent_id ?? "")) });
      setOffline(false);
    } catch (e) {
      if (e instanceof Offline) setOffline(true);
    }
    setReady(true);
  }

  /** 書き込みの結果。うまくいけば端末に残し、だめなら知らせて読み直す */
  function track(p: Promise<unknown>) {
    p.then(
      () => saveCache(R.current.data),
      (e) => {
        if (e instanceof Offline) {
          setOffline(true);
          const c = cached();
          if (c) setData(c);
          message("圏外のため保存できませんでした");
        } else {
          message("保存できませんでした");
          void refresh();
        }
      },
    );
  }

  /** 圏外では書き込まない（設計.md「圏外のとき」） */
  function guard() {
    if (!R.current.offline) return true;
    message("圏外のため変更できません");
    return false;
  }

  function change(t: Task, p: Patch) {
    if (!guard()) return;
    setTask(t.id, p);
    track(api.patch(t.id, p));
  }

  /** 題名とメモは打つたびに送らず、少し待ってまとめて送る */
  const edits = useRef(new Map<string, { timer: number; p: Patch }>());
  function queueEdit(id: string, p: Patch) {
    const e = edits.current.get(id);
    if (e) clearTimeout(e.timer);
    const merged = { ...e?.p, ...p };
    edits.current.set(id, { p: merged, timer: window.setTimeout(() => flushEdit(id), 600) });
  }
  function flushEdit(id: string) {
    const e = edits.current.get(id);
    if (!e) return;
    clearTimeout(e.timer);
    edits.current.delete(id);
    if (e.p.title !== undefined && !e.p.title.trim()) delete e.p.title;
    if (Object.keys(e.p).length) track(api.patch(id, e.p));
  }
  function flushEdits() {
    [...edits.current.keys()].forEach(flushEdit);
  }

  function newTask(p: Pick<Task, "title" | "list_id" | "parent_id" | "date">): Task {
    const now = new Date().toISOString();
    return { id: crypto.randomUUID(), note: "", repeat: null, done_at: null, sort: Date.now(), created_at: now, updated_at: now, ...p };
  }
  function insert(t: Task) {
    flushSync(() => setData((d) => ({ ...d, tasks: [...d.tasks, t] })));
    track(api.addTask({ id: t.id, title: t.title, list_id: t.list_id, parent_id: t.parent_id, date: t.date, sort: t.sort }));
  }

  useEffect(() => {
    void refresh();
    const onVis = () => {
      if (document.visibilityState === "visible") {
        setToday(localToday());
        void refresh();
      } else {
        flushEdits();
        commitUndo();
        flushWrites();
      }
    };
    const onHide = () => {
      flushEdits();
      commitUndo();
      flushWrites();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("online", refresh);
    sheet.current = makeSheet(dtRef.current!, scrimRef.current!, isPC, () => setUi((u) => ({ ...u, open: null })));
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("online", refresh);
    };
  }, []);

  /* ---------- 取り消す ---------- */
  const undoRef = useRef<{ fn: (() => void) | null; commit: (() => void) | null; timer: number }>({ fn: null, commit: null, timer: 0 });
  function commitUndo() {
    const u = undoRef.current;
    const c = u.commit;
    u.commit = null;
    u.fn = null;
    c?.();
  }
  function showUndo(text: ReactNode, fn: (() => void) | null, commit: (() => void) | null = null) {
    const u = undoRef.current;
    commitUndo();
    clearTimeout(u.timer);
    u.fn = fn;
    u.commit = commit;
    setUndo({ text, on: true, can: !!fn });
    u.timer = window.setTimeout(() => {
      setUndo((x) => ({ ...x, on: false }));
      commitUndo();
    }, 4500);
  }
  function message(text: string) {
    showUndo(text, null);
  }
  function doUndo() {
    const u = undoRef.current;
    clearTimeout(u.timer);
    setUndo((x) => ({ ...x, on: false }));
    const f = u.fn;
    u.fn = null;
    u.commit = null;
    f?.();
  }

  /* ---------- 完了・削除 ---------- */
  const busy = useRef(new Set<string>());
  async function completeRow(t: Task | undefined, li: HTMLElement | null, how: "ring" | "strike" | "key") {
    if (!t || busy.current.has(t.id) || !guard()) return;
    busy.current.add(t.id);
    if (R.current.ui.open === t.id) await closeDetail();
    const pane = li?.closest<HTMLElement>(".pane")?.dataset["p"];
    const key = `${pane}:${t.id}`;
    if (li) {
      flushSync(() => setCompleting((s) => new Set(s).add(key)));
      li.querySelector<HTMLElement>(":scope>.row .t")?.style.setProperty("--p", "1");
      await wait(how === "strike" ? 180 : 560);
    }
    const rep = parseRep(t.repeat);
    const prev = { date: t.date, done_at: t.done_at };
    const next = rep ? { date: nextOcc(rep, t.date, R.current.today), done_at: null } : { date: t.date, done_at: new Date().toISOString() };
    const stays = li && pane === "lists" && rep;
    const anim = li && !stays ? await shrink(li, 300) : null;
    busy.current.delete(t.id);
    flushSync(() => {
      setTask(t.id, next);
      setCompleting((s) => {
        const n = new Set(s);
        n.delete(key);
        return n;
      });
    });
    anim?.cancel();
    // 画面には先に同じ計算の結果を出してある。返事で上書きすると、返事より先に押した「取り消す」が消えるので、上書きしない
    track(api.complete(t.id, R.current.today));
    showUndo(rep ? `次回は ${fLong(next.date!)}` : <s>{t.title}</s>, () => change(t, prev));
  }

  async function deleteTask(t: Task) {
    if (!guard()) return;
    await closeDetail();
    const anims = await Promise.all($$(`.it[data-id="${t.id}"]`).map((l) => shrink(l, 280)));
    const removed = R.current.data.tasks.filter((x) => x.id === t.id || x.parent_id === t.id);
    pendingDel.current.add(t.id);
    flushSync(() => setData((d) => ({ ...d, tasks: d.tasks.filter((x) => x.id !== t.id && x.parent_id !== t.id) })));
    anims.forEach((a) => a?.cancel());
    showUndo(
      `「${t.title}」を削除しました`,
      () => {
        pendingDel.current.delete(t.id);
        setData((d) => ({ ...d, tasks: [...d.tasks, ...removed] }));
      },
      () => {
        pendingDel.current.delete(t.id);
        track(api.remove(t.id));
      },
    );
  }

  function reopen(t: Task) {
    change(t, { done_at: null });
  }

  function setSub(s: Task, done: boolean) {
    change(s, { done_at: done ? new Date().toISOString() : null });
  }

  /* ---------- 詳細を開く・閉じる ---------- */
  function autosizeAll() {
    dtRef.current?.querySelectorAll("textarea").forEach(autosize);
  }
  async function openDetail(t: Task) {
    if (R.current.ui.open === t.id) return closeDetail();
    flushEdits();
    flushSync(() => setUi((u) => ({ ...u, open: t.id, shown: t.id, cal: null, repOpen: false })));
    const dt = dtRef.current!;
    if (isPC()) {
      dt.hidden = false;
      dt.style.transform = "";
      requestAnimationFrame(() => requestAnimationFrame(() => appRef.current?.classList.add("side")));
    } else sheet.current!.open();
    autosizeAll();
  }
  async function closeDetail() {
    if (R.current.ui.open == null) return;
    flushEdits();
    if (isPC()) {
      appRef.current?.classList.remove("side");
      setUi((u) => ({ ...u, open: null }));
      setTimeout(() => {
        if (R.current.ui.open == null && dtRef.current) dtRef.current.hidden = true;
      }, 400);
    } else await sheet.current!.close();
  }
  // 開いているタスクが無くなったら（ほかの端末で消したなど）閉じる
  useEffect(() => {
    if (ui.open && !data.tasks.some((t) => t.id === ui.open)) void closeDetail();
  }, [data, ui.open]);
  useLayoutEffect(autosizeAll, [ui.shown]);

  /* ---------- さわる：押す、右へなぞる ---------- */
  const G = useRef<{ el: HTMLElement; sx: number; sy: number; mode: "maybe" | "strike" | "off"; pid: number; tEl: HTMLElement; w: number } | null>(null);
  function onPointerDown(e: RPointerEvent) {
    if (e.button > 0 || G.current) return;
    const target = e.target as HTMLElement;
    if (target.closest("button,input,textarea")) return;
    const el = target.closest<HTMLElement>(".row,.sub");
    if (!el) return;
    G.current = { el, sx: e.clientX, sy: e.clientY, mode: "maybe", pid: e.pointerId, tEl: el.querySelector<HTMLElement>(".t")!, w: 0 };
    el.classList.add("press");
  }
  function onPointerMove(e: RPointerEvent) {
    const g = G.current;
    if (!g || e.pointerId !== g.pid) return;
    const dx = e.clientX - g.sx,
      dy = e.clientY - g.sy;
    if (g.mode === "maybe") {
      const can = !g.el.closest(".dn") && !g.el.classList.contains("gone");
      if (can && dx > 10 && dx > Math.abs(dy) * 1.3) {
        g.mode = "strike";
        g.el.setPointerCapture(g.pid);
        g.el.classList.remove("press");
        g.el.classList.add("dragging");
        g.w = Math.max(96, Math.min(g.tEl.getBoundingClientRect().width, g.el.clientWidth * 0.6));
      } else if (Math.hypot(dx, dy) > 10) {
        g.mode = "off";
        g.el.classList.remove("press");
        return;
      } else return;
    }
    if (g.mode === "strike") {
      const p = Math.max(0, Math.min(1, (dx - 10) / g.w));
      g.tEl.style.setProperty("--p", String(p));
      g.el.classList.toggle("armed", p >= 1);
    }
  }
  function onPointerEnd(e: RPointerEvent) {
    const g = G.current;
    if (!g || e.pointerId !== g.pid) return;
    G.current = null;
    g.el.classList.remove("press", "dragging");
    if (g.mode === "strike") {
      if (g.el.classList.contains("armed")) {
        g.el.classList.remove("armed");
        g.tEl.style.setProperty("--p", "1");
        onStrike(g.el);
      } else g.tEl.style.setProperty("--p", "0");
    } else if (g.mode === "maybe" && e.type === "pointerup") onTap(g.el);
  }
  function subOf(el: HTMLElement) {
    return task(el.dataset["sid"] ?? "");
  }
  function onStrike(el: HTMLElement) {
    if (el.classList.contains("sub")) {
      const s = subOf(el);
      if (s) setSub(s, true);
      return;
    }
    const li = el.closest<HTMLElement>(".it")!;
    setUi((u) => ({ ...u, kb: false }));
    void completeRow(task(li.dataset["id"]!), li, "strike");
  }
  function onTap(el: HTMLElement) {
    if (el.classList.contains("sub")) {
      const s = subOf(el);
      if (s) setSub(s, !s.done_at);
      return;
    }
    const li = el.closest<HTMLElement>(".it")!;
    const t = task(li.dataset["id"]!);
    if (!t || li.classList.contains("dn")) return;
    const pane = el.closest<HTMLElement>(".pane")!.dataset["p"] as Pane;
    setUi((u) => ({ ...u, kb: false, sel: { pane, id: t.id } }));
    void openDetail(t);
  }

  /* ---------- 書く ---------- */
  function addToday(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const inp = e.currentTarget.querySelector("input")!;
    const v = inp.value.trim();
    if (!v || !guard()) return;
    const t = newTask({ title: v, list_id: null, parent_id: null, date: R.current.today });
    insert(t);
    inp.value = "";
    const li = $(`.p-today .it[data-id="${t.id}"]`);
    if (li) {
      void grow(li, 300);
      li.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }
  function onEnter(e: RKeyboardEvent<HTMLInputElement>, f: (v: string, el: HTMLInputElement) => void) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    const el = e.currentTarget,
      v = el.value.trim();
    if (!v || !guard()) return;
    f(v, el);
  }
  function addInList(v: string, el: HTMLInputElement) {
    const t = newTask({ title: v, list_id: R.current.ui.adding || null, parent_id: null, date: null });
    insert(t);
    el.value = "";
    void grow($(`.p-lists .it[data-id="${t.id}"]`), 260);
  }
  function addList(v: string, el: HTMLInputElement) {
    const l: List = { id: crypto.randomUUID(), name: v, sort: Math.max(0, ...R.current.data.lists.map((x) => x.sort)) + 1 };
    el.value = "";
    setData((d) => ({ ...d, lists: [...d.lists, l] }));
    setUi((u) => ({ ...u, adding: l.id }));
    track(api.addList({ id: l.id, name: l.name }));
  }
  function addSub(t: Task, v: string, el: HTMLInputElement) {
    insert(newTask({ title: v, list_id: null, parent_id: t.id, date: null }));
    el.value = "";
  }
  function onAddBlur(e: React.FocusEvent<HTMLInputElement>) {
    const el = e.currentTarget;
    setTimeout(() => {
      if (document.activeElement === el) return;
      if (!el.value.trim()) setUi((u) => ({ ...u, adding: null }));
    }, 150);
  }
  // 「タスクを追加」「リスト名」の欄が出たら、そこに移る
  useEffect(() => {
    const i = $<HTMLInputElement>(".gadd-i,.newl-i");
    if (i && document.activeElement !== i) i.focus({ preventScroll: true });
  }, [ui.adding]);

  /* ---------- 画面の切り替え ---------- */
  async function go(s: Pane) {
    if (isPC()) return;
    if (s === R.current.ui.screen) {
      $(`.pane[data-p="${s}"] .scroll`)?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (R.current.ui.open != null) await closeDetail();
    setUi((u) => ({ ...u, screen: s, sel: null }));
  }

  /* ---------- PC のキー：↑↓ で選び、スペースで完了、Enter で開く、n で書く ---------- */
  const scrollSel = useRef(false);
  useEffect(() => {
    if (!scrollSel.current) return;
    scrollSel.current = false;
    $(".row.sel")?.scrollIntoView({ block: "nearest" });
  }, [ui.sel, ui.kb]);
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    const u = R.current.ui;
    const target = e.target as HTMLElement;
    const typing = /^(INPUT|TEXTAREA)$/.test(target.tagName);
    if (e.key === "Escape") {
      if (typing) return target.blur();
      if (u.open != null) return void closeDetail();
      setUi((x) => ({ ...x, kb: false }));
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const visibleRows = () => (isPC() ? (["today", "lists"] as Pane[]) : [u.screen]).flatMap((p) => $$(`.pane[data-p="${p}"] .it:not(.dn)>.row`));
    const selOf = (r: HTMLElement): Sel => ({ pane: r.closest<HTMLElement>(".pane")!.dataset["p"] as Pane, id: r.parentElement!.dataset["id"]! });
    if (e.key === "n") {
      e.preventDefault();
      if (!isPC() && u.screen !== "today") void go("today");
      setTimeout(() => $<HTMLInputElement>(".p-today .ein")?.focus(), isPC() ? 0 : 500);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const rows = visibleRows();
      if (!rows.length) return;
      let i = u.kb ? rows.findIndex((r) => r.classList.contains("sel")) : -1;
      i = i < 0 ? (e.key === "ArrowDown" ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
      scrollSel.current = true;
      setUi((x) => ({ ...x, kb: true, sel: selOf(rows[i]!) }));
      return;
    }
    if (!u.kb || !u.sel) return;
    const li = $(`.pane[data-p="${u.sel.pane}"] .it[data-id="${u.sel.id}"]`);
    if (!li) return;
    if (e.key === " ") {
      e.preventDefault();
      const rows = visibleRows(),
        i = rows.indexOf(li.firstElementChild as HTMLElement),
        nx = rows[i + 1] ?? rows[i - 1];
      const next = nx ? selOf(nx) : null;
      void completeRow(task(u.sel.id), li, "key").then(() => {
        scrollSel.current = true;
        setUi((x) => ({ ...x, sel: next }));
      });
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const t = task(u.sel.id);
      if (t) void openDetail(t);
    }
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => keyRef.current(e);
    document.addEventListener("keydown", f);
    return () => document.removeEventListener("keydown", f);
  }, []);

  /* ---------- 組み立て ---------- */
  const listName = (id: string | null) => data.lists.find((l) => l.id === id)?.name ?? "";
  const subsOf = (id: string) => data.tasks.filter((t) => t.parent_id === id).sort(bySort);
  const isSel = (pane: Pane, id: string) => ui.kb && ui.sel?.pane === pane && ui.sel.id === id;

  function cap(t: Task, ctx: "today" | "lists"): ReactNode[] {
    const over = t.date !== null && diffDays(t.date, today) < 0;
    const out: ReactNode[] = [];
    if (t.date && (ctx !== "today" || over))
      out.push(
        <span key="d" className={"c" + (over ? " red" : "")}>
          {rel(t.date, today, true)}
        </span>,
      );
    const r = parseRep(t.repeat);
    if (r)
      out.push(
        <span key="r" className="c">
          {repText(r)}
        </span>,
      );
    const subs = subsOf(t.id);
    if (subs.length && ctx === "today")
      out.push(
        <span key="s" className="c">
          {`${subs.filter((s) => s.done_at).length}/${subs.length}`}
        </span>,
      );
    return out;
  }

  function subItem(s: Task) {
    return (
      <li key={s.id} className={"sub" + (s.done_at ? " gone" : "")} data-sid={s.id}>
        <span className="ring">{RING}</span>
        <span className="t" style={P(s.done_at ? 1 : 0)}>
          {s.title}
        </span>
      </li>
    );
  }

  function row(t: Task, pane: Pane) {
    const c = cap(t, pane);
    const subs = pane === "lists" ? subsOf(t.id) : [];
    const on = completing.has(`${pane}:${t.id}`);
    return (
      <li key={`${t.id}:${t.date ?? ""}`} className={"it" + (on ? " on" : "")} data-id={t.id}>
        <div className={"row" + (on ? " gone" : "") + (isSel(pane, t.id) ? " sel" : "")}>
          <button type="button" className="ring" aria-label="完了" onClick={(e) => void completeRow(t, e.currentTarget.closest(".it"), "ring")}>
            {RING}
          </button>
          <div className="txt">
            <span className="t">{t.title}</span>
            {c.length > 0 && <span className="cap">{c}</span>}
          </div>
        </div>
        {subs.length > 0 && <ul className="subl">{subs.map(subItem)}</ul>}
      </li>
    );
  }

  function doneRow(t: Task) {
    return (
      <li key={t.id} className="it dn on" data-id={t.id}>
        <div className="row">
          <button type="button" className="ring" aria-label="未完了に戻す" onClick={() => reopen(t)}>
            {RING}
          </button>
          <div className="txt">
            <span className="t">{t.title}</span>
          </div>
          <span className="tail">{fShort(doneDay(t.done_at!))}</span>
        </div>
      </li>
    );
  }

  function todayContent() {
    if (!ready) return null;
    const op = data.tasks.filter((t) => !t.done_at);
    const filed = (t: Task) => t.list_id !== null || t.parent_id !== null;
    const gs: [string, string, Task[]][] = [
      ["un", "未分類", op.filter((t) => !filed(t)).sort(bySort)],
      ["over", "期限切れ", op.filter((t) => filed(t) && t.date && diffDays(t.date, today) < 0).sort(byDate)],
      ["now", "今日", op.filter((t) => filed(t) && t.date === today).sort(bySort)],
    ];
    const shown = gs.filter((g) => g[2].length);
    if (!shown.length) return <p className="empty">今日のタスクはありません</p>;
    return shown.map(([k, l, ts]) => (
      <section key={k} className="tsec" data-g={k}>
        <h2 className="sec-h">
          <span>{l}</span>
          <span className="sc">{ts.length}</span>
        </h2>
        <ul>{ts.map((t) => row(t, "today"))}</ul>
      </section>
    ));
  }

  function toggleDone(g: string) {
    flushSync(() =>
      setUi((u) => {
        const s = new Set(u.showDone);
        if (s.has(g)) s.delete(g);
        else s.add(g);
        return { ...u, showDone: s };
      }),
    );
    void grow($(`.grp[data-l="${g}"] .dnl`), 280);
  }

  function listsContent() {
    if (!ready) return null;
    const q = ui.q.trim();
    const m = (t: Task) => t.title.includes(q);
    const top = data.tasks.filter((t) => t.parent_id === null);
    const lists = data.lists.filter((l) => l.id !== BUCKET).sort((a, b) => a.sort - b.sort);
    const bucket = data.lists.filter((l) => l.id === BUCKET);
    const out: ReactNode[] = [];
    let hits = 0;
    for (const g of [{ id: "", name: "未分類", sort: 0 }, ...lists, "__add" as const, ...bucket]) {
      if (g === "__add") {
        if (!q)
          out.push(
            ui.adding === "__new" ? (
              <div key="newl" className="newl">
                <input className="newl-i" placeholder="リスト名" enterKeyHint="enter" aria-label="リスト名" onKeyDown={(e) => onEnter(e, addList)} onBlur={onAddBlur} />
              </div>
            ) : (
              <button key="newl" type="button" className="newl-b" onClick={() => setUi((u) => ({ ...u, adding: "__new" }))}>
                リストを追加
              </button>
            ),
          );
        continue;
      }
      const isBucket = g.id === BUCKET;
      let op = top.filter((t) => (t.list_id ?? "") === g.id && !t.done_at).sort(byDate);
      let dn = top.filter((t) => (t.list_id ?? "") === g.id && t.done_at).sort((a, b) => b.done_at!.localeCompare(a.done_at!));
      if (q && !g.name.includes(q)) {
        op = op.filter(m);
        dn = dn.filter(m);
        if (!op.length && !dn.length) continue;
      }
      if (!g.id && !op.length && ui.adding !== "") continue;
      hits++;
      const showDn = ui.showDone.has(g.id) || (q && dn.length);
      out.push(
        <section key={g.id || "_"} className={"grp" + (isBucket ? " bk" : "")} data-l={g.id}>
          <button type="button" className="gh" onClick={() => setUi((u) => ({ ...u, adding: g.id }))}>
            <span className="gn">{g.name}</span>
            <span className="sc">{op.length || ""}</span>
          </button>
          <ul>{op.map((t) => row(t, "lists"))}</ul>
          {ui.adding === g.id && (
            <div className="gadd">
              <input className="gadd-i" placeholder="タスクを追加" enterKeyHint="enter" aria-label={`${g.name}にタスクを追加`} onKeyDown={(e) => onEnter(e, addInList)} onBlur={onAddBlur} />
            </div>
          )}
          {dn.length > 0 && (
            <>
              <button type="button" className="dn-b" aria-expanded={!!showDn} onClick={() => toggleDone(g.id)}>
                完了済み {dn.length}
              </button>
              {showDn ? <ul className="dnl">{dn.map(doneRow)}</ul> : null}
            </>
          )}
        </section>,
      );
    }
    if (q && !hits) return <p className="empty">「{q}」に一致するタスクはありません</p>;
    return out;
  }

  /* ---------- 詳細 ---------- */
  function dateKey(t: Task) {
    if (!t.date) return null;
    const n = diffDays(t.date, today);
    if (n === 0) return "today";
    if (n === 1) return "tomorrow";
    if (t.date === weekend(today)) return "weekend";
    return "pick";
  }
  function setDate(t: Task, date: Ymd | null) {
    change(t, date ? { date, repeat: reanchor(t.repeat, date) } : { date: null, repeat: null });
    setUi((u) => ({ ...u, cal: null }));
  }
  function onSeg(t: Task, k: string) {
    if (k === "pick") return setUi((u) => ({ ...u, cal: u.cal ? null : firstOfMonth(t.date ?? today) }));
    if (dateKey(t) === k) return setDate(t, null);
    setDate(t, k === "today" ? today : k === "tomorrow" ? addDays(today, 1) : weekend(today));
  }
  function onRep(t: Task, k: RepKey) {
    if (k === "none") change(t, { repeat: null });
    else {
      const date = t.date ?? today;
      change(t, { date, repeat: formatRep(mkRep(k, date)) });
    }
    if (k !== "custom") setUi((u) => ({ ...u, repOpen: false }));
  }

  function calendar(t: Task, m: Ymd) {
    const first = weekday(m);
    const n = diffDays(addMonths(m, 1, 1), m);
    const [y, mo] = m.split("-").map(Number) as [number, number];
    const cells: ReactNode[] = [...WD].map((w) => (
      <span key={"w" + w} className="w">
        {w}
      </span>
    ));
    for (let i = 0; i < first; i++) cells.push(<span key={"b" + i} />);
    for (let d = 1; d <= n; d++) {
      const x = addDays(m, d - 1);
      const dd = diffDays(x, today);
      cells.push(
        <button key={x} type="button" className={`${dd === 0 ? "td " : ""}${dd < 0 ? "past " : ""}${x === t.date ? "is" : ""}`} onClick={() => setDate(t, x === t.date ? null : x)}>
          <span>{d}</span>
        </button>,
      );
    }
    return (
      <div className="cal">
        <div className="cal-h">
          <span>
            {y}年{mo}月
          </span>
          <span className="cal-n">
            <button type="button" aria-label="前の月" onClick={() => setUi((u) => ({ ...u, cal: addMonths(m, -1, 1) }))}>
              {PREV}
            </button>
            <button type="button" aria-label="次の月" onClick={() => setUi((u) => ({ ...u, cal: addMonths(m, 1, 1) }))}>
              {NEXT}
            </button>
          </span>
        </div>
        <div className="cal-g">{cells}</div>
      </div>
    );
  }

  function detail(t: Task) {
    const k = dateKey(t);
    const over = t.date !== null && diffDays(t.date, today) < 0;
    const rep = parseRep(t.repeat);
    const cur = rep ? rep.k : "none";
    const ro = offline;
    const seg: [string, string][] = [
      ["today", "今日"],
      ["tomorrow", "明日"],
      ["weekend", "今週末"],
      ["pick", k === "pick" ? fDate(t.date!) : "日付を指定"],
    ];
    const lists = [...data.lists.filter((l) => l.id !== BUCKET).sort((a, b) => a.sort - b.sort), ...data.lists.filter((l) => l.id === BUCKET)];
    const subs = subsOf(t.id);
    return (
      <div className="dt-body" data-id={t.id}>
        <textarea
          key={"title" + t.id}
          className="d-title"
          rows={1}
          aria-label="題名"
          defaultValue={t.title}
          readOnly={ro}
          onInput={(e) => {
            const el = e.currentTarget;
            const v = el.value.replace(/\n/g, "");
            autosize(el);
            if (v.trim()) {
              setTask(t.id, { title: v });
              queueEdit(t.id, { title: v });
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          onBlur={(e) => {
            flushEdit(t.id);
            if (!e.currentTarget.value.trim()) e.currentTarget.value = task(t.id)?.title ?? "";
          }}
        />
        <div className="d-f d-date">
          <span className="d-k">日付</span>
          <div className="d-v">
            <div className="seg">
              {seg.map(([x, l]) => (
                <button key={x} type="button" className={(k === x ? "is" : "") + (x === "pick" && k === "pick" && over ? " red" : "")} onClick={() => onSeg(t, x)}>
                  {l}
                </button>
              ))}
            </div>
            {ui.cal && calendar(t, ui.cal)}
          </div>
        </div>
        <div className="d-f d-rep">
          <span className="d-k">繰り返し</span>
          <div className="d-v">
            <button type="button" className={"d-val" + (ui.repOpen ? " open" : "")} onClick={() => setUi((u) => ({ ...u, repOpen: !u.repOpen }))}>
              {rep ? repText(rep) : "なし"}
            </button>
            {ui.repOpen && (
              <>
                <div className="opts">
                  {REPS.map(([x, l]) => (
                    <button key={x} type="button" className={x === cur || (x === "custom" && cur === "every") ? "is" : ""} onClick={() => onRep(t, x)}>
                      {l}
                    </button>
                  ))}
                </div>
                {rep?.k === "every" && (
                  <div className="cust">
                    <button type="button" aria-label="減らす" onClick={() => change(t, { repeat: formatRep({ ...rep, n: Math.max(1, rep.n - 1) }) })}>
                      −
                    </button>
                    <span>{rep.n}</span>
                    <button type="button" aria-label="増やす" onClick={() => change(t, { repeat: formatRep({ ...rep, n: Math.min(999, rep.n + 1) }) })}>
                      ＋
                    </button>
                    {(Object.entries(UNIT) as [Unit, string][]).map(([u, l]) => (
                      <button key={u} type="button" className={rep.u === u ? "is" : ""} onClick={() => change(t, { repeat: formatRep({ ...rep, u }) })}>
                        {l}
                      </button>
                    ))}
                    <span>ごと</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        <div className="d-f d-list">
          <span className="d-k">リスト</span>
          <div className="d-v">
            <div className="opts">
              {lists.map((l) => (
                <button key={l.id} type="button" className={t.list_id === l.id ? "is" : ""} onClick={() => change(t, { list_id: t.list_id === l.id ? null : l.id })}>
                  {l.name}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="d-f d-note">
          <span className="d-k">メモ</span>
          <div className="d-v">
            <textarea
              key={"note" + t.id}
              className="note"
              rows={1}
              placeholder="メモ"
              aria-label="メモ"
              defaultValue={t.note}
              readOnly={ro}
              onInput={(e) => {
                const el = e.currentTarget;
                autosize(el);
                setTask(t.id, { note: el.value });
                queueEdit(t.id, { note: el.value });
              }}
              onBlur={() => flushEdit(t.id)}
            />
          </div>
        </div>
        <div className="d-f d-subs">
          <span className="d-k">サブタスク</span>
          <div className="d-v">
            {subs.length > 0 && <ul className="subs">{subs.map(subItem)}</ul>}
            <input className="sadd" placeholder="サブタスクを追加" enterKeyHint="enter" aria-label="サブタスクを追加" readOnly={ro} onKeyDown={(e) => onEnter(e, (v, el) => addSub(t, v, el))} />
          </div>
        </div>
        <div className="d-acts">
          <button type="button" className="done-b" onClick={() => void completeRow(t, null, "ring")}>
            完了
          </button>
          <button type="button" className="del-b" onClick={() => void deleteTask(t)}>
            削除
          </button>
        </div>
      </div>
    );
  }

  const shownTask = ui.shown ? data.tasks.find((t) => t.id === ui.shown) : undefined;
  const [, tm, td] = today.split("-").map(Number);

  return (
    <div id="app" className="vb" ref={appRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>
      <div className="view">
        <div className={"track" + (ui.screen === "lists" ? " at-lists" : "")}>
          <section className="pane p-today" data-p="today">
            <header className="ph">
              <h1 className="pt">今日</h1>
              <p className="pd">{`${tm}月${td}日 ${WD[weekday(today)]}曜日`}</p>
            </header>
            <div className="scroll">
              <div className="content">{todayContent()}</div>
            </div>
            <form className="entry" autoComplete="off" onSubmit={addToday}>
              <input className="ein" placeholder="タスクを追加" enterKeyHint="enter" aria-label="タスクを追加" readOnly={offline} />
            </form>
          </section>
          <section className="pane p-lists" data-p="lists">
            <header className="ph">
              <h1 className="pt">すべて</h1>
            </header>
            <div className="scroll">
              <div className="content">{listsContent()}</div>
            </div>
            <form className="entry e-search" autoComplete="off" onSubmit={(e) => e.preventDefault()}>
              <input className="sin" type="search" placeholder="検索" aria-label="検索" onInput={(e) => setUi((u) => ({ ...u, q: (e.target as HTMLInputElement).value, adding: null }))} />
            </form>
          </section>
        </div>
      </div>
      <nav className="tabs">
        {(["today", "lists"] as Pane[]).map((s) => (
          <button key={s} type="button" aria-current={ui.screen === s} onClick={() => void go(s)}>
            {SCR[s]}
          </button>
        ))}
      </nav>
      <div className={"undo" + (undo.on ? " on" : "")}>
        <span className="u-t">{undo.text}</span>
        {undo.can && (
          <button type="button" className="u-b" onClick={doUndo}>
            取り消す
          </button>
        )}
      </div>
      <div className="scrim" hidden ref={scrimRef} />
      <div className="dt" hidden ref={dtRef}>
        <div className="grip">
          <i />
        </div>
        <button type="button" className="x" onClick={() => void closeDetail()}>
          閉じる
        </button>
        <div className="s-body">{shownTask && detail(shownTask)}</div>
      </div>
    </div>
  );
}
