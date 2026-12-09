# マチカルテ

医療的ケア児と暮らす家族のための「自治体くらべるカルテ」。
引っ越しで支援がどう変わるかを、**全項目に公式出典・原文引用・取得日つき**で比較できる静的Webサービス。

- 企画・運営: ALIFE
- GitHub: https://github.com/masamasaking/machikarute
- 初版データ取得: 2026-07-11
- 収録: 東京23区＋多摩6市（武蔵野・三鷹・調布・府中・町田・八王子）＋全国政令指定都市20市 = 49自治体 × 8項目

## ディレクトリ

```
app/            公開する静的サイト本体（index.html / style.css / tokens.css / app.js / data.js）
data/SCHEMA.md  データ規約（v1.1）— 収集エージェントへの指示の正本
data/raw/       収集エージェントの一次出力（1自治体1JSON）
data/verified/  検証パス通過後のデータ（app はビルド時にこちらを優先）
scripts/build-data.mjs   data/*.json → app/data.js を生成
scripts/validate.mjs     機械チェック（スキーマ・出典ドメイン・数値と引用の突合）
```

## データ更新ランブック

1. **収集** — `data/SCHEMA.md` を読ませた収集エージェントに自治体を割り当て、`data/raw/<id>.json` を書かせる（8項目・出典は公式ドメインのみ・引用のない数値は書かない）
2. **機械チェック** — `node scripts/validate.mjs`。フラグが出たら原文を見て判定（全角数字・万単位表記・公式別ドメインは偽陽性がありうる）
3. **監査（抜き取り）** — 別エージェントに source.url の独立再抽出をさせ、記録値と突合
4. **昇格** — 通過したファイルを `data/verified/` にコピー
5. **ビルド** — `node scripts/build-data.mjs` → `app/data.js` 更新
6. **表示確認** — ローカルで `python3 -m http.server --directory app` 等

## 比較表示の正規化ルール（app.js）

- パルスオキシメーター・非常用電源は、自治体ごとに区分構成が違うため「**人工呼吸器を常時使うお子さんに適用される最大区分額**」で比較する（各行に注記を表示）。生データの `kijun_gaku` は原文どおり保持
- 「未確認」は「制度がない」と表示しない。必ず窓口確認の導線を出す

## 既知の限界

- 制度は年度替わりに改定される。年度ページ由来のURLは404化しうる（source.note に記載）
- 大田・千代田・文京・墨田など、日常生活用具の基準額を公表していない自治体がある（kijun_gaku: null・窓口確認が必要）
- 「所得制限なし」が公式に明記されていない場合は `shotoku_seigen_kisai_nashi: true` を付与している
