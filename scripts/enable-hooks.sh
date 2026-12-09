#!/usr/bin/env bash
# enable-hooks.sh — このリポジトリの Git hooks を .githooks/ に向ける。
# 各 clone / worktree で1回実行する（hooksPath はリポジトリローカル設定のため）。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
git config core.hooksPath .githooks
chmod +x .githooks/* 2>/dev/null || true
echo "OK: core.hooksPath=.githooks を設定しました（pre-push で main 直接 push を拒否）。"
