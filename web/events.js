// 重要な予定（米国の金利発表・消費者物価指数）。chartapp の events.py と同じ日程と時刻の計算（tests/parity.html で突き合わせる）。
// 値動きが大きくなりやすい発表を、前もって知るための参考表示。判定のスコアには使わない。
// 日程は chartapp の events.py の FOMC_DAYS・CPI_DAYS と同じものを書き写している。あちらを書き足したら、ここも同じにする。
// （PC版で自分で足した予定は、この端末には無いので出ない）

export const CHECKED = "2026年11月";
export const FOMC_NAME = "米国の政策金利の発表（FOMC）";
export const CPI_NAME = "米国の消費者物価指数（CPI）の発表";
export const FOMC_DAYS = ["2026-12-09", "2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-10-27", "2027-11-17"];
export const CPI_DAYS = ["2026-12-10", "2027-01-13", "2027-02-11", "2027-03-10", "2027-04-13", "2027-05-12", "2027-06-10", "2027-07-14", "2027-08-11", "2027-09-14", "2027-10-14"];
export const SOON_SEC = 24 * 3600; // これより近いものは目立たせる（PC版が通知するのと同じ、発表の24時間前から）

/** その年・月の第 n 日曜日（日付の数字） */
function nthSunday(year, month, n) {
  const wd = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=日曜
  return 1 + ((7 - wd) % 7) + 7 * (n - 1);
}

/** 米国東部時間の日付と時刻 -> UNIX秒（夏時間は、3月の第2日曜から11月の第1日曜の前日まで） */
export function eastern(day, hour, minute = 0) {
  const [y, m, d] = day.split("-").map(Number);
  const key = m * 100 + d;
  const summer = key >= 300 + nthSunday(y, 3, 2) && key < 1100 + nthSunday(y, 11, 1);
  const off = summer ? 4 : 5;
  return Date.UTC(y, m - 1, d, hour + off, minute) / 1000;
}

export function builtin() {
  return [
    ...FOMC_DAYS.map((d) => ({ id: `fomc:${d}`, ts: eastern(d, 14), name: FOMC_NAME })),
    ...CPI_DAYS.map((d) => ({ id: `cpi:${d}`, ts: eastern(d, 8, 30), name: CPI_NAME })),
  ];
}

/** これからの予定（早い順） */
export function upcoming(now = Date.now() / 1000, limit = 0) {
  const out = builtin().filter((e) => e.ts > now).sort((a, b) => a.ts - b.ts || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return limit ? out.slice(0, limit) : out;
}

/** 「12/18（木）4:00」のような日本時間の文字 */
export function jstWhen(ts) {
  const d = new Date((ts + 9 * 3600) * 1000);
  const wd = "日月火水木金土"[d.getUTCDay()];
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${wd}）${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** 残りの時間の文字 */
export function untilText(sec) {
  if (sec < 3600) return `あと${Math.max(1, Math.round(sec / 60))}分`;
  if (sec < 48 * 3600) return `あと${Math.round(sec / 3600)}時間`;
  return `あと${Math.floor(sec / 86400)}日`;
}
