# マチカルテ データスキーマ v1

医療的ケア児家庭向け「自治体引っ越しシミュレーター」のデータ規約。
**全ての値に source（出典URL・原文引用・取得日）が必須。引用のない値はデータベースに入れない。**

## ファイル配置

- `data/raw/<municipality_id>.json` — 収集エージェントの一次出力
- `data/verified/<municipality_id>.json` — 検証パス通過後（アプリはここだけ読む）

## municipality_id 命名

`<都道府県ローマ字>-<市区名ローマ字>` 例: `tokyo-setagaya`, `kanagawa-kawasaki`, `hokkaido-sapporo`

## JSON構造

```json
{
  "id": "tokyo-setagaya",
  "name": "世田谷区",
  "pref": "東京都",
  "collected_at": "2026-07-11",
  "items": {
    "<item_key>": {
      "status": "found | not_found | unconfirmed",
      "summary": "1行の平易な要約（家族が読む文）",
      "details": { ...項目ごとの構造化フィールド... },
      "source": {
        "url": "https://... (自治体公式または国の公式のみ)",
        "quote": "原文からの引用（数値の根拠となる一文以上）",
        "page_title": "ページ名"
      },
      "confidence": "high | medium | low"
    }
  }
}
```

- `status: not_found` = 制度が存在しないことをページで確認できた
- `status: unconfirmed` = 探したが確認できなかった（**存在しないと断定しない**）
- `confidence: high` = 公式ページの明記を引用できた / `medium` = 公式だが記述が曖昧・年度が古い / `low` = 間接情報のみ
- 出典は自治体公式ドメイン（city.*.lg.jp 等）または国（go.jp）のみ。まとめサイト・ブログは出典にしない。

## items（8項目）

| key | 内容 | details の構造 |
|---|---|---|
| `kodomo_iryo` | 子ども医療費助成 | `{"tsuin_made": "15歳年度末", "nyuin_made": "18歳年度末", "shotoku_seigen": false, "jiko_futan": "なし"}` |
| `judo_iryo` | 重度心身障害者医療費助成 | `{"taisho": "身障1・2級、愛の手帳1・2度", "shotoku_seigen": true, "jiko_futan": "住民税課税世帯は1割"}` |
| `kyuin_ki` | 日常生活用具：吸引器・吸入器 | `{"kijun_gaku": 56400, "taisho": "..."}` 金額は円の整数 |
| `pulse_oximeter` | 日常生活用具：パルスオキシメーター | `{"kijun_gaku": 157500, "taisho": "..."}` |
| `hijo_dengen` | 非常用電源・発電機・蓄電池の給付/補助 | `{"kijun_gaku": 100000, "seido_mei": "..."}` **自治体差が最大の注目項目** |
| `dokuji_teate` | 自治体独自の手当（国の特児・障福手当への上乗せや独自手当） | `{"seido_mei": "重度心身障害者手当", "getsu_gaku": 60000, "taisho": "..."}` |
| `hoiku_ukeire` | 医療的ケア児の保育所受け入れ体制（看護師配置・専用枠・ガイドライン） | `{"taisei": "..."}` |
| `coordinator` | 医療的ケア児コーディネーター・専用相談窓口 | `{"madoguchi": "...", "renraku": "..."}` |

## 禁止事項

- 推測での数値記入（見つからなければ `unconfirmed`）
- 他自治体の値の流用
- 非公式サイトからの数値引用

## v1.1 改訂（パイロット収集の知見を反映）

1. **基準額の柔軟表現**：`kijun_gaku` は基本額の整数、または現物給付・金額設定なしの場合 `null`。区分がある場合は `kijun_gaku_kubun: {"区分名": 金額, ...}` を併記する（例：パルスオキシメーターの通常額／常時モニタリング者向け）。現物給付は `"genbutsu": true` を付ける。
2. **出典は恒常文書を優先**：年度ごとの募集ページは募集終了後に404化するため、要綱・障害者のしおり・品目一覧PDF等の恒常的文書をsourceにする。年度ページしかない場合はその旨をnoteに書く。
3. **「所得制限なし」の扱い**：公式ページに「なし」と明記されておらず単に記載がない場合は `shotoku_seigen: false` に加えて `"shotoku_seigen_kisai_nashi": true` を付ける（悪魔の証明対策。検証パスで区別する）。
4. **hoiku_ukeire の構造固定**：`{"taisei": "受け入れの仕組みの要約", "madoguchi": "問い合わせ先（分かれば）"}`。詳細が冊子PDFにしかない場合は冊子名とページをtaisei内に書く。
5. **PDFの読み方**：WebFetchで読めないPDFは `curl -o` でローカル保存（保存先: /private/tmp/claude-503/-Users-masakiarai/c9ac4851-de69-4e54-9f5b-dce04e4b56a3/scratchpad/）して `pdftotext` かReadで読む。相対リンクのPDF URLはbase pathに注意。
