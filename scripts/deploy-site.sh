#!/usr/bin/env bash
# deploy-site.sh — 公開サイト（GitHub Pages 用 public repo）への追跡可能なデプロイ。
# AI開発標準（B方式）§10.2 準拠: 統合済みの特定コミット（origin/main 上の SHA）からのみデプロイし、
# CI未成功 / SHA未統合 を機械的に拒否し、公開ツリーを正本SHAの app/ と厳密に一致させ、デプロイ元SHAを記録する。
#
# 正規デプロイ経路: このリポジトリは無料privateプランで private repo の GitHub Pages が使えない（API 422実測）。
# よって公開は「別 public repo（machikarute-site）へ app/ を同期して Pages で配信」を正規経路とする（docs/DEPLOY.md）。
# 公開範囲の変更＝高リスク（標準§3）。本スクリプトは公開が既に人間承認で有効化されている前提の運用ツール。
#
# 前提: 正本リポジトリ（machikarute, private）の clone/worktree 内で実行する（committed SHA から取り出すため作業ツリーの汚れは出力に影響しない）。
# 使い方: scripts/deploy-site.sh [<source-sha>]   # 省略時は origin/main の先端
set -euo pipefail

PRIVATE_SLUG="masamasaking/machikarute"
PUBLIC_SLUG="masamasaking/machikarute-site"
SITE_SRC_DIR="app"          # 公開する静的サイト本体（正本repo内）
CI_WORKFLOW_FILE="ci.yml"   # 成功を要求するCIワークフロー（.github/workflows/ci.yml）

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

echo "▶ origin を取得..."
git fetch -q origin

# 対象SHAを解決（origin/main 上に統合済みであることを必須にする）
SRC_SHA="$(git rev-parse "${1:-origin/main}")"
if ! git merge-base --is-ancestor "$SRC_SHA" origin/main; then
  echo "✋ 対象SHA $SRC_SHA は origin/main に統合されていません（§10.2）。PR統合後にデプロイしてください。" >&2
  exit 1
fi

# CI: 対象SHAで workflow「CI」(ci.yml) が completed かつ success であることを一意に確認
echo "▶ CI(ci.yml) の成功を確認 ($SRC_SHA)..."
read -r RUN_STATUS RUN_CONCL < <(gh api \
  "repos/$PRIVATE_SLUG/actions/workflows/$CI_WORKFLOW_FILE/runs?head_sha=$SRC_SHA&per_page=1" \
  --jq '.workflow_runs[0] | "\(.status // "none") \(.conclusion // "none")"' 2>/dev/null || echo "none none")
if [[ "$RUN_STATUS" != "completed" || "$RUN_CONCL" != "success" ]]; then
  echo "✋ 対象SHAで CI(ci.yml) が成功していません（status=$RUN_STATUS conclusion=$RUN_CONCL）。" >&2
  echo "   CI緑のコミットのみデプロイします（§10.2d）。CI未実行/未整備なら先にCIを通してください。" >&2
  exit 1
fi

echo "▶ 公開リポジトリを取得..."
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git clone -q "https://github.com/$PUBLIC_SLUG.git" "$TMP/pub"

# 既に同一SHAが公開済みなら何もしない（冪等・不要コミットを作らない）
if [[ -f "$TMP/pub/DEPLOYED_FROM" ]] && grep -q "^source_sha: $SRC_SHA$" "$TMP/pub/DEPLOYED_FROM"; then
  echo "✔ 既に $SRC_SHA が公開済みです。デプロイ不要。"
  exit 0
fi

echo "▶ 正本 $SRC_SHA の $SITE_SRC_DIR/ を公開ツリーへ厳密同期（削除も反映）..."
git archive "$SRC_SHA" "$SITE_SRC_DIR" | tar -x -C "$TMP"
# rsync --delete で公開側サイト内容を app/ と完全一致させる（.git と公開repo固有メタは保持）
rsync -a --delete \
  --exclude='.git/' --exclude='README.md' --exclude='DEPLOYED_FROM' \
  "$TMP/$SITE_SRC_DIR/" "$TMP/pub/"
touch "$TMP/pub/.nojekyll"
cat > "$TMP/pub/DEPLOYED_FROM" <<EOF
source_repo: $PRIVATE_SLUG
source_sha: $SRC_SHA
site_src: $SITE_SRC_DIR/
note: このサイトは正本repoの上記SHAの $SITE_SRC_DIR/ から生成（scripts/deploy-site.sh）
EOF

cd "$TMP/pub"
git add -A
if git diff --cached --quiet; then
  echo "✔ 公開ツリーに差分なし（内容は既に一致）。"
  exit 0
fi
git -c user.name="Masamasaking" -c user.email="161290484+masamasaking@users.noreply.github.com" \
  commit -q -m "deploy: 正本 $PRIVATE_SLUG@${SRC_SHA:0:7} を公開反映"
git push -q origin HEAD
echo "✔ デプロイ完了: $PUBLIC_SLUG ← $PRIVATE_SLUG@${SRC_SHA:0:7}"
echo "  本番URLでスモークテストを実施してください（AGENTS.md）。"
