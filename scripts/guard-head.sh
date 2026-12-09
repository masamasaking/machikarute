#!/usr/bin/env bash
# guard-head.sh — 共有チェックアウトの取り合いを検知する運用補助（AI開発標準 §10.1）。
# タスク開始時に期待ブランチ・期待HEADを記録し、Git変更操作の直前に一致を検査する。
# 不一致（他プロセスがHEAD/branchを動かした）なら非0で止める → エージェントはGit操作を停止し人間へ報告する。
#
# 使い方:
#   scripts/guard-head.sh record            # 現在の branch と HEAD を .git/agent-head-guard に記録
#   scripts/guard-head.sh check             # 記録と現在が一致するか検査（不一致で exit 1）
#   scripts/guard-head.sh check <branch> <sha>   # 明示した期待値と照合
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
GUARD="$ROOT/.git/agent-head-guard"   # .git 配下＝コミット対象外
cmd="${1:-check}"

cur_branch() { git -C "$ROOT" rev-parse --abbrev-ref HEAD; }
cur_head()   { git -C "$ROOT" rev-parse HEAD; }

case "$cmd" in
  record)
    printf 'branch=%s\nhead=%s\n' "$(cur_branch)" "$(cur_head)" > "$GUARD"
    echo "recorded: branch=$(cur_branch) head=$(cur_head)"
    ;;
  check)
    if [[ -n "${2:-}" && -n "${3:-}" ]]; then
      exp_branch="$2"; exp_head="$3"
    elif [[ -f "$GUARD" ]]; then
      exp_branch="$(sed -n 's/^branch=//p' "$GUARD")"
      exp_head="$(sed -n 's/^head=//p' "$GUARD")"
    else
      echo "✋ 期待値が未記録です。先に 'guard-head.sh record' を実行してください。" >&2
      exit 2
    fi
    if [[ "$(cur_branch)" != "$exp_branch" || "$(cur_head)" != "$exp_head" ]]; then
      echo "✋ 共有worktreeが変化しています（他プロセスの可能性）。Git変更操作を停止し人間へ報告してください（§10.1）。" >&2
      echo "   期待: branch=$exp_branch head=$exp_head" >&2
      echo "   現在: branch=$(cur_branch) head=$(cur_head)" >&2
      exit 1
    fi
    echo "OK: worktree 不変（branch=$exp_branch head=${exp_head:0:7}）"
    ;;
  *)
    echo "usage: guard-head.sh [record|check [<branch> <sha>]]" >&2; exit 2 ;;
esac
