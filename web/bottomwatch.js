// 形成中の底固めのパターンを、裏で全銘柄について調べて、画面のいちばん上の帯と、左上の銘柄の一覧の印に出す。
// 調べる足: 円建ての全銘柄（ステーブルコインを除く）の4時間足・日足。ウォッチの銘柄は1時間足も（1時間足は取る量が多いので）。
// 足はチャートと同じ600本・確定した足だけで、チャートの「底固め」と同じもの（bottoms.active。重なるものは1つ・スコアの高い3つまで）のうち形成中のもの。
// 15分ごとに調べ直す（取り置きがあれば直近の数本だけを取る）。参考の表示で、判定には使わない。

import { getCandles } from "./cache.js";
import { HISTORY_N, TF_SEC } from "./datafeed.js";
import { detectAll, active, scoreAt, knownAt, FORMING, NAMES, SCORE } from "./bottoms.js";
import { symbolsOf } from "./scan.js";
import { S } from "./state.js";
import { $, el, pairName } from "./dom.js";

export const ALL_TFS = ["4h", "1d"];
export const WATCH_TFS = ["1h"];
export const TF_SHORT = { "1h": "1時間", "4h": "4時間", "1d": "日足" };
const FRESH_MS = 15 * 60 * 1000;
const TF_ORDER = ["1h", "4h", "1d"];

/** 足（確定していない最後の足を含んでよい）から、いま形成中のパターン [{kind, score}]（スコアの高い順） */
export function formingOf(candles, tf, nowSec = Date.now() / 1000) {
  const n = candles.length;
  if (n < 31) return [];
  const closed = candles[n - 1].time + TF_SEC[tf] > nowSec ? n - 1 : n;
  const last = closed - 1;
  return active(detectAll(candles.slice(0, closed), tf), last)
    .filter((g) => knownAt(g, last) === FORMING)
    .map((g) => ({ kind: g.kind, score: scoreAt(g, last) }))
    .sort((a, b) => b.score - a.score);
}

/** 調べる「銘柄×足」（ウォッチの銘柄を先に） */
export function jobsOf(pairs, watch) {
  const all = symbolsOf(pairs);
  const w = watch.filter((p) => all.includes(p));
  const rest = all.filter((p) => !w.includes(p));
  return [...w.flatMap((p) => [...WATCH_TFS, ...ALL_TFS].map((tf) => [p, tf])), ...rest.flatMap((p) => ALL_TFS.map((tf) => [p, tf]))];
}

/** 見つかったもの {"pair|tf": [{kind, score}]} -> 並べた一覧 [{pair, tf, kind, score}]（ウォッチの銘柄 → スコアの高い順） */
export function listOf(found, watch = []) {
  const out = [];
  for (const [k, gs] of Object.entries(found)) {
    const [pair, tf] = k.split("|");
    for (const g of gs) out.push({ pair, tf, ...g });
  }
  const w = (p) => (watch.includes(p) ? 0 : 1);
  return out.sort((a, b) => w(a.pair) - w(b.pair) || b.score - a.score || (a.pair < b.pair ? -1 : a.pair > b.pair ? 1 : 0) || TF_ORDER.indexOf(a.tf) - TF_ORDER.indexOf(b.tf));
}

/** 銘柄の一覧に付ける印（形成中がある時間足）。無ければ "" */
export function markOf(found, pair) {
  const tfs = TF_ORDER.filter((tf) => (found[`${pair}|${tf}`] || []).length);
  return tfs.length ? `▲底 ${tfs.map((tf) => TF_SHORT[tf]).join("・")}` : "";
}

let found = {};
let running = false;
let openChart = () => {};
let onChange = () => {};

export const foundNow = () => found;

function renderBand() {
  const band = $("btBand");
  const list = listOf(found, S.watch);
  band.hidden = !list.length;
  if (!list.length) return;
  band.replaceChildren(
    el("span", { className: "btb-title", text: `形成中の底固め（${list.length}）` }),
    ...list.map((x) => el("button", {
      type: "button", className: "btb-chip",
      title: `${pairName(x.pair)} ${TF_SHORT[x.tf]} ${NAMES[x.kind]} スコア ${x.score}（押すとチャートを開く）`,
      text: `${x.score >= SCORE.threshold ? "★" : ""}${pairName(x.pair).replace("/JPY", "")} ${TF_SHORT[x.tf]} ${NAMES[x.kind]} ${x.score}`,
      onclick: () => openChart(x.pair, x.tf),
    })),
  );
}

/** 全部を調べ直す（走っている間は重ねない）。1件終わるたびに表示を更新する */
export async function sweep() {
  if (running || !S.tickers.length) return;
  running = true;
  try {
    const jobs = jobsOf(S.tickers.map((t) => t.pair), S.watch);
    const keep = new Set(jobs.map(([p, tf]) => `${p}|${tf}`));
    for (const k of Object.keys(found)) if (!keep.has(k)) delete found[k];
    await Promise.all(jobs.map(async ([pair, tf]) => {
      try {
        const c = await getCandles(pair, tf, HISTORY_N, FRESH_MS);
        const f = formingOf(c, tf);
        const k = `${pair}|${tf}`;
        const was = JSON.stringify(found[k] || []);
        if (f.length) found[k] = f;
        else delete found[k];
        if (JSON.stringify(f) !== was) {
          renderBand();
          onChange();
        }
      } catch {
        // 取れなかった銘柄は、前の結果のまま（次の回にやり直す）
      }
    }));
  } finally {
    running = false;
  }
}

/** open(pair, tf): チャートを開く。changed(): 印が変わったとき（銘柄の一覧を書き直す） */
export function initBottomWatch(open, changed) {
  openChart = open;
  onChange = changed;
  renderBand();
  setInterval(sweep, FRESH_MS);
}
