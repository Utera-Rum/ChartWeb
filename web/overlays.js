// チャートの上に重ねるもの: 価格の線（S/R・建値・前日前週前月・価格帯別出来高・板・自分で引いた線）、
// 上の時間足の移動平均、一目均衡表の雲と遅行スパン。計算は levels.js / srlines.js（どれも判定のスコアには使わない）。

import { TF_SEC, fmtPrice, fetchDepth } from "./datafeed.js";
import { ICHIMOKU_SHIFT } from "./indicators.js";
import { levels as srLevels, lineSpecs, HISTORY_DAYS } from "./srlines.js";
import { prevLevels, htfMa, htfFor, volumeProfile, orderWalls, costLevels, WEEK } from "./levels.js";
import { getCandles, peek } from "./cache.js";
import { S } from "./state.js";

const JST = 9 * 3600;
const DAILY_TTL_MS = 30 * 60 * 1000; // 日足は30分ごとに取り直す
const DAILY_RETRY_MS = 2 * 60 * 1000; // 取れなかったら2分待つ
const HTF_COLORS = ["#42a5f5", "#ffa726"];
const PERIODS = [["lvDay", "day", "前日", "#90caf9"], ["lvWeek", "week", "前週", "#ce93d8"], ["lvMonth", "month", "前月", "#ffcc80"]];
const SOLID = 0;
const DOTTED = 1;
const DASHED = 2;

/** 価格の線のまとまり。名前で持って、作り直さずに位置と文字だけを変える */
class Lines {
  constructor(series) {
    this.series = series;
    this.items = new Map();
  }
  set(specs) {
    const keep = new Set(specs.map((s) => s.name));
    for (const [name, line] of this.items) {
      if (keep.has(name)) continue;
      this.series.removePriceLine(line);
      this.items.delete(name);
    }
    for (const s of specs) {
      const o = { price: s.price, color: s.color, lineWidth: s.width ?? 1, lineStyle: s.style ?? SOLID, axisLabelVisible: s.axis ?? true, title: s.title ?? "" };
      const old = this.items.get(s.name);
      if (old) old.applyOptions(o);
      else this.items.set(s.name, this.series.createPriceLine(o));
    }
  }
}

/** Lightweight Charts の上に、自分で絵を描くための部品 */
function primitive(draw) {
  let chart = null;
  let series = null;
  let update = null;
  let data = null;
  const renderer = {
    draw: (target) => {
      if (data && chart) target.useBitmapCoordinateSpace((scope) => draw(scope, data, chart, series));
    },
  };
  const view = { zOrder: () => "bottom", renderer: () => renderer };
  return {
    attached(p) {
      chart = p.chart;
      series = p.series;
      update = p.requestUpdate;
    },
    detached() {
      chart = series = update = null;
    },
    updateAllViews() {},
    paneViews: () => [view],
    setData(d) {
      data = d;
      update?.();
    },
  };
}

// 一目の雲: 先行スパンA・Bの間を塗る（26本先へずらす。足より右の、まだ無い場所にも描く）
function drawCloud(scope, { a, b }, chart, series) {
  const ts = chart.timeScale();
  const range = ts.getVisibleLogicalRange();
  if (!range) return;
  const { context: g, horizontalPixelRatio: hr, verticalPixelRatio: vr } = scope;
  const up = new Path2D();
  const dn = new Path2D();
  const poly = (path, pts) => {
    pts.forEach(([x, v], i) => path[i ? "lineTo" : "moveTo"](x * hr, series.priceToCoordinate(v) * vr));
    path.closePath();
  };
  const from = Math.max(ICHIMOKU_SHIFT, Math.floor(range.from) - 1);
  const to = Math.min(a.length - 1 + ICHIMOKU_SHIFT, Math.ceil(range.to) + 1);
  for (let i = from; i < to; i++) {
    const k = i - ICHIMOKU_SHIFT;
    if (![a[k], b[k], a[k + 1], b[k + 1]].every(Number.isFinite)) continue;
    const x0 = ts.logicalToCoordinate(i);
    const x1 = ts.logicalToCoordinate(i + 1);
    if (x0 === null || x1 === null) continue;
    const d0 = a[k] - b[k];
    const d1 = a[k + 1] - b[k + 1];
    if (d0 * d1 >= 0) {
      const pts = [[x0, a[k]], [x1, a[k + 1]], [x1, b[k + 1]], [x0, b[k]]];
      if (d0 + d1 >= 0) poly(up, pts);
      else poly(dn, [...pts].reverse());
    } else {
      // この区間でAとBが入れ替わる
      const t = d0 / (d0 - d1);
      const xm = x0 + (x1 - x0) * t;
      const vm = a[k] + (a[k + 1] - a[k]) * t;
      poly(d0 > 0 ? up : dn, [[x0, a[k]], [xm, vm], [x0, b[k]]]);
      poly(d1 > 0 ? up : dn, [[xm, vm], [x1, a[k + 1]], [x1, b[k + 1]]]);
    }
  }
  g.fillStyle = "rgba(38,166,154,0.16)";
  g.fill(up);
  g.fillStyle = "rgba(239,83,80,0.16)";
  g.fill(dn);
}

// 価格帯別出来高: 画面の右端から左へ棒を出す
function drawProfile(scope, { edges, volumes }, _chart, series) {
  const { context: g, bitmapSize, verticalPixelRatio: vr } = scope;
  const max = Math.max(...volumes);
  const span = bitmapSize.width * 0.3;
  g.fillStyle = "rgba(120,144,156,0.35)";
  for (let b = 0; b < volumes.length; b++) {
    const y0 = series.priceToCoordinate(edges[b]);
    const y1 = series.priceToCoordinate(edges[b + 1]);
    if (y0 === null || y1 === null) return;
    const w = (span * volumes[b]) / max;
    g.fillRect(bitmapSize.width - w, y1 * vr, w, Math.max(1, (y0 - y1) * vr - 1));
  }
}

export function createOverlays(chart, candleSeries, onDaily) {
  const thin = { lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
  // 上の時間足の線は、目盛りの範囲に入れない（遠い線に合わせて、ローソクがつぶれないように）
  const htf = HTF_COLORS.map((color) => chart.addLineSeries({ ...thin, color, lineWidth: 2, autoscaleInfoProvider: () => null }));
  const chikou = chart.addLineSeries({ ...thin, color: "#adb5bd" });
  const lines = Object.fromEntries(["sr", "cost", "period", "vprof", "walls", "user", "real"].map((k) => [k, new Lines(candleSeries)]));
  const cloud = primitive(drawCloud);
  const profile = primitive(drawProfile);
  candleSeries.attachPrimitive(cloud);
  candleSeries.attachPrimitive(profile);

  const srCache = new Map(); // 銘柄 -> {daily, lv}
  const failedAt = new Map();
  let walls = { pair: "", list: [] };
  let wallsBusy = false;

  const dailyOf = (pair) => peek(pair, "1d", HISTORY_DAYS);
  const needsDaily = () => S.overlays.sr || (TF_SEC[S.tf] < WEEK && (S.overlays.lvDay || S.overlays.lvWeek || S.overlays.lvMonth || S.overlays.htf));

  /** 日足が必要な線があれば、取って（取り置きがあれば使って）描き直す。取れなくてもチャートは見られる */
  async function loadDaily() {
    const pair = S.pair;
    if (!needsDaily() || Date.now() - (failedAt.get(pair) || 0) < DAILY_RETRY_MS) return;
    try {
      await getCandles(pair, "1d", HISTORY_DAYS, DAILY_TTL_MS);
      failedAt.delete(pair);
    } catch {
      failedAt.set(pair, Date.now());
      return;
    }
    if (pair === S.pair) onDaily(); // 取得中に銘柄を切り替えていなければ
  }

  async function pollWalls() {
    if (!S.overlays.walls || wallsBusy || !S.candles.length) return;
    wallsBusy = true;
    const pair = S.pair;
    try {
      const { bids, asks } = await fetchDepth(pair);
      if (pair !== S.pair || !S.candles.length) return;
      walls = { pair, list: orderWalls(bids, asks, S.candles[S.candles.length - 1].close) };
    } catch {
      walls = { pair, list: [] }; // 古い板は出し続けない
    } finally {
      wallsBusy = false;
    }
    refresh();
  }

  function refresh() {
    const c = S.candles;
    const on = S.overlays;
    if (!c.length || !S.d) {
      for (const l of Object.values(lines)) l.set([]);
      for (const s of [...htf, chikou]) s.setData([]);
      cloud.setData(null);
      profile.setData(null);
      return;
    }
    const n = c.length;
    const last = c[n - 1].close;
    const now = Date.now() / 1000;
    const dur = TF_SEC[S.tf];
    const daily = dailyOf(S.pair);

    // サポート／抵抗（見ている時間足に関係なく、日足から）
    let sr = [];
    if (on.sr && daily) {
      let hit = srCache.get(S.pair);
      if (!hit || hit.daily !== daily) srCache.set(S.pair, (hit = { daily, lv: srLevels(daily) }));
      sr = lineSpecs(hit.lv).map((s, i) => ({ name: `sr${i}`, price: s.price, color: s.color, width: s.lineWidth }));
    }
    lines.sr.set(sr);

    // 前日・前週・前月（週足以上では出さない）
    const period = [];
    if (daily && dur < WEEK) {
      const prev = prevLevels(daily, now);
      for (const [key, kind, name, color] of PERIODS) {
        const p = on[key] && prev[kind];
        if (!p) continue;
        period.push(
          { name: `${kind}H`, price: p.high, color, style: DASHED, title: `${name}高` },
          { name: `${kind}L`, price: p.low, color, style: DASHED, title: `${name}安` },
          { name: `${kind}C`, price: p.close, color, style: DOTTED, title: `${name}終` },
        );
      }
    }
    lines.period.set(period);

    // 上の時間足の移動平均
    const spec = on.htf && daily ? htfFor(dur) : null;
    const ma = spec ? htfMa(c.map((x) => x.time), daily, spec.periods, spec.htf, now) : null;
    htf.forEach((series, i) => {
      if (!spec) {
        series.applyOptions({ lastValueVisible: false, title: "" });
        series.setData([]);
        return;
      }
      const p = spec.periods[i];
      series.applyOptions({ lastValueVisible: true, title: `${spec.name}${p}` });
      series.setData(c.map((x, k) => (Number.isFinite(ma[p][k]) ? { time: x.time + JST, value: ma[p][k] } : { time: x.time + JST })));
    });

    // 一目: 雲と、遅行スパン（いまの終値を26本前の位置に）
    cloud.setData(on.ichi ? { a: S.d.spanA, b: S.d.spanB } : null);
    chikou.setData(on.ichi ? c.map((x, i) => (i + ICHIMOKU_SHIFT < n ? { time: x.time + JST, value: c[i + ICHIMOKU_SHIFT].close } : { time: x.time + JST })) : []);

    // 価格帯別出来高
    const vp = on.vprof ? volumeProfile(c) : null;
    profile.setData(vp);
    lines.vprof.set(vp ? [
      { name: "poc", price: vp.poc, color: "#ffeb3b", width: 2, title: "POC" },
      { name: "vah", price: vp.vah, color: "#ffb74d", style: DOTTED, title: "VAH" },
      { name: "val", price: vp.val, color: "#ffb74d", style: DOTTED, title: "VAL" },
    ] : []);

    // 板の厚い価格帯
    lines.walls.set(on.walls && walls.pair === S.pair ? walls.list.map((w, i) => ({
      name: `${w.side}${i}`, price: w.price, style: DASHED, width: w.ratio >= 6 ? 2 : 1,
      color: w.side === "bid" ? "#26a69a" : "#ef5350", title: w.side === "bid" ? "買い板" : "売り板",
    })) : []);

    // 自分の建値と、ATRから測った損切り・利確の目安
    const h = on.cost && S.holdings[S.pair];
    const cost = h ? costLevels(h.avg, h.qty, last, S.d.atr[n - 1]) : null;
    const costSpecs = [];
    if (cost) {
      costSpecs.push({ name: "cost", price: cost.cost, color: "#ffb74d", width: 2, title: "建値" });
      if (cost.stop !== null) {
        costSpecs.push({ name: "stop", price: cost.stop, color: "#ef5350", style: DASHED, title: "損切り目安" });
        costSpecs.push({ name: "target", price: cost.target, color: "#26a69a", style: DASHED, title: "利確目安" });
      }
    }
    lines.cost.set(costSpecs);

    // 自分で引いた線
    lines.user.set((S.hlines[S.pair] || []).map((p, i) => ({ name: `u${i}`, price: p, color: "#e0e0e0", title: "自分の線" })));

    // 平均足を出している間は、実際の現在値の線を別に引く（ローソクの終値は平均した値になるため）
    candleSeries.applyOptions({ lastValueVisible: !on.ha, priceLineVisible: !on.ha });
    lines.real.set(on.ha ? [{ name: "real", price: last, color: last >= c[n - 1].open ? "#26a69a" : "#ef5350", style: DOTTED, title: `現在値 ${fmtPrice(last)}` }] : []);
  }

  return { refresh, loadDaily, pollWalls, srCache };
}
