// 繰り返し（設計.md「繰り返し」「データ」の repeat 列）。並びはリマインダーと同じ。
// 文字列の形: daily / weekdays / weekends / weekly:1,4 / biweekly:1 / monthly:25 / monthly3:25 / monthly6:25 / yearly:11-30 / every:3d（d w m y）
import { addDays, addMonths, dayOf, diffDays, monthOf, weekday, type Ymd } from "./dates.ts";

export type Unit = "d" | "w" | "m" | "y";
export type Rep =
  | { k: "daily" | "weekdays" | "weekends" }
  | { k: "weekly" | "biweekly"; days: number[] }
  | { k: "monthly" | "monthly3" | "monthly6"; day: number }
  | { k: "yearly"; m: number; day: number }
  | { k: "every"; n: number; u: Unit };

export const REPEAT_RE = /^(daily|weekdays|weekends|(weekly|biweekly):[0-6](,[0-6])*|monthly[36]?:\d{1,2}|yearly:\d{1,2}-\d{1,2}|every:\d{1,3}[dwmy])$/;

export const WD = "日月火水木金土";
export const UNIT: Record<Unit, string> = { d: "日", w: "週間", m: "か月", y: "年" };

export function parseRep(s: string | null): Rep | null {
  if (!s || !REPEAT_RE.test(s)) return null;
  const [k, v = ""] = s.split(":") as [string, string?];
  switch (k) {
    case "daily":
    case "weekdays":
    case "weekends":
      return { k };
    case "weekly":
    case "biweekly":
      return { k, days: v.split(",").map(Number) };
    case "monthly":
    case "monthly3":
    case "monthly6":
      return { k, day: Number(v) };
    case "yearly": {
      const [m, d] = v.split("-").map(Number) as [number, number];
      return { k, m: m - 1, day: d };
    }
    case "every":
      return { k, n: Number(v.slice(0, -1)), u: v.slice(-1) as Unit };
  }
  return null;
}

export function formatRep(r: Rep): string {
  switch (r.k) {
    case "daily":
    case "weekdays":
    case "weekends":
      return r.k;
    case "weekly":
    case "biweekly":
      return `${r.k}:${r.days.join(",")}`;
    case "monthly":
    case "monthly3":
    case "monthly6":
      return `${r.k}:${r.day}`;
    case "yearly":
      return `yearly:${r.m + 1}-${r.day}`;
    case "every":
      return `every:${r.n}${r.u}`;
  }
}

export function repText(r: Rep): string {
  switch (r.k) {
    case "daily":
      return "毎日";
    case "weekdays":
      return "平日";
    case "weekends":
      return "週末";
    case "weekly":
      return "毎週 " + r.days.map((d) => WD[d]).join("・");
    case "biweekly":
      return "隔週 " + WD[r.days[0] ?? 0];
    case "monthly":
      return `毎月 ${r.day}日`;
    case "monthly3":
      return `3か月ごと ${r.day}日`;
    case "monthly6":
      return `6か月ごと ${r.day}日`;
    case "yearly":
      return `毎年 ${r.m + 1}月${r.day}日`;
    case "every":
      return `${r.n}${UNIT[r.u]}ごと`;
  }
}

export type RepKey = "none" | "daily" | "weekdays" | "weekends" | "weekly" | "biweekly" | "monthly" | "monthly3" | "monthly6" | "yearly" | "custom";
export const REPS: [RepKey, string][] = [
  ["none", "なし"],
  ["daily", "毎日"],
  ["weekdays", "平日"],
  ["weekends", "週末"],
  ["weekly", "毎週"],
  ["biweekly", "隔週"],
  ["monthly", "毎月"],
  ["monthly3", "3か月ごと"],
  ["monthly6", "6か月ごと"],
  ["yearly", "毎年"],
  ["custom", "カスタム"],
];

/** 選んだ種類の繰り返しを、日付 x に合わせて作る */
export function mkRep(k: Exclude<RepKey, "none">, x: Ymd): Rep {
  switch (k) {
    case "weekly":
    case "biweekly":
      return { k, days: [weekday(x)] };
    case "monthly":
    case "monthly3":
    case "monthly6":
      return { k, day: dayOf(x) };
    case "yearly":
      return { k, day: dayOf(x), m: monthOf(x) };
    case "custom":
      return { k: "every", n: 3, u: "d" };
    default:
      return { k };
  }
}

/** x の次の回 */
export function step(r: Rep, x: Ymd): Ymd {
  let y = x;
  const nx = () => (y = addDays(y, 1));
  switch (r.k) {
    case "daily":
      return addDays(x, 1);
    case "weekdays":
      do nx();
      while (weekday(y) === 0 || weekday(y) === 6);
      return y;
    case "weekends":
      do nx();
      while (weekday(y) !== 0 && weekday(y) !== 6);
      return y;
    case "weekly":
      if (!r.days.length) return addDays(x, 7);
      do nx();
      while (!r.days.includes(weekday(y)));
      return y;
    case "biweekly":
      return addDays(x, 14);
    case "monthly":
      return addMonths(x, 1, r.day);
    case "monthly3":
      return addMonths(x, 3, r.day);
    case "monthly6":
      return addMonths(x, 6, r.day);
    case "yearly":
      return addMonths(x, 12, r.day);
    case "every":
      if (r.u === "d" || r.u === "w") return addDays(x, r.n * (r.u === "w" ? 7 : 1));
      return addMonths(x, r.n * (r.u === "y" ? 12 : 1), dayOf(x));
  }
}

/** 完了したときの次の日付（今日より後になるまで進める） */
export function nextOcc(r: Rep, date: Ymd | null, today: Ymd): Ymd {
  let x = date ?? today;
  let guard = 0;
  do x = step(r, x);
  while (diffDays(x, today) <= 0 && ++guard < 5000);
  return x;
}
