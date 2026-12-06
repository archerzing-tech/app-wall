#!/bin/sh
# 一条命令跑完后端全部质量门禁。CI 与本地用同一套命令，避免「本地绿、CI 红」。
set -euo pipefail

cd "$(dirname "$0")/.."

echo "== cargo check =="
(cd src-tauri && cargo check --locked)

echo "== cargo clippy =="
(cd src-tauri && cargo clippy --all-targets --locked -- -D warnings)

echo "== cargo test =="
(cd src-tauri && cargo test --locked)

echo "== cargo build =="
(cd src-tauri && cargo build --locked)

echo "== 前端语法 =="
node --check web/app.js
node --check web/bridge.js

echo "全部通过"
