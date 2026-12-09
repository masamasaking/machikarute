# 実装仕様: 月次差分パイプライン v1

設計: Fable 5 ／ 実装: 下位モデル。目的＝**検知は無料（機械）、要約だけAI**。

## 構成

```
scripts/pipeline/probe.mjs      月次実行。各自治体の会議録システムに「医療的ケア児」のヒット件数を問い合わせ、
                                data/pipeline/probe-YYYY-MM.json に記録し、前回との差分を報告する
data/pipeline/systems.json      自治体ごとの叩き方カタログ（family・tenant_id・エンドポイント）
data/pipeline/probe-*.json      月次スナップショット（履歴として残す。削除しない）
docs/RUNBOOK-MONTHLY.md         月次運用ランブック
```

## 1. systems.json の生成

`data/gikai/*.json` の `kensaku_system`・note から、49自治体ぶんのアクセス方法を整理して手で起こす:

```json
{
  "tokyo-setagaya": { "family": "ssp", "tenant": "setagaya", "tenant_id": 000, "probe": "auto" },
  "tokyo-itabashi": { "family": "voiweb", "base": "http://itabashi.gijiroku.com/voices/cgi/voiweb.exe", "probe": "auto" },
  "osaka-osaka":    { "family": "ssp", "tenant": "cityosaka", "probe": "auto" },
  "tokyo-bunkyo":   { "family": "dbsr", "base": "https://www.city.bunkyo.tokyo.dbsr.jp/", "probe": "manual", "manual_reason": "JS必須で機械照会不可" }
}
```

- family別のprobe実装:
  - `ssp`: `https://ssp.kaigiroku.net/dnp/search/minute_searches/search` にキーワードPOST → 総ヒット数（tenant_idはトップページJSから一度特定してカタログに記録）
  - `voiweb`: Shift_JISのGET/POSTで検索 → 結果件数をパース
  - `dbsr`: `Template=list&Phrase[]=キーワード` のGETが通る自治体はauto、JS必須はmanual
  - 実装できないものは `probe: "manual"` として正直に記録（無理をしない。全自治体autoを目指さない）

## 2. probe.mjs の挙動

1. systems.json の `probe: "auto"` を順に照会（1件ずつ、1秒スリープ。相手は自治体サーバー——礼儀を守る）
2. `data/pipeline/probe-YYYY-MM.json` に `{id: {hits: n, checked_at, error?}}` を保存
3. 前月ファイルがあれば差分を計算し、標準出力にレポート:
   - 増加した自治体の一覧（→ 新規質疑の収集エージェントを流す対象）
   - エラー・manual自治体の一覧（→ 四半期に一度、手動スイープ）
4. probeが失敗してもエラーとして記録して続行（全滅しない）

## 3. RUNBOOK-MONTHLY.md（運用の型）

1. `node scripts/pipeline/probe.mjs` を実行
2. 増加検知された自治体だけ、収集エージェント（SCHEMA-GIKAI.md準拠・既存topicsとdate+kaigiで重複排除・追記モード）を流す
3. `node scripts/validate-gikai.mjs` → `node scripts/build-layers.mjs`
4. 国の層: 国会APIの hits_by_year を再取得して kokkai.json 更新（同スクリプトでprobe可能: kokkai.ndl.go.jp/api/speech?any=医療的ケア児&recordPacking=json のnumberOfRecords）
5. 年度替わり（4月）はL1制度データの再クロールも実施

## 4. 完了条件

1. systems.json が49自治体分ある（auto/manualの内訳を報告）
2. `node scripts/pipeline/probe.mjs` の実runが完走し、probe-2026-07.json が生成される（初回=ベースライン）
3. autoで実際にヒット数が取れた自治体数を報告（半数以上が目標。届かなくても正直に報告）
4. RUNBOOK-MONTHLY.md 完成
