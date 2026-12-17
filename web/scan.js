// 全銘柄のスキャン（chartapp の scanner.py と同じ考え方）。bitbank の円建ての銘柄すべてに、いまの判定の設定を当てて並べる。
// スコアは、ほかの画面と同じく「確定した足」で出す（PC版のスキャンは形成中の足を含む）。底固めのパターンが出ている銘柄も分かる。
// 押したときだけ取りに行く（数十銘柄で数十秒。同時に3件まで）。結果は参考で、売買の勧めではない。

import { compute } from "./indicators.js";
import { evaluate, verdict, lastSignal } from "./signals.js";
import { TF_SEC, fetchTickers } from "./datafeed.js";
import { detectAll, active, scoreAt, knownAt, CONFIRMED, NAMES as BT_NAMES, SCORE as BT_SCORE } from "./bottoms.js";
import { getCandles } from "./cache.js";
import { S, saveStore } from "./state.js";
import { $, el, pairName, tone, signed, price } from "./dom.js";

export const SCAN_TFS = [["1h", "1時間"], ["4h", "4時間"], ["1d", "日足"]];
export const FILTERS = [["all", "すべて"], ["buy", "買い寄り以上だけ"], ["sell", "売り寄り以下だけ"], ["bottom", "底固めが出ているものだけ"]];
export const SORTS = [["score_desc", "スコアの高い順"], ["score_asc", "スコアの低い順"], ["change_desc", "前の足からの上昇が大きい順"], ["change_asc", "前の足からの下落が大きい順"], ["name", "銘柄の名前順"]];
const STABLES = new Set(["USDT", "USDC", "DAI", "BUSD", "FDUSD", "TUSD", "USDP", "PYUSD", "USDD", "USDE", "USDS", "RLUSD", "JPYC", "EURC", "EURT", "AEUR", "GUSD", "LUSD", "FRAX", "CRVUSD"]);
const BARS = 300; // 200MAが出る本数（PC版と同じ）
const FRESH_MS = 60 * 1000;

let rows = []; // [{pair, ...} or {pair, error}]
let running = false;
let stopping = false;
let scannedTf = null;
let openChart = () => {};

/** スキャンする銘柄: 円建てで、ステーブルコインでないもの（名前順） */
export function symbolsOf(pairs) {
  return [...new Set(pairs)].filter((p) => /_jpy$/.test(p) && !STABLES.has(p.split("_")[0].toUpperCase())).sort();
}

/** 1銘柄の行（確定した足のスコア・直近のシグナル・底固めのパターン） */
export function scanRow(candles, tf, params, nowSec = Date.now() / 1000) {
  const n = candles.length;
  if (n < 30) return null;
  const closed = candles[n - 1].time + TF_SEC[tf] > nowSec ? n - 1 : n;
  const d = compute(candles);
  const ev = evaluate(d, params);
  const score = ev.score[closed - 1];
  const ls = lastSignal(ev, closed);
  const last = closed - 1;
  const bt = active(detectAll(candles.slice(0, closed), tf), last).map((g) => ({ kind: g.kind, done: knownAt(g, last) === CONFIRMED, score: scoreAt(g, last) }));
  bt.sort((a, b) => b.score - a.score);
  return {
    last: candles[n - 1].close, change: (candles[n - 1].close / candles[n - 2].close - 1) * 100, score, ...verdict(score, params),
    signal: ls ? { dir: ls.dir, ago: closed - 1 - ls.index } : null, bottoms: bt,
  };
}

/** 表示する行（取れなかったものは最後。PC版の scanner.arrange と同じ並べ方＋底固めの絞り込み） */
export function arrange(list, flt = "all", sort = "score_desc") {
  let ok = list.filter((r) => !r.error);
  const bad = list.filter((r) => r.error);
  if (flt === "buy") ok = ok.filter((r) => r.score > 0);
  else if (flt === "sell") ok = ok.filter((r) => r.score < 0);
  else if (flt === "bottom") ok = ok.filter((r) => r.bottoms.length);
  const by = (...keys) => (a, b) => {
    for (const k of keys) {
      const x = k(a);
      const y = k(b);
      if (x < y) return -1;
      if (x > y) return 1;
    }
    return 0;
  };
  const nm = (r) => pairName(r.pair); // PC版と同じく「BTC/JPY」の形の名前で並べる
  const cmp = {
    score_desc: by((r) => -r.score, (r) => -r.change, nm),
    score_asc: by((r) => r.score, (r) => r.change, nm),
    change_desc: by((r) => -r.change, nm),
    change_asc: by((r) => r.change, nm),
    name: by(nm),
  }[sort];
  return [...ok].sort(cmp).concat(flt === "all" ? bad : []);
}

const scoreText = (s) => `${s > 0 ? "+" : ""}${s}`;

function row(r) {
  const tf = scannedTf;
  if (r.error) {
    return el("li", {}, el("button", { type: "button", className: "wmain", onclick: () => openChart(r.pair, tf) },
      el("span", { className: "wname" }, el("b", { text: pairName(r.pair) })), el("span", { className: "muted", text: r.error })));
  }
  const main = el("button", { type: "button", className: "wmain", onclick: () => openChart(r.pair, tf) },
    el("span", { className: "wname" }, el("b", { text: pairName(r.pair) }),
      el("small", { className: "muted", text: r.signal ? `直近: ${r.signal.dir > 0 ? "買い" : "売り"}（${r.signal.ago}本前）` : "シグナルなし" })),
    el("span", { className: "wprice" }, el("b", { text: price(r.last) }), el("small", { className: tone(r.change), text: `前の足 ${signed(r.change)}%` })),
    el("span", { className: "wjudge" }, el("span", { className: "pill", text: r.label, style: { background: r.color } }), el("small", { text: `スコア ${scoreText(r.score)}` })),
  );
  if (r.bottoms.length) {
    main.append(el("span", { className: "wpnl bt-tag", text: r.bottoms.map((b) => `${b.score >= BT_SCORE.threshold ? "★" : ""}${BT_NAMES[b.kind]}（${b.done ? "成立" : "形成中"}・${b.score}）`).join("　") }));
  }
  return el("li", {}, main);
}

export function renderScan() {
  const fill = (id, list, value) => {
    const sel = $(id);
    if (!sel.options.length) sel.replaceChildren(...list.map(([k, label]) => el("option", { value: k, text: label })));
    sel.value = value;
  };
  fill("scanTf", SCAN_TFS, S.scanTf);
  fill("scanFilter", FILTERS, S.scanFilter);
  fill("scanSort", SORTS, S.scanSort);
  $("scanBtn").textContent = running ? (stopping ? "止めています…" : "止める") : rows.length ? "もう一度スキャン" : "スキャンを始める";
  $("scanBtn").disabled = stopping;
  const box = $("scanBody");
  if (!rows.length) {
    box.replaceChildren(el("p", { className: "muted", text: running ? "取得中…" : "「スキャンを始める」を押すと、円建ての全銘柄を調べます（数十秒かかります）。" }));
    return;
  }
  const shown = arrange(rows, S.scanFilter, S.scanSort);
  const head = el("p", { className: "muted", text: `${SCAN_TFS.find(([k]) => k === scannedTf)?.[1] || scannedTf}・${rows.filter((r) => !r.error).length}銘柄${shown.length !== rows.length ? `（表示 ${shown.length}）` : ""}。行を押すとチャートを開きます。` });
  box.replaceChildren(head, shown.length ? el("ul", { className: "wlist" }, ...shown.map(row)) : el("p", { className: "muted", text: "条件に合う銘柄はありません。" }));
}

async function run() {
  if (running) {
    stopping = true;
    renderScan();
    return;
  }
  running = true;
  stopping = false;
  rows = [];
  scannedTf = S.scanTf;
  const tf = scannedTf;
  renderScan();
  try {
    if (!S.tickers.length) S.tickers = await fetchTickers();
    const pairs = symbolsOf(S.tickers.map((t) => t.pair));
    let done = 0;
    $("scanStatus").textContent = `0 / ${pairs.length}`;
    let next = 0;
    const one = async (pair) => {
      let r;
      try {
        const c = await getCandles(pair, tf, BARS, FRESH_MS);
        r = scanRow(c, tf, S.params);
        r = r ? { pair, ...r } : { pair, error: "足が足りません" };
      } catch (e) {
        r = { pair, error: `取得できません（${e.message}）` };
      }
      if (stopping || tf !== scannedTf) return;
      rows.push(r);
      done++;
      $("scanStatus").textContent = `${done} / ${pairs.length}`;
      renderScan();
    };
    const worker = async () => {
      while (!stopping && next < pairs.length) await one(pairs[next++]); // 止めたら、取りかかっていない銘柄は取らない
    };
    await Promise.all([worker(), worker(), worker()]); // 同時に3件まで（取引所の負担を抑える）
    $("scanStatus").textContent = stopping ? `止めました（${done} / ${pairs.length}）` : `${new Date().toLocaleTimeString("ja-JP")} に調べました（${done}銘柄）`;
  } catch (e) {
    $("scanStatus").textContent = `銘柄の一覧を取れませんでした: ${e.message}`;
  } finally {
    running = false;
    stopping = false;
    renderScan();
  }
}

export function initScan(open) {
  openChart = open;
  $("scanBtn").addEventListener("click", run);
  for (const [id, key] of [["scanTf", "scanTf"], ["scanFilter", "scanFilter"], ["scanSort", "scanSort"]]) {
    $(id).addEventListener("change", (e) => {
      S[key] = e.target.value;
      saveStore();
      renderScan();
    });
  }
  renderScan();
}
