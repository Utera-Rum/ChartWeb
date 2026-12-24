// 画面の状態と、ブラウザ（localStorage）への保存。
// 保存するのは、この端末のブラウザの中だけ（どこへも送らない）。壊れた値は読み捨てる。

import { TF_SEC } from "./datafeed.js";
import { paramsFrom } from "./signals.js";
import { SIGNALS } from "./edition.js";

export const STORE_KEY = "chartweb.v1";
// 配布用（edition.js）は、スコアの下のチャートとスキャンの画面を出さない
export const SUBS = [["rsi", "RSI"], ["macd", "MACD"], ["score", "スコア"]].filter(([k]) => SIGNALS || k !== "score");
export const VIEWS = [["chart", "チャート"], ["watch", "ウォッチ"], ["hold", "保有"], ["scan", "スキャン"], ["calc", "数量の計算"]].filter(([k]) => SIGNALS || k !== "scan");
export const DEFAULT_WATCH = ["btc_jpy", "eth_jpy", "xrp_jpy", "sol_jpy"];
export const MAX_WATCH = 20;
export const MAX_HLINES = 20;
// 細かい足でローソクが線に隠れないよう、初期はMA20とMA200だけ。sr=サポート/抵抗、bt=底固めのパターン、pt=チャートの形、cost=自分の建値（入力があるときだけ出る）
export const DEFAULT_OVERLAYS = {
  ma5: false, ma20: true, ma100: false, ma200: true, bb: false, ichi: false, ha: false, sr: true, bt: true, pt: false,
  cost: true, lvDay: false, lvWeek: false, lvMonth: false, htf: false, vprof: false, walls: false,
};

const isPair = (p) => typeof p === "string" && /^[a-z0-9]{2,12}_jpy$/.test(p);
const positive = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

/** 保存されていた値（何が入っていてもよい）から、使える形にする */
export function restore(saved) {
  const s = obj(saved);
  const watch = Array.isArray(s.watch) ? [...new Set(s.watch.filter(isPair))].slice(0, MAX_WATCH) : [...DEFAULT_WATCH];
  const holdings = {};
  for (const [pair, h] of Object.entries(obj(s.holdings))) {
    if (isPair(pair) && h && positive(h.qty) && positive(h.avg)) holdings[pair] = { qty: h.qty, avg: h.avg };
  }
  const hlines = {};
  for (const [pair, list] of Object.entries(obj(s.hlines))) {
    if (isPair(pair) && Array.isArray(list)) hlines[pair] = list.filter(positive).slice(0, MAX_HLINES);
  }
  const overlays = { ...DEFAULT_OVERLAYS };
  for (const k of Object.keys(overlays)) if (typeof obj(s.overlays)[k] === "boolean") overlays[k] = s.overlays[k];
  const calc = {};
  for (const k of ["capital", "risk", "mult", "leverage"]) if (positive(obj(s.calc)[k])) calc[k] = s.calc[k];
  return {
    pair: isPair(s.pair) ? s.pair : "btc_jpy",
    tf: TF_SEC[s.tf] ? s.tf : "1h",
    sub: SUBS.some(([k]) => k === s.sub) ? s.sub : "rsi",
    view: VIEWS.some(([k]) => k === s.view) ? s.view : "chart",
    basis: s.basis === "day" ? "day" : "bar",
    watchTf: TF_SEC[s.watchTf] ? s.watchTf : "1h",
    watchMode: (SIGNALS ? ["matrix", "compare"] : ["compare"]).includes(s.watchMode) ? s.watchMode : "list",
    cmpPeriod: ["1w", "1m", "3m", "1y"].includes(s.cmpPeriod) ? s.cmpPeriod : "1m",
    scanTf: ["1h", "4h", "1d"].includes(s.scanTf) ? s.scanTf : "1d",
    scanFilter: ["all", "buy", "sell", "bottom"].includes(s.scanFilter) ? s.scanFilter : "all",
    scanSort: ["score_desc", "score_asc", "change_desc", "change_asc", "name"].includes(s.scanSort) ? s.scanSort : "score_desc",
    overlays,
    params: paramsFrom(s.params),
    watch,
    holdings,
    hlines,
    calc,
  };
}

function loadStore() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY)) || {};
  } catch {
    return {};
  }
}

const SAVED_KEYS = ["pair", "tf", "sub", "view", "basis", "watchTf", "watchMode", "cmpPeriod", "scanTf", "scanFilter", "scanSort", "overlays", "params", "watch", "holdings", "hlines", "calc"];

/** アプリ全体で共有する状態 */
export const S = {
  ...restore(loadStore()),
  candles: [],
  d: null, // 指標
  ev: null, // 判定
  nClosed: 0,
  sel: null, // 見ている足の番号（null=最新の確定足）
  tickers: [],
  token: 0, // 銘柄・時間足を切り替えたら古い通信の結果を捨てるための番号
};

export function saveStore() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(SAVED_KEYS.map((k) => [k, S[k]]))));
  } catch {
    /* 保存できなくても動く（プライベートブラウズなど） */
  }
}
