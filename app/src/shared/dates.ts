// 日付は 'YYYY-MM-DD' の文字列で持つ（時刻は付けない。設計.md「日付」）。計算は UTC の 0 時の Date で行い、時差の影響を受けないようにする。

export type Ymd = string;

export const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

export function toDate(s: Ymd): Date {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

export function fromDate(x: Date): Ymd {
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, "0")}-${String(x.getUTCDate()).padStart(2, "0")}`;
}

/** 端末の暦での今日 */
export function localToday(now: Date = new Date()): Ymd {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function addDays(s: Ymd, n: number): Ymd {
  const x = toDate(s);
  x.setUTCDate(x.getUTCDate() + n);
  return fromDate(x);
}

/** b から見た a の日数（a が b の翌日なら 1） */
export function diffDays(a: Ymd, b: Ymd): number {
  return Math.round((toDate(a).getTime() - toDate(b).getTime()) / 864e5);
}

export function weekday(s: Ymd): number {
  return toDate(s).getUTCDay();
}

export function monthOf(s: Ymd): number {
  return toDate(s).getUTCMonth();
}

export function dayOf(s: Ymd): number {
  return toDate(s).getUTCDate();
}

/** n か月先の day 日（その月に無い日は月末） */
export function addMonths(s: Ymd, n: number, day: number): Ymd {
  const x = toDate(s);
  const y = x.getUTCFullYear();
  const m = x.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return fromDate(new Date(Date.UTC(y, m, Math.min(day, last))));
}

/** 今週末（土曜。今日が土曜なら今日） */
export function weekend(today: Ymd): Ymd {
  return addDays(today, (6 - weekday(today) + 7) % 7);
}
