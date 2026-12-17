// チャートの形（三角保ち合い・ウェッジ・ダブルトップ／ボトム・三尊／逆三尊）を、価格のペインに重ねて描く（計算は patterns.js）。
// Discord の「相場の解説」で知らせている形と同じ計算。確定した足の直近120本で探す。足が増えたとき・銘柄や時間足を変えたときだけ調べ直す。
// 三角・ウェッジは2本の線を先端まで（最後の足より先は点線）、ダブルトップ／ボトムはネックラインと山（谷）の線、三尊はネックライン。

import { findAll, at } from "./patterns.js";
import { fmtPrice } from "./datafeed.js";
import { freeY } from "./bottomlayer.js";

export const PATTERN_COLOR = "#ce93d8";
const BREAK_UP = "#26a69a";
const BREAK_DOWN = "#ef5350";
const FONT = 11;
export const STATE_TEXT = { inside: "形の中", up: "上に抜けた", down: "下に抜けた" };
const POINT_TEXT = { dtop: { 1: "山1", 2: "山2", N: "ネック" }, dbottom: { 1: "谷1", 2: "谷2", N: "ネック" }, hs: { L: "左肩", H: "頭", R: "右肩" }, ihs: { L: "左肩", H: "頭", R: "右肩" } };
const SHORT = { sym: "三角保ち合い", asc: "上昇三角形", desc: "下降三角形", rwedge: "上昇ウェッジ", fwedge: "下降ウェッジ", dtop: "ダブルトップ", dbottom: "ダブルボトム", hs: "三尊", ihs: "逆三尊" };
export const shortName = (k) => SHORT[k] || k;

function draw(scope, st, chart, series) {
  const ts = chart.timeScale();
  const { context: g, horizontalPixelRatio: hr, verticalPixelRatio: vr, bitmapSize } = scope;
  const X = (i) => {
    const x = ts.logicalToCoordinate(i);
    return x === null ? null : x * hr;
  };
  const Y = (p) => {
    const y = series.priceToCoordinate(p);
    return y === null ? null : y * vr;
  };
  const seg = (i1, p1, i2, p2, color, width, dash) => {
    const a = [X(i1), Y(p1)];
    const b = [X(i2), Y(p2)];
    if (a.includes(null) || b.includes(null)) return;
    g.beginPath();
    g.moveTo(...a);
    g.lineTo(...b);
    g.strokeStyle = color;
    g.lineWidth = width * hr;
    g.setLineDash(dash.map((d) => d * hr));
    g.stroke();
  };
  const font = (bold) => `${bold ? "bold " : ""}${Math.round(FONT * vr)}px -apple-system, "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif`;
  g.save();
  st.boxes = [];
  const lastI = st.lastI;
  for (const r of st.found) {
    const o = r.offset;
    const col = r.state === "up" ? BREAK_UP : r.state === "down" ? BREAK_DOWN : PATTERN_COLOR;
    for (const ln of r.lines) {
      const i1 = ln.i1 + o;
      const i2 = ln.i2 + o;
      const end = Math.min(i2, lastI);
      seg(i1, ln.p1, end, at(ln, end - o), col, 1.6, []);
      if (i2 > lastI) seg(lastI, at(ln, lastI - o), i2, ln.p2, col, 1.2, [4, 4]); // 最後の足より先（三角の先端まで）
      else if (r.family !== "triangle") seg(lastI, ln.p2, lastI + 3, ln.p2, col, 1.2, [4, 4]);
    }
    g.setLineDash([]);
    g.font = font(false);
    for (const [i, p, lab] of r.points) {
      const x = X(i + o);
      const y = Y(p);
      if (x === null || y === null) continue;
      g.beginPath();
      g.arc(x, y, 4 * hr, 0, 2 * Math.PI);
      g.strokeStyle = col;
      g.lineWidth = 1.5 * hr;
      g.stroke();
      const t = (POINT_TEXT[r.kind] || {})[lab] || lab;
      const above = r.kind === "dtop" || r.kind === "hs" ? lab !== "N" : lab === "N";
      g.fillStyle = col;
      g.textAlign = "center";
      g.textBaseline = above ? "bottom" : "top";
      g.fillText(t, x, above ? y - 7 * vr : y + 7 * vr);
    }
    // 名前と状態のラベル（形の始まりの下。右端・下端で切れないように寄せる）
    const low = Math.min(...r.lines.map((ln) => Math.min(ln.p1, at(ln, Math.min(ln.i2, lastI - o)))));
    let x = X(r.start + o);
    let y = Y(low);
    if (x === null || y === null) continue;
    const head = shortName(r.kind);
    const tail = `（${STATE_TEXT[r.state]}）`;
    g.font = font(true);
    const hw = g.measureText(head).width;
    g.font = font(false);
    const pad = 4 * hr;
    const w = hw + g.measureText(tail).width + 2 * pad;
    const h = (FONT + 6) * vr;
    x = Math.max(2 * hr, Math.min(x, bitmapSize.width - w - 2 * hr));
    y = Math.min(bitmapSize.height - h - 2 * vr, y + 14 * vr);
    y = freeY(st.boxes, x / hr, y / vr, w / hr, h / vr, +1) * vr; // ほかのラベルと重なるなら下へずらす
    g.fillStyle = "rgba(19,23,34,0.85)";
    g.fillRect(x, y, w, h);
    g.strokeStyle = col;
    g.lineWidth = hr;
    g.strokeRect(x, y, w, h);
    g.textAlign = "left";
    g.textBaseline = "middle";
    g.font = font(true);
    g.fillStyle = col;
    g.fillText(head, x + pad, y + h / 2);
    g.font = font(false);
    g.fillStyle = "#d1d4dc";
    g.fillText(tail, x + pad + hw, y + h / 2);
    st.boxes.push({ x: x / hr, y: y / vr, w: w / hr, h: h / vr });
  }
  g.restore();
}

/** refresh(candles, atr, nClosed, tf, pair, on) -> 見つかった形の一覧 */
export function createPatternLayer(chart, series) {
  const st = { found: [], lastI: 0, boxes: [] };
  let chartRef = null;
  let seriesRef = null;
  let update = null;
  let key = "";
  const renderer = { draw: (target) => chartRef && st.found.length && target.useBitmapCoordinateSpace((scope) => draw(scope, st, chartRef, seriesRef)) };
  const view = { zOrder: () => "top", renderer: () => renderer };
  series.attachPrimitive({
    attached(p) {
      chartRef = p.chart;
      seriesRef = p.series;
      update = p.requestUpdate;
    },
    detached() {
      chartRef = seriesRef = update = null;
    },
    updateAllViews() {},
    paneViews: () => [view],
  });

  function refresh(candles, atr, nClosed, tf, pair, on) {
    if (!on || nClosed < 30 || !atr) {
      key = "";
      st.found = [];
      update?.();
      return st.found;
    }
    const k = `${pair}|${tf}|${nClosed}|${candles[nClosed - 1].time}`;
    if (k !== key) {
      key = k;
      st.lastI = nClosed - 1;
      st.found = findAll(candles.slice(0, nClosed), atr.slice(0, nClosed));
    }
    update?.();
    return st.found;
  }

  const hitTest = (x, y) => st.boxes.some((o) => x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h);
  return { refresh, hitTest, get found() { return st.found; } };
}

/** 下の欄に出す文（目安の価格つき） */
export function patternFacts(r) {
  const out = [];
  if (r.family === "triangle") {
    out.push(`上の線 ${fmtPrice(r.up_level)}・下の線 ${fmtPrice(r.down_level)}`);
    out.push(`上に抜けたときの目安 ${fmtPrice(r.up_target)}・下に抜けたときの目安 ${fmtPrice(r.down_target)}`);
    out.push(`線に触れた回数 上${r.touches_upper}回・下${r.touches_lower}回（先端まで約${Math.max(0, Math.round(r.apex_in))}本）`);
  } else {
    out.push(`ネックライン ${fmtPrice(r.neck)}`);
    out.push(r.kind === "dtop" || r.kind === "hs" ? `割ったときの目安 ${fmtPrice(r.down_target)}` : `抜けたときの目安 ${fmtPrice(r.up_target)}`);
  }
  return out;
}
