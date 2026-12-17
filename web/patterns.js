// チャートの形（三角保ち合い・ウェッジ・ダブルトップ／ボトム・三尊／逆三尊）。chartapp の patterns.py と同じ結果にする
// （tests/make_patterns_fixture.py → tests/parity.html で突き合わせる）。Discord の「相場の解説」で知らせている形と同じもの。
// 確定した足の直近 LOOKBACK 本で、高値・安値のスイング（前後 PIVOT_W 本でいちばん高い・安い足）から探す。参考の表示で、判定には使わない。

export const PIVOT_W = 3;
export const LOOKBACK = 120;
export const MIN_SPAN = 6;
export const MIN_LEN = 15;
export const CLOSE_TOL = 0.006;
export const TOUCH_ATR = 0.5;
export const FLAT = 0.015;
export const MIN_SQUEEZE = 0.75;
export const APEX_MAX = 1.5;
export const START_GAP = 0.35;
export const RECENT = 15;
export const SAME_ATR = 0.8;
export const SAME_PCT = 0.02;
export const DEPTH_ATR = 1.5;
export const TWIN_GAP = [10, 60];
export const NECK_TILT = 0.6;
export const PRIOR = 0.5;

export const NAMES = {
  sym: "三角保ち合い（対称）", asc: "上昇三角形", desc: "下降三角形", rwedge: "上昇ウェッジ", fwedge: "下降ウェッジ",
  dtop: "ダブルトップ", dbottom: "ダブルボトム", hs: "三尊（ヘッド・アンド・ショルダー）", ihs: "逆三尊（逆ヘッド・アンド・ショルダー）",
};
export const LEANS = {
  sym: "それまでの流れの方向に抜けやすいとされます",
  asc: "上に抜けやすいとされます（売りが同じ価格で止まり、買いが切り上がっている）",
  desc: "下に抜けやすいとされます（買いが同じ価格で止まり、売りが切り下がっている）",
  rwedge: "下に抜けやすいとされます（上がる勢いが弱まっている）",
  fwedge: "上に抜けやすいとされます（下がる勢いが弱まっている）",
  dtop: "天井の形とされます。ネックラインを終値で割ると完成で、下げやすいとされます",
  dbottom: "底の形とされます。ネックラインを終値で抜けると完成で、上げやすいとされます",
  hs: "天井の形とされます。ネックラインを終値で割ると完成で、下げやすいとされます",
  ihs: "底の形とされます。ネックラインを終値で抜けると完成で、上げやすいとされます",
};
const FAMILY = { sym: "triangle", asc: "triangle", desc: "triangle", rwedge: "triangle", fwedge: "triangle", dtop: "double", dbottom: "double", hs: "hs", ihs: "hs" };

/** [高値のスイングの位置, 安値のスイングの位置]（前後 w 本がそろった足だけ） */
export function pivots(high, low, w = PIVOT_W) {
  const n = high.length;
  const hs = [];
  const ls = [];
  for (let i = w; i < n - w; i++) {
    let hmax = -Infinity;
    let lmin = Infinity;
    for (let j = i - w; j <= i + w; j++) {
      hmax = Math.max(hmax, high[j]);
      lmin = Math.min(lmin, low[j]);
    }
    let hOk = high[i] === hmax;
    let lOk = low[i] === lmin;
    for (let j = i - w; j < i; j++) {
      if (!(high[i] > high[j])) hOk = false;
      if (!(low[i] < low[j])) lOk = false;
    }
    if (hOk) hs.push(i);
    if (lOk) ls.push(i);
  }
  return [hs, ls];
}

function mkLine(i1, p1, i2, p2) {
  const s = (p2 - p1) / (i2 - i1);
  return [(i) => p1 + s * (i - i1), s];
}

/** 線 {i1,p1,i2,p2} の、位置 i での価格 */
export function at(seg, i) {
  if (seg.i2 === seg.i1) return seg.p1;
  return seg.p1 + ((seg.p2 - seg.p1) / (seg.i2 - seg.i1)) * (i - seg.i1);
}

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function prep(candles, atrAll, lookback) {
  const from = Math.max(0, candles.length - lookback);
  const d = candles.slice(from);
  const n = d.length;
  const high = d.map((x) => x.high);
  const low = d.map((x) => x.low);
  const close = d.map((x) => x.close);
  if (![...high, ...low, ...close].every(Number.isFinite)) return null;
  let atr;
  const a = atrAll ? atrAll.slice(from) : null;
  if (a && a.filter(Number.isFinite).length > Math.floor(n / 2)) {
    const med = median(a.filter(Number.isFinite));
    atr = a.map((v) => (Number.isFinite(v) ? v : med));
  } else {
    atr = new Array(n).fill(median(high.map((h, i) => h - low[i])));
  }
  const [hs, ls] = pivots(high, low);
  return { d, n, high, low, close, atr, hs, ls, offset: from };
}

function result(P, kind, start, state, lines, upLevel, downLevel, height, points, keyI, extra = {}) {
  return {
    kind, name: NAMES[kind], lean: LEANS[kind], family: FAMILY[kind], start, last: P.n - 1, state, lines, up_level: upLevel, down_level: downLevel,
    height, up_target: upLevel + height, down_target: downLevel - height, points, keyTime: P.d[keyI].time, offset: P.offset, ...extra,
  };
}

// ---------------------------------------------------------------- 三角保ち合い・ウェッジ
const gtTuple = (a, b) => {
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] > b[k];
  return false;
};

function bestLine(points, values, close, tol, side, startMin) {
  const n = close.length;
  let best = null;
  for (let ak = 0; ak < points.length; ak++) {
    const a = points[ak];
    if (a < startMin) continue;
    for (const b of points.slice(ak + 1)) {
      if (b - a < MIN_SPAN) continue;
      const [f, s] = mkLine(a, values[a], b, values[b]);
      let bad = false;
      for (let i = a; i < n; i++) {
        if (f(i) <= 0) {
          bad = true;
          break;
        }
      }
      if (bad) continue;
      for (let i = a; i < n - 1; i++) {
        const li = f(i);
        if (((close[i] - li) * side) / li > CLOSE_TOL) {
          bad = true;
          break;
        }
      }
      if (bad) continue;
      const later = points.filter((p) => p >= a);
      if (later.some((p) => (values[p] - f(p)) * side > tol[p] * 1.5)) continue;
      const touches = later.filter((p) => Math.abs(values[p] - f(p)) <= tol[p] * TOUCH_ATR).length;
      const score = [touches, b, -a];
      if (best === null || gtTuple(score, best.score)) best = { a, b, f, slope: s, touches, score };
    }
  }
  return best;
}

function triangleShape(P, up, lo) {
  const { close, n } = P;
  const start = Math.min(up.a, lo.a);
  const last = n - 1;
  if (last - start < MIN_LEN) return null;
  if (Math.abs(up.a - lo.a) > (last - start) * START_GAP) return null;
  const w0 = up.f(start) - lo.f(start);
  const w1 = up.f(last) - lo.f(last);
  if (w0 <= 0 || w1 <= 0 || w1 > w0 * MIN_SQUEEZE) return null;
  const ds = up.slope - lo.slope;
  if (ds >= 0) return null;
  const apex = start + w0 / -ds;
  const length = last - start;
  if (apex <= last || apex - start > length * APEX_MAX + length) return null;
  const price = close[last];
  const du = (up.f(last) - up.f(start)) / price;
  const dl = (lo.f(last) - lo.f(start)) / price;
  let kind;
  if (du < -FLAT && dl > FLAT) kind = "sym";
  else if (Math.abs(du) <= FLAT && dl > FLAT) kind = "asc";
  else if (du < -FLAT && Math.abs(dl) <= FLAT) kind = "desc";
  else if (du > FLAT && dl > du) kind = "rwedge";
  else if (dl < -FLAT && du < dl) kind = "fwedge";
  else return null;
  const uNow = up.f(last);
  const lNow = lo.f(last);
  const state = price > uNow * (1 + CLOSE_TOL) ? "up" : price < lNow * (1 - CLOSE_TOL) ? "down" : "inside";
  const later = Math.max(up.a, lo.a);
  const height = up.f(later) - lo.f(later);
  const lines = [
    { role: "upper", i1: up.a, p1: up.f(up.a), i2: apex, p2: up.f(apex) },
    { role: "lower", i1: lo.a, p1: lo.f(lo.a), i2: apex, p2: lo.f(apex) },
  ];
  const res = result(P, kind, start, state, lines, uNow, lNow, height, [], start, {
    apex, apex_in: apex - last, progress: length / (apex - start), touches_upper: up.touches, touches_lower: lo.touches,
  });
  res._rank = [up.touches + lo.touches, length];
  return res;
}

export function findTriangle(P) {
  if (!P) return null;
  const { n, high, low, close, atr, hs, ls } = P;
  if (n < MIN_LEN + PIVOT_W * 2 || hs.length < 2 || ls.length < 2) return null;
  let best = null;
  const starts = [...new Set([0, ...[...hs, ...ls].filter((p) => p < n - MIN_LEN)])].sort((x, y) => x - y);
  for (const startMin of starts) {
    const up = bestLine(hs, high, close, atr, +1, startMin);
    const lo = bestLine(ls, low, close, atr, -1, startMin);
    if (up === null || lo === null) continue;
    const res = triangleShape(P, up, lo);
    if (res && (best === null || gtTuple(res._rank, best._rank))) best = res;
  }
  if (best === null) return null;
  delete best._rank;
  return best;
}

// ---------------------------------------------------------------- ダブルトップ・ボトム
const same = (a, b, atr, price) => Math.abs(a - b) <= Math.max(atr * SAME_ATR, price * SAME_PCT);
const argFirst = (arr, better) => {
  let b = 0;
  for (let i = 1; i < arr.length; i++) if (better(arr[i], arr[b])) b = i;
  return b;
};

export function findDouble(P) {
  if (!P) return null;
  const { n, high, low, close, atr, hs, ls } = P;
  const last = n - 1;
  const price = close[last];
  const found = [];
  for (const top of [true, false]) {
    const [peaks, vals] = top ? [hs, high] : [ls, low];
    const sign = top ? 1 : -1;
    const kind = top ? "dtop" : "dbottom";
    const recent = peaks.filter((p) => p >= last - RECENT);
    outer: for (const i2 of [...recent].reverse()) {
      for (const i1 of peaks.filter((p) => TWIN_GAP[0] <= i2 - p && i2 - p <= TWIN_GAP[1]).reverse()) {
        if (!same(vals[i1], vals[i2], atr[i2], price)) continue;
        const between = (top ? low : high).slice(i1, i2 + 1);
        const neck = top ? Math.min(...between) : Math.max(...between);
        const peak = top ? Math.max(vals[i1], vals[i2]) : Math.min(vals[i1], vals[i2]);
        const depth = (peak - neck) * sign;
        if (depth < atr[i2] * DEPTH_ATR) continue;
        if (vals.slice(i1 + 1, i2).some((v) => (v - peak) * sign > 0)) continue;
        if (vals.slice(i2 + 1).some((v) => (v - peak) * sign > 0)) continue;
        const before = vals.slice(Math.max(0, i1 - (i2 - i1)), i1);
        if (before.length && before.some((v) => (v - peak) * sign > atr[i1] * 0.25)) continue;
        const pre = (top ? low : high).slice(Math.max(0, i1 - 30), i1 + 1);
        if (!pre.length || ((top ? Math.min(...pre) : Math.max(...pre)) - neck) * sign > 0) continue;
        let state, upLevel, downLevel;
        if (top) {
          state = price < neck * (1 - CLOSE_TOL) ? "down" : "inside";
          [upLevel, downLevel] = [peak, neck];
        } else {
          state = price > neck * (1 + CLOSE_TOL) ? "up" : "inside";
          [upLevel, downLevel] = [neck, peak];
        }
        const neckI = i1 + (top ? argFirst(between, (x, y) => x < y) : argFirst(between, (x, y) => x > y));
        const lines = [{ role: "neck", i1, p1: neck, i2: last, p2: neck }, { role: "peak", i1, p1: peak, i2: last, p2: peak }];
        const points = [[i1, vals[i1], "1"], [i2, vals[i2], "2"], [neckI, neck, "N"]];
        found.push(result(P, kind, i1, state, lines, upLevel, downLevel, Math.abs(depth), points, i1, { neck, _i2: i2 }));
        break outer;
      }
    }
  }
  if (!found.length) return null;
  let best = found[0];
  for (const r of found.slice(1)) if (r._i2 > best._i2) best = r;
  for (const r of found) delete r._i2;
  return best;
}

// ---------------------------------------------------------------- 三尊・逆三尊
export function findHs(P) {
  if (!P) return null;
  const { n, high, low, close, atr, hs, ls } = P;
  const last = n - 1;
  const price = close[last];
  const found = [];
  for (const top of [true, false]) {
    const [peaks, vals, other] = top ? [hs, high, low] : [ls, low, high];
    const sign = top ? 1 : -1;
    for (let k = peaks.length - 1; k > 1; k--) {
      const r = peaks[k];
      if (r < last - RECENT) break;
      const l = peaks[k - 2];
      const h = peaks[k - 1];
      if (!((vals[h] - vals[l]) * sign > atr[h] * 0.5) || !((vals[h] - vals[r]) * sign > atr[h] * 0.5)) continue;
      if (!same(vals[l], vals[r], atr[r], price)) continue;
      const pickOther = (from, to) => from + (top ? argFirst(other.slice(from, to + 1), (x, y) => x < y) : argFirst(other.slice(from, to + 1), (x, y) => x > y));
      const t1 = pickOther(l, h);
      const t2 = pickOther(h, r);
      const f = t2 !== t1 ? mkLine(t1, other[t1], t2, other[t2])[0] : () => other[t1];
      const neck = { role: "neck", i1: t1, p1: other[t1], i2: last, p2: f(last) };
      const headH = (vals[h] - f(h)) * sign;
      if (headH < atr[h] * DEPTH_ATR) continue;
      if (Math.abs(other[t2] - other[t1]) > headH * NECK_TILT) continue;
      if ((vals[l] - f(l)) * sign <= 0 || (vals[r] - f(r)) * sign <= 0) continue;
      const pre = other.slice(Math.max(0, l - 2 * (r - l)), l + 1);
      if (!pre.length || (f(l) - (top ? Math.min(...pre) : Math.max(...pre))) * sign < headH * PRIOR) continue;
      if (vals.slice(r + 1).some((v) => (v - vals[r]) * sign > atr[r] * 0.5)) continue;
      const neckNow = f(last);
      let state, upLevel, downLevel;
      if (top) {
        state = price < neckNow * (1 - CLOSE_TOL) ? "down" : "inside";
        [upLevel, downLevel] = [vals[r], neckNow];
      } else {
        state = price > neckNow * (1 + CLOSE_TOL) ? "up" : "inside";
        [upLevel, downLevel] = [neckNow, vals[r]];
      }
      const points = [[l, vals[l], "L"], [h, vals[h], "H"], [r, vals[r], "R"]];
      found.push(result(P, top ? "hs" : "ihs", l, state, [neck], upLevel, downLevel, headH, points, l, { neck: neckNow, _r: r }));
      break;
    }
  }
  if (!found.length) return null;
  let best = found[0];
  for (const r of found.slice(1)) if (r._r > best._r) best = r;
  for (const r of found) delete r._r;
  return best;
}

/** 確定した足（と、その全部の足で計算した ATR）から、見つかった形の一覧（それぞれ多くて1つ）。位置は lookback の中の番号（offset を足すと全体の番号） */
export function findAll(candles, atrAll, lookback = LOOKBACK) {
  const P = prep(candles, atrAll, lookback);
  if (!P) return [];
  const out = [];
  for (const fn of [findTriangle, findDouble, findHs]) {
    let r = null;
    try {
      r = fn(P);
    } catch {
      r = null;
    }
    if (r !== null) out.push(r);
  }
  return out;
}
