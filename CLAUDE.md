# ChartWeb（chartapp のスマホ向けWeb版）

bitbank のチャートと売買判定を見る静的サイト（ビルドなし・サーバーなし）。ユーザー(Rum)には日本語で答える。
PC用の chartapp（`Z:\UlteraProjects\chartapp`）の判定ロジックを JavaScript に移したもの。

## 構成
- `web/` … 公開する静的ファイルだけ。`app.js`(画面の組み立て・チャート・定期更新) / `overlays.js`(重ねる線・雲・出来高帯) / `watch.js`(ウォッチリスト・時間足の並び) / `panels.js`(履歴・建値・水平線・数量の計算) / `holdings.js`(保有の合計・PDFに出力) / `holdpdf.js`(iPhone 用の PDF を作る) / `state.js`(状態と保存) / `dom.js` / `cache.js`(足の取り置き) / `indicators.js` / `signals.js` / `srlines.js` / `levels.js` / `tools.js` / `datafeed.js` / `sw.js` / `bottoms.js`・`bottomlayer.js`(底固めのパターン) / `patterns.js`・`patternlayer.js`(チャートの形) / `scan.js`(全銘柄のスキャン) / `compare.js`(値動きを比べる) / `events.js`(重要な予定) / `bottomwatch.js`(形成中の底固めの帯・銘柄の一覧の印)
- **配布用**（`web/edition.js`）: `window.CHARTWEB_EDITION = "public"` のときだけ、売買判定とサイン（判定・スコア・▲▼・時間足の並び・シグナルの履歴・⚙の判定の設定・ウォッチの判定と推移・時間足を並べる・スキャン）を外す。`<html>` に `.public` を付けて style.css で隠し、`state.js` の SUBS・VIEWS から抜く。底固めとチャートの形は残す。公開サイトは印を入れないので全部入り。印は配布パッケージ（`Z:\配布パッケージ\_作成ツール\make_packages.py` の app_chartweb）が index.html に入れる。判定に関わる画面を足したら、ここも合わせる
- 画面は「チャート」「ウォッチ」「保有」「スキャン」「数量の計算」の5つ（`showView`）。「保有」の「PDFに出力…」は `window.print()`（`<html>` に `.print-hold` を付け、style.css の `@media print` がこの画面だけを A4 に出す。ページの題名をファイル名「保有_年月日_時分」に替え、印刷後に戻す）。**iPhone・iPad（`isIOS`）は、ホーム画面から開くと `window.print()` が何も起きない**ので、`holdpdf.js` が canvas に描いて JPEG にし、自前で A4 の PDF に包んで `navigator.share({files})`（共有できなければ `<a download>`）。共有は押した操作の中で待たずに呼ぶ（canvas は `toDataURL` で同期に作る）。日本語のフォントを埋め込むライブラリは使わない。配布パッケージのデモ版は `window.print`・ダウンロード・ファイルの共有を止めるので出力できない。ウォッチの「入力した保有の合計」も `summarizeHoldings` で同じ計算。チャートが隠れている間に読み込んだときは、表示したときに `showRecent`（`pendingRecent`）
- 保存は `localStorage` の `chartweb.v1` だけ（`state.js` の `restore` が、壊れた値を読み捨てる。項目を足したら `SAVED_KEYS` と `restore` に足し、parity.html の確認も直す）。**入力した保有・線は端末の中だけ**。外へ送る処理を足さない
- ウォッチと時間足の並びは `cache.js` の `getCandles`（300本。取り置きがあれば直近だけ取り直す。同時に3件まで）。表示している画面の分だけ取る。スコアは確定した足（チャート画面と同じ）
- 目安の線は `overlays.js` の `refresh()` が、いまの状態から全部組み直す（線は名前で持って使い回す）。日足は30分ごとに取り直し、失敗したら2分待つ。上の時間足の移動平均は、目盛りの範囲に入れない（`autoscaleInfoProvider: () => null`）。一目の雲と価格帯別出来高は series primitive で描く。平均足を出すときは、実際の現在値の線を別に引く
- `levels.js` と `tools.js` は chartapp の `levels.py` / `price_header.py` / `signal_history.py` / `position_size.py` / `heikin.py`、`indicators.js` の `atr` / `heikinAshi` は `indicators.py` と同じ結果にする。**どちらかを変えたら、もう片方と `make_tools_fixture.py` → `parity.html` で一致を確かめる**
- `web/srlines.js` … **サポート／抵抗ライン**（チャートの「S/R」ボタン。初期はオン）。chartapp の `sr_lines.py` と同じ計算で、**見ている時間足に関係なく日足1500本**（`fetchHistory(pair, "1d", 1500)`）から価格帯を選び、`createPriceLine` で引く（サポート=重要は赤・その他は青、抵抗=重要はオレンジ・その他は紫。重要は太線）。日足は `overlays.js` が30分ごとに取り直し（失敗したら2分待つ）、日足が変わったときだけ線を計算し直す（`srCache`）。足が60本未満は引かない。chartapp の「毎朝の自動更新」（`tools/update_sr_lines.py`）とは別に、ブラウザが毎回計算する（PCが止まっていても動く。手で引いた線は反映されない）
- **底固めのパターン**（`bottoms.js` = chartapp の `bottoms/` 全部。`bottomlayer.js` が描く。チャートの「底固め」= overlays.bt）と**チャートの形**（`patterns.js` = chartapp の `patterns.py`。`patternlayer.js`。「形」= overlays.pt）: 確定した足だけで、足が増えたとき・銘柄や時間足を変えたときだけ計算し直す（`refresh` のキー）。canvas に自前で描く（series primitive）。ラベルのタップ（`hitTest`）で下の欄を開く。ラベルが重なるときは `freeY` でずらす。設定は初期値だけ（PC版で変えた許容値・スコアは届かない）
- **chartapp の `bottoms/` と `patterns.py` を変えたら、こちらも直して `make_bottoms_fixture.py` / `make_patterns_fixture.py` → `parity.html`**。最小二乗は式どおりの順で計算している（chartapp の `falling_wedge._fit` も同じ式にした。np.polyfit の誤差で水平な線が「下向き」になり、結果がずれたため）。丸底の2次の当てはめは解き方が違うので、曲線だけ 1e-6 でゆるく比べる。説明の文の小数は `bottoms.fmt`（Python と同じく、ちょうど半分は偶数へ）
- `scan.js`（スキャン）と `compare.js`（比べる）は chartapp の `scanner.py` / `compare_symbols.py` と同じ並べ方・そろえ方（`make_extra_fixture.py`）。スキャンのスコアは確定した足（PC版は形成中の足を含む）。同時に3件まで取り、止めたら残りは取らない
- `bottomwatch.js` は全銘柄の4時間足・日足（ウォッチは1時間足も）を `getCandles(…, HISTORY_N=600)` で取り、`formingOf`（= chartapp の `bottom_alert.forming`。チャートの「底固め」の形成中と同じ）で帯と `#pair` の option の文字に印を足す（`refreshPairLabels` が `markOf` を呼ぶ）。1時間足を全銘柄にしないのは、1本の銘柄で約26回の取得になるため
- `events.js` の日程（FOMC_DAYS・CPI_DAYS）は chartapp の `events.py` を書き写したもの。**あちらに日程を足したら、こちらも同じにして `make_extra_fixture.py`**
- 海外との価格差は入れていない（GMOコインの外国為替の公開APIに CORS の許可が無く、ブラウザから読めない）
- `tests/parity.html` … ブラウザで開く。`PARITY OK` がタイトルに出れば合格。JS版の計算が chartapp(Python)版と一致するか＋datafeed の部品
- `tests/make_fixture.py` … chartapp の indicators.py / signals.py で正解データ `fixture.json` を作る（chartapp の `.venv` の python で実行）
- `tests/make_sr_fixture.py` … chartapp の `sr_lines.py` で正解データ `sr_fixture.json` を作る（実際の日足4銘柄＋刻みの粗いデータなど11ケース。足のデータごと入れるので、テストは通信しない）

## 動かす・試す
- `cd web && python -m http.server 8765` → http://localhost:8765/
- テスト: リポジトリ直下で `python -m http.server 8766` → http://localhost:8766/tests/parity.html
- Nodeは入っていない。確認はブラウザ（Claudeのブラウザペイン）で行う。スマホ幅は `resize_window` の mobile。ペインが隠れていると `document.hidden` になり定期更新が止まる

## 注意
- `indicators.js` / `signals.js` は chartapp の `indicators.py` / `signals.py` と同じ結果にする。**どちらかを変えたら、もう片方と `make_fixture.py` → `parity.html` で一致を確かめる**
- `srlines.js` も同じ: chartapp の `sr_lines.py`（定数・点数・選び方）を変えたら、JS側を直して `make_sr_fixture.py` → `parity.html`。Pythonの `round` はちょうど半分を偶数へ丸めるので、`nice()` / `roundFixed()` でそろえている（`toFixed` は大きい方へ丸める）。Lightweight Charts の価格線は、近い線だけが目盛りの範囲に入る（遠い線は目盛りを広げない）
- Lightweight Charts の `series.update()` は「最新の足」以降にしか使えない（古い足を渡すと "Cannot update oldest data"）。取り直しは `changedFrom()` で、最新の足の変化・追加だけなら update、それ以外は setData
- 価格の目盛りをドラッグすると自動調整（`autoScale`）が切れる。銘柄・時間足を切り替えるとき（`clearCharts`）と下のチャートを作り直すとき（`buildSub`）は `autoPrice()` で自動に戻す（戻さないと前の銘柄の価格帯のままになる）。定期更新では戻さない（手で合わせた表示を保つ）
- チャートの時間軸はUTC表示。日本時間に見せるため時刻に +9時間している（`app.js` の JST）。データ側の時刻はUTC秒のまま
- bitbank のローソク足APIの日付キーは1時間足以下=YYYYMMDD、4時間足以上=YYYY。古い日付・上場前の年は空かエラーになるので「データなし」扱い
- APIキーを使う機能（保有資産・取引履歴の自動読み込み）は入れない方針。公開サイトにキーを置かない
- `main` に push すると `web/` が GitHub Pages に公開される。push は、利用者に確認してから
- `sw.js` は通信できるときは常に最新を使う（ネットワーク優先。自分のサイトのファイルは `cache: "no-cache"` で確かめる）。ファイルを増やしたら `SHELL` の一覧に足す（無いファイルがあると install が失敗する）
- Lightweight Charts のバージョンを変えるときは `index.html` の `integrity` と `sw.js` の `LIB` も変える
- ブラウザペインでは Service Worker が登録できない（"An unknown error occurred when fetching the script"）。sw.js の動作は実際のブラウザで確認すること
