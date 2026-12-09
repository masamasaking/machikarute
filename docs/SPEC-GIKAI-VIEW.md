# 実装仕様: 議会ビュー「うちの街は、うちの子のことを、話していますか。」 v1

設計: Fable 5 ／ 実装: 下位モデル。この仕様に完全準拠。仕様にない装飾・機能を追加しない。

## 0. 前提

- 新規ページ `app/gikai.html`＋`app/gikai-view.js`＋`app/gikai-view.css`（style.cssはimportして再利用。トークンはtokens.cssのみ。新しい色相・フォント・インラインhex禁止）
- データ: `app/gikai.js`（window.MACHIKARUTE_GIKAI）・`app/kokkai.js`（window.MACHIKARUTE_KOKKAI、build-layersで生成、無ければ空）・`app/data.js`（自治体名簿として）
- 既存 index.html のナビ: 右側を「議会ビュー」「データのつくり方」の2リンクに変更（.cta-outline を2つ並べる。ラベルは折返し禁止）。gikai.html のナビは wordmark「マチカルテ」（index.htmlへリンク）＋「制度をくらべる」リンク

## 1. build-layers.mjs の拡張

1. `data/kokkai/kokkai.json` → `app/kokkai.js`（`window.MACHIKARUTE_KOKKAI = {...}`、無ければ `{}`）
2. **テーマ正規化**: gikai各topicに `theme_keys: []` を機械付与（LLM不使用・キーワード規則。gist＋kaigi＋所属themesの文字列に対して部分一致）:
   - `hoiku`（保育・園）: 保育|こども園|幼稚園|通園|入園|こども誰でも
   - `gakko`（学校・放課後）: 学校|就学|通学|修学旅行|登下校|看護師配置|付き添い|付添|学童|放課後|スクール|教育
   - `respite`（レスパイト）: レスパイト|短期入所|ショートステイ|一時預かり|預かり|留守番看護
   - `saigai`（災害・停電）: 災害|避難|非常用電源|停電|蓄電池|発電機|防災
   - `soudan`（相談・つなぐ人）: コーディネーター|相談|支援センター|協議会|連携
   - `ikou`（18歳の壁・移行）: 18歳|移行|成人|卒業後|18の壁
   - 複数マッチ可。どれにも該当しなければ `[]`
3. 自治体ごとの集計 `window.MACHIKARUTE_GIKAI_STATS = { "<id>": { topic_count, latest_date, theme_counts: {hoiku: n, ...} } }` も生成

## 2. ページ構成（上から）

### 2.1 Hero（左バイアス・中央寄せ禁止）
- h1「うちの街は、<br>うちの子のことを、<br>話していますか。」（display書体）
- 短いlede: 「49自治体の議会会議録から『医療的ケア児』の質疑を集めました。制度の建前ではなく、議論の生の記録です。」
- 街セレクト1つ＋「見る」ボタン。選択で `location.hash = id`（共有可能URL）。ハッシュ付きで開いたら自動表示

### 2.2 アンサーカード（街選択後に表示）
1枚のカード（hairline枠・paper-2背景）:
- 大きな数字（mono・tabular-nums）: 「この約3年で **N本** の質疑」（topic_count）
- 論点の内訳: theme_counts を「保育・園 3 ・ 学校・放課後 2 …」のテキスト1行（0件のテーマは出さない）
- 最新の議論: latest_date と直近topicのgist冒頭
- status unconfirmed の街: 数字の代わりに「会議録からは確認できませんでした（議論されていないという意味ではありません。検索手段の限界の可能性があります）」
- soukatsu 全文
- `.origin--kobunsho` バッジ

### 2.3 街の議論（全topics）
既存の `.src` details パターンを再利用し、その街の全topicsを新しい順に列挙。各項目: date + kaigi をsummary、開くと gist / quote / source_url / 取得日。テーマタグは `theme_keys` の日本語ラベルを小さく併記（`.krow__note`と同じ控えめさ）

### 2.4 国の動き（MACHIKARUTE_KOKKAIがある場合のみ）
- 見出し「国は、こう動いてきた。」＋lede 1文
- **タイムライン**: milestones を縦のリスト（左に日付・kind、右にtitle＋gist＋出典リンク。hairlineの縦線1本。装飾過多禁止）
- **年次バー**: stats.hits_by_year を小さな縦棒グラフで「国会での『医療的ケア児』言及数の推移」
  - 純CSSで実装（div高さ%）。棒はvar(--color-accent-soft)塗り＋var(--color-accent)の上辺2px。各棒の下に年（--text-xs）、上に件数（mono・--text-xs）。グラデーション・影・アニメーション禁止。`role="img"` と aria-label で説明
- kokkai_topics を2.3と同じdetailsパターンで（5〜10件）

### 2.5 全国の熱量マトリクス
- 見出し「49の街の、議論の分布。」＋注記「議論の多寡は良し悪しの評価ではありません。人口規模や検索システムの制約の影響を受けます」
- 表: 行=49自治体（東京23区→多摩→政令市の順、グループ見出し行）、列=6テーマ。セル=件数に応じたドット（0=空、1〜2=小さい■ rule色、3〜4=中 ■ accent-soft、5+=■ accent。widthはCSSで3段階）。数字は `title` 属性とaria-labelに
- 行の自治体名クリック→その街を選択して2.2へスクロール
- **モバイル**: 表全体を `overflow-x: auto` のスクロールコンテナに入れる（ページ全体の横スクロールは禁止のまま）。自治体名列は `position: sticky; left: 0` で固定

## 3. トーン・禁止事項

- 評価語（「優れている」「遅れている」）を一切使わない。事実の密度だけを見せる
- 議員名はデータにある通り表示してよいが、政党への評価・誘導は書かない
- 捏造数値ゼロ。データにない集計を作らない

## 4. 完了条件（実装者が確認して報告）

1. `node scripts/build-layers.mjs` で kokkai.js / GIKAI_STATS 生成（kokkai.json不在でも動く）
2. `node --check` で全JS構文OK
3. `python3 -m http.server 4180 --directory app` で gikai.html・kokkai.js が200
4. ハッシュ付きURL（gikai.html#tokyo-setagaya）で自動表示されるコードパスの確認
5. データ欠損（KOKKAI空・unconfirmed街・theme_keys空）で例外を投げないことのコードレビュー
6. 変更ファイル一覧と仕様節との対応表
