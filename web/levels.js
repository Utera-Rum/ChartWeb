// チャートに出す「価格の目安線」の計算。chartapp の levels.py と同じ結果にする（tests/parity.html で突き合わせる）。
// 判定のスコアには使わない、参考の線。時刻はUNIX秒、日付の区切りは日本時間。

export const DAY = 86400;
export const WEEK = 7 * DAY;
const JST = 9 * 3600;

const jstDay = (sec) => Math.floor((sec + JST) / DAY); // 日本時間の「何日目か」
const mondayOf = (day) => day - (((day + 3) % 7) + 7) % 7; // 1970-01-01 は木曜
const monthOf = (day) => {
  const t = new Date(day * DAY * 1000);
  return t.getUTCFullYear() * 12 + t.getUTCMonth();
};

function hlc(rows) {
  let high = -Infinity;
  let low = Infinity;
  for (const r of rows) {
    high = Math.max(high, r.high);
    low = Math.min(low, r.low);
  }
  return { high, low, close: rows[rows.length - 1].close, start: rows[0].time };
}

/** 日足（古い順）から、直前に終わった日・週・月の高値・安値・終値 -> {day, week, month}（足りなければ null） */
export function prevLevels(daily, now) {
  const out = { day: null, week: null, month: null };
  if (!daily || daily.length < 2) return out;
  const done = daily.filter((c) => c.time + DAY <= now); // 形成中の足は、前日ではない
  if (done.length) out.day = hlc([done[done.length - 1]]);
  const today = jstDay(now);
  const pickLast = (keyOf, current) => {
    let best = -Infinity;
    for (const c of daily) {
      const k = keyOf(jstDay(c.time));
      if (k < current && k > best) best = k;
    }
    return best === -Infinity ? null : hlc(daily.filter((c) => keyOf(jstDay(c.time)) === best));
  };
  out.week = pickLast(mondayOf, mondayOf(today));
  out.month = pickLast(monthOf, monthOf(today));
  return out;
}

/** 日足から、確定した週足の（確定時刻, 終値） */
function completedWeekly(daily, now) {
  const weeks = new Map(); // 月曜の日 -> その週の最後の日足
  for (const c of daily) weeks.set(mondayOf(jstDay(c.time)), c);
  const avail = [];
  const close = [];
  for (const m of [...weeks.keys()].sort((a, b) => a - b)) {
    const last = weeks.get(m);
    const end = last.time + DAY;
    const weekEnd = (m + 7) * DAY - JST;
    const full = jstDay(last.time) - m === 6; // 日曜の足まである
    if ((full || end >= weekEnd - 9 * 3600) && end <= now) {
      avail.push(end);
      close.push(last.close);
    }
  }
  return { avail, close };
}

/** 下の時間足の各足（UNIX秒の配列 times）に、上の時間足（"1d" か "1w"）の単純移動平均をそろえる（確定した上の足だけ） */
export function htfMa(times, daily, periods, htf, now) {
  const out = Object.fromEntries(periods.map((p) => [p, new Array(times.length).fill(NaN)]));
  if (!daily || !daily.length || !times.length) return out;
  let avail;
  let close;
  if (htf === "1w") ({ avail, close } = completedWeekly(daily, now));
  else {
    const keep = daily.filter((c) => c.time + DAY <= now);
    avail = keep.map((c) => c.time + DAY);
    close = keep.map((c) => c.close);
  }
  if (!avail.length) return out;
  for (const p of periods) {
    const ma = new Array(close.length).fill(NaN);
    let sum = 0;
    for (let i = 0; i < close.length; i++) {
      sum += close[i];
      if (i >= p) sum -= close[i - p];
      if (i >= p - 1) ma[i] = sum / p;
    }
    let j = -1;
    for (let i = 0; i < times.length; i++) {
      while (j + 1 < avail.length && avail[j + 1] <= times[i]) j++; // times は古い順
      if (j >= 0) out[p][i] = ma[j];
    }
  }
  return out;
}

/** チャートの足に対して重ねる上の時間足。週足以上は null */
export function htfFor(tfSeconds) {
  if (tfSeconds < DAY) return { htf: "1d", periods: [50, 200], name: "日足" };
  if (tfSeconds < WEEK) return { htf: "1w", periods: [20, 50], name: "週足" };
  return null;
}

/** 価格帯別出来高。各足の出来高は、高値〜安値の範囲に均等に配る -> {edges, volumes, poc, vah, val, total} | null */
export function volumeProfile(candles, bins = 48, valueArea = 0.7) {
  const rows = (candles || []).filter((c) => Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.volume));
  if (rows.length < 2) return null;
  let top = -Infinity;
  let bottom = Infinity;
  for (const c of rows) {
    top = Math.max(top, c.high);
    bottom = Math.min(bottom, c.low);
  }
  if (!(top > bottom)) return null;
  const step = (top - bottom) / bins;
  const edges = Array.from({ length: bins + 1 }, (_, i) => (i === bins ? top : bottom + step * i));
  const volumes = new Array(bins).fill(0);
  for (const c of rows) {
    const range = c.high - c.low;
    if (range <= 0) continue;
    for (let b = 0; b < bins; b++) {
      const overlap = Math.min(c.high, edges[b + 1]) - Math.max(c.low, edges[b]);
      if (overlap > 0) volumes[b] += c.volume * (overlap / range);
    }
  }
  for (const c of rows) {
    if (c.high - c.low > 0) continue; // 高値＝安値の足は、その価格の帯に全部入れる
    let k = 0;
    while (k < edges.length && edges[k] <= c.high) k++;
    volumes[Math.min(Math.max(k - 1, 0), bins - 1)] += c.volume;
  }
  const total = volumes.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  let poc = 0;
  for (let b = 1; b < bins; b++) if (volumes[b] > volumes[poc]) poc = b;
  let lo = poc;
  let hi = poc;
  let got = volumes[poc];
  while (got < valueArea * total && (lo > 0 || hi < bins - 1)) {
    const up = hi < bins - 1 ? volumes[hi + 1] : -1;
    const dn = lo > 0 ? volumes[lo - 1] : -1;
    if (up >= dn) got += volumes[++hi];
    else got += volumes[--lo];
  }
  return { edges, volumes, poc: (edges[poc] + edges[poc + 1]) / 2, vah: edges[hi + 1], val: edges[lo], total };
}

// Python の a // b（正の数どうし）
function floorDiv(a, b) {
  const div = (a - (a % b)) / b;
  let f = Math.floor(div);
  if (div - f > 0.5) f += 1;
  return f;
}

/** 板（[[価格, 数量], ...]）の中で、注文が厚い価格帯。-> [{side: "bid"|"ask", price, qty, ratio}]（現在値に近い順） */
export function orderWalls(bids, asks, last, { top = 3, bucketPct = 0.15, spanPct = 8, z = 1.5 } = {}) {
  if (!(last > 0)) return [];
  const width = (last * bucketPct) / 100;
  const out = [];
  for (const [side, rows, sign] of [["bid", bids, -1], ["ask", asks, 1]]) {
    const buckets = new Map();
    for (const r of rows || []) {
      if (!Array.isArray(r) || r.length < 2) continue;
      const p = Number(r[0]);
      const q = Number(r[1]);
      if (!Number.isFinite(p) || !Number.isFinite(q) || q <= 0 || sign * (p - last) < 0 || Math.abs(p / last - 1) * 100 > spanPct) continue;
      const k = floorDiv(p, width);
      const b = buckets.get(k) || [0, 0];
      b[0] += q;
      b[1] += p * q;
      buckets.set(k, b);
    }
    if (buckets.size < 4) continue;
    const list = [...buckets.values()];
    const mean = list.reduce((a, v) => a + v[0], 0) / list.length;
    const sd = Math.sqrt(list.reduce((a, v) => a + (v[0] - mean) ** 2, 0) / list.length);
    const found = list.filter((v) => v[0] >= mean + z * sd && sd > 0).map((v) => ({ side, price: v[1] / v[0], qty: v[0], ratio: v[0] / mean }));
    found.sort((a, b) => b.qty - a.qty);
    out.push(...found.slice(0, top).sort((a, b) => Math.abs(a.price - last) - Math.abs(b.price - last)));
  }
  return out;
}

/** 自分の建値と、ATRで測った損切り・利確の目安。保有していない・建値が分からないときは null */
export function costLevels(avgCost, qty, last, atr, stopAtr = 2, targetAtr = 3) {
  const cost = Number(avgCost);
  const n = Number(qty);
  if (!(Number.isFinite(cost) && cost > 0 && Number.isFinite(n) && n > 0)) return null;
  const out = { cost, qty: n, pnlPct: null, stop: null, target: null };
  if (Number.isFinite(last) && last > 0) out.pnlPct = (last / cost - 1) * 100;
  if (Number.isFinite(atr) && atr > 0) {
    const stop = cost - atr * stopAtr;
    if (stop > 0) {
      out.stop = stop;
      out.target = cost + atr * targetAtr;
    }
  }
  return out;
}
