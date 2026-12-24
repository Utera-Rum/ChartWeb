# ChartWeb

bitbank のチャートと売買判定を、iPhone などのスマホのブラウザで見る Web 版。
[chartapp](../chartapp)（PCのデスクトップアプリ）の判定ロジックを JavaScript に移したもの。
ビルド不要の静的サイト（`web/` の中身をそのまま置くだけ）なので、PCを起動していなくても使える。

Ultera Builder で作成（テンプレート: minimal）。

## できること
画面は「チャート」「ウォッチ」「保有」「スキャン」「数量の計算」の5つ。銘柄は、いちばん上で選ぶ。

### いつも上に出るもの
- 現在値と、前の足からの変化（タップすると「24時間前比」に切り替え）、24時間の高値・安値、手入力した保有の損益

### チャート
- 銘柄（bitbank の円建て全銘柄）と時間足（1m〜1w）の切り替え。ローソク足・出来高・MA（5/20/100/200）・ボリンジャーバンド・**一目均衡表**・**平均足**
- 売買判定（買い / 売り / 買い寄り / 売り寄り / 様子見）、スコア、ルールごとの理由、売買シグナルの印。平均足の状態（判定には使わない）
- **時間足の並び**: 15分・1時間・4時間・日足のスコアと、向きがそろっているか。タップでその足へ
- **サポート／抵抗ライン（S/R）**: どの時間足でも、日足から自動で計算した線を引く。赤=重要なサポート／青=サポート／オレンジ=重要な抵抗／紫=抵抗（重要は太線）。chartapp の毎朝の自動更新と同じ計算
- **目安の線**（判定には使わない。ボタンで出し入れ）: 自分の建値・損切り・利確（ATR×2／×3）、前日・前週・前月の高値・安値・終値、上の時間足の移動平均、価格帯別出来高（POC・VAH・VAL）、板の厚い価格帯（10秒ごと）
- **水平線を自分で引く**: 「✏ 線を引く」を押してチャートをタップ（価格を入力して追加もできる）
- 下のチャート: RSI / MACD / スコア。チャートをタップするとその足の判定内訳を表示
- **シグナルの履歴**: 5本後・20本後・次の逆のシグナルまでの値動きと、当たり・外れ
- **底固めのパターン**（「底固め」ボタン。初期はオン）: ダブルボトム・逆三尊・下降ウェッジ・丸底（日足以上）。PC版と同じ計算とスコア（★は70以上）。形成中は橙の点線、成立は緑の実線と目安の線。ラベルをタップすると、下の欄でスコアの内訳
- **チャートの形**（「形」ボタン。初期はオフ）: 三角保ち合い・ウェッジ・ダブルトップ／ボトム・三尊／逆三尊。Discord の「相場の解説」と同じ計算。下の欄に、抜けやすいとされる向きと目安の価格
- **形成中の底固めの帯**（価格のすぐ下）: 全銘柄の4時間足・日足（ウォッチの銘柄は1時間足も）で、底固めのパターンが形成中のものを並べる。押すとそのチャートを開く。左上の銘柄の一覧にも「▲底 4時間」のような印。15分ごとに調べ直す
- **重要な予定**: 次の米国の政策金利の発表（FOMC）と消費者物価指数（CPI）の日本時間（PC版と同じ日程。24時間以内は目立たせる）
- **自分の建値と損益**: 数量と平均取得価格を手で入力する
- **恐怖・強欲指数**（alternative.me。暗号資産全体。判定には使わない）

### ウォッチ
- 登録した銘柄（最大20）の現在値・24時間と前の足の変化・判定・スコアの推移の一覧。保有を入力した銘柄は損益も、全体の合計も出す
- **時間足を並べる**: 銘柄ごとに15分・1時間・4時間・日足のスコア（先頭の12銘柄）
- **比べる**: 先頭の8銘柄の値動きを、期間（1週間・1か月・3か月・1年）の最初を0%として重ねる。順位と期間中の最大・最小

### 保有
- チャートの下の「自分の建値と損益」で入れた銘柄を全部まとめて、**評価額と損益の合計**（取得額・損益率・銘柄の数）と、銘柄ごとの数量・現在値・建値・評価額・比率・損益を出す。評価額の大きい順。行を押すとチャートを開く
- **PDFに出力…**: A4 の PDF にする。ファイル名は「保有_年月日_時分」
  - パソコン・Android: ブラウザの印刷を開く。送り先で「PDFに保存」を選ぶと、この画面だけが白地で出る
  - iPhone・iPad: ホーム画面から開くと印刷が使えないので、ページの中で PDF を作り（画面の内容を画像にして A4 に入れる）、共有の画面を開く。「ファイルに保存」などを選ぶ。共有できないときはダウンロード
- 価格は bitbank の最終取引価格（チャートを開いている間、15秒ごとに取り直す）。手数料は含まない

### スキャン
- 円建ての全銘柄（ステーブルコインを除く）に、いまの判定の設定を当てて並べる（1時間・4時間・日足）。「買い寄り以上だけ」「底固めが出ているものだけ」などの絞り込みと並び替え。行を押すとチャートを開く
- 押したときだけ調べる（同時に3件まで）。スコアは確定した足（PC版のスキャンは形成中の足を含むので、少し違うことがある）

### 数量の計算
- 資金・許容する損失（%）・損切りの位置（ATR×倍率か価格）から、買う（売る）数量と、利確の目安

### 保存と更新
- 設定・ウォッチリスト・入力した保有・引いた線は、**その端末のブラウザの中だけ**に保存する（どこへも送らない。PC版とは同期しない。ブラウザのデータを消すと消える）
- 画面を見ているときだけ自動更新（チャート15秒、ウォッチ30秒、板10秒）

## できないこと（意図して入れていない）
- **プッシュ通知**: iPhone の Web アプリは、サーバーを用意しないと通知を送れない。通知は既存の Discord（chartapp の `cloud_check.py`）を使う
- **保有資産・取引履歴の自動読み込み**: APIキーをスマホやWebページに置かないため。PC の chartapp で見る（ここでは手入力だけ）
- **ニュース**・**バックテスト**・トレンドライン（斜めの線）
- **海外との価格差**: ドル円を取る GMOコインの公開APIが、ブラウザからの読み込みを許していない（別の取得先にすると PC版と値が合わない）

## 使い方
### パソコンで試す
```
cd Z:\UlteraProjects\ChartWeb\web
python -m http.server 8000
```
ブラウザで http://localhost:8000/ を開く。

### iPhone で使う
Web に公開する必要がある（同じ Wi-Fi 内の PC を見せる方法もあるが、PC が必要になる）。
公開したら iPhone の Safari で開き、共有ボタン →「ホーム画面に追加」でアプリのように使える。

### 公開（GitHub Pages）
`.github/workflows/pages.yml` が `web/` をそのまま公開する。リポジトリを GitHub に作って push し、
Settings → Pages → Source を **GitHub Actions** にする。
- 公開されるのはチャートの画面だけ（データは bitbank の公開APIをブラウザが直接読む）。APIキーや個人情報は含まれない
- 無料プランでは、Pages で公開できるのは公開リポジトリだけ（URLを知っていれば誰でも見られる）

## テスト
`tests/parity.html` を開くと、JS版の計算が chartapp（Python）版と一致するか、データ取得の部品が正しいかを調べる。
```
cd Z:\UlteraProjects\ChartWeb
python -m http.server 8766
```
http://localhost:8766/tests/parity.html を開き、タイトルが `PARITY OK` ならすべて合格。

底固めのパターン・チャートの形・値動きの比べ／スキャンの並べ方／重要な予定の正解データも、chartapp で作る（底固めとチャートの形は実際の足を取るので通信する。通信しないときは `--offline`）。
```
$env:PYTHONUTF8 = 1; Z:\UlteraProjects\chartapp\.venv\Scripts\python.exe tests\make_bottoms_fixture.py
$env:PYTHONUTF8 = 1; Z:\UlteraProjects\chartapp\.venv\Scripts\python.exe tests\make_patterns_fixture.py
$env:PYTHONUTF8 = 1; Z:\UlteraProjects\chartapp\.venv\Scripts\python.exe tests\make_extra_fixture.py
```

正解データ（`tests/fixture.json`）は chartapp の `indicators.py` / `signals.py` で作る。chartapp の判定を変えたら作り直す。
```
Z:\UlteraProjects\chartapp\.venv\Scripts\python.exe tests\make_fixture.py
```
サポート／抵抗ラインの正解データ（`tests/sr_fixture.json`）は chartapp の `sr_lines.py` で作る（実際の日足を取るので通信する。通信できないときは `--offline`）。
```
Z:\UlteraProjects\chartapp\.venv\Scripts\python.exe tests\make_sr_fixture.py
```
目安の線・現在値の帯・シグナルの履歴・数量の計算・平均足の正解データ（`tests/tools_fixture.json`）は chartapp の `levels.py` / `price_header.py` / `signal_history.py` / `position_size.py` / `heikin.py` / `indicators.py` で作る（通信しない）。
```
$env:PYTHONUTF8 = 1; Z:\UlteraProjects\chartapp\.venv\Scripts\python.exe tests\make_tools_fixture.py
```

## 構成
```
ChartWeb/
├── web/                 # これを公開する（静的ファイルのみ）
│   ├── index.html  style.css
│   ├── app.js           # 画面の組み立て・チャート(Lightweight Charts)・定期更新
│   ├── overlays.js      # チャートに重ねる線・雲・価格帯別出来高
│   ├── watch.js         # ウォッチリスト・時間足の並び
│   ├── panels.js        # シグナルの履歴・建値と損益・水平線・数量の計算
│   ├── holdings.js      # 保有の合計（評価額・損益）と、PDFに出力（印刷）
│   ├── holdpdf.js       # iPhone 用: 保有の PDF をその場で作って共有する
│   ├── state.js  dom.js # 画面の状態と保存／部品を作る道具
│   ├── indicators.js    # 指標の計算（chartapp の indicators.py と同じ結果）
│   ├── signals.js       # 売買判定（chartapp の signals.py と同じ結果）
│   ├── srlines.js       # サポート／抵抗ライン（chartapp の sr_lines.py と同じ結果）
│   ├── levels.js        # 目安の線（chartapp の levels.py と同じ結果）
│   ├── tools.js         # 現在値の帯・シグナル履歴・数量の計算・平均足（chartapp の各モジュールと同じ結果）
│   ├── datafeed.js      # bitbank 公開API・恐怖と強欲の指数
│   ├── cache.js         # ローソク足の取り置き
│   └── sw.js  manifest.webmanifest  icon*.png  apple-touch-icon.png
├── tests/               # parity.html / make_*fixture.py / *fixture.json
├── tools/make_icons.py  # アイコンPNGの生成（Pillow）
└── .github/workflows/pages.yml
```

## メモ
- チャート部品は Lightweight Charts 4.2.0（jsDelivr から読み込み。`integrity` で改ざんを検出）
- 時間は日本時間で表示（チャートはUTC表示なので内部で9時間足している）
- bitbank のローソク足APIは、1時間足以下が日付（YYYYMMDD）、4時間足以上が年（YYYY）で指定する
- 判定は確定した足（最新の足は形成中なので除く）で行う
- 売買判定は目安で、投資の助言ではない

---
Generated by Ultera Builder v0.5.0 (template: minimal v1)
Created at: 2026-11-09T23:22:35
