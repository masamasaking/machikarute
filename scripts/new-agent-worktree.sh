#!/usr/bin/env bash
# new-agent-worktree.sh — タスク単位の専用 git worktree を作る／削除する。
# AI開発標準（B方式）§10.1: 複数エージェントが共有チェックアウトで Git 変更操作をしないための既定手段。
#
# 使い方:
#   scripts/new-agent-worktree.sh <task-id> [<base>]   # 作成（既定 base=origin/main）
#   scripts/new-agent-worktree.sh --remove <task-id>   # 後片付け
#   例: scripts/new-agent-worktree.sh poc-toyonaka
# 生成物: ../machikarute.worktrees/<task-id>/（branch task/<task-id>、baseから分岐、.WORKTREE_META記録）
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
WT_BASEDIR="$(cd "$ROOT/.." && pwd)/machikarute.worktrees"

# task-id を安全な文字に制限（パストラバーサル・想定外branch名を防ぐ）
valid_id() { [[ "$1" =~ ^[a-z0-9][a-z0-9._-]{0,63}$ ]]; }

if [[ "${1:-}" == "--remove" ]]; then
  tid="${2:?task-id を指定してください}"
  valid_id "$tid" || { echo "✋ 不正な task-id: $tid" >&2; exit 2; }
  git worktree remove --force "$WT_BASEDIR/$tid" && echo "removed worktree: $tid"
  # このスクリプトが作る branch 名（task/<id>）のみを、チェックアウト中でなければ削除
  br="task/$tid"
  if git show-ref --verify --quiet "refs/heads/$br"; then
    if [[ "$(git rev-parse --abbrev-ref HEAD)" == "$br" ]]; then
      echo "… $br は現在チェックアウト中のため削除しません。" >&2
    else
      git branch -D "$br" && echo "removed branch: $br"
    fi
  fi
  exit 0
fi

TASK_ID="${1:?task-id を指定してください（例: poc-toyonaka）}"
valid_id "$TASK_ID" || { echo "✋ 不正な task-id（英小文字/数字/._- のみ、64字以内）: $TASK_ID" >&2; exit 2; }
BASE="${2:-origin/main}"
git fetch -q origin
BASE_SHA="$(git rev-parse "$BASE")"
DEST="$WT_BASEDIR/$TASK_ID"
mkdir -p "$WT_BASEDIR"

git worktree add -q -b "task/$TASK_ID" "$DEST" "$BASE_SHA"
# META は worktree の外（basedir直下）に置き、worktree remove を妨げない
cat > "$WT_BASEDIR/$TASK_ID.meta" <<EOF
task_id: $TASK_ID
branch: task/$TASK_ID
base: $BASE
base_sha: $BASE_SHA
worktree: $DEST
EOF
# hooks を有効化（main直接push拒否）
( cd "$DEST" && git config core.hooksPath .githooks 2>/dev/null || true )
echo "OK: worktree=$DEST branch=task/$TASK_ID base=$BASE ($BASE_SHA)"
echo "  meta: $WT_BASEDIR/$TASK_ID.meta"
echo "  この専用ディレクトリで作業してください（共有チェックアウトで別タスクのGit操作をしない）。"
