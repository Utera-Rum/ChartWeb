// 底固めのパターン（ダブルボトム・逆三尊・下降ウェッジ・丸底）。chartapp の bottoms/ と同じ結果にする
// （tests/make_bottoms_fixture.py → tests/parity.html で突き合わせる）。参考の表示で、判定のスコアには使わない。
//
// 足は確定したものだけを渡す（形成中の最後の足は外す）。足を1本ずつ進めて、その時点までの足で分かることだけで判定する。
// どのシグナルも「いつ分かったか」（formingI・detectedI など）を持つ。スコアは形の一致度×0.6 に出来高・RSI・MACD・移動平均の加点。

import { atr as atrOf, rsi as rsiOf, macd as macdOf, sma } from "./indicators.js";

export const FORMING = "forming";
export const CONFIRMED = "confirmed";
export const FAILED = "failed";
export const EXPIRED = "expired";
export const UPDATED = "updated";
export const STATE_NAMES = { forming: "形成中", confirmed: "成立", failed: "崩れた", expired: "期限切れ", updated: "更新された" };

export const ATR_N = 14;
export const ATR_MULT = 2.0;
export const CONFIRM_BARS = 2;
export const SHOW_BARS = 60; // 成立してからこの本数のあいだ出す
export const MAX_SHOW = 3; // 一度に出す数

export const NAMES = { double_bottom: "ダブルボトム", inverse_hs: "逆三尊", falling_wedge: "下降ウェッジ", rounding_bottom: "丸底" };
const TFS = { rounding_bottom: ["1d", "1w", "1M"] }; // 探す足（無ければ全部）

export const PARAMS = {
  double_bottom: { low_tol: 0.03, depth_atr: 1.5, min_gap: 5, max_gap: 150, need_prior: true, break_tol: 0, fail_tol: 0, expire_bars: 60, life_bars: 120 },
  inverse_hs: {
    shoulder_tol: 0.05, head_atr: 0.5, depth_atr: 1.5, neck_tilt: 0.6, sym_ratio: 3.0, max_len: 200, need_prior: true,
    break_tol: 0, fail_tol: 0, expire_bars: 60, life_bars: 120,
  },
  falling_wedge: {
    min_swings: 4, max_swings: 9, min_len: 15, max_len: 250, min_squeeze: 0.75, fit_atr: 1.0, close_tol: 0.01, apex_max: 1.5,
    break_tol: 0, fail_tol: 0.01, expire_bars: 60, life_bars: 120, retest_bars: 10, retest_tol: 0.01, retest_points: 10,
  },
  rounding_bottom: {
    min_len: 20, max_len: 250, depth_atr: 3.0, min_recover: 0.5, center: 0.2, min_r2: 0.6, bottom_zone: 0.25, bottom_share: 0.3,
    break_tol: 0, fail_tol: 0, expire_bars: 60, life_bars: 120,
  },
};
export const SCORE = {
  shape_weight: 0.6, threshold: 70, vol_n: 20, vol_low_ratio: 0.9, vol_low_points: 6, vol_break_mult: 1.5, vol_break_points: 8,
  rsi_n: 14, rsi_gap: 3.0, rsi_price_tol: 0.01, rsi_div_points: 8, macd_cross_points: 6, macd_hist_points: 4, ma_n: 20, ma_bars: 10, ma_up_points: 6,
};

const fin = Number.isFinite;
const round = (x) => {
  // Python の round（ちょうど半分は偶数へ）
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
};
/** 小数 k 桁の文字（Python の f"{x:.kf}" と同じ。ちょうど半分は偶数へ。toFixed は大きい方へ丸める） */
export function fmt(x, k) {
  const exact = x.toFixed(Math.min(100, k + 40)); // 2進数の値をそのまま10進数に（ちょうど半分かを見る）
  const dot = exact.indexOf(".");
  const rest = exact.slice(dot + 1 + k);
  if (!/^50*$/.test(rest)) return x.toFixed(k);
  const head = exact.slice(0, dot + 1 + k).replace(/\.$/, "");
  const last = Number(head[head.length - 1]);
  if (last % 2 === 0) return head; // 偶数ならそのまま（切り捨て）
  return x.toFixed(k); // 奇数なら大きい方（toFixed と同じ）
}

// ---------------------------------------------------------------- 転換点（ATRのジグザグ）
function argExt(a, from, to, better) {
  let b = from;
  for (let i = from + 1; i < to; i++) if (better(a[i], a[b])) b = i;
  return b;
}

/** -> 確定した順の [{kind:"L"|"H", i, price, confirmedI}] */
export function zigzag(h, l, a, mult = ATR_MULT, confirmBars = CONFIRM_BARS) {
  const n = h.length;
  const out = [];
  if (n === 0) return out;
  let dir = 0;
  let hi = 0;
  let lo = 0;
  const lt = (x, y) => x < y;
  const gt = (x, y) => x > y;
  const pushH = (k) => {
    out.push({ kind: "H", i: hi, price: h[hi], confirmedI: k });
    dir = -1;
    lo = argExt(l, hi + 1, k + 1, lt);
  };
  const pushL = (k) => {
    out.push({ kind: "L", i: lo, price: l[lo], confirmedI: k });
    dir = 1;
    hi = argExt(h, lo + 1, k + 1, gt);
  };
  for (let k = 1; k < n; k++) {
    const th = fin(a[k]) ? a[k] * mult : Infinity;
    if (dir === 1) {
      if (h[k] > h[hi]) hi = k;
      else if (h[hi] - l[k] >= th && k - hi >= confirmBars) pushH(k);
    } else if (dir === -1) {
      if (l[k] < l[lo]) lo = k;
      else if (h[k] - l[lo] >= th && k - lo >= confirmBars) pushL(k);
    } else {
      if (h[k] > h[hi]) hi = k;
      if (l[k] < l[lo]) lo = k;
      if (hi < k && h[hi] - l[k] >= th && k - hi >= confirmBars) pushH(k);
      else if (lo < k && h[k] - l[lo] >= th && k - lo >= confirmBars) pushL(k);
    }
  }
  return out;
}

// ---------------------------------------------------------------- 共通の型
const lineAt = (ln, i) => (ln.i2 === ln.i1 ? ln.p2 : ln.p1 + ((ln.p2 - ln.p1) * (i - ln.i1)) / (ln.i2 - ln.i1));
const mkLine = (i1, p1, i2, p2, role) => ({ i1, p1, i2, p2, role });
export { lineAt };

function signal(kind, o) {
  return {
    kind, direction: "bull", state: FORMING, startI: o.startI, formingI: o.formingI, formedI: null, detectedI: null, endedI: null,
    neckline: o.neckline, target: o.target, stop: o.stop, points: o.points || [], lines: [], score: 0, reasons: [],
    targetHitI: null, outline: [], extras: [], shape: null, shapeReasons: [],
  };
}

/** i 本目の時点のスコア（あとから分かる加点は、その足を過ぎてから） */
export function scoreAt(g, i) {
  let s = g.score;
  for (const e of g.extras) if (e[0] <= i) s += e[2];
  return Math.trunc(Math.max(0, Math.min(100, s)));
}

/** i 本目の終値の時点で、どう見えていたか（null はまだ見えない） */
export function knownAt(g, i) {
  if (i < g.formingI) return null;
  if (g.endedI !== null && i >= g.endedI) return g.state;
  if (g.detectedI !== null && i >= g.detectedI) return CONFIRMED;
  return FORMING;
}

/** i 本目の時点の内訳 [[名前, 点, 説明]] */
export function breakdown(g, i) {
  return [...g.reasons, ...g.extras.filter((e) => e[0] <= i).map((e) => [e[1], e[2], e[3]])];
}

function track(sig, close, high, after, n, upAt, downAt, expireBars, lifeBars, cutoff = null, expireAt = null, onFormed = null) {
  for (let k = after + 1; k < n; k++) {
    if (sig.detectedI !== null && (k > sig.detectedI + lifeBars || sig.targetHitI !== null)) break;
    if (cutoff !== null && k >= cutoff && sig.formedI === null) {
      sig.state = UPDATED;
      sig.endedI = Math.max(cutoff, sig.formingI);
      return true;
    }
    if (close[k] < downAt(k)) {
      if (k < sig.formingI) return false;
      if (sig.detectedI === null || k < sig.detectedI) sig.formedI = sig.detectedI = null;
      sig.state = FAILED;
      sig.endedI = k;
      return true;
    }
    if (sig.formedI === null) {
      if (close[k] > upAt(k)) {
        sig.formedI = k;
        sig.detectedI = Math.max(k, sig.formingI);
        if (onFormed) onFormed(k);
      } else if (k - after > expireBars || (expireAt !== null && k > expireAt)) {
        if (k < sig.formingI) return false;
        sig.state = EXPIRED;
        sig.endedI = k;
        return true;
      }
    }
    if (sig.detectedI !== null && k >= sig.detectedI) {
      sig.state = CONFIRMED;
      if (sig.targetHitI === null && sig.target !== null && high[k] >= sig.target) sig.targetHitI = k;
    }
  }
  return true;
}

// ---------------------------------------------------------------- ダブルボトム
function doubleBottom(D, p) {
  const { n, a, swings, c, h } = D;
  const out = [];
  for (let j = 1; j < swings.length - 1; j++) {
    const [l1, nk, l2] = [swings[j - 1], swings[j], swings[j + 1]];
    if (l1.kind !== "L" || nk.kind !== "H" || l2.kind !== "L") continue;
    const bottom = Math.min(l1.price, l2.price);
    const sim = Math.abs(l2.price - l1.price) / bottom;
    const gap = l2.i - l1.i;
    const atrNow = fin(a[l2.i]) ? a[l2.i] : 0;
    const depth = nk.price - Math.max(l1.price, l2.price);
    if (sim > p.low_tol || !(p.min_gap <= gap && gap <= p.max_gap) || atrNow <= 0 || depth < p.depth_atr * atrNow) continue;
    const prior = j >= 2 ? swings[j - 2] : null;
    if (p.need_prior && (prior === null || prior.price < nk.price)) continue;
    const neck = nk.price;
    const sig = signal("double_bottom", {
      startI: l1.i, formingI: l2.confirmedI, neckline: neck, target: neck + (neck - bottom), stop: bottom,
      points: [{ i: l1.i, price: l1.price, label: "底1" }, { i: nk.i, price: neck, label: "ネック" }, { i: l2.i, price: l2.price, label: "底2" }],
    });
    const priorRatio = prior !== null && neck > l1.price ? (prior.price - l1.price) / (neck - l1.price) : null;
    const A = p.low_tol > 0 ? 40 * Math.max(0, 1 - sim / p.low_tol) : 40;
    const B = 30 * Math.min(1, depth / (3 * atrNow));
    const C = priorRatio !== null ? 30 * Math.min(1, priorRatio / 2) : 15;
    sig.score = round(A + B + C);
    sig.reasons = [
      ["安値の一致", round(A), `2つの安値の差 ${fmt(sim * 100, 1)}%`],
      ["谷の深さ", round(B), `ATRの ${fmt(depth / atrNow, 1)}倍`],
      ["前の下げ", round(C), "下げてきた幅が、谷の深さの " + (priorRatio !== null ? `${fmt(priorRatio, 1)}倍` : "（不明）")],
    ];
    const up = neck * (1 + p.break_tol);
    const down = bottom * (1 - p.fail_tol);
    if (track(sig, c, h, l2.i, n, () => up, () => down, p.expire_bars, p.life_bars)) {
      sig.lines = [mkLine(nk.i, neck, sig.formedI !== null ? sig.formedI : n - 1, neck, "neck")];
      sig.outline = [l1, nk, l2].map((x) => [x.i, x.price]);
      out.push(sig);
    }
  }
  return out;
}

// ---------------------------------------------------------------- 逆三尊
function inverseHs(D, p) {
  const { n, a, swings, c, h } = D;
  const out = [];
  for (let j = 2; j < swings.length - 2; j++) {
    const [ls, h1, hd, h2, rs] = swings.slice(j - 2, j + 3);
    if ([ls, h1, hd, h2, rs].map((x) => x.kind).join("") !== "LHLHL") continue;
    if (!(hd.price < ls.price && hd.price < rs.price) || rs.i - ls.i > p.max_len) continue;
    const atrNow = fin(a[rs.i]) ? a[rs.i] : 0;
    if (atrNow <= 0) continue;
    const lowSh = Math.min(ls.price, rs.price);
    const diff = Math.abs(ls.price - rs.price) / lowSh;
    const neck = mkLine(h1.i, h1.price, h2.i, h2.price, "neck");
    const depth = lineAt(neck, hd.i) - hd.price;
    const tilt = depth > 0 ? Math.abs(h2.price - h1.price) / depth : 9.9;
    const t1 = hd.i - ls.i;
    const t2 = rs.i - hd.i;
    const tRatio = Math.max(t1, t2) / Math.max(1, Math.min(t1, t2));
    if (diff > p.shoulder_tol || lowSh - hd.price < p.head_atr * atrNow || depth < p.depth_atr * atrNow || tilt > p.neck_tilt || tRatio > p.sym_ratio) continue;
    const prior = j >= 3 ? swings[j - 3] : null;
    if (p.need_prior && (prior === null || prior.price < Math.max(h1.price, h2.price))) continue;
    const sig = signal("inverse_hs", {
      startI: ls.i, formingI: rs.confirmedI, neckline: lineAt(neck, rs.i), target: lineAt(neck, rs.i) + depth, stop: hd.price,
      points: [
        { i: ls.i, price: ls.price, label: "左肩" }, { i: h1.i, price: h1.price, label: "ネック" }, { i: hd.i, price: hd.price, label: "頭" },
        { i: h2.i, price: h2.price, label: "ネック" }, { i: rs.i, price: rs.price, label: "右肩" },
      ],
    });
    const A = p.shoulder_tol > 0 ? 35 * Math.max(0, 1 - diff / p.shoulder_tol) : 35;
    const B = 20 * Math.max(0, 1 - (tRatio - 1) / 2);
    const C = 25 * Math.min(1, depth / (3 * atrNow));
    const E = 20 * Math.max(0, 1 - tilt);
    sig.score = round(A + B + C + E);
    sig.reasons = [
      ["肩の高さ", round(A), `左右の肩の差 ${fmt(diff * 100, 1)}%`], ["左右の釣り合い", round(B), `左右の本数の比 ${fmt(tRatio, 1)}倍`],
      ["頭の深さ", round(C), `ATRの ${fmt(depth / atrNow, 1)}倍`], ["ネックラインの水平さ", round(E), `傾き（頭の深さに対して）${fmt(tilt, 2)}`],
    ];
    const down = hd.price * (1 - p.fail_tol);
    const formed = (k) => {
      sig.neckline = lineAt(neck, k);
      sig.target = sig.neckline + depth;
    };
    if (track(sig, c, h, rs.i, n, (k) => lineAt(neck, k) * (1 + p.break_tol), () => down, p.expire_bars, p.life_bars, null, null, formed)) {
      const end = sig.formedI !== null ? sig.formedI : n - 1;
      sig.lines = [mkLine(h1.i, h1.price, end, lineAt(neck, end), "neck")];
      sig.outline = [ls, h1, hd, h2, rs].map((x) => [x.i, x.price]);
      out.push(sig);
    }
  }
  return out;
}

// ---------------------------------------------------------------- 下降ウェッジ
/** 1次の最小二乗 [(x,y)] -> [傾き, 切片, 最大のずれ] */
function fit1(pts) {
  const k = pts.length;
  let mx = 0;
  let my = 0;
  for (const [x, y] of pts) {
    mx += x;
    my += y;
  }
  mx /= k;
  my /= k;
  let sxy = 0;
  let sxx = 0;
  for (const [x, y] of pts) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) * (x - mx);
  }
  const m = sxy / sxx;
  const b = my - m * mx;
  let dev = 0;
  for (const [x, y] of pts) dev = Math.max(dev, Math.abs(y - (m * x + b)));
  return [m, b, dev];
}

function wedgeWindow(swings, s, e, a, c, p) {
  const win = swings.slice(s, e + 1);
  const hs = win.filter((x) => x.kind === "H").map((x) => [x.i, x.price]);
  const ls = win.filter((x) => x.kind === "L").map((x) => [x.i, x.price]);
  if (hs.length < 2 || ls.length < 2) return null;
  const i0 = win[0].i;
  const i1 = win[win.length - 1].i;
  const length = i1 - i0;
  if (!(p.min_len <= length && length <= p.max_len)) return null;
  const [mu, bu, du] = fit1(hs);
  const [ml, bl, dl] = fit1(ls);
  if (!(mu < 0 && ml < 0 && mu < ml)) return null;
  const atrNow = fin(a[i1]) ? a[i1] : 0;
  if (atrNow <= 0 || Math.max(du, dl) > p.fit_atr * atrNow) return null;
  const upper = mkLine(i0, mu * i0 + bu, i1, mu * i1 + bu, "upper");
  const lower = mkLine(i0, ml * i0 + bl, i1, ml * i1 + bl, "lower");
  const w0 = upper.p1 - lower.p1;
  const w1 = upper.p2 - lower.p2;
  if (w0 <= 0 || w1 <= 0 || w1 / w0 > p.min_squeeze) return null;
  const apex = i0 + w0 / (ml - mu);
  if (apex - i1 > p.apex_max * length) return null;
  for (let x = i0; x <= i1; x++) {
    if (c[x] > (mu * x + bu) * (1 + p.close_tol) || c[x] < (ml * x + bl) * (1 - p.close_tol)) return null;
  }
  return { upper, lower, apex, dev: Math.max(du, dl) / atrNow, squeeze: w1 / w0, n: win.length, length, atr: atrNow };
}

function fallingWedge(D, p) {
  const { n, a, swings, c, h, l } = D;
  const found = [];
  for (let e = p.min_swings - 1; e < swings.length; e++) {
    for (let s = Math.max(0, e - p.max_swings + 1); s < e - p.min_swings + 2; s++) {
      if (swings[s].kind !== "H") continue;
      const w = wedgeWindow(swings, s, e, a, c, p);
      if (w !== null) {
        found.push([s, e, w]);
        break;
      }
    }
  }
  const out = [];
  const blocked = new Map();
  for (let idx = 0; idx < found.length; idx++) {
    const [s, e, w] = found[idx];
    if (w === null) continue;
    if (blocked.has(swings[s].i) && swings[e].confirmedI >= blocked.get(swings[s].i)) continue;
    const nxtIdx = found.findIndex((f, j) => j > idx && f[0] === s);
    const nxt = nxtIdx >= 0 ? found[nxtIdx] : null;
    const cutoff = nxt ? swings[nxt[1]].confirmedI : null;
    const last = swings[e];
    const { upper: up, lower: lo } = w;
    let bottom = Infinity;
    for (let x = swings[s].i; x <= last.i; x++) bottom = Math.min(bottom, l[x]);
    const sig = signal("falling_wedge", {
      startI: swings[s].i, formingI: last.confirmedI, neckline: lineAt(up, last.i), target: swings[s].price, stop: bottom,
      points: swings.slice(s, e + 1).map((x) => ({ i: x.i, price: x.price, label: "" })),
    });
    const A = p.fit_atr > 0 ? 35 * Math.max(0, 1 - w.dev / p.fit_atr) : 35;
    const B = 30 * Math.min(1, Math.max(0, (1 - w.squeeze) / 0.6));
    const C = 20 * Math.min(1, (w.n - 3) / 3);
    const E = 15 * Math.min(1, w.length / 60);
    sig.score = round(A + B + C + E);
    sig.reasons = [
      ["線への並び", round(A), `転換点の線からのずれ ATRの ${fmt(w.dev, 2)}倍`], ["せばまり", round(B), `幅が始まりの ${fmt(w.squeeze * 100, 0)}%`],
      ["触れた回数", round(C), `線に触れた転換点 ${w.n}つ`], ["長さ", round(E), `${w.length}本`],
    ];
    const ok = track(
      sig, c, h, last.i, n,
      (k) => lineAt(up, k) * (1 + p.break_tol),
      (k) => (sig.formedI === null ? lineAt(lo, k) * (1 - p.fail_tol) : bottom * (1 - p.fail_tol)),
      p.expire_bars, p.life_bars, cutoff, Math.trunc(w.apex), (k) => { sig.neckline = lineAt(up, k); },
    );
    if (!ok) continue;
    if (sig.state === FAILED || sig.state === EXPIRED) blocked.set(sig.startI, sig.endedI);
    if (nxt && sig.formedI !== null && sig.formedI < cutoff) found[nxtIdx] = [nxt[0], nxt[1], null];
    if (sig.detectedI !== null) {
      let away = false;
      for (let k = sig.detectedI + 1; k < Math.min(n, sig.detectedI + 1 + p.retest_bars); k++) {
        if (away && l[k] <= lineAt(up, k) * (1 + p.retest_tol) && c[k] >= lineAt(up, k)) {
          sig.extras.push([k, "リターンムーブ", p.retest_points, "上抜けたあと、上の線まで戻って支えられた"]);
          break;
        }
        away = away || l[k] > lineAt(up, k) * (1 + 2 * p.retest_tol);
      }
    }
    const end = sig.formedI !== null ? sig.formedI : n - 1;
    sig.lines = [mkLine(up.i1, up.p1, end, lineAt(up, end), "upper"), mkLine(lo.i1, lo.p1, end, lineAt(lo, end), "lower")];
    out.push(sig);
  }
  return out;
}

// ---------------------------------------------------------------- 丸底
const linspace = (k) => Array.from({ length: k }, (_, i) => (k === 1 ? 0 : i / (k - 1)));

/** 2次の最小二乗（x は 0〜1）-> [A, B, C, 底の位置, 決定係数] */
export function fit2(lows) {
  const k = lows.length;
  const x = linspace(k);
  const S = [0, 0, 0, 0, 0];
  const T = [0, 0, 0];
  for (let i = 0; i < k; i++) {
    let p = 1;
    for (let d = 0; d <= 4; d++) {
      S[d] += p;
      if (d <= 2) T[d] += p * lows[i];
      p *= x[i];
    }
  }
  // [S4 S3 S2; S3 S2 S1; S2 S1 S0] [A B C] = [T2 T1 T0]
  const M = [[S[4], S[3], S[2], T[2]], [S[3], S[2], S[1], T[1]], [S[2], S[1], S[0], T[0]]];
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let q = col; q < 4; q++) M[r][q] -= f * M[col][q];
    }
  }
  const A = M[0][3] / M[0][0];
  const B = M[1][3] / M[1][1];
  const C = M[2][3] / M[2][2];
  let mean = 0;
  for (const v of lows) mean += v;
  mean /= k;
  let ss = 0;
  let se = 0;
  for (let i = 0; i < k; i++) {
    ss += (lows[i] - mean) ** 2;
    se += (lows[i] - (A * x[i] * x[i] + B * x[i] + C)) ** 2;
  }
  const r2 = ss > 0 ? 1 - se / ss : 0;
  const xv = A !== 0 ? -B / (2 * A) : 0.5;
  return [A, B, C, xv, r2];
}

function roundShape(r2, minR2, xv, center, share, need) {
  const A = minR2 < 1 ? 40 * Math.min(1, Math.max(0, (r2 - minR2) / (1 - minR2))) : 40;
  const B = center > 0 ? 30 * Math.max(0, 1 - Math.abs(xv - 0.5) / center) : 30;
  const C = 30 * Math.min(1, share / Math.max(need * 1.7, 1e-9));
  return [round(A + B + C), [["曲線への当てはまり", round(A), `決定係数 ${fmt(r2, 2)}`], ["底の位置", round(B), `左から ${fmt(xv * 100, 0)}% の所`],
    ["底の広さ", round(C), `底の近くにいた足 ${fmt(share * 100, 0)}%`]]];
}

function roundCandidate(rim, R, a, l, p) {
  const i0 = rim.i;
  const i1 = R.i;
  if (!(p.min_len <= i1 - i0 && i1 - i0 <= p.max_len) || R.price >= rim.price) return null;
  const seg = l.slice(i0, i1 + 1);
  const b = i0 + argExt(seg, 0, seg.length, (x, y) => x < y);
  const bottom = l[b];
  const atrNow = fin(a[i1]) ? a[i1] : 0;
  if (atrNow <= 0 || rim.price - bottom < p.depth_atr * atrNow || R.price - bottom < p.min_recover * (rim.price - bottom)) return null;
  const [A, B, C, xv, r2] = fit2(seg);
  if (A <= 0 || Math.abs(xv - 0.5) > p.center || r2 < p.min_r2) return null;
  const zone = bottom + p.bottom_zone * (Math.min(rim.price, R.price) - bottom);
  const share = seg.filter((v) => v <= zone).length / seg.length;
  if (share < p.bottom_share) return null;
  return { A, B, C, xv, r2, share, bottom, b };
}

function roundingBottom(D, p) {
  const { n, a, swings, c, h, l } = D;
  const highs = swings.filter((s) => s.kind === "H");
  const found = [];
  for (let q = 0; q < highs.length; q++) {
    const R = highs[q];
    let best = null;
    for (const rim of highs.slice(0, q)) {
      const w = roundCandidate(rim, R, a, l, p);
      if (w === null) continue;
      const [sc] = roundShape(w.r2, p.min_r2, w.xv, p.center, w.share, p.bottom_share);
      if (best === null || sc > best[3]) best = [rim, R, w, sc];
    }
    if (best !== null) found.push(best.slice(0, 3));
  }
  const out = [];
  const dropped = new Set();
  const blocked = new Map();
  for (let idx = 0; idx < found.length; idx++) {
    const [rim, R, w] = found[idx];
    if (dropped.has(idx) || (blocked.has(rim.i) && R.confirmedI >= blocked.get(rim.i))) continue;
    let nxtIdx = null;
    for (let j = idx + 1; j < found.length; j++) {
      if (found[j][0] === rim) {
        nxtIdx = j;
        break;
      }
    }
    const cutoff = nxtIdx !== null ? found[nxtIdx][1].confirmedI : null;
    const bottom = w.bottom;
    const target = rim.price > R.price * 1.02 ? rim.price : R.price + (R.price - bottom);
    const sig = signal("rounding_bottom", {
      startI: rim.i, formingI: R.confirmedI, neckline: R.price, target, stop: bottom, points: [{ i: w.b, price: bottom, label: "底" }],
    });
    [sig.score, sig.reasons] = roundShape(w.r2, p.min_r2, w.xv, p.center, w.share, p.bottom_share);
    const up = R.price * (1 + p.break_tol);
    const down = bottom * (1 - p.fail_tol);
    if (!track(sig, c, h, R.i, n, () => up, () => down, p.expire_bars, p.life_bars, cutoff)) continue;
    if (sig.state === FAILED || sig.state === EXPIRED) blocked.set(rim.i, sig.endedI);
    if (nxtIdx !== null && sig.formedI !== null && sig.formedI < cutoff) dropped.add(nxtIdx);
    const len = R.i - rim.i + 1;
    const u = linspace(len);
    const step = Math.max(1, Math.floor(len / 60));
    for (let q = 0; q < len; q += step) sig.outline.push([rim.i + q, w.A * u[q] * u[q] + w.B * u[q] + w.C]);
    const end = sig.formedI !== null ? sig.formedI : n - 1;
    sig.lines = [mkLine(R.i, R.price, end, R.price, "neck")];
    out.push(sig);
  }
  return out;
}

const DETECTORS = { double_bottom: doubleBottom, inverse_hs: inverseHs, falling_wedge: fallingWedge, rounding_bottom: roundingBottom };

// ---------------------------------------------------------------- スコア（加点）
const LOW_LABELS = new Set(["底1", "底2", "左肩", "頭", "右肩", "底"]);

function meanOf(arr, i, j) {
  i = Math.max(0, i);
  j = Math.max(0, j);
  let s = 0;
  let k = 0;
  for (let x = i; x < Math.min(j, arr.length); x++) {
    if (fin(arr[x])) {
      s += arr[x];
      k++;
    }
  }
  return k ? s / k : NaN;
}

function lowPoints(g, low) {
  let pts = g.points.filter((p) => LOW_LABELS.has(p.label));
  if (!pts.length && g.kind === "falling_wedge") pts = g.points.filter((p) => Math.abs(low[p.i] - p.price) <= Math.abs(p.price) * 1e-9);
  return [...pts].sort((x, y) => x.i - y.i);
}

function rsiDiv(g, lows, s, sp) {
  const r = s.rsi;
  if (lows.length >= 2) {
    for (let q = 0; q + 1 < lows.length; q++) {
      const [x, y] = [lows[q], lows[q + 1]];
      if (y.price <= x.price * (1 + sp.rsi_price_tol) && fin(r[x.i]) && r[y.i] >= r[x.i] + sp.rsi_gap) return true;
    }
    return false;
  }
  const b = lows[0];
  if (b.i - g.startI < 3) return false;
  let ai = -1;
  for (let x = g.startI; x < b.i; x++) if (fin(r[x]) && (ai < 0 || r[x] < r[ai])) ai = x;
  if (ai < 0) return false;
  return s.low[b.i] <= s.low[ai] * (1 + sp.rsi_price_tol) && r[b.i] >= r[ai] + sp.rsi_gap;
}

export function applyScore(D, signals, sp = SCORE) {
  if (!signals.length) return signals;
  const { n } = D;
  const m = macdOf(D.c);
  const s = { close: D.c, low: D.l, vol: D.v, rsi: rsiOf(D.c, sp.rsi_n), macd: m.line, sig: m.sig, hist: m.hist, ma: sma(D.c, sp.ma_n) };
  for (const g of signals) {
    g.shape = g.score;
    g.shapeReasons = [...g.reasons];
    const base = round(g.score * sp.shape_weight);
    const reasons = [["形", base, g.shapeReasons.map((r) => `${r[0]} ${r[1]}`).join("・") + `（${g.score}点 × ${sp.shape_weight}）`]];
    const f = g.formingI;
    const end = g.endedI === null ? n - 1 : Math.min(n - 1, g.endedI);
    const lows = lowPoints(g, s.low);
    if (lows.length) {
      const a = lows[0];
      const b = lows[lows.length - 1];
      let va;
      let vb;
      if (lows.length >= 2) {
        va = meanOf(s.vol, a.i - 1, Math.min(a.i + 2, f + 1));
        vb = meanOf(s.vol, b.i - 1, Math.min(b.i + 2, f + 1));
      } else {
        va = meanOf(s.vol, g.startI, b.i - 2);
        vb = meanOf(s.vol, b.i - 2, Math.min(b.i + 3, f + 1));
      }
      if (va > 0 && vb <= sp.vol_low_ratio * va) reasons.push(["底で出来高が減った", sp.vol_low_points, `後の底の出来高が前の ${fmt((vb / va) * 100, 0)}%`]);
      if (rsiDiv(g, lows, s, sp)) reasons.push(["RSIの強気のダイバージェンス", sp.rsi_div_points, "安値は同じか安いのに、RSIは高い"]);
    }
    const h = s.hist;
    if (f >= 2 && fin(h[f - 2]) && h[f - 2] < h[f - 1] && h[f - 1] < h[f] && h[f] < 0) {
      reasons.push(["MACDのヒストグラムが縮んだ", sp.macd_hist_points, "マイナスの棒が2本続けて短くなった"]);
    }
    g.reasons = reasons;
    g.score = Math.min(100, reasons.reduce((t, r) => t + r[1], 0));
    const extras = [...g.extras];
    const stop = g.formedI === null ? end : Math.min(end, g.formedI);
    const start = (lows.length ? lows[0].i : g.startI) + 1;
    for (let k = Math.max(1, start); k <= stop; k++) {
      if (s.macd[k - 1] <= s.sig[k - 1] && s.macd[k] > s.sig[k] && s.macd[k] < 0) {
        extras.push([Math.max(k, f), "ゼロより下でMACDのゴールデンクロス", sp.macd_cross_points, ""]);
        break;
      }
    }
    if (g.formedI !== null && g.detectedI !== null) {
      const k0 = g.formedI;
      const d = g.detectedI;
      const avg = meanOf(s.vol, k0 - sp.vol_n, k0);
      if (avg > 0 && s.vol[k0] >= sp.vol_break_mult * avg) extras.push([d, "上抜けで出来高が増えた", sp.vol_break_points, `平均の ${fmt(s.vol[k0] / avg, 1)}倍`]);
      for (let k = Math.max(k0, 1); k <= Math.min(end, k0 + sp.ma_bars); k++) {
        if (fin(s.ma[k - 1]) && s.ma[k] > s.ma[k - 1] && s.close[k] > s.ma[k]) {
          extras.push([Math.max(k, d), "短期の移動平均が上向き", sp.ma_up_points, `${sp.ma_n}本の移動平均`]);
          break;
        }
      }
    }
    g.extras = extras.map((e, q) => [e, q]).sort((x, y) => x[0][0] - y[0][0] || x[1] - y[1]).map((x) => x[0]);
  }
  return signals;
}

// ---------------------------------------------------------------- まとめ
/** 足（確定したものだけ）から、全部のパターン。tf を渡すと、その足で探さないパターン（丸底は日足以上）は飛ばす */
export function detectAll(candles, tf = null, kinds = null) {
  if (candles.length < 30) return [];
  const h = candles.map((x) => x.high);
  const l = candles.map((x) => x.low);
  const c = candles.map((x) => x.close);
  const v = candles.map((x) => (fin(x.volume) ? x.volume : 0));
  const a = atrOf(h, l, c, ATR_N);
  const D = { n: candles.length, a, h, l, c, v, swings: zigzag(h, l, a) };
  let out = [];
  for (const [k, fn] of Object.entries(DETECTORS)) {
    if (kinds && !kinds.includes(k)) continue;
    if (tf && TFS[k] && !TFS[k].includes(tf)) continue;
    out = out.concat(fn(D, PARAMS[k]));
  }
  out = out.map((g, q) => [g, q]).sort((x, y) => x[0].formingI - y[0].formingI || x[1] - y[1]).map((x) => x[0]);
  return applyScore(D, out);
}

const span = (g) => [g.startI, Math.max(g.startI, ...g.points.map((p) => p.i))];

/** 同じ種類で期間が重なるものは、いまのスコアの高い1つだけ（同点は新しい方）。スコアの高い順に maxN まで。並びは元の順 */
export function pick(signals, lastI, maxN = MAX_SHOW) {
  const order = signals.map((g, q) => [g, q]).sort((x, y) => scoreAt(y[0], lastI) - scoreAt(x[0], lastI) || y[0].formingI - x[0].formingI || x[1] - y[1]).map((x) => x[0]);
  const kept = [];
  for (const g of order) {
    const [a1, a2] = span(g);
    if (kept.some((k) => k.kind === g.kind && a1 <= span(k)[1] && span(k)[0] <= a2)) continue;
    kept.push(g);
  }
  const top = new Set(kept.slice(0, maxN));
  return signals.filter((g) => top.has(g));
}

/** チャートに出すもの: いま形成中のもの と、成立してから showBars 本以内で崩れていないもの */
export function active(signals, lastI, showBars = SHOW_BARS, maxN = MAX_SHOW) {
  const out = signals.filter((g) => {
    const st = knownAt(g, lastI);
    return st === FORMING || (st === CONFIRMED && lastI - g.detectedI <= showBars);
  });
  return maxN === null ? out : pick(out, lastI, maxN);
}
