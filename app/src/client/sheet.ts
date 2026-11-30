// iPhone の詳細：下から出す面。半分 → 引き上げると全部 → 下げると閉じる（見本 B の makeSheet と同じ）。
export const EASE = "cubic-bezier(.22,.8,.24,1)";
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Sheet = { open(): void; close(): Promise<void> };

export function makeSheet(el: HTMLElement, scrim: HTMLElement, isPC: () => boolean, onClosed: () => void): Sheet {
  let pos = 0;
  const H = () => el.offsetHeight;
  const HALF = () => Math.round(H() * 0.36);
  const body = el.querySelector<HTMLElement>(".s-body")!;
  function set(y: number, ms?: number) {
    const o = Math.max(0, Math.min(1, 1 - y / H()));
    if (ms) {
      el.animate([{ transform: getComputedStyle(el).transform }, { transform: `translateY(${y}px)` }], { duration: ms, easing: EASE });
      scrim.animate([{ opacity: getComputedStyle(scrim).opacity }, { opacity: o }], { duration: ms, easing: EASE });
    }
    pos = y;
    el.style.transform = `translateY(${y}px)`;
    scrim.style.opacity = String(o);
    el.classList.toggle("full", y < 2);
  }
  function open() {
    el.hidden = false;
    scrim.hidden = false;
    body.scrollTop = 0;
    el.style.transform = `translateY(${H()}px)`;
    scrim.style.opacity = "0";
    requestAnimationFrame(() => set(HALF(), 440));
  }
  async function close() {
    set(H(), 300);
    await wait(300);
    el.hidden = true;
    scrim.hidden = true;
    onClosed();
  }
  scrim.addEventListener("click", () => void close());
  let y0: number | null = null,
    start = 0,
    pid: number | null = null,
    moved = false,
    t0 = 0,
    ly = 0,
    v = 0;
  el.addEventListener("pointerdown", (e) => {
    if (isPC() || (e.target as Element).closest("input,textarea")) return;
    if (el.classList.contains("full") && body.contains(e.target as Node) && body.scrollTop > 0) return;
    y0 = e.clientY;
    start = pos;
    pid = e.pointerId;
    moved = false;
    t0 = performance.now();
    ly = e.clientY;
    v = 0;
  });
  el.addEventListener("pointermove", (e) => {
    if (y0 === null || e.pointerId !== pid) return;
    const dy = e.clientY - y0;
    if (!moved && Math.abs(dy) < 7) return;
    if (!moved && el.classList.contains("full") && dy < 0 && body.contains(e.target as Node)) {
      y0 = null;
      return;
    }
    moved = true;
    el.setPointerCapture(pid!);
    const now = performance.now();
    v = (e.clientY - ly) / Math.max(1, now - t0);
    t0 = now;
    ly = e.clientY;
    let y = start + dy;
    if (y < 0) y = y / 3;
    pos = y;
    el.style.transform = `translateY(${y}px)`;
    scrim.style.opacity = String(Math.max(0, 1 - y / H()));
  });
  const up = (e: PointerEvent) => {
    if (y0 === null || e.pointerId !== pid) return;
    y0 = null;
    if (!moved) return;
    const proj = pos + v * 180,
      pts = [0, HALF(), H()],
      to = pts.reduce((a, b) => (Math.abs(b - proj) < Math.abs(a - proj) ? b : a));
    if (to === H()) void close();
    else set(to, 340);
  };
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  return { open, close };
}

/** 行を縦に広げて出す・畳んで消す（見本の grow・shrink） */
export function grow(el: Element | null, ms = 300): Promise<void> {
  if (!(el instanceof HTMLElement)) return Promise.resolve();
  const h = el.scrollHeight;
  el.style.overflow = "hidden";
  return el.animate([{ height: "0px", opacity: 0 }, { height: h + "px", opacity: 1 }], { duration: ms, easing: EASE }).finished.then(() => {
    el.style.overflow = "";
  });
}
export function shrink(el: Element | null, ms = 280): Promise<Animation | null> {
  if (!(el instanceof HTMLElement)) return Promise.resolve(null);
  el.style.overflow = "hidden";
  const a = el.animate([{ height: el.offsetHeight + "px", opacity: 1 }, { height: "0px", opacity: 0 }], { duration: ms, easing: EASE, fill: "forwards" });
  return a.finished;
}
