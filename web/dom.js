// 画面の部品を作るときの小さな道具
import { fmtPrice } from "./datafeed.js";

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") e.textContent = v;
    else if (k === "style") for (const [name, val] of Object.entries(v)) e.style.setProperty(name, val); // "--c" のような変数もここで入る
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  for (const c of kids) e.append(c);
  return e;
}

export const pairName = (p) => p.replace("_", "/").toUpperCase();
export const coinName = (p) => p.split("_")[0].toUpperCase();

/** 1 / -1 / 0 -> 文字の色のクラス */
export const tone = (v) => (v > 0 ? "up" : v < 0 ? "down" : "zero");

export const signed = (v, digits = 2) => `${v > 0 ? "+" : ""}${v.toFixed(digits)}`;

/** 円の金額（整数） */
export const fmtYen = (v) => (Number.isFinite(v) ? `${Math.round(v).toLocaleString("ja-JP")}円` : "-");
export const fmtYenSigned = (v) => `${Math.round(v) > 0 ? "+" : ""}${fmtYen(v)}`;

/** 数量（小数は8桁まで） */
export const fmtQty = (v) => v.toLocaleString("ja-JP", { maximumFractionDigits: 8 });

/** 価格を、表示と同じ桁に丸める */
export function roundPrice(v) {
  if (v >= 100) return Math.round(v);
  const k = v >= 1 ? 100 : 10000;
  return Math.round(v * k) / k;
}

export const price = (v) => `¥${fmtPrice(v)}`;

export const jstText = (sec) =>
  new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(sec * 1000));

/** 入力欄の文字 -> 正の数。カンマ・空白・全角数字も受け付ける。だめなら NaN */
export function parseNumber(text) {
  const t = String(text ?? "").normalize("NFKC").replace(/[,\s円¥]/g, "");
  if (t === "") return NaN;
  const v = Number(t);
  return Number.isFinite(v) && v > 0 ? v : NaN;
}
