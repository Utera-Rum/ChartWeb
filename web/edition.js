// 配布用（売買判定とサインを外した版）かどうか。
// 公開サイト（GitHub Pages）では何も設定しないので、今までどおり全部入り。
// 配布パッケージ（Z:\配布パッケージ\_作成ツール\make_packages.py の app_chartweb）が、
// index.html の先頭に <script>window.CHARTWEB_EDITION="public"</script> を入れる。
// 外すもの: 判定（買い寄り・スコア・内訳）・▲▼の印・スコアの下のチャート・時間足の並び・シグナルの履歴・
// 判定の設定（⚙）・ウォッチの判定と推移・「時間足を並べる」・スキャン。底固めのパターンとチャートの形は残す。
export const PUBLIC = globalThis.CHARTWEB_EDITION === "public";
export const SIGNALS = !PUBLIC;

if (PUBLIC && typeof document !== "undefined") document.documentElement.classList.add("public"); // style.css の .public で隠す

/** 配布用の説明の文（index.html の id → 文）。公開サイトの文はそのまま */
export const PUBLIC_TEXT = {
  bottomNote: "PC版と同じ計算です（確定した足で調べます。設定は初期値）。参考の表示です。★はスコア70以上。",
  patternNote: "確定した足の直近120本で探します。線の引き方は機械的で、人が引く線と少しずれることがあります。参考の表示です。",
  watchNote: "行をタップするとチャートを開きます。通知はありません。",
  footNote: "データ: bitbank 公開API（遅延・欠けがあり得ます）。恐怖・強欲指数: alternative.me（暗号資産全体）。目安の線・底固めのパターン・チャートの形は参考で、投資の助言ではありません。",
};

export function applyPublicText() {
  if (!PUBLIC) return;
  for (const [id, text] of Object.entries(PUBLIC_TEXT)) {
    const e = document.getElementById(id);
    if (e) e.textContent = text;
  }
}
