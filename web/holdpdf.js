// 「保有」の PDF を、ブラウザの中で作る（iPhone 用）。
// iPhone のホーム画面から開いたとき、window.print() は何も起きないため、
// 画面の内容を canvas に描き（文字は端末のフォント）、JPEG にして A4 の PDF に包む。
// できた PDF は共有シート（「ファイルに保存」など）へ渡す。共有できないときはダウンロード。
// 外へは何も送らない（共有の行き先は利用者が選ぶ）。

import { pairName, coinName, signed, price, fmtYen, fmtYenSigned, fmtQty } from "./dom.js";

export const A4 = { w: 595.28, h: 841.89 }; // pt
const SCALE = 3; // 1pt あたりの画素（印刷でもにじまない程度）
const M = { l: 34, r: 34, t: 40, b: 44 };
const FONT = '-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", Meiryo, sans-serif';
const C = { text: "#111", muted: "#555", line: "#c8c8c8", strong: "#333", box: "#f3f4f7", boxLine: "#ccccdd", up: "#0a7d6f", down: "#c62828" };
const ROW_H = 30;
const HEAD_H = 18;
const tone = (v) => (v > 0 ? C.up : v < 0 ? C.down : C.muted);

/** iPhone・iPad（iPadOS は Mac と名乗るので、タッチの数で見分ける） */
export const isIOS = (nav = globalThis.navigator) =>
  !!nav && (/iP(hone|ad|od)/.test(nav.userAgent || "") || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1));

// ---------------------------------------------------------------- PDF に包む
const enc = new TextEncoder();

/** 文字列を PDF の文字列（UTF-16BE の16進）に */
function pdfText(s) {
  let hex = "FEFF";
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    const units = cp > 0xffff ? [0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff)] : [cp];
    for (const u of units) hex += u.toString(16).toUpperCase().padStart(4, "0");
  }
  return `<${hex}>`;
}

/**
 * JPEG（1ページに1枚、A4いっぱい）-> PDF のバイト列
 * @param {{bytes: Uint8Array, w: number, h: number}[]} pages
 */
export function jpegPagesToPdf(pages, title = "") {
  const parts = [];
  const offsets = [];
  let size = 0;
  const push = (x) => {
    const b = typeof x === "string" ? enc.encode(x) : x;
    parts.push(b);
    size += b.length;
  };
  const obj = (n, body) => {
    offsets[n] = size;
    push(`${n} 0 obj\n`);
    for (const b of [].concat(body)) push(b);
    push("\nendobj\n");
  };
  const n = pages.length;
  const pageNo = (i) => 4 + i * 3; // 1=カタログ 2=ページの束 3=情報、以降は1ページに3つ
  push(new Uint8Array([...enc.encode("%PDF-1.4\n%"), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // 2行目は「中身はバイナリ」の印
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageNo(i)} 0 R`).join(" ")}] >>`);
  obj(3, `<< /Title ${pdfText(title)} /Producer (ChartWeb) >>`);
  pages.forEach((p, i) => {
    const k = pageNo(i);
    const content = `q ${A4.w} 0 0 ${A4.h} 0 0 cm /Im0 Do Q`;
    obj(k, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /XObject << /Im0 ${k + 2} 0 R >> >> /Contents ${k + 1} 0 R >>`);
    obj(k + 1, [`<< /Length ${content.length} >>\nstream\n`, content, "\nendstream"]);
    obj(k + 2, [`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`, p.bytes, "\nendstream"]);
  });
  const total = 4 + n * 3;
  const xref = size;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const b of parts) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

// ---------------------------------------------------------------- 描く
/** 1ページ目は合計の枠のあと、2ページ目からは表だけ。ページごとの行の範囲 */
export function paginate(nRows, firstTop = 216, nextTop = 62) {
  const bottom = A4.h - M.b - 70; // 合計の行と注記のぶんを残す
  const fit = (top) => Math.max(1, Math.floor((bottom - top - HEAD_H) / ROW_H));
  const pages = [];
  let i = 0;
  let top = firstTop;
  do {
    const k = Math.min(fit(top), nRows - i);
    pages.push([i, i + k]);
    i += k;
    top = nextTop;
  } while (i < nRows);
  return pages;
}

function drawPage(ctx, s, rows, range, pageIdx, nPages, stamp) {
  const k = SCALE;
  const font = (pt, w = 400) => (ctx.font = `${w} ${pt * k}px ${FONT}`);
  const text = (t, x, y, { pt = 10, w = 400, color = C.text, align = "left" } = {}) => {
    font(pt, w);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(t, x * k, y * k);
  };
  const line = (x1, y1, x2, y2, color = C.line, width = 0.6) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * k;
    ctx.beginPath();
    ctx.moveTo(x1 * k, y1 * k);
    ctx.lineTo(x2 * k, y2 * k);
    ctx.stroke();
  };
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, A4.w * k, A4.h * k);
  ctx.textBaseline = "alphabetic";
  const L = M.l;
  const R = A4.w - M.r;
  let y = M.t;
  if (pageIdx === 0) {
    text("保有の合計", L, y + 16, { pt: 18, w: 700 });
    text("ChartWeb　入力した保有の評価額と損益", L, y + 34, { pt: 9, color: C.muted });
    text(stamp, R, y + 34, { pt: 9, color: C.muted, align: "right" });
    // 合計の枠
    const bx = L;
    const by = y + 46;
    const bw = R - L;
    const bh = 118;
    ctx.fillStyle = C.box;
    ctx.strokeStyle = C.boxLine;
    ctx.lineWidth = 0.8 * k;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(bx * k, by * k, bw * k, bh * k, 6 * k) : ctx.rect(bx * k, by * k, bw * k, bh * k);
    ctx.fill();
    ctx.stroke();
    const cx = [bx + 14, bx + bw / 2 + 8];
    const t = s.total;
    text("評価額の合計", cx[0], by + 22, { pt: 9, color: C.muted });
    text(fmtYen(t.value), cx[0], by + 46, { pt: 18, w: 700 });
    text("損益の合計", cx[1], by + 22, { pt: 9, color: C.muted });
    text(fmtYenSigned(t.pnl), cx[1], by + 46, { pt: 18, w: 700, color: tone(t.pnl) });
    if (t.pct !== null) text(`${signed(t.pct, 2)}%`, cx[1], by + 60, { pt: 9, color: tone(t.pnl) });
    text("取得額の合計（数量×建値）", cx[0], by + 84, { pt: 9, color: C.muted });
    text(fmtYen(t.cost), cx[0], by + 102, { pt: 12 });
    text("銘柄の数", cx[1], by + 84, { pt: 9, color: C.muted });
    text(`${s.rows.length}銘柄`, cx[1], by + 102, { pt: 12 });
    y = by + bh + 12;
    if (t.missing.length) {
      text(`価格が取れない銘柄は合計に入れていません: ${t.missing.map(pairName).join("、")}`, L, y + 6, { pt: 9, color: "#a86b00" });
      y += 14;
    }
  } else {
    text(`保有の合計（続き）`, L, y + 10, { pt: 11, w: 700 });
    text(stamp, R, y + 10, { pt: 9, color: C.muted, align: "right" });
    y += 22;
  }
  // 表
  const cols = [L, L + (R - L) * 0.52, L + (R - L) * 0.76, R]; // 1列目は左寄せ、2〜4列目は右端に合わせる
  const heads = ["銘柄／数量", "現在値／建値", "評価額／比率", "損益／損益率"];
  heads.forEach((h, i) => text(h, i === 0 ? cols[0] + 4 : cols[i] - 4, y + 12, { pt: 8, color: C.muted, align: i === 0 ? "left" : "right" }));
  y += HEAD_H;
  line(L, y, R, y, "#888", 0.8);
  const cell = (i, main, sub, yy, color = C.text, w = 500) => {
    const x = i === 0 ? cols[0] + 4 : cols[i] - 4;
    const align = i === 0 ? "left" : "right";
    text(main, x, yy + 13, { pt: 10.5, w, color, align });
    if (sub) text(sub, x, yy + 25, { pt: 8, color: color === C.text ? C.muted : color, align });
  };
  for (const r of rows.slice(range[0], range[1])) {
    cell(0, pairName(r.pair), `${fmtQty(r.qty)} ${coinName(r.pair)}`, y);
    cell(1, r.last === null ? "-" : price(r.last), `建値 ${price(r.avg)}`, y);
    cell(2, r.value === null ? "-" : fmtYen(r.value), r.share === null ? "" : `${r.share.toFixed(1)}%`, y);
    cell(3, r.pnl === null ? "-" : fmtYenSigned(r.pnl), r.pct === null ? "" : `${signed(r.pct, 2)}%`, y, r.pnl === null ? C.muted : tone(r.pnl));
    y += ROW_H;
    line(L, y, R, y);
  }
  if (pageIdx === nPages - 1) {
    const t = s.total;
    line(L, y, R, y, C.strong, 1.6);
    cell(0, "合計", `${s.rows.length}銘柄`, y + 2, C.text, 700);
    text(`取得額 ${fmtYen(t.cost)}`, cols[1] - 4, y + 15, { pt: 8, color: C.muted, align: "right" });
    cell(2, fmtYen(t.value), "100%", y + 2, C.text, 700);
    cell(3, fmtYenSigned(t.pnl), t.pct === null ? "" : `${signed(t.pct, 2)}%`, y + 2, tone(t.pnl), 700);
    y += ROW_H + 18;
    text(`${stamp} 時点（価格は bitbank の最終取引価格）`, L, y, { pt: 8.5, color: C.muted });
    text("手数料は含みません。参考の表示で、投資の助言ではありません。", L, y + 14, { pt: 8.5, color: C.muted });
  }
  text(`${pageIdx + 1} / ${nPages} ページ`, A4.w / 2, A4.h - 22, { pt: 8, color: C.muted, align: "center" });
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 保有の合計（holdings.js の summarizeHoldings の結果）-> PDF のバイト列。全部その場で（同期）作る */
export function buildHoldPdf(summary, stamp, title) {
  const ranges = paginate(summary.rows.length, summary.total.missing.length ? 230 : 216);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(A4.w * SCALE);
  canvas.height = Math.round(A4.h * SCALE);
  const ctx = canvas.getContext("2d");
  const pages = ranges.map((range, i) => {
    drawPage(ctx, summary, summary.rows, range, i, ranges.length, stamp);
    const url = canvas.toDataURL("image/jpeg", 0.9);
    return { bytes: base64ToBytes(url.slice(url.indexOf(",") + 1)), w: canvas.width, h: canvas.height };
  });
  return jpegPagesToPdf(pages, title);
}

/**
 * PDF を共有シートへ（iPhone の「ファイルに保存」など）。共有できないときはダウンロード。
 * 押した操作の中で、待たずに呼ぶこと（iPhone は、時間がたつと共有を許さない）。
 * @returns {Promise<"shared"|"cancel"|"download">}
 */
export async function sharePdf(bytes, name) {
  const file = new File([bytes], name, { type: "application/pdf" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return "shared";
    } catch (e) {
      if (e && e.name === "AbortError") return "cancel";
      // 共有が許されなかったときは、ダウンロードへ
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return "download";
}
