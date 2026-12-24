// ChartWeb 本体: 画面の組み立て・チャート描画・定期更新
import { compute, MA_PERIODS } from "./indicators.js";
import { RULES, defaultParams, paramsFrom, activeRules, evaluate, explain, verdict, lastSignal } from "./signals.js";
import { TIMEFRAMES, TF_SEC, HISTORY_N, fetchHistory, fetchLatest, fetchTickers, fetchFearGreed, merge, changedFrom, fmtPrice } from "./datafeed.js";
import { headerData, haState, haText } from "./tools.js";
import { S, saveStore, SUBS, VIEWS } from "./state.js";
import { SIGNALS, applyPublicText } from "./edition.js";
import { $, el, pairName, coinName, tone, signed, price, fmtYen, fmtYenSigned, fmtQty, jstText } from "./dom.js";
import { createOverlays } from "./overlays.js";
import { createBottomLayer, FORM_COLOR, DONE_COLOR } from "./bottomlayer.js";
import { breakdown, knownAt, scoreAt, NAMES, SCORE, CONFIRMED } from "./bottoms.js";
import { createPatternLayer, patternFacts, shortName, STATE_TEXT, PATTERN_COLOR } from "./patternlayer.js";
import { initWatch, renderWatch, refreshWatch, renderStrip, refreshStrip } from "./watch.js";
import { initScan, renderScan } from "./scan.js";
import { initBottomWatch, sweep as sweepBottoms, foundNow as bottomsFound, markOf } from "./bottomwatch.js";
import { upcoming, jstWhen, untilText, SOON_SEC, CHECKED } from "./events.js";
import { initPanels, renderHistory, renderHolding, renderLines, renderCalc, addLine } from "./panels.js";
import { initHoldings, renderHoldings } from "./holdings.js";

const JST = 9 * 3600; // チャートの時間軸はUTC表示なので、9時間足して日本時間に見せる
const POLL_MS = 15000;
const WATCH_MS = 30000;
const STRIP_MS = 60000;
const WALLS_MS = 10000;
const FG_MS = 30 * 60 * 1000;
const SHOW_BARS = 120;
const FIRST_PAIRS = ["btc_jpy", "eth_jpy", "xrp_jpy", "sol_jpy", "astr_jpy", "bnb_jpy", "sui_jpy", "ada_jpy"];
const MA_COLORS = { 5: "#ffd54f", 20: "#42a5f5", 100: "#ab47bc", 200: "#ff7043" };
// 上の段: 指標。下の段: 価格の目安線（参考。判定には使わない）
const CHIPS = [...MA_PERIODS.map((p) => [`ma${p}`, `MA${p}`, MA_COLORS[p]]), ["bb", "BB", "#7e57c2"], ["ichi", "一目", "#4dabf7"], ["ha", "平均足", "#26a69a"], ["sr", "S/R", "#f23645"], ["bt", "底固め", "#ffb74d"], ["pt", "形", "#ce93d8"]];
const LINE_CHIPS = [["cost", "建値", "#ffb74d"], ["lvDay", "前日", "#90caf9"], ["lvWeek", "前週", "#ce93d8"], ["lvMonth", "前月", "#ffcc80"], ["htf", "上足MA", "#42a5f5"], ["vprof", "出来高帯", "#78909c"], ["walls", "板", "#26a69a"]];

let drawing = false; // 「線を引く」を押して、チャートのタップを待っている
let pendingRecent = false; // チャートが隠れている間に読み込んだ → 表示したときに最新へ合わせる
let fearGreed = null;

// ---------------------------------------------------------------- チャート
const LC = window.LightweightCharts;
let main, sub, candleSeries, volSeries, lineSeries, subSeries, overlays, bottomLayer, patternLayer, syncing = false;

const baseOptions = () => ({
  autoSize: true,
  layout: { background: { color: "#131722" }, textColor: "#d1d4dc", fontSize: 11 },
  grid: { vertLines: { color: "#1e222d" }, horzLines: { color: "#1e222d" } },
  rightPriceScale: { borderColor: "#2a2e39", minimumWidth: 72 },
  timeScale: { borderColor: "#2a2e39", timeVisible: true, secondsVisible: false, rightOffset: 4 },
  crosshair: { mode: LC.CrosshairMode.Normal },
});

function buildCharts() {
  main = LC.createChart($("main"), baseOptions());
  sub = LC.createChart($("sub"), { ...baseOptions(), timeScale: { ...baseOptions().timeScale, visible: false } });
  candleSeries = main.addCandlestickSeries({
    upColor: "#26a69a", downColor: "#ef5350", borderVisible: false, wickUpColor: "#26a69a", wickDownColor: "#ef5350",
    priceFormat: { type: "custom", formatter: fmtPrice, minMove: 0.0001 },
  });
  volSeries = main.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "", lastValueVisible: false, priceLineVisible: false });
  volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  const thin = { lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
  lineSeries = {};
  for (const p of MA_PERIODS) lineSeries[`ma${p}`] = main.addLineSeries({ ...thin, color: MA_COLORS[p] });
  for (const k of ["bbUp", "bbLo"]) lineSeries[k] = main.addLineSeries({ ...thin, color: "#7e57c2", lineStyle: 2 });
  lineSeries.tenkan = main.addLineSeries({ ...thin, color: "#ff6b6b" });
  lineSeries.kijun = main.addLineSeries({ ...thin, color: "#4dabf7" });
  overlays = createOverlays(main, candleSeries, () => overlays.refresh());
  bottomLayer = createBottomLayer(main, candleSeries);
  patternLayer = createPatternLayer(main, candleSeries);

  // 上下のチャートの横方向（表示範囲）をそろえる
  const link = (from, to) =>
    from.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (syncing || !r) return;
      syncing = true;
      to.timeScale().setVisibleLogicalRange(r);
      syncing = false;
    });
  link(main, sub);
  link(sub, main);
  main.subscribeClick((p) => {
    if (drawing) {
      const v = p.point ? candleSeries.coordinateToPrice(p.point.y) : null;
      if (v !== null) {
        addLine(v);
        setDrawing(false);
      }
      return;
    }
    const hit = p.point ? (bottomLayer.hitTest(p.point.x, p.point.y) ? "bottomBox" : patternLayer.hitTest(p.point.x, p.point.y) ? "patternBox" : null) : null;
    if (hit) {
      const box = $(hit);
      box.open = true;
      box.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (!p.time || !S.candles.length) return;
    const i = S.candles.findIndex((c) => c.time + JST === p.time);
    if (i >= 0) {
      S.sel = i;
      renderJudge();
    }
  });
}

const pt = (arr, c, i) => (Number.isFinite(arr[i]) ? { time: c[i].time + JST, value: arr[i] } : { time: c[i].time + JST });

function mainPoints(i) {
  const c = S.candles;
  const { d } = S;
  const on = S.overlays;
  const t = c[i].time + JST;
  const up = c[i].close >= c[i].open;
  const bar = on.ha ? { open: d.haOpen[i], high: d.haHigh[i], low: d.haLow[i], close: d.haClose[i] } : c[i];
  const out = {
    candle: { time: t, open: bar.open, high: bar.high, low: bar.low, close: bar.close },
    vol: { time: t, value: c[i].volume, color: up ? "rgba(38,166,154,0.45)" : "rgba(239,83,80,0.45)" },
  };
  for (const p of MA_PERIODS) out[`ma${p}`] = on[`ma${p}`] ? pt(d[`ma${p}`], c, i) : { time: t };
  out.bbUp = on.bb ? pt(d.bbUp, c, i) : { time: t };
  out.bbLo = on.bb ? pt(d.bbLo, c, i) : { time: t };
  out.tenkan = on.ichi ? pt(d.tenkan, c, i) : { time: t };
  out.kijun = on.ichi ? pt(d.kijun, c, i) : { time: t };
  return out;
}

// from: 0 なら全部入れ直す。それ以外は from 番目以降だけ update する
// （チャートの update は「いちばん新しい足」か「その次の足」にしか使えない。古い足を渡すとエラーになる）
function applyMain(from = 0) {
  const n = S.candles.length;
  const buf = { candle: [], vol: [] };
  for (const k of Object.keys(lineSeries)) buf[k] = [];
  for (let i = from; i < n; i++) {
    const p = mainPoints(i);
    for (const k of Object.keys(buf)) buf[k].push(p[k]);
  }
  const seriesOf = (k) => (k === "candle" ? candleSeries : k === "vol" ? volSeries : lineSeries[k]);
  for (const [k, pts] of Object.entries(buf)) {
    if (from === 0) seriesOf(k).setData(pts);
    else for (const p of pts) seriesOf(k).update(p);
  }
  // 売買シグナルの印（確定した足だけ。配布用は出さない）
  const marks = [];
  for (let i = 0; SIGNALS && i < S.nClosed; i++) {
    const s = S.ev.signal[i];
    if (s) marks.push({ time: S.candles[i].time + JST, position: s > 0 ? "belowBar" : "aboveBar", shape: s > 0 ? "arrowUp" : "arrowDown", color: s > 0 ? "#26a69a" : "#ef5350" });
  }
  candleSeries.setMarkers(marks);
}

// 価格の目盛りを指でドラッグすると、自動調整が切れて範囲が固定される。表示するものを切り替えるときは自動に戻す
// （戻さないと、BTCの価格帯のままになって、SOLのローソクが画面の外に出る）
const autoPrice = (chart) => chart.priceScale("right").applyOptions({ autoScale: true });

// 下のチャート（RSI / MACD / スコア）。切り替えるたびに作り直す
function buildSub() {
  autoPrice(sub);
  if (subSeries) for (const s of Object.values(subSeries)) sub.removeSeries(s);
  const o = { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, lineWidth: 1 };
  if (S.sub === "rsi") {
    subSeries = { rsi: sub.addLineSeries({ ...o, color: "#b39ddb", lastValueVisible: true }) };
    for (const [p, color] of [[S.params.rsiHi, "#ef5350"], [S.params.rsiLo, "#26a69a"]]) subSeries.rsi.createPriceLine({ price: p, color, lineStyle: 2, lineWidth: 1, axisLabelVisible: true, title: "" });
  } else if (S.sub === "macd") {
    subSeries = {
      hist: sub.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false }),
      line: sub.addLineSeries({ ...o, color: "#42a5f5" }),
      sig: sub.addLineSeries({ ...o, color: "#ff7043" }),
    };
  } else {
    subSeries = { score: sub.addHistogramSeries({ priceLineVisible: false, lastValueVisible: true }) };
    for (const [p, color] of [[S.params.buyTh, "#26a69a"], [S.params.sellTh, "#ef5350"]]) subSeries.score.createPriceLine({ price: p, color, lineStyle: 2, lineWidth: 1, axisLabelVisible: true, title: "" });
  }
}

function subPoints(i) {
  const c = S.candles;
  const { d } = S;
  const t = c[i].time + JST;
  if (S.sub === "rsi") return { rsi: pt(d.rsi, c, i) };
  if (S.sub === "macd") {
    const h = d.macdHist[i];
    return {
      hist: Number.isFinite(h) ? { time: t, value: h, color: h >= 0 ? "rgba(38,166,154,0.6)" : "rgba(239,83,80,0.6)" } : { time: t },
      line: pt(d.macd, c, i),
      sig: pt(d.macdSig, c, i),
    };
  }
  const v = S.ev.score[i];
  return { score: { time: t, value: v, color: v > 0 ? "rgba(38,166,154,0.7)" : v < 0 ? "rgba(239,83,80,0.7)" : "#8b93a7" } };
}

function applySub(from = 0) {
  const n = S.candles.length;
  const buf = Object.fromEntries(Object.keys(subSeries).map((k) => [k, []]));
  for (let i = from; i < n; i++) {
    const p = subPoints(i);
    for (const k of Object.keys(buf)) buf[k].push(p[k]);
  }
  for (const [k, pts] of Object.entries(buf)) {
    if (from === 0) subSeries[k].setData(pts);
    else for (const p of pts) subSeries[k].update(p);
  }
}

function showRecent() {
  if (S.view !== "chart") {
    pendingRecent = true;
    return;
  }
  pendingRecent = false;
  const apply = () => {
    const n = S.candles.length;
    if (n) main.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - SHOW_BARS), to: n + (S.overlays.ichi ? 28 : 4) }); // 一目は雲が先に出る分を空ける
  };
  apply();
  // データを入れた直後のチャート側の自動調整が後から来て範囲を上書きすることがあるので、描画が落ち着いてからもう一度
  requestAnimationFrame(() => requestAnimationFrame(apply));
}

// ---------------------------------------------------------------- 計算と表示
function recompute() {
  S.d = compute(S.candles);
  S.ev = evaluate(S.d, S.params);
  const last = S.candles[S.candles.length - 1];
  const forming = last && last.time + TF_SEC[S.tf] > Date.now() / 1000;
  S.nClosed = S.candles.length - (forming ? 1 : 0);
}

/** 切り替え中に前の銘柄のチャートが残らないよう、いったん空にする */
function clearCharts() {
  S.candles = [];
  S.d = null;
  S.ev = null;
  S.sel = null;
  candleSeries.setData([]);
  candleSeries.setMarkers([]);
  volSeries.setData([]);
  for (const s of Object.values(lineSeries)) s.setData([]);
  for (const s of Object.values(subSeries)) s.setData([]);
  overlays.refresh(); // 足が無いので、重ねている線も消える
  renderBottoms();
  renderPatterns();
  autoPrice(main);
  autoPrice(sub);
  setDrawing(false);
  renderHeader();
  $("pill").textContent = "…";
  $("pill").style.background = "";
  $("scoreText").textContent = "";
  $("lastSig").textContent = "";
  $("haText").textContent = "";
  $("rules").replaceChildren();
  renderPanels();
}

/** 現在値の帯（大きな現在値・変化・高値と安値・入力した保有の損益） */
function renderHeader() {
  const h = S.candles.length ? headerData(S.candles, S.tf, TF_SEC[S.tf], S.basis) : null;
  const chg = $("chg");
  const stats = $("stats");
  if (!h) {
    $("price").textContent = S.candles.length ? price(S.candles[0].close) : "-";
    chg.textContent = "";
    stats.replaceChildren();
    return;
  }
  $("price").textContent = price(h.last);
  const arrow = h.diff > 0 ? "▲" : h.diff < 0 ? "▼" : "－";
  chg.replaceChildren(el("span", { text: `${arrow}${fmtPrice(Math.abs(h.diff))} ${signed(h.pct)}%` }), el("span", { text: h.basisName })); // 狭いときは、この間で折り返す
  chg.className = tone(h.diff);
  const items = [el("span", { text: `${h.rangeName} 高値 ${price(h.hi)}` }), el("span", { text: `安値 ${price(h.lo)}` })];
  const own = S.holdings[S.pair];
  if (own) {
    const pnl = (h.last - own.avg) * own.qty;
    items.push(el("span", { text: `保有 ${fmtQty(own.qty)} ${coinName(S.pair)} ≒ ${fmtYen(own.qty * h.last)}` }));
    items.push(el("span", { className: tone(pnl), text: `損益 ${signed((h.last / own.avg - 1) * 100, 1)}%（${fmtYenSigned(pnl)}）` }));
  }
  stats.replaceChildren(...items);
}

function renderFearGreed() {
  const f = fearGreed;
  for (const box of document.querySelectorAll(".fg")) {
    box.hidden = !f;
    if (!f) continue;
    const color = f.value <= 24 ? "#ef5350" : f.value <= 44 ? "#ff9800" : f.value <= 55 ? "#8b93a7" : f.value <= 75 ? "#8bc34a" : "#26a69a";
    box.replaceChildren(document.createTextNode("恐怖・強欲指数 "), el("b", { text: `${f.value}（${f.label}）`, style: { color } }),
      el("span", { className: "meter", "aria-hidden": "true" }, el("i", { style: { left: `${f.value}%`, background: color } })),
      // alternative.me は、数字のすぐ横に出典を書くことを条件にしている
      el("a", { className: "fgsrc", href: "https://alternative.me/crypto/fear-and-greed-index/", target: "_blank", rel: "noopener", text: "出典: alternative.me" }));
  }
}

/** 近い重要な予定（米国の金利発表・CPI。PC版と同じ日程。判定には使わない） */
function renderEvents() {
  const now = Date.now() / 1000;
  const list = upcoming(now, 2);
  const box = $("eventText");
  if (!list.length) {
    box.textContent = `重要な予定: 組み込みの日程（${CHECKED}時点）の先がありません`;
    return;
  }
  box.replaceChildren(document.createTextNode("次の重要な予定: "),
    ...list.flatMap((e, k) => {
      const soon = e.ts - now <= SOON_SEC;
      return [k ? document.createTextNode("　／　") : "", el("span", { style: soon ? { color: "#ffb74d", fontWeight: "700" } : {}, text: `${jstWhen(e.ts)} ${e.name}（${untilText(e.ts - now)}）` })];
    }).filter(Boolean));
}

async function loadFearGreed() {
  const f = await fetchFearGreed();
  if (f) fearGreed = f; // 取り直しに失敗しても、前の値は出し続ける（2日より古くなったら消す）
  if (fearGreed && fearGreed.ts && Date.now() / 1000 - fearGreed.ts > 2 * 86400) fearGreed = null;
  renderFearGreed();
}

function renderJudge() {
  const i = S.sel ?? S.nClosed - 1;
  const pill = $("pill");
  const list = $("rules");
  list.replaceChildren();
  if (i < 0 || !S.ev) {
    pill.textContent = "…";
    pill.style.background = "";
    $("scoreText").textContent = "";
    $("lastSig").textContent = "";
    $("haText").textContent = "";
    return;
  }
  const score = S.ev.score[i];
  const v = verdict(score, S.params);
  const max = Math.max(1, activeRules(S.params).length);
  pill.textContent = v.label;
  pill.style.background = v.color;
  $("scoreText").textContent = `スコア ${score > 0 ? "+" : ""}${score}（−${max}〜+${max}）`;
  const ls = lastSignal(S.ev, S.nClosed);
  $("lastSig").textContent = ls ? `直近のシグナル: ${ls.dir > 0 ? "買い" : "売り"} ${jstText(S.candles[ls.index].time)}（${S.nClosed - 1 - ls.index}本前）` : "直近のシグナル: なし";
  // 平均足の状態（判定には使わない）。足を選んでいないときは、形成中の足まで含めた「いま」の状態
  $("haText").textContent = haText(haState(S.d, S.sel ?? S.candles.length - 1)) || "";
  $("detailTitle").textContent = `${SIGNALS ? "判定の内訳" : "足の状態"}（${jstText(S.candles[i].time)} の足${S.sel === null ? "・最新の確定足" : ""}）`;
  $("latestBtn").hidden = S.sel === null;
  if (!SIGNALS) return; // 配布用は判定の内訳を出さない

  const rows = explain(S.d, S.ev, i, S.params);
  if (!rows.length) list.append(el("li", {}, el("span", { className: "empty", text: "使うルールが選ばれていません（⚙で選べます）" })));
  for (const r of rows) {
    list.append(
      el("li", {},
        el("span", { className: `v ${tone(r.vote)}`, text: r.vote > 0 ? "+1" : r.vote < 0 ? "−1" : "0" }),
        el("span", { className: "name", text: r.label }),
        el("span", { className: "why", text: r.text }),
      ),
    );
  }
}

/** チャートの形（三角保ち合い・ウェッジ・ダブルトップ／ボトム・三尊）: チャートに重ねて描き、下の欄に目安を出す */
function renderPatterns() {
  const on = S.overlays.pt && S.candles.length > 0;
  const found = patternLayer.refresh(S.candles, S.d?.atr, S.nClosed, S.tf, S.pair, on);
  $("patternBox").hidden = !on;
  $("patternTitle").textContent = found.length ? `チャートの形（${found.map((r) => shortName(r.kind)).join("・")}）` : "チャートの形（いまは無し）";
  const body = $("patternBody");
  if (!found.length) {
    body.replaceChildren(el("p", { className: "muted", text: S.nClosed < 30 ? "足が少ないので調べていません。" : "直近120本で、形は見つかりませんでした。" }));
    return;
  }
  body.replaceChildren(
    ...found.map((r) => el("div", { className: "bt" },
      el("div", { className: "bt-head" },
        el("span", { className: "bt-name", style: { color: r.state === "up" ? "#26a69a" : r.state === "down" ? "#ef5350" : PATTERN_COLOR }, text: r.name }),
        el("span", { className: "bt-score", text: STATE_TEXT[r.state] }),
      ),
      el("p", { className: "muted", text: `${r.lean}。形の始まり ${jstText(S.candles[r.start + r.offset].time)}` }),
      el("ul", { className: "bt-rows" }, ...patternFacts(r).map((t) => el("li", {}, el("span", { className: "v", text: "・" }), el("span", { className: "name", text: t })))),
    )),
  );
}

/** 底固めのパターン: チャートに重ねて描き、下の欄に状態とスコアの内訳を出す（参考。判定には使わない） */
function renderBottoms() {
  const sigs = bottomLayer.refresh(S.candles, S.nClosed, S.tf, S.pair, S.overlays.bt && S.candles.length > 0);
  const box = $("bottomBox");
  box.hidden = !S.overlays.bt || !S.candles.length;
  const last = bottomLayer.lastI;
  $("bottomTitle").textContent = sigs.length ? `底固めのパターン（${sigs.length}つ）` : "底固めのパターン（いまは無し）";
  const body = $("bottomBody");
  if (!sigs.length) {
    body.replaceChildren(el("p", { className: "muted", text: S.nClosed < 30 ? "足が少ないので調べていません。" : "形成中・成立したばかりの形はありません。" }));
    return;
  }
  body.replaceChildren(
    ...sigs.map((g) => {
      const done = knownAt(g, last) === CONFIRMED;
      const sc = scoreAt(g, last);
      const col = done ? DONE_COLOR : FORM_COLOR;
      const facts = [`ネックライン ${price(g.neckline)}`];
      if (g.target !== null) facts.push(`目安 ${price(g.target)}`);
      if (g.stop !== null) facts.push(`割ったら崩れ ${price(g.stop)}`);
      const when = done ? `成立 ${jstText(S.candles[g.detectedI].time)}` : `形が見えた足 ${jstText(S.candles[g.formingI].time)}`;
      const hit = g.targetHitI !== null && g.targetHitI <= last ? "・目安に到達" : "";
      return el("div", { className: "bt" },
        el("div", { className: "bt-head" },
          el("span", { className: "bt-name", style: { color: col }, text: `${sc >= SCORE.threshold ? "★" : ""}${NAMES[g.kind]}（${done ? "成立" : "形成中"}）` }),
          el("span", { className: "bt-score", text: `スコア ${sc}（基準 ${SCORE.threshold}）` }),
        ),
        el("p", { className: "muted", text: `${when}${hit}　${facts.join("　")}` }),
        el("ul", { className: "bt-rows" },
          ...breakdown(g, last).map(([name, pts, desc]) => el("li", {},
            el("span", { className: "v", text: `${pts >= 0 ? "+" : ""}${pts}` }),
            el("span", { className: "name", text: name }),
            el("span", { className: "why", text: desc }),
          )),
        ),
      );
    }),
  );
}

function renderPanels() {
  renderHistory();
  renderHolding();
  renderLines();
  renderCalc();
}

function render(from = 0) {
  if (!S.candles.length) return;
  recompute();
  if (S.sel !== null && S.sel >= S.candles.length) S.sel = null;
  applyMain(from);
  applySub(from);
  overlays.refresh();
  renderEvents();
  renderBottoms();
  renderPatterns();
  renderHeader();
  renderJudge();
  renderPanels();
}

/** 足はそのままで、重ねる線・帯・パネルだけを描き直す（保有や線を変えたとき） */
function redrawExtras() {
  overlays.refresh();
  renderHeader();
  renderHolding();
  renderLines();
  if (S.view === "watch") renderWatch();
}

// ---------------------------------------------------------------- 通信
function setStatus(msg, isErr = false) {
  $("status").textContent = msg;
  $("status").className = isErr ? "err" : "";
}

async function load() {
  const token = ++S.token;
  setStatus("読み込み中…");
  refreshStrip();
  try {
    const candles = await fetchHistory(S.pair, S.tf, HISTORY_N);
    if (token !== S.token) return;
    S.candles = candles;
    S.sel = null;
    buildSub();
    render(0);
    showRecent();
    setStatus(`更新 ${new Date().toLocaleTimeString("ja-JP")}（${candles.length}本）`);
    overlays.loadDaily(); // 待たない（日足の取得に数秒かかるので、チャートは先に見せる）
    overlays.pollWalls();
  } catch (e) {
    if (token !== S.token) return;
    setStatus(`読み込めませんでした: ${e.message}`, true);
  }
}

let polling = false;
async function poll() {
  if (polling || document.hidden) return;
  if (!S.candles.length) return;
  polling = true;
  const token = S.token;
  try {
    const [latest, tickers] = await Promise.all([fetchLatest(S.pair, S.tf), fetchTickers().catch(() => null)]);
    if (token !== S.token) return;
    if (tickers) {
      S.tickers = tickers;
      refreshPairLabels();
      if (S.view === "hold") renderHoldings();
    }
    const next = merge(S.candles, latest);
    const from = changedFrom(S.candles, next);
    S.candles = next;
    render(from);
    setStatus(`更新 ${new Date().toLocaleTimeString("ja-JP")}（${S.candles.length}本）`);
    overlays.loadDaily(); // 開きっぱなしでも、30分ごとに日足の線を計算し直す
  } catch (e) {
    if (token === S.token) setStatus(`更新できませんでした（次回再試行）: ${e.message}`, true);
  } finally {
    polling = false;
  }
}

// ---------------------------------------------------------------- 画面の部品
function refreshPairLabels() {
  const sel = $("pair");
  const have = new Map([...sel.options].map((o) => [o.value, o]));
  const list = S.tickers.length ? S.tickers.map((t) => t.pair) : [...new Set([S.pair, ...FIRST_PAIRS])];
  if (list.length !== have.size || list.some((p) => !have.has(p))) {
    const order = [...FIRST_PAIRS.filter((p) => list.includes(p)), ...list.filter((p) => !FIRST_PAIRS.includes(p)).sort()];
    sel.replaceChildren(...order.map((p) => el("option", { value: p, text: pairName(p) })));
    if (!order.includes(S.pair)) S.pair = order[0];
  }
  for (const o of sel.options) {
    const t = S.tickers.find((x) => x.pair === o.value);
    const mark = markOf(bottomsFound(), o.value); // 形成中の底固めがある銘柄に印（bottomwatch.js）
    o.textContent = (t ? `${pairName(o.value)}  ${t.change >= 0 ? "+" : ""}${t.change.toFixed(1)}%` : pairName(o.value)) + (mark ? `  ${mark}` : "");
  }
  sel.value = S.pair;
}

function switchPair(pair) {
  S.pair = pair;
  $("pair").value = pair;
  saveStore();
  clearCharts();
  load();
}

function buildTfs() {
  const nav = $("tfs");
  nav.replaceChildren(...TIMEFRAMES.map(([k]) => el("button", { type: "button", text: k, "aria-pressed": String(k === S.tf), onclick: () => switchTf(k) })));
}
function switchTf(tf) {
  if (tf === S.tf) return;
  S.tf = tf;
  saveStore();
  buildTfs();
  clearCharts();
  load();
}

/** ウォッチリストや時間足の並びから、その銘柄・足のチャートを開く */
function openChart(pair, tf) {
  const changed = pair !== S.pair || tf !== S.tf;
  S.pair = pair;
  S.tf = tf;
  $("pair").value = pair;
  saveStore();
  buildTfs();
  showView("chart");
  if (changed) {
    clearCharts();
    load();
  }
  window.scrollTo({ top: 0 });
}

function showView(view) {
  S.view = view;
  saveStore();
  for (const [k] of VIEWS) $(`view-${k}`).hidden = k !== view;
  for (const b of $("views").children) b.setAttribute("aria-pressed", String(b.dataset.view === view));
  if (view !== "chart") setDrawing(false);
  if (view === "chart") {
    if (pendingRecent) showRecent();
    refreshStrip();
    overlays?.pollWalls();
  } else if (view === "watch") {
    renderWatch();
    refreshWatch();
  } else if (view === "hold") renderHoldings();
  else if (view === "scan") renderScan();
  else renderCalc();
}

function setDrawing(on) {
  drawing = on;
  $("drawBtn").setAttribute("aria-pressed", String(on));
  $("drawHint").hidden = !on;
}

function chipButton([k, label, color]) {
  return el("button", {
    type: "button", text: label, "data-c": "1", "data-key": k, style: { "--c": color }, "aria-pressed": String(!!S.overlays[k]),
    onclick: (e) => {
      S.overlays[k] = !S.overlays[k];
      e.currentTarget.setAttribute("aria-pressed", String(S.overlays[k]));
      saveStore();
      if (!S.candles.length) return;
      applyMain(0);
      overlays.refresh();
      renderBottoms();
      renderPatterns();
      overlays.loadDaily();
      if (k === "walls") overlays.pollWalls();
      if (k === "ichi") showRecent();
    },
  });
}

function buildChips() {
  $("chips").replaceChildren(...CHIPS.map(chipButton));
  const draw = el("button", { type: "button", id: "drawBtn", text: "✏ 線を引く", "aria-pressed": "false", onclick: () => setDrawing(!drawing) });
  $("lineChips").replaceChildren(draw, ...LINE_CHIPS.map(chipButton));
  $("subtabs").replaceChildren(
    ...SUBS.map(([k, label]) =>
      el("button", {
        type: "button", text: label, "aria-pressed": String(k === S.sub),
        onclick: () => {
          S.sub = k;
          saveStore();
          for (const b of $("subtabs").children) b.setAttribute("aria-pressed", String(b.textContent === label));
          buildSub();
          if (S.candles.length) {
            applySub(0);
            const r = main.timeScale().getVisibleLogicalRange();
            if (r) sub.timeScale().setVisibleLogicalRange(r);
          }
        },
      }),
    ),
  );
}

function buildViews() {
  $("views").replaceChildren(...VIEWS.map(([k, label]) => el("button", { type: "button", text: label, "data-view": k, "aria-pressed": String(k === S.view), onclick: () => showView(k) })));
}

// ---------------------------------------------------------------- 設定ダイアログ
function openSettings() {
  const f = $("form");
  const box = $("ruleBoxes");
  box.replaceChildren(
    ...RULES.map(([k, label]) => {
      const cb = el("input", { type: "checkbox", name: `rule_${k}`, checked: !!S.params.enabled[k] });
      return el("label", {}, cb, document.createTextNode(label));
    }),
  );
  for (const k of ["buyTh", "sellTh", "rsiLo", "rsiHi", "volMult", "volLen"]) f.elements[k].value = S.params[k];
  $("dlg").showModal();
}

function applySettings(next) {
  S.params = next;
  saveStore();
  buildSub(); // 基準線の位置が変わるので作り直す
  if (S.candles.length) {
    render(0);
    const r = main.timeScale().getVisibleLogicalRange();
    if (r) sub.timeScale().setVisibleLogicalRange(r);
  }
  renderStrip();
  if (S.view === "watch") renderWatch();
}

function readSettings() {
  const f = $("form");
  const o = { enabled: {} };
  for (const [k] of RULES) o.enabled[k] = f.elements[`rule_${k}`].checked;
  for (const k of ["buyTh", "sellTh", "rsiLo", "rsiHi", "volMult", "volLen"]) o[k] = f.elements[k].value;
  return paramsFrom(o);
}

// ---------------------------------------------------------------- 起動
function start() {
  if (!LC) {
    setStatus("チャートの部品を読み込めませんでした。通信を確認して、再読み込みしてください", true);
    return;
  }
  applyPublicText();
  refreshPairLabels();
  buildViews();
  buildTfs();
  buildChips();
  buildCharts();
  buildSub();
  initWatch({ openChart });
  initHoldings({ openChart });
  initScan(openChart);
  initBottomWatch(openChart, refreshPairLabels);
  initPanels({
    changed: redrawExtras,
    selectBar: (i) => {
      S.sel = i;
      renderJudge();
      main.timeScale().setVisibleLogicalRange({ from: i - 60, to: i + 60 });
      $("main").scrollIntoView({ block: "center" });
    },
  });
  renderPanels();

  $("pair").addEventListener("change", (e) => switchPair(e.target.value));
  $("chg").addEventListener("click", () => {
    S.basis = S.basis === "bar" ? "day" : "bar";
    saveStore();
    renderHeader();
  });
  if (SIGNALS) $("settingsBtn").addEventListener("click", openSettings);
  $("cancelBtn").addEventListener("click", () => $("dlg").close());
  $("resetBtn").addEventListener("click", () => {
    const d = defaultParams();
    for (const [k] of RULES) $("form").elements[`rule_${k}`].checked = d.enabled[k];
    for (const k of ["buyTh", "sellTh", "rsiLo", "rsiHi", "volMult", "volLen"]) $("form").elements[k].value = d[k];
  });
  $("form").addEventListener("submit", () => applySettings(readSettings()));
  $("latestBtn").addEventListener("click", () => {
    S.sel = null;
    renderJudge();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    poll();
    refreshWatch();
    refreshStrip();
    loadFearGreed();
  });
  setInterval(poll, POLL_MS);
  setInterval(refreshWatch, WATCH_MS);
  setInterval(refreshStrip, STRIP_MS);
  setInterval(() => {
    if (S.view === "chart" && !document.hidden) overlays.pollWalls();
  }, WALLS_MS);
  setInterval(loadFearGreed, FG_MS);
  loadFearGreed();

  pendingRecent = S.view !== "chart";
  showView(S.view);

  fetchTickers()
    .then((t) => {
      S.tickers = t;
      refreshPairLabels();
      if (S.view === "watch") renderWatch();
      if (S.view === "hold") renderHoldings();
      sweepBottoms(); // 形成中の底固めを、裏で全銘柄について調べる（15分ごとに調べ直す）
    })
    .catch(() => {})
    .finally(load);

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

start();
// 動作確認(tests/)用
window.__chartweb = { S, poll, openChart, showView, get overlays() { return overlays; }, get main() { return main; }, get sub() { return sub; }, get candleSeries() { return candleSeries; } };
