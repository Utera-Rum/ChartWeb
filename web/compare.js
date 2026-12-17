// 銘柄の値動きを％で比べる（chartapp の compare_symbols.py と同じ計算）。ウォッチの「比べる」で、先頭の8銘柄を重ねて描く。
// 選んだ期間の最初の足を0%として、各銘柄の終値の変化を、どの銘柄にもある時刻でそろえる。参考の表示で、判定には使わない。

import { getCandles } from "./cache.js";
import { S, saveStore } from "./state.js";
import { $, el, pairName, tone, signed } from "./dom.js";

// [キー, 表示名, 時間足, 本数]
export const PERIODS = [["1w", "1週間", "1h", 168], ["1m", "1か月", "4h", 180], ["3m", "3か月", "1d", 91], ["1y", "1年", "1d", 365]];
export const MAX_SYMBOLS = 8;
const COLORS = ["#42a5f5", "#ffb74d", "#26a69a", "#ef5350", "#ab47bc", "#ffd54f", "#80cbc4", "#f06292"];
const JST = 9 * 3600;
const FRESH_MS = 60 * 1000;

export const periodOf = (key) => PERIODS.find((p) => p[0] === key) || PERIODS[1];

/** frames: {銘柄: [{time, close}]} -> {times, changes: {銘柄: [％]}, dropped}（Python版の align と同じ） */
export function align(frames, bars) {
  const series = new Map();
  const dropped = [];
  for (const [sym, rows] of Object.entries(frames)) {
    const d = new Map();
    for (const r of rows || []) if (r.close > 0 && Number.isFinite(r.close)) d.set(r.time, r.close);
    if (d.size >= 2) series.set(sym, d);
    else dropped.push(sym);
  }
  if (!series.size) return { times: [], changes: {}, dropped };
  // 上場して日が浅い銘柄があると、全体の期間が短くなる。ほかの銘柄の半分に満たないものは外す
  const longest = Math.max(...[...series.values()].map((d) => Math.min(d.size, bars)));
  for (const [sym, d] of [...series]) {
    if (Math.min(d.size, bars) < longest / 2) {
      dropped.push(sym);
      series.delete(sym);
    }
  }
  const maps = [...series.values()];
  const common = [...maps[0].keys()].filter((t) => maps.every((d) => d.has(t))).sort((a, b) => a - b).slice(-bars);
  if (common.length < 2) return { times: [], changes: {}, dropped: [...dropped, ...series.keys()] };
  const changes = {};
  for (const [sym, d] of series) changes[sym] = common.map((t) => (d.get(t) / d.get(common[0]) - 1) * 100);
  return { times: common, changes, dropped };
}

/** [[銘柄, いまの変化率, 期間中の最大, 最小]]（変化率の大きい順） */
export function ranking(changes) {
  return Object.entries(changes)
    .map(([s, v]) => [s, v[v.length - 1], Math.max(...v), Math.min(...v)])
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

let chart = null;
let holder = null;
let lines = [];
let result = null; // {key, times, changes, dropped}
let busy = false;

function ensureChart() {
  if (chart) return;
  const LC = window.LightweightCharts;
  holder = el("div", { className: "chart cmp" });
  chart = LC.createChart(holder, {
    autoSize: true,
    layout: { background: { color: "#131722" }, textColor: "#d1d4dc", fontSize: 11 },
    grid: { vertLines: { color: "#1e222d" }, horzLines: { color: "#1e222d" } },
    rightPriceScale: { borderColor: "#2a2e39" },
    timeScale: { borderColor: "#2a2e39", timeVisible: true, secondsVisible: false },
    localization: { priceFormatter: (v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%` },
  });
}

const pairsOf = () => S.watch.slice(0, MAX_SYMBOLS);
const keyOf = () => `${S.cmpPeriod}|${pairsOf().join(",")}`;

/** 「比べる」の中身（期間・重ねた折れ線・順位） */
export function renderCompare(box, openChart) {
  ensureChart();
  const sel = el("select", { "aria-label": "期間", onchange: (e) => {
    S.cmpPeriod = e.target.value;
    saveStore();
    renderCompare(box, openChart);
    refreshCompare(() => renderCompare(box, openChart));
  } }, ...PERIODS.map(([k, label]) => el("option", { value: k, text: label })));
  sel.value = S.cmpPeriod;
  const [, plabel, tf] = periodOf(S.cmpPeriod);
  const head = el("div", { className: "toolbar" }, el("label", {}, "期間 ", sel), el("span", { className: "muted", text: `${tf === "1h" ? "1時間足" : tf === "4h" ? "4時間足" : "日足"}・先頭の${MAX_SYMBOLS}銘柄まで` }));
  const parts = [head, holder];
  const ok = result && result.key === keyOf();
  for (const l of lines) chart.removeSeries(l);
  lines = [];
  if (ok && result.times.length) {
    const order = Object.keys(result.changes);
    order.forEach((sym, k) => {
      const s = chart.addLineSeries({ color: COLORS[k % COLORS.length], lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: pairName(sym).replace("/JPY", "") });
      s.setData(result.times.map((t, i) => ({ time: t + JST, value: result.changes[sym][i] })));
      lines.push(s);
    });
    chart.timeScale().fitContent();
    const colorOf = (sym) => COLORS[order.indexOf(sym) % COLORS.length];
    const rows = ranking(result.changes).map(([sym, now, hi, lo]) => el("li", {},
      el("button", { type: "button", className: "wmain cmp-row", onclick: () => openChart(sym, tf) },
        el("span", { className: "wname" }, el("b", { style: { color: colorOf(sym) }, text: pairName(sym) })),
        el("span", { className: `wprice ${tone(now)}`, text: `${signed(now, 1)}%` }),
        el("small", { className: "muted", text: `最大 ${signed(hi, 1)}%・最小 ${signed(lo, 1)}%` }))));
    parts.push(el("p", { className: "muted", text: `${plabel}の最初の足を0%として、終値の変化を重ねています。` }), el("ul", { className: "wlist" }, ...rows));
    if (result.dropped.length) parts.push(el("p", { className: "muted", text: `比べられなかった銘柄（足が少ない・上場して日が浅い）: ${result.dropped.map(pairName).join("、")}` }));
  } else {
    parts.push(el("p", { className: "muted", text: busy ? "読み込み中…" : ok ? "比べられる期間がありませんでした。" : "読み込み中…" }));
  }
  box.replaceChildren(...parts);
}

/** 先頭の8銘柄の足を取り（取り置きがあれば使い）、そろえ直す。終わったら done() */
export async function refreshCompare(done) {
  if (busy) return;
  busy = true;
  const key = keyOf();
  const [, , tf, bars] = periodOf(S.cmpPeriod);
  try {
    const frames = {};
    await Promise.all(pairsOf().map(async (p) => {
      try {
        frames[p] = await getCandles(p, tf, bars, FRESH_MS);
      } catch {
        frames[p] = [];
      }
    }));
    const ordered = Object.fromEntries(pairsOf().map((p) => [p, frames[p]]));
    if (key === keyOf()) result = { key, ...align(ordered, bars) };
  } finally {
    busy = false;
  }
  done?.();
}
