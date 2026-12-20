// チャートの下の開閉パネル（シグナルの履歴・自分の建値と損益・自分で引いた線）と、「数量の計算」の画面

import { fmtPrice } from "./datafeed.js";
import { SIGNALS } from "./edition.js";
import { costLevels } from "./levels.js";
import { signalHistory, summarize, positionSize, atrStop, SizeError } from "./tools.js";
import { S, saveStore, MAX_HLINES } from "./state.js";
import { $, el, pairName, coinName, tone, signed, price, fmtYen, fmtYenSigned, fmtQty, roundPrice, jstText, parseNumber } from "./dom.js";

let hooks = { changed: () => {}, selectBar: () => {} };

// ---------------------------------------------------------------- シグナルの履歴
const pct = (v) => (v === null ? "-" : `${signed(v * 100, 1)}%`);
const cls = (v, side) => (v === null ? "zero" : tone(v * side)); // 売りは、下がれば当たり

export function renderHistory() {
  const box = $("historyBox");
  if (!box.open || !SIGNALS) return; // 開いているときだけ作る（配布用は出さない）
  const body = $("historyBody");
  if (!S.ev || !S.candles.length) {
    body.replaceChildren(el("p", { className: "muted", text: "読み込み中…" }));
    return;
  }
  const rows = signalHistory(S.candles, S.ev.signal, S.nClosed);
  if (!rows.length) {
    body.replaceChildren(el("p", { className: "muted", text: "読み込んでいる期間に、シグナルはありません。" }));
    return;
  }
  const sum = summarize(rows);
  const line = (name, s) => el("p", { text: `${name}: ${s.n}回` + (s.judged ? `・当たり ${s.wins}/${s.judged}（${Math.round(s.winRate * 100)}%）・20本後の平均 ${signed(s.avg * 100, 1)}%` : "・判定できたものはまだありません") });
  const head = el("tr", {}, ...["日時", "売買", "終値", "5本後", "20本後", "逆まで", "結果"].map((t) => el("th", { text: t })));
  const trs = rows.map((r) => el("tr", { tabIndex: 0, onclick: () => hooks.selectBar(r.i), onkeydown: (e) => e.key === "Enter" && hooks.selectBar(r.i) },
    el("td", { text: jstText(r.time) }),
    el("td", { className: tone(r.side), text: r.side > 0 ? "買い" : "売り" }),
    el("td", { text: fmtPrice(r.price) }),
    el("td", { className: cls(r.moves[5], r.side), text: pct(r.moves[5]) }),
    el("td", { className: cls(r.moves[20], r.side), text: pct(r.moves[20]) }),
    el("td", { className: cls(r.until, r.side), text: pct(r.until) }),
    el("td", { className: r.win === null ? "zero" : r.win ? "up" : "down", text: r.win === null ? "-" : r.win ? "当たり" : "外れ" })));
  body.replaceChildren(
    line("買い", sum.buy),
    line("売り", sum.sell),
    el("div", { className: "scroll" }, el("table", { className: "history" }, el("thead", {}, head), el("tbody", {}, ...trs))),
    el("p", { className: "muted", text: "値動きは終値の変化率です。当たり・外れは20本後で、売りは下がれば当たり。手数料や、次の足で約定するずれは含みません。行をタップすると、その足をチャートに出します。" }),
  );
}

// ---------------------------------------------------------------- 自分の建値と損益
let holdingPair = null; // 入力欄に出している銘柄（定期更新で、入力中の文字を消さないため）

export function renderHolding() {
  const pair = S.pair;
  const h = S.holdings[pair];
  $("holdTitle").textContent = `自分の建値と損益（${pairName(pair)}${h ? "・入力あり" : ""}）`;
  if (holdingPair !== pair) {
    holdingPair = pair;
    $("holdQty").value = h ? String(h.qty) : "";
    $("holdAvg").value = h ? String(h.avg) : "";
    $("holdMsg").textContent = "";
  }
  $("holdQtyLabel").textContent = `数量（${coinName(pair)}）`;
  $("holdDel").disabled = !h;
  const out = $("holdOut");
  const last = S.candles.length ? S.candles[S.candles.length - 1].close : null;
  if (!h || !last) {
    out.replaceChildren(el("p", { className: "muted", text: h ? "価格を読み込み中…" : "数量と平均取得価格を入れて「保存」を押すと、損益と、建値の線が出ます。" }));
    return;
  }
  const c = costLevels(h.avg, h.qty, last, S.d.atr[S.candles.length - 1]);
  const pnl = (last - h.avg) * h.qty;
  const rows = [
    ["評価額", `${fmtYen(h.qty * last)}（${fmtQty(h.qty)} ${coinName(pair)}）`, ""],
    ["損益", `${fmtYenSigned(pnl)}（${signed(c.pnlPct, 2)}%）`, tone(pnl)],
    ["建値", price(h.avg), ""],
  ];
  if (c.stop !== null) {
    rows.push(["損切りの目安（ATR×2）", `${price(c.stop)}（建値から ${signed((c.stop / h.avg - 1) * 100, 1)}%）`, "down"]);
    rows.push(["利確の目安（ATR×3）", `${price(c.target)}（建値から ${signed((c.target / h.avg - 1) * 100, 1)}%）`, "up"]);
  }
  out.replaceChildren(el("dl", {}, ...rows.flatMap(([k, v, t]) => [el("dt", { text: k }), el("dd", { className: t, text: v })])),
    el("p", { className: "muted", text: "目安は、いま選んでいる時間足の値動き（ATR）から出します。手数料は含みません。売買の勧めではありません。" }));
}

function saveHolding(e) {
  e.preventDefault();
  const qty = parseNumber($("holdQty").value);
  const avg = parseNumber($("holdAvg").value);
  if (!(qty > 0) || !(avg > 0)) {
    $("holdMsg").textContent = "数量と平均取得価格は、0より大きい数で入れてください。";
    return;
  }
  S.holdings = { ...S.holdings, [S.pair]: { qty, avg } };
  saveStore();
  $("holdMsg").textContent = "保存しました（このブラウザの中だけ）。";
  hooks.changed();
}

function deleteHolding() {
  const next = { ...S.holdings };
  delete next[S.pair];
  S.holdings = next;
  saveStore();
  holdingPair = null;
  hooks.changed();
}

// ---------------------------------------------------------------- 自分で引いた線
export function addLine(value) {
  const v = roundPrice(value);
  if (!(v > 0)) return false;
  const list = S.hlines[S.pair] || [];
  if (list.includes(v) || list.length >= MAX_HLINES) {
    $("lineMsg").textContent = list.includes(v) ? "同じ価格の線があります。" : `線は1銘柄${MAX_HLINES}本までです。`;
    return false;
  }
  S.hlines = { ...S.hlines, [S.pair]: [...list, v].sort((a, b) => b - a) };
  saveStore();
  $("lineMsg").textContent = `${price(v)} に線を引きました。`;
  hooks.changed();
  return true;
}

export function renderLines() {
  const list = S.hlines[S.pair] || [];
  $("linesTitle").textContent = `自分で引いた線（${pairName(S.pair)}・${list.length}本）`;
  const last = S.candles.length ? S.candles[S.candles.length - 1].close : null;
  const ul = $("lineList");
  ul.replaceChildren(...list.map((p) => el("li", {},
    el("b", { text: price(p) }),
    el("span", { className: "muted", text: last ? `現在値から ${signed((p / last - 1) * 100, 1)}%` : "" }),
    el("button", { type: "button", text: "消す", "aria-label": `${fmtPrice(p)}の線を消す`, onclick: () => {
      S.hlines = { ...S.hlines, [S.pair]: list.filter((x) => x !== p) };
      saveStore();
      $("lineMsg").textContent = "";
      hooks.changed();
    } }))));
}

// ---------------------------------------------------------------- 数量の計算
const defaultFee = (pair) => (pair === "btc_jpy" ? 0.1 : 0.12); // chartapp と同じ初期値（テイカー）
let calcPair = null;

const calcAtr = () => (S.d && S.nClosed > 0 && Number.isFinite(S.d.atr[S.nClosed - 1]) ? S.d.atr[S.nClosed - 1] : null);

/** 銘柄が変わったとき・「いまの値」を押したときに、建値と損切りを入れ直す */
function fillFromChart() {
  if (!S.candles.length) return false;
  const last = S.candles[S.candles.length - 1].close;
  $("cEntry").value = String(roundPrice(last));
  $("cStop").value = String(roundPrice(last * (Number($("cSide").value) > 0 ? 0.97 : 1.03)));
  $("cFee").value = String(defaultFee(S.pair));
  calcPair = S.pair;
  return true;
}

export function renderCalc() {
  if (S.view !== "calc") return;
  if (calcPair !== S.pair) {
    $("cEntry").value = "";
    fillFromChart();
  }
  const atr = calcAtr();
  $("calcHead").textContent = `${pairName(S.pair)}（ATR(14)・${S.tf}足 = ${atr === null ? "-" : fmtPrice(atr)}）`;
  const byAtr = $("cByAtr").checked;
  $("cMult").disabled = !byAtr;
  $("cStop").disabled = byAtr;
  const out = $("calcOut");
  const side = Number($("cSide").value);
  const capital = parseNumber($("cCapital").value);
  const riskPct = parseNumber($("cRisk").value);
  const entry = parseNumber($("cEntry").value);
  const fee = Number($("cFee").value.normalize("NFKC").trim() || 0);
  const leverage = parseNumber($("cLev").value);
  const mult = parseNumber($("cMult").value);
  try {
    if (leverage > 2) throw new SizeError("レバレッジは、2倍まで（個人の上限）です");
    if (byAtr && atr === null) throw new SizeError("ATRがまだ計算できません。読み込みを待つか、損切りの価格を指定してください");
    const stop = byAtr ? atrStop(entry, atr, mult, side) : parseNumber($("cStop").value);
    const r = positionSize({ capital, riskPct, entry, stop, side, feePct: fee, leverage });
    if (byAtr) $("cStop").value = String(roundPrice(stop)); // ATRで決めた価格を見せる（指定に切り替えたら、ここから直せる）
    const warn = [];
    if (r.limitedBy === "capital") warn.push(`許容損失（${fmtYen(r.riskAmount)}）まで買うには資金が足りないので、資金の上限までにしています。`);
    if (leverage > 1) warn.push(`レバレッジをかけています。建玉は資金の ${Math.round(r.shareOfCapital)}%。強制決済の水準に注意してください。`);
    out.replaceChildren(
      el("p", { className: "muted", text: "数量" }),
      el("p", { className: "big", text: `${fmtQty(Number(r.qty.toPrecision(8)))} ${coinName(S.pair)}` }),
      el("dl", {},
        el("dt", { text: "建玉の金額" }), el("dd", { text: `${fmtYen(r.positionValue)}（資金の ${Math.round(r.shareOfCapital)}%）` }),
        el("dt", { text: "損切りの価格" }), el("dd", { text: `${price(stop)}（建値から ${r.stopDistancePct.toFixed(2)}%）` }),
        el("dt", { text: "損切りになったときの損失" }), el("dd", { className: "down", text: `-${fmtYen(r.lossIfStopped)}（資金の ${r.lossPct.toFixed(2)}%・手数料込み）` }),
        ...r.targets.flatMap(([k, p, profit]) => [el("dt", { text: `利確の目安（${k}倍）` }), el("dd", {}, document.createTextNode(`${price(p)}　`), el("span", { className: "up", text: fmtYenSigned(profit) }))])),
      ...warn.map((t) => el("p", { className: "warn", text: t })),
    );
    S.calc = { capital, risk: riskPct, leverage, ...(mult > 0 ? { mult } : {}) };
    saveStore();
  } catch (e) {
    if (!(e instanceof SizeError)) throw e;
    out.replaceChildren(el("p", { className: "down", text: e.message }));
  }
}

export function initPanels(h) {
  hooks = h;
  $("historyBox").addEventListener("toggle", renderHistory);
  $("holdForm").addEventListener("submit", saveHolding);
  $("holdDel").addEventListener("click", deleteHolding);
  $("lineForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = parseNumber($("linePrice").value);
    if (!(v > 0)) $("lineMsg").textContent = "価格は、0より大きい数で入れてください。";
    else if (addLine(v)) $("linePrice").value = "";
  });
  $("cCapital").value = String(S.calc.capital ?? 1000000);
  $("cRisk").value = String(S.calc.risk ?? 1);
  $("cMult").value = String(S.calc.mult ?? 2);
  $("cLev").value = String(S.calc.leverage ?? 1);
  $("calcForm").addEventListener("input", renderCalc);
  $("calcForm").addEventListener("change", renderCalc);
  $("calcForm").addEventListener("submit", (e) => e.preventDefault());
  $("cSide").addEventListener("change", () => {
    const entry = parseNumber($("cEntry").value);
    if (entry > 0) $("cStop").value = String(roundPrice(entry * (Number($("cSide").value) > 0 ? 0.97 : 1.03))); // 損切りも反対側へ
    renderCalc();
  });
  $("cNow").addEventListener("click", () => {
    fillFromChart();
    renderCalc();
  });
}
