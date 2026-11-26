// ローソク足の取り置き。ウォッチリスト・時間足の並び・日足の線で使う。
// 一度まとめて取ったら、次からは直近の数本だけを取り直して足す（公開APIに負荷をかけない）。同時に走らせる取得は数本まで。

import { fetchHistory, fetchLatest, merge, TF_SEC } from "./datafeed.js";

const LIMIT = 3; // 同時に取る「銘柄×足」の数（1件の中でも、日付ごとの取得が数本並ぶ）
const store = new Map(); // key -> {candles, at, promise}
let running = 0;
const waiting = [];

async function limited(fn) {
  if (running >= LIMIT) await new Promise((resolve) => waiting.push(resolve));
  else running++;
  try {
    return await fn();
  } finally {
    if (waiting.length) waiting.shift()(); // 空いた席は、そのまま次の人へ
    else running--;
  }
}

/** 取り置きがあれば返す（通信しない） */
export const peek = (pair, tf, n) => store.get(`${pair}|${tf}|${n}`)?.candles || null;

export const clearCache = () => store.clear();

/** 足を返す。maxAgeMs より新しい取り置きがあれば、通信しない */
export function getCandles(pair, tf, n, maxAgeMs) {
  const key = `${pair}|${tf}|${n}`;
  let e = store.get(key);
  if (e?.promise) return e.promise;
  if (e?.candles && Date.now() - e.at < maxAgeMs) return Promise.resolve(e.candles);
  if (!e) store.set(key, (e = { candles: null, at: 0, promise: null }));
  e.promise = limited(async () => {
    const old = e.candles;
    const dur = TF_SEC[tf];
    // 取り置きの最後の足が古すぎると、直近の数本を足しても間が抜ける → まとめて取り直す
    const fresh = old && old.length && Date.now() / 1000 - old[old.length - 1].time < 2 * dur;
    const candles = fresh ? merge(old, await fetchLatest(pair, tf)).slice(-n) : await fetchHistory(pair, tf, n);
    e.candles = candles;
    e.at = Date.now();
    return candles;
  }).finally(() => {
    e.promise = null;
  });
  return e.promise;
}
