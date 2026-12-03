#!/bin/sh
# macOS 평소 Chrome용 설치: 터미널에서 sh install.command (또는 Finder에서 오른쪽 클릭 → 열기)
# Node.js가 없으면 물어본 뒤 scripts/get-node.sh가 klasnote 전용 Node.js를 ~/Library/Application Support/klasnote-node 에 받는다.
cd "$(dirname "$0")" || exit 1
KN="$HOME/Library/Application Support/klasnote-node"
if ! command -v node >/dev/null 2>&1; then
  for d in "$KN" /opt/homebrew/bin /usr/local/bin "$HOME/.local/bin"; do [ -x "$d/node" ] && PATH="$d:$PATH"; done
fi
if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "Node.js가 이 Mac에 없어요. klasnote 연결 프로그램을 돌리는 데 필요해요."
  echo "공식 사이트 nodejs.org에서 받아 klasnote 전용으로 설치할 수 있어요."
  echo "  - 약 60MB, 관리자 암호 필요 없음, 다른 프로그램과 설정은 바꾸지 않아요."
  printf "지금 자동으로 설치할까요? [Y/n] "
  read -r answer
  case "$answer" in
    [Nn]*) echo "https://nodejs.org/ 에서 LTS를 설치한 뒤 install을 다시 실행하세요."; read -r _; exit 1 ;;
  esac
  sh scripts/get-node.sh || { echo "https://nodejs.org/ 에서 LTS를 직접 설치한 뒤 install을 다시 실행하세요."; read -r _; exit 1; }
  PATH="$KN:$PATH"
fi
node scripts/setup.mjs --install-only || { echo "설치하지 못했습니다. 위 오류를 확인하세요."; read -r _; exit 1; }
EXT="$HOME/Library/Application Support/KlasSummarizer/extension"
printf '%s' "$EXT" | pbcopy 2>/dev/null
echo ""
echo "설치 완료. 확장 폴더 경로를 클립보드에 복사했습니다:"
echo "  $EXT"
echo "평소 Chrome에서 한 번만: chrome://extensions → 개발자 모드 켜기 → [압축해제된 확장 프로그램을 로드합니다]"
echo "→ 폴더 선택 창에서 Cmd+Shift+G 를 누르고 붙여넣기(Cmd+V) → 이동 → 선택"
open "$EXT" 2>/dev/null
