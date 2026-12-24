// 「保有」の画面: 銘柄ごとに入れた建値（チャートの下の「自分の建値と損益」）を全部まとめて、
// 評価額と損益の合計を出す。「PDFに出力…」は、ブラウザの印刷（「PDFに保存」）を使う。
// 保有の数字は、この端末のブラウザの中だけ（どこへも送らない）。

import { S } from "./state.js";
import { $, el, pairName, coinName, tone, signed, price, fmtYen, fmtYenSigned, fmtQty } from "./dom.js";
import { isIOS, buildHoldPdf, sharePdf } from "./holdpdf.js";

let hooks = { openChart: () => {} };

/**
 * 入力した保有と、いまの価格 -> {rows, total}
 * rows は評価額の大きい順（価格が取れない銘柄は最後。value=null）。
 * total は、価格が取れた銘柄だけの合計（missing に取れなかった銘柄）。
 */
export function summarizeHoldings(holdings, tickers) {
  const last = new Map((tickers || []).map((t) => [t.pair, t.last]));
  const rows = Object.entries(holdings || {}).map(([pair, h]) => {
    const p = last.get(pair);
    const ok = Number.isFinite(p) && p > 0;
    const cost = h.qty * h.avg;
    const value = ok ? h.qty * p : null;
    return { pair, qty: h.qty, avg: h.avg, last: ok ? p : null, cost, value, pnl: ok ? value - cost : null, pct: ok ? (p / h.avg - 1) * 100 : null, share: null };
  });
  const priced = rows.filter((r) => r.value !== null);
  const value = priced.reduce((a, r) => a + r.value, 0);
  const cost = priced.reduce((a, r) => a + r.cost, 0);
  for (const r of priced) r.share = value > 0 ? (r.value / value) * 100 : 0;
  rows.sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.pair.localeCompare(b.pair));
  return {
    rows,
    total: { value, cost, pnl: value - cost, pct: cost > 0 ? (value / cost - 1) * 100 : null, n: priced.length, missing: rows.filter((r) => r.value === null).map((r) => r.pair) },
  };
}

const stampText = (d = new Date()) =>
  `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** PDF のファイル名（印刷の「PDFに保存」で、ページの題名が名前の元になる） */
export const pdfTitle = (d = new Date()) => `保有_${stampText(d).replace(/[/ :]/g, "").replace(/^(\d{8})(\d{4})$/, "$1_$2")}`;

const cell = (main, sub, cls = "") => el("td", { className: cls }, el("b", { text: main }), sub ? el("small", { text: sub }) : "");

export function renderHoldings() {
  const { rows, total } = summarizeHoldings(S.holdings, S.tickers);
  const box = $("holdSummary");
  const table = $("holdTable");
  $("holdPdf").disabled = !rows.length;
  if (!rows.length) {
    box.replaceChildren(el("p", { className: "muted", text: "まだ入力がありません。チャートの下の「自分の建値と損益」で、銘柄ごとに数量と平均取得価格を入れると、ここに合計が出ます。" }));
    table.replaceChildren();
    $("holdStamp").textContent = "";
    return;
  }
  const loading = !S.tickers.length;
  box.replaceChildren(
    el("div", { className: "hs-grid" },
      el("div", {}, el("small", { className: "muted", text: "評価額の合計" }), el("p", { className: "big", text: loading ? "読み込み中…" : fmtYen(total.value) })),
      el("div", {}, el("small", { className: "muted", text: "損益の合計" }),
        el("p", { className: `big ${tone(total.pnl)}`, text: loading ? "-" : fmtYenSigned(total.pnl) }),
        el("small", { className: tone(total.pnl), text: total.pct === null ? "" : `${signed(total.pct, 2)}%` })),
      el("div", {}, el("small", { className: "muted", text: "取得額の合計（数量×建値）" }), el("p", { text: fmtYen(total.cost) })),
      el("div", {}, el("small", { className: "muted", text: "銘柄の数" }), el("p", { text: `${rows.length}銘柄` }))),
    total.missing.length && !loading ? el("p", { className: "warn", text: `価格が取れない銘柄は合計に入れていません: ${total.missing.map(pairName).join("、")}` }) : "",
  );
  const head = el("tr", {}, ...["銘柄／数量", "現在値／建値", "評価額／比率", "損益／損益率"].map((t) => el("th", { text: t })));
  const body = rows.map((r) =>
    el("tr", { tabIndex: 0, title: "タップでチャートを開く（建値の入力もここ）", onclick: () => hooks.openChart(r.pair), onkeydown: (e) => e.key === "Enter" && hooks.openChart(r.pair) },
      cell(pairName(r.pair), `${fmtQty(r.qty)} ${coinName(r.pair)}`),
      cell(r.last === null ? "-" : price(r.last), `建値 ${price(r.avg)}`),
      cell(r.value === null ? "-" : fmtYen(r.value), r.share === null ? "" : `${r.share.toFixed(1)}%`),
      cell(r.pnl === null ? "-" : fmtYenSigned(r.pnl), r.pct === null ? "" : `${signed(r.pct, 2)}%`, r.pnl === null ? "zero" : tone(r.pnl))));
  const foot = el("tr", { className: "hsum" },
    cell("合計", `${rows.length}銘柄`),
    cell("", `取得額 ${fmtYen(total.cost)}`),
    cell(fmtYen(total.value), "100%"),
    cell(fmtYenSigned(total.pnl), total.pct === null ? "" : `${signed(total.pct, 2)}%`, tone(total.pnl)));
  table.replaceChildren(el("thead", {}, head), el("tbody", {}, ...body), el("tfoot", {}, foot));
  $("holdStamp").textContent = `${stampText()} 時点（価格は bitbank の最終取引価格）`;
}

// iPhone・iPad: ホーム画面から開くと window.print() が何も起きないので、PDF をその場で作って共有シートへ
function sharedPdf() {
  const s = summarizeHoldings(S.holdings, S.tickers);
  const now = new Date();
  const name = `${pdfTitle(now)}.pdf`;
  let bytes;
  try {
    bytes = buildHoldPdf(s, `${stampText(now)}`, pdfTitle(now));
  } catch (e) {
    $("holdMsgPdf").textContent = `PDF を作れませんでした: ${e.message}`;
    return;
  }
  $("holdMsgPdf").textContent = "";
  sharePdf(bytes, name).then((how) => {
    if (how === "download") $("holdMsgPdf").textContent = `${name} を書き出しました。`;
  });
}

function printPdf() {
  renderHoldings();
  if (isIOS()) {
    sharedPdf();
    return;
  }
  const before = document.title;
  let started = false;
  const start = () => (started = true);
  const done = () => {
    document.title = before;
    document.documentElement.classList.remove("print-hold");
    window.removeEventListener("beforeprint", start);
    window.removeEventListener("afterprint", done);
  };
  document.title = pdfTitle(); // 「PDFに保存」のファイル名の元になる
  document.documentElement.classList.add("print-hold"); // style.css の @media print が、この画面だけを A4 に出す
  window.addEventListener("beforeprint", start);
  window.addEventListener("afterprint", done);
  window.print();
  // 印刷が始まらなかったとき（デモ版の止め・ブラウザが印刷を出さない）は、題名を戻す
  setTimeout(() => started || done(), 1000);
}

export function initHoldings(h) {
  hooks = { ...hooks, ...h };
  $("holdPdf").addEventListener("click", printPdf);
}
