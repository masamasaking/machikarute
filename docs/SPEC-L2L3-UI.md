# 実装仕様: L2（資源の実数）・L3（議会での議論）のUI統合 v1

設計: Fable 5 ／ 実装: 下位モデル。この仕様に完全準拠すること。仕様にない装飾・機能を追加しない。

## 0. 前提

- 対象: `/Users/masakiarai/cowork/WORKSPACE/ALIFE/03_LIFE_ミッション/machikarute/app/`（index.html / style.css / tokens.css / app.js）
- デザイン規律: 既存の tokens.css の変数のみ使用。**新しい色・フォント・インラインhex禁止**。既存のクラス命名（BEM風）を踏襲
- データ:
  - L3: `data/gikai/<id>.json`（規約 = `data/gikai/SCHEMA-GIKAI.md`）
  - L2: `data/shigen/shigen.json`
  - 収集中のため、実装・テストは **fixtureを自作してよい**（`data/gikai/_fixture-tokyo-setagaya.json` のように `_` 始まりで置く。ビルドスクリプトは `_` 始まりを無視すること）

## 1. ビルドスクリプト

`scripts/build-layers.mjs` を新規作成:
- `data/gikai/*.json`（`_`始まりとSCHEMA除く）→ `app/gikai.js` に `window.MACHIKARUTE_GIKAI = { "<id>": {...}, ... }`
- `data/shigen/shigen.json` → `app/shigen.js` に `window.MACHIKARUTE_SHIGEN = {...}`
- ファイルが無い層は空オブジェクトで出力（アプリは欠損に耐える）
- index.html で data.js の後に2つを読み込む

`scripts/validate-gikai.mjs` を新規作成:
- 必須キー（id/name/pref/collected_at/status/topics）検査
- topics各要素に gist と source_url があるか
- source_url が https で、ドメインが（*.lg.jp / *.go.jp / city|town|pref|vill.*.jp / *.kaigiroku.net / kaigiroku.net / *.dbsr.jp / *.gijiroku.com / *.gikai.*.jp を含む公的系）でない場合は「要確認」として列挙（エラーでなく警告）
- quote があれば50字以内か検査

## 2. 出自バッジ（横断ルール）

全カード・行に情報の出自を示す小さなラベルを付ける。**色相を増やさない**（Gardenの単一アクセント規律を守る）:

```css
.origin { /* 小さなチップ。font-size: var(--text-xs), letter-spacing 0.08em */ }
.origin--official  /* 「公式明記」 塗り: var(--color-accent-soft), 文字: var(--color-accent) */
.origin--kobunsho  /* 「公文書」   枠線のみ: 1px var(--color-rule), 文字: var(--color-muted) */
.origin--jissoku   /* 「実測データ」枠線点線: 1px dashed var(--color-rule), 文字: var(--color-muted) */
```
既存のL1セル（.kcell）には付けない（既にconfバッジがある。増やすとノイズ）。L2・L3の新セクションにのみ付ける。

## 3. L2「地域の資源」セクション

比較実行時、既存の8行の**後**に描画:

- 行ラベル（.krow構造を再利用）: 「地域の資源（実数）」＋ .krow__note に「障害福祉サービス等情報公表システムのオープンデータから機械集計」
- 各都市セル: 4つのミニ統計を縦に並べる
  - 児童発達支援 <n>ヶ所 ／ 放課後等デイ <n>ヶ所 ／ 短期入所（レスパイト） <n>ヶ所 ／ 訪問看護 <n>ヶ所（nullなら行ごと省略）
  - 数字は .kcell__amount と同じ mono / tabular-nums。単位「ヶ所」は .proof__unit 相当の小ささ
  - `ikea_taio_flag` があれば「うち医療的ケア対応フラグ <n>」を小さく併記
- セル下部: `.origin--jissoku` バッジ＋ shigen.json の sources[0].name と data_date を表示
- 都市のどちらかがデータ欠損なら、そのセルに「未集計」と表示（推測しない）
- **多い方に下線を引かない**（資源数は人口規模の影響が大きく、優劣表示は誤誘導。ここが8行との違い）

## 4. L3「議会での議論」セクション

L2の後に描画:

- 行ラベル: 「議会での議論」＋ note「直近約3年の会議録から『医療的ケア児』の質疑を要約。公文書ベース」
- 各都市セル:
  1. themes をテキストで列挙（例: 「論点: 保育の付き添い ・ 非常用電源 ・ レスパイト」。チップ装飾は不要、中黒区切りの1行）
  2. soukatsu を本文（.kcell__summary と同スタイル）
  3. topics の先頭3件を `<details class="src">`（既存の出典開示と同じ見た目）で:
     - summary行: 「{date} {kaigi}」
     - 中身: gist ＋（quoteがあれば .src__quote で）＋ source_url リンク＋取得日
  4. `.origin--kobunsho` バッジ
- status が unconfirmed のセル: 「会議録からは確認できませんでした（議論されていないという意味ではありません）」
- gikai データ自体が無い自治体: セクションのそのセルに「未収集」

## 5. モバイル

既存の .krow の40remブレークポイント挙動をそのまま継承（新CSSは既存メディアクエリ内に追記）。横スクロール禁止・minmax(0,1fr) 規律・ラベル折返し禁止を守る。

## 6. 完了条件（実装者が自分で確認してから完了報告）

1. `node scripts/build-layers.mjs` がfixtureで動く（実データが既にあればそれで）
2. `python3 -m http.server 4181 --directory app` を起動し、curlでindex.htmlと gikai.js / shigen.js が200を返す
3. `node --check` で app.js が構文エラーなし
4. fixture（または実データ）で2都市比較したときにL2・L3セクションがDOMに現れることを、node等での簡易レンダリング確認は不要——代わりにapp.jsの描画関数がデータ欠損（gikai無し・shigen無し・両方無し）で例外を投げないことをコードレビューで確認し、根拠を報告に書く
5. 変更ファイル一覧と、仕様のどの節をどこで実装したかの対応表を報告する
