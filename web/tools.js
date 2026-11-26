// 画面に依存しない計算。chartapp と同じ結果にする（tests/parity.html で突き合わせる）。
//   headerData      … price_header.header_data（現在値の帯）
//   signalHistory   … signal_history.history / summarize
//   positionSize    … position_size.calc / atr_stop
//   haState/haText  … heikin.state / text
//   direction       … ウォッチリストの「時間足を並べる」の向き（judge_ui.WatchPanel.direction）

const DAY = 86400;
const BASIS_BAR_NAME = { "1d": "前日比", "1w": "前週比" };

// Python の f"{x:.0f}"（ちょうど半分は偶数へ）
function roundHalfEven(x) {
  const f = Math.floor(x);
  if (Math.abs(x - f - 0.5) < 1e-12) return f % 2 === 0 ? f : f + 1;
  return Math.round(x);
}

/** 読み込んだ足から、現在値の帯に出す値。basis は "bar"（前の足）か "day"（24時間前。日足より短い足のときだけ） */
export function headerData(candles, tf, dur, basis = "bar") {
  if (!candles || candles.length < 2) return null;
  const n = candles.length;
  const last = candles[n - 1].close;
  const n24 = Math.max(1, Math.round(DAY / dur));
  let win;
  let ref24;
  let rangeName;
  let dayName;
  if (dur < DAY) {
    const full = n > n24; // 読み込んでいる足が24時間に届かないことがある（1分足など）
    win = full ? candles.slice(-n24) : candles;
    ref24 = full ? candles[n - 1 - n24].close : candles[0].close;
    rangeName = full ? "24時間" : `直近${roundHalfEven((n * dur) / 3600)}時間`;
    dayName = full ? "24時間前比" : `${rangeName}比`;
  } else {
    win = candles.slice(-1);
    ref24 = candles[n - 2].close;
    rangeName = "この足";
    dayName = BASIS_BAR_NAME[tf] || "前の足比";
  }
  const useDay = basis === "day" && dur < DAY;
  const ref = useDay ? ref24 : candles[n - 2].close;
  const basisName = useDay ? dayName : BASIS_BAR_NAME[tf] || "前の足比";
  const diff = last - ref;
  return {
    last, diff, pct: ref ? (last / ref - 1) * 100 : 0, basisName,
    hi: Math.max(...win.map((c) => c.high)), lo: Math.min(...win.map((c) => c.low)), rangeName,
  };
}

export const HORIZONS = [5, 20];

/** 確定足(先頭から nClosed 本)の中のシグナルを新しい順に返す。値動きは終値の変化率。売りは下がれば当たり */
export function signalHistory(candles, signal, nClosed, horizons = HORIZONS) {
  const idx = [];
  for (let i = 0; i < Math.min(nClosed, signal.length); i++) if (signal[i]) idx.push(i);
  const move = (i, j) => (candles[i].close ? candles[j].close / candles[i].close - 1 : null);
  const rows = idx.map((i, k) => {
    const side = signal[i];
    const moves = Object.fromEntries(horizons.map((h) => [h, i + h < nClosed ? move(i, i + h) : null]));
    const nxt = idx.slice(k + 1).find((j) => signal[j] === -side);
    const last = moves[horizons[horizons.length - 1]];
    return {
      i, time: candles[i].time, side, price: candles[i].close, moves,
      until: nxt === undefined ? null : move(i, nxt), untilBars: nxt === undefined ? null : nxt - i,
      win: last === null ? null : last * side > 0,
    };
  });
  return rows.reverse();
}

/** 買い・売りごとの件数、判定できた件数、当たった割合、向きをそろえた平均の値動き */
export function summarize(rows, horizons = HORIZONS) {
  const last = horizons[horizons.length - 1];
  const one = (side) => {
    const mine = rows.filter((r) => r.side === side);
    const judged = mine.filter((r) => r.win !== null);
    const wins = judged.filter((r) => r.win).length;
    return {
      n: mine.length, judged: judged.length, wins,
      winRate: judged.length ? wins / judged.length : null,
      avg: judged.length ? judged.reduce((a, r) => a + r.moves[last] * side, 0) / judged.length : null,
    };
  };
  return { buy: one(1), sell: one(-1) };
}

export class SizeError extends Error {}

/** ATR×倍率で決める損切りの価格。買い(side=1)は建値の下、売り(side=-1)は上 */
export function atrStop(entry, atr, mult, side = 1) {
  if (!(atr > 0) || !(mult > 0)) throw new SizeError("ATRと倍率は、0より大きい値にしてください");
  return entry - side * atr * mult;
}

/** ポジションサイズ（買う・売る数量） */
export function positionSize({ capital, riskPct, entry, stop, side = 1, feePct = 0, leverage = 1, rr = [1, 2, 3] }) {
  if (!(capital > 0)) throw new SizeError("資金は、0より大きい値にしてください");
  if (!(riskPct > 0 && riskPct <= 100)) throw new SizeError("許容損失は、0より大きく100以下（%）にしてください");
  if (!(entry > 0) || !(stop > 0)) throw new SizeError("建値と損切りの価格は、0より大きい値にしてください");
  if (side !== 1 && side !== -1) throw new SizeError("売買は、買いか売りです");
  if (!(side * (entry - stop) > 0)) throw new SizeError("損切りの価格は、買いなら建値より下、売りなら建値より上にしてください");
  if (!(feePct >= 0) || !(leverage >= 1)) throw new SizeError("手数料は0以上、レバレッジは1以上にしてください");
  const fee = feePct / 100;
  const riskAmount = (capital * riskPct) / 100;
  const perUnitLoss = Math.abs(entry - stop) + entry * fee + stop * fee;
  const byRisk = riskAmount / perUnitLoss;
  const byCapital = (capital * leverage) / (entry * (1 + fee));
  const qty = Math.min(byRisk, byCapital);
  const positionValue = qty * entry;
  const lossIfStopped = qty * perUnitLoss;
  const dist = Math.abs(entry - stop);
  return {
    qty, limitedBy: byRisk <= byCapital ? "risk" : "capital", positionValue, lossIfStopped,
    lossPct: (lossIfStopped / capital) * 100, shareOfCapital: (positionValue / capital) * 100, riskAmount,
    stopDistancePct: (dist / entry) * 100, perUnitLoss,
    targets: rr.map((r) => {
      const price = entry + side * dist * r;
      return [r, price, qty * (dist * r - price * fee - entry * fee)];
    }),
  };
}

const STRONG_BODY = 0.6;
const WEAK_BODY = 0.3;
const WICK_EPS = 1e-9;

/** i本目までの足で見た、平均足の状態（d は indicators.compute の結果） */
export function haState(d, i = d.haClose.length - 1) {
  const n = i + 1;
  if (n < 2 || ![d.haOpen[i], d.haClose[i], d.haHigh[i], d.haLow[i]].every(Number.isFinite)) return null;
  const col = (k) => {
    const o = d.haOpen[k];
    const c = d.haClose[k];
    if (Math.abs(c - o) < (d.haHigh[k] - d.haLow[k]) * 0.05) return 0;
    return c > o ? 1 : -1;
  };
  const color = col(i);
  let run = 1;
  while (run < n && col(i - run) === color) run++;
  const flipped = run === 1 && color !== 0 && col(i - 1) === -color;
  let prevRun = 0;
  if (flipped) while (i - 1 - prevRun >= 0 && col(i - 1 - prevRun) === col(i - 1)) prevRun++;
  const range = d.haHigh[i] - d.haLow[i];
  const ratio = range > 0 ? Math.abs(d.haClose[i] - d.haOpen[i]) / range : 0;
  let wickFree = false;
  if (color > 0) wickFree = d.haOpen[i] - d.haLow[i] <= Math.max(range, 1e-12) * WICK_EPS;
  else if (color < 0) wickFree = d.haHigh[i] - d.haOpen[i] <= Math.max(range, 1e-12) * WICK_EPS;
  const strength = color !== 0 && wickFree && ratio >= STRONG_BODY ? "strong" : ratio < WEAK_BODY ? "weak" : "normal";
  return { color, run, flipped, strength, prevRun };
}

export function haText(st) {
  if (!st) return null;
  const name = st.color > 0 ? "緑" : st.color < 0 ? "赤" : "実体なし";
  let head;
  if (st.color === 0) head = "平均足: 実体がほぼ無い（迷い）";
  else if (st.flipped) head = `平均足: ${name}に転換（${st.color > 0 ? "赤" : "緑"}が${st.prevRun}本続いたあと・1本目）`;
  else head = `平均足: ${name} ${st.run}本目`;
  let tail = "";
  if (st.color !== 0) {
    if (st.strength === "strong") tail = `（勢い強め：${st.color > 0 ? "下" : "上"}ヒゲなし）`;
    else if (st.strength === "weak") tail = "（実体が小さく、迷い）";
  }
  return head + tail + (st.flipped ? "  ※転換は1本だけだとだましも多い" : "");
}

/** 各足のスコア（取れていないものは null）から、向きがそろっているか -> {text, dir} */
export function direction(scores) {
  const have = scores.filter((s) => s !== null && s !== undefined);
  const up = have.filter((s) => s > 0).length;
  const down = have.filter((s) => s < 0).length;
  if (have.length >= 3 && up >= 3 && down === 0) return { text: "買いでそろう", dir: 1 };
  if (have.length >= 3 && down >= 3 && up === 0) return { text: "売りでそろう", dir: -1 };
  if (up && down) return { text: "割れている", dir: 0 };
  return { text: "—", dir: 0 };
}
