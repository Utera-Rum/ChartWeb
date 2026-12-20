// ウォッチリスト（一覧／時間足を並べる）と、チャート画面の「時間足の並び」。
// スコアと判定は、チャート画面と同じく「確定した足」で出す。表示している画面の分だけ取りに行く。

import { compute } from "./indicators.js";
import { evaluate, verdict, activeRules } from "./signals.js";
import { SIGNALS } from "./edition.js";
import { TIMEFRAMES, TF_SEC } from "./datafeed.js";
import { direction } from "./tools.js";
import { getCandles, peek } from "./cache.js";
import { renderCompare, refreshCompare, MAX_SYMBOLS as CMP_MAX } from "./compare.js";
import { S, saveStore, MAX_WATCH } from "./state.js";
import { $, el, pairName, tone, signed, price, fmtYen, fmtYenSigned } from "./dom.js";

const BARS = 300; // 200MAが十分に出て、EMAの初期値の影響も消える本数
const FRESH_MS = 25 * 1000;
const STRIP_FRESH_MS = 55 * 1000;
export const MATRIX_TFS = [["15m", "15分"], ["1h", "1時間"], ["4h", "4時間"], ["1d", "日足"]];
export const MATRIX_MAX = 12;
const SPARK_BARS = 24;
const TF_LABEL = { "1m": "1分", "5m": "5分", "15m": "15分", "30m": "30分", "1h": "1時間", "4h": "4時間", "1d": "日足", "1w": "週足" };

const failed = new Set(); // 取れなかった "銘柄|足"
const memo = new WeakMap(); // 足の配列 -> {key, row}
let openChart = () => {};
let editing = false;
let busy = false;
let again = false;

/** 足と今の判定の設定から、一覧の1行分 */
export function watchRow(candles, tf, params, nowSec = Date.now() / 1000) {
  const n = candles.length;
  if (n < 2) return null;
  const d = compute(candles);
  const ev = evaluate(d, params);
  const closed = candles[n - 1].time + TF_SEC[tf] > nowSec ? n - 1 : n; // 最新の足が形成中なら除く
  if (closed < 1) return null;
  const score = ev.score[closed - 1];
  return {
    last: candles[n - 1].close,
    change: (candles[n - 1].close / candles[n - 2].close - 1) * 100,
    score,
    ...verdict(score, params),
    history: ev.score.slice(Math.max(0, closed - SPARK_BARS), closed),
    top: Math.max(1, activeRules(params).length),
  };
}

function rowOf(pair, tf) {
  const candles = peek(pair, tf, BARS);
  if (!candles) return null;
  const key = `${JSON.stringify(S.params)}|${Math.floor(Date.now() / 1000 / TF_SEC[tf])}`; // 設定が変わるか、足が確定したら計算し直す
  let hit = memo.get(candles);
  if (!hit || hit.key !== key) memo.set(candles, (hit = { key, row: watchRow(candles, tf, S.params) }));
  return hit.row;
}

/** スコアの推移の小さな折れ線（点線が0、右端がいま） */
function spark(history, top) {
  const NS = "http://www.w3.org/2000/svg";
  const W = 76;
  const H = 26;
  const node = (name, attrs) => {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };
  const svg = node("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: "spark", "aria-hidden": "true" });
  svg.append(node("line", { x1: 2, x2: W - 2, y1: H / 2, y2: H / 2, stroke: "#8b93a7", "stroke-dasharray": "2 3" }));
  if (history.length > 1) {
    const max = Math.max(top, ...history.map(Math.abs));
    const pts = history.map((v, i) => [2 + ((W - 6) * i) / (history.length - 1), H / 2 - (v / max) * (H / 2 - 3)]);
    const last = history[history.length - 1];
    const color = last > 0 ? "#26a69a" : last < 0 ? "#ef5350" : "#8b93a7";
    svg.append(node("polyline", { points: pts.map((p) => p.join(",")).join(" "), fill: "none", stroke: color, "stroke-width": 1.6 }));
    svg.append(node("circle", { cx: pts[pts.length - 1][0], cy: pts[pts.length - 1][1], r: 2.4, fill: color }));
  }
  return svg;
}

const scoreText = (s) => `${s > 0 ? "+" : ""}${s}`;
const holdingPnl = (pair, last) => {
  const h = S.holdings[pair];
  return h && last ? { value: h.qty * last, pnl: (last - h.avg) * h.qty, pct: (last / h.avg - 1) * 100 } : null;
};

function renderTotal() {
  const box = $("watchTotal");
  const pairs = Object.keys(S.holdings);
  if (!pairs.length) {
    box.hidden = true;
    return;
  }
  let value = 0;
  let cost = 0;
  const missing = [];
  for (const p of pairs) {
    const last = S.tickers.find((t) => t.pair === p)?.last;
    if (!last) {
      missing.push(pairName(p));
      continue;
    }
    value += S.holdings[p].qty * last;
    cost += S.holdings[p].qty * S.holdings[p].avg;
  }
  box.hidden = false;
  box.replaceChildren(
    el("span", { className: "muted", text: "入力した保有の合計" }),
    el("b", { text: fmtYen(value) }),
    el("span", { className: tone(value - cost), text: cost ? `${fmtYenSigned(value - cost)}（${signed(((value - cost) / cost) * 100, 1)}%）` : "" }),
  );
  if (missing.length) box.append(el("span", { className: "muted", text: `（価格が取れない分は除く: ${missing.join("、")}）` }));
}

function listRow(pair) {
  const tf = S.watchTf;
  const r = rowOf(pair, tf);
  const bad = failed.has(`${pair}|${tf}`);
  const ticker = S.tickers.find((t) => t.pair === pair);
  const h = holdingPnl(pair, r?.last ?? ticker?.last);
  const main = el("button", { type: "button", className: "wmain", onclick: () => openChart(pair, tf) },
    el("span", { className: "wname" },
      el("b", { text: pairName(pair) }),
      el("small", { className: ticker ? tone(ticker.change) : "muted", text: ticker ? `24h ${signed(ticker.change)}%` : "" })),
    el("span", { className: "wprice" },
      el("b", { text: r ? price(r.last) : ticker ? price(ticker.last) : "-" }),
      el("small", { className: r ? tone(r.change) : "muted", text: r ? `前の足 ${signed(r.change)}%` : bad ? "取得できません" : "取得中…" })),
    el("span", { className: "wjudge" },
      el("span", { className: "pill", text: r ? r.label : bad ? "×" : "…", style: { background: r ? r.color : "" } }),
      el("small", { text: r ? `スコア ${scoreText(r.score)}` : "" })),
    r ? spark(r.history, r.top) : el("span", { className: "spark" }),
  );
  if (h) main.append(el("span", { className: `wpnl ${tone(h.pnl)}`, text: `保有 ${fmtYen(h.value)}　損益 ${fmtYenSigned(h.pnl)}（${signed(h.pct, 1)}%）` }));
  const li = el("li", {}, main);
  if (editing) {
    li.append(el("button", { type: "button", className: "wdel", text: "外す", "aria-label": `${pairName(pair)}を外す`, onclick: () => {
      S.watch = S.watch.filter((p) => p !== pair);
      saveStore();
      renderWatch();
    } }));
  }
  return li;
}

function matrixTable() {
  const head = el("tr", {}, el("th", { text: "銘柄" }), ...MATRIX_TFS.map(([, label]) => el("th", { text: label })), el("th", { text: "向き" }));
  const body = S.watch.slice(0, MATRIX_MAX).map((pair) => {
    const scores = [];
    const cells = MATRIX_TFS.map(([tf, label]) => {
      const r = rowOf(pair, tf);
      scores.push(r ? r.score : null);
      const bad = failed.has(`${pair}|${tf}`);
      return el("td", {}, el("button", {
        type: "button", className: r ? tone(r.score) : "zero", text: r ? scoreText(r.score) : bad ? "×" : "…",
        "aria-label": `${pairName(pair)} ${label}${r ? ` ${r.label}` : ""}`, onclick: () => openChart(pair, tf),
      }));
    });
    const dir = direction(scores);
    return el("tr", {}, el("th", { text: pairName(pair).replace("/JPY", "") }), ...cells, el("td", { className: `dir ${tone(dir.dir)}`, text: dir.text }));
  });
  return el("table", { className: "matrix" }, el("thead", {}, head), el("tbody", {}, ...body));
}

function renderAddSelect() {
  const sel = $("watchAdd");
  const all = S.tickers.map((t) => t.pair).filter((p) => !S.watch.includes(p)).sort();
  const keep = sel.value;
  if ([...sel.options].map((o) => o.value).join() !== all.join()) sel.replaceChildren(...all.map((p) => el("option", { value: p, text: pairName(p) })));
  if (all.includes(keep)) sel.value = keep;
  $("watchAddBtn").disabled = !all.length || S.watch.length >= MAX_WATCH;
}

export function renderWatch() {
  for (const b of $("watchModes").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.mode === S.watchMode));
  $("watchTfBox").hidden = S.watchMode !== "list";
  $("watchEdit").setAttribute("aria-pressed", String(editing));
  renderTotal();
  renderAddSelect();
  const box = $("watchBody");
  if (!S.watch.length) {
    box.replaceChildren(el("p", { className: "muted", text: "銘柄がありません。下の「追加」で登録してください。" }));
    return;
  }
  if (S.watchMode === "compare") {
    renderCompare(box, openChart);
    if (S.watch.length > CMP_MAX) box.append(el("p", { className: "muted", text: `比べるのは、一覧の先頭から${CMP_MAX}銘柄までです。` }));
  } else if (S.watchMode === "matrix") {
    box.replaceChildren(matrixTable());
    if (editing) box.append(el("p", { className: "muted", text: "銘柄を外すときは「一覧」に切り替えてください。" }));
    if (S.watch.length > MATRIX_MAX) box.append(el("p", { className: "muted", text: `この表は、一覧の先頭から${MATRIX_MAX}銘柄までです。` }));
  } else {
    box.replaceChildren(el("ul", { className: "wlist" }, ...S.watch.map(listRow)));
  }
}

const watchTargets = () => (S.watchMode === "matrix" ? S.watch.slice(0, MATRIX_MAX).flatMap((p) => MATRIX_TFS.map(([tf]) => [p, tf])) : S.watch.map((p) => [p, S.watchTf]));

/** ウォッチリストの画面を見ているあいだだけ、足を取り直して描き直す */
export async function refreshWatch() {
  if (S.view !== "watch" || document.hidden) return;
  if (S.watchMode === "compare") {
    await refreshCompare(() => S.view === "watch" && S.watchMode === "compare" && renderWatch());
    $("watchStatus").textContent = `更新 ${new Date().toLocaleTimeString("ja-JP")}`;
    return;
  }
  if (busy) {
    again = true; // 取得中に表示を切り替えた → 終わったら、もう一度
    return;
  }
  busy = true;
  const targets = watchTargets();
  let done = 0;
  const status = () => {
    $("watchStatus").textContent = done < targets.length ? `読み込み中… ${done}/${targets.length}` : `更新 ${new Date().toLocaleTimeString("ja-JP")}${targets.some(([p, tf]) => failed.has(`${p}|${tf}`)) ? "（一部は取得できませんでした。次回やり直します）" : ""}`;
  };
  status();
  try {
    await Promise.all(targets.map(async ([pair, tf]) => {
      try {
        await getCandles(pair, tf, BARS, FRESH_MS);
        failed.delete(`${pair}|${tf}`);
      } catch {
        failed.add(`${pair}|${tf}`);
      }
      done++;
      status();
      if (S.view === "watch") renderWatch();
    }));
  } finally {
    busy = false; // 描画で失敗しても、次の回は動くように
  }
  if (again) {
    again = false;
    refreshWatch();
  }
}

// ---------------------------------------------------------------- チャート画面の「時間足の並び」
export function renderStrip() {
  const scores = [];
  const buttons = MATRIX_TFS.map(([tf, label]) => {
    const r = rowOf(S.pair, tf);
    scores.push(r ? r.score : null);
    const bad = failed.has(`${S.pair}|${tf}`);
    return el("button", { type: "button", "aria-pressed": String(tf === S.tf), onclick: () => openChart(S.pair, tf) },
      el("small", { text: label }),
      el("b", { className: r ? tone(r.score) : "zero", text: r ? scoreText(r.score) : bad ? "×" : "…" }));
  });
  const dir = direction(scores);
  $("strip").replaceChildren(...buttons, el("span", { className: `dir ${tone(dir.dir)}`, text: dir.text }));
}

export async function refreshStrip() {
  if (!SIGNALS) return; // 配布用は時間足の並び（スコア）を出さない
  renderStrip();
  if (S.view !== "chart" || document.hidden) return;
  const pair = S.pair;
  await Promise.all(MATRIX_TFS.map(async ([tf]) => {
    try {
      await getCandles(pair, tf, BARS, STRIP_FRESH_MS);
      failed.delete(`${pair}|${tf}`);
    } catch {
      failed.add(`${pair}|${tf}`);
    }
    if (pair === S.pair) renderStrip();
  }));
}

export function initWatch(hooks) {
  openChart = hooks.openChart;
  $("watchTf").replaceChildren(...TIMEFRAMES.map(([k]) => el("option", { value: k, text: TF_LABEL[k] })));
  $("watchTf").value = S.watchTf;
  $("watchTf").addEventListener("change", (e) => {
    S.watchTf = e.target.value;
    saveStore();
    renderWatch();
    refreshWatch();
  });
  for (const b of $("watchModes").querySelectorAll("button")) {
    b.addEventListener("click", () => {
      S.watchMode = b.dataset.mode;
      saveStore();
      renderWatch();
      refreshWatch();
    });
  }
  $("watchAddBtn").addEventListener("click", () => {
    const pair = $("watchAdd").value;
    if (!pair || S.watch.includes(pair) || S.watch.length >= MAX_WATCH) return;
    S.watch = [...S.watch, pair];
    saveStore();
    renderWatch();
    refreshWatch();
  });
  $("watchEdit").addEventListener("click", () => {
    editing = !editing;
    renderWatch();
  });
}
