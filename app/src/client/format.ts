// 日付の書き方（設計.md「見た目」：「今日」「明日」「昨日」「金曜日」「11月25日」。括弧は使わない）。見本 B の rel・fDate・fLong と同じ。
import { diffDays, localToday, toDate, type Ymd } from "../shared/dates.ts";
import { WD } from "../shared/repeat.ts";

const md = (s: Ymd) => {
  const x = toDate(s);
  return [x.getUTCMonth() + 1, x.getUTCDate(), x.getUTCDay()] as const;
};

export const fDate = (s: Ymd) => {
  const [m, d] = md(s);
  return `${m}月${d}日`;
};
export const fLong = (s: Ymd) => `${fDate(s)} ${WD[md(s)[2]]}曜日`;
export const fShort = (s: Ymd) => {
  const [m, d] = md(s);
  return `${m}/${d}`;
};

export function rel(s: Ymd, today: Ymd, long = false): string {
  const n = diffDays(s, today);
  if (n === 0) return "今日";
  if (n === 1) return "明日";
  if (n === -1) return "昨日";
  if (n > 1 && n < 7) return WD[md(s)[2]] + (long ? "曜日" : "曜");
  return long ? fDate(s) : fShort(s);
}

/** 完了した日時（UTC の ISO）を、端末の暦の日付にする */
export const doneDay = (iso: string): Ymd => localToday(new Date(iso));
