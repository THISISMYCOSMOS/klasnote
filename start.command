#!/bin/sh
# macOS: Finder에서 더블클릭하거나, 터미널에서 sh start.command 로 실행합니다.
cd "$(dirname "$0")" || exit 1
KN="$HOME/Library/Application Support/klasnote-node"
if ! command -v node >/dev/null 2>&1; then
  for d in "$KN" /opt/homebrew/bin /usr/local/bin "$HOME/.local/bin"; do [ -x "$d/node" ] && PATH="$d:$PATH"; done
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js가 없어요. 먼저 install을 실행하면 자동으로 설치할 수 있어요. 또는 https://nodejs.org/"
  read -r _
  exit 1
fi
node scripts/start.mjs || { echo "실행하지 못했습니다. 위 오류를 확인하세요."; read -r _; exit 1; }
