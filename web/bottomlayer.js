// 底固めのパターンを、チャートの価格のペインに重ねて描く（計算は bottoms.js）。chartapp の chart_bottoms.py と同じ見た目。
// - 確定した足だけで調べる。足が増えたとき・銘柄や時間足を変えたときだけ調べ直す（15秒ごとの更新では調べない）
// - 出すのは、いま形成中のもの と 成立してから SHOW_BARS 本以内で崩れていないもの。同じ種類で重なるものはスコアの高い1つ、全部で3つまで
// - 形成中は点線（橙）、成立は実線（緑）。ネックライン・底の印・形をなぞる線・名前と状態とスコアのラベル・成立後の目安の線
// - スコアが基準（70）以上なら ★。内訳はチャートの下の「底固めのパターン」に出す（ラベルをタップすると開く）

import { detectAll, active, knownAt, scoreAt, lineAt, CONFIRMED, NAMES, SCORE, SHOW_BARS, MAX_SHOW } from "./bottoms.js";
import { fmtPrice } from "./datafeed.js";

export const FORM_COLOR = "#ffb74d";
export const DONE_COLOR = "#26a69a";
const TARGET_COLOR = "#80cbc4";
const FONT = 11;

/** ラベルが重ならない高さ（CSSの画素）。dir=-1 は上へ、+1 は下へずらす */
export function freeY(boxes, x, y, w, h, dir) {
  for (let k = 0; k < 8; k++) {
    const hit = boxes.find((o) => x < o.x + o.w && o.x < x + w && y < o.y + o.h && o.y < y + h);
    if (!hit) return y;
    y = dir < 0 ? hit.y - h - 2 : hit.y + hit.h + 2;
  }
  return y;
}

function draw(scope, st, chart, series) {
  const { sigs, lastI } = st;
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
  const path = (pts, color, width, dash) => {
    const xy = pts.map(([i, p]) => [X(i), Y(p)]).filter(([x, y]) => x !== null && y !== null);
    if (xy.length < 2) return;
    g.beginPath();
    xy.forEach(([x, y], k) => g[k ? "lineTo" : "moveTo"](x, y));
    g.strokeStyle = color;
    g.lineWidth = width * hr;
    g.setLineDash(dash.map((d) => d * hr));
    g.stroke();
  };
  const text = (s, x, y, color, align = "left", base = "alphabetic") => {
    g.fillStyle = color;
    g.textAlign = align;
    g.textBaseline = base;
    g.fillText(s, x, y);
  };
  g.save();
  g.font = `${Math.round(FONT * vr)}px -apple-system, "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif`;
  st.boxes = [];
  for (const s of sigs) {
    const done = knownAt(s, lastI) === CONFIRMED;
    const col = done ? DONE_COLOR : FORM_COLOR;
    const dash = done ? [] : [6, 4];
    if (s.outline.length) path(s.outline, col, 1.2, [2, 3]);
    for (const ln of s.lines) {
      const x2 = done && (ln.role === "upper" || ln.role === "lower") && s.formedI !== null ? s.formedI + 3 : Math.max(ln.i2, lastI) + 3;
      path([[ln.i1, lineAt(ln, ln.i1)], [x2, lineAt(ln, x2)]], col, 1.6, dash);
    }
    // 底・肩・頭の印
    g.setLineDash([]);
    for (const p of s.points) {
      if (!p.label || p.label === "ネック") continue;
      const x = X(p.i);
      const y = Y(p.price);
      if (x === null || y === null) continue;
      g.beginPath();
      g.arc(x, y, 4.5 * hr, 0, 2 * Math.PI);
      g.strokeStyle = col;
      g.lineWidth = 1.5 * hr;
      g.stroke();
      text(p.label, x, y + 7 * vr, col, "center", "top");
    }
    // 成立したら、目安の線
    if (done && s.target !== null) {
      const x1 = s.formedI !== null ? s.formedI : lastI;
      path([[x1, s.target], [lastI + 3, s.target]], TARGET_COLOR, 1, [2, 3]);
      const x = X(x1);
      const y = Y(s.target);
      if (x !== null && y !== null) text(`目安 ${fmtPrice(s.target)}`, x, y - 3 * vr, TARGET_COLOR);
    }
    // 名前・状態・スコアのラベル（形の始まりの上。右端・上端で切れないように寄せる）
    const sc = scoreAt(s, lastI);
    const hit = s.targetHitI !== null && s.targetHitI <= lastI ? "　目安に到達" : "";
    const head = `${sc >= SCORE.threshold ? "★" : ""}${NAMES[s.kind]}（${done ? "成立" : "形成中"}）`;
    const tail = `　スコア ${sc}${hit}`;
    const top = Math.max(s.neckline ?? -Infinity, ...s.lines.map((ln) => lineAt(ln, s.startI)));
    let x = X(s.startI);
    let y = Y(top);
    if (x === null || y === null) continue;
    const pad = 4 * hr;
    const w = g.measureText(head + tail).width + 2 * pad;
    const h = (FONT + 6) * vr;
    x = Math.max(2 * hr, Math.min(x, bitmapSize.width - w - 2 * hr));
    y = Math.max(2 * vr, y - h - 6 * vr);
    y = freeY(st.boxes, x / hr, y / vr, w / hr, h / vr, -1) * vr; // ほかのラベルと重なるなら上へずらす
    g.fillStyle = "rgba(19,23,34,0.85)";
    g.fillRect(x, y, w, h);
    g.strokeStyle = col;
    g.lineWidth = 1 * hr;
    g.strokeRect(x, y, w, h);
    g.font = `bold ${Math.round(FONT * vr)}px -apple-system, "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif`;
    text(head, x + pad, y + h / 2, col, "left", "middle");
    const hw = g.measureText(head).width;
    g.font = `${Math.round(FONT * vr)}px -apple-system, "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif`;
    text(tail, x + pad + hw, y + h / 2, "#d1d4dc", "left", "middle");
    st.boxes.push({ sig: s, x: x / hr, y: y / vr, w: w / hr, h: h / vr }); // タップの当たり判定（CSSの画素）
  }
  g.restore();
}

/** 価格のペインに重ねる層。refresh(candles, nClosed, tf, pair, on) -> いま出しているシグナル */
export function createBottomLayer(chart, series) {
  const st = { sigs: [], lastI: 0, boxes: [] };
  let chartRef = null;
  let seriesRef = null;
  let update = null;
  let key = "";
  const renderer = { draw: (target) => chartRef && st.sigs.length && target.useBitmapCoordinateSpace((scope) => draw(scope, st, chartRef, seriesRef)) };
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

  function refresh(candles, nClosed, tf, pair, on) {
    if (!on || nClosed < 30) {
      key = "";
      st.sigs = [];
      update?.();
      return st.sigs;
    }
    const k = `${pair}|${tf}|${nClosed}|${candles[nClosed - 1].time}`;
    if (k !== key) {
      key = k;
      const closed = candles.slice(0, nClosed);
      st.lastI = nClosed - 1;
      st.sigs = active(detectAll(closed, tf), st.lastI, SHOW_BARS, MAX_SHOW);
    }
    update?.();
    return st.sigs;
  }

  /** タップした所のラベル（CSSの画素）-> シグナル */
  function hitTest(x, y) {
    const b = st.boxes.find((o) => x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h);
    return b ? b.sig : null;
  }

  return { refresh, hitTest, get signals() { return st.sigs; }, get lastI() { return st.lastI; } };
}
