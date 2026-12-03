#!/bin/sh
# klasnote(macOS): Node.js가 없을 때 nodejs.org의 공식 Node.js를 klasnote 전용 폴더에 받는다. install.command가 묻고 부른다.
# - 받은 파일은 scripts/node-dist.txt에 고정한 SHA-256과 같을 때만 쓴다.
# - node 실행 파일 하나만 ~/Library/Application Support/klasnote-node 에 둔다. 관리자 권한·PATH 설정 변경 없음.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
case "$(uname -m)" in
  arm64) suffix=darwin-arm64.tar.gz ;;
  x86_64) suffix=darwin-x64.tar.gz ;;
  *) echo "이 Mac($(uname -m))용 Node.js는 자동으로 받을 수 없어요."; exit 1 ;;
esac
line=$(grep -E "^[0-9a-f]{64}  node-v[0-9.]+-$suffix\$" "$here/node-dist.txt" | head -n 1 || true)
[ -n "$line" ] || { echo "Node.js 파일 목록(node-dist.txt)을 읽지 못했어요."; exit 1; }
sha=${line%% *}
file=${line##* }
name=${file%.tar.gz}
version=$(printf '%s' "$file" | cut -d- -f2)
dest="$HOME/Library/Application Support/klasnote-node"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "Node.js $version 받는 중... (nodejs.org, 약 60MB)"
curl -fL --progress-bar --proto '=https' --tlsv1.2 --retry 2 -o "$tmp/$file" "https://nodejs.org/dist/$version/$file" || { echo "Node.js를 받지 못했어요. 인터넷 연결을 확인하세요."; exit 1; }
got=$(shasum -a 256 "$tmp/$file" | cut -d' ' -f1)
[ "$got" = "$sha" ] || { echo "받은 파일이 공식 파일과 달라서 설치하지 않았어요."; exit 1; }
tar -xzf "$tmp/$file" -C "$tmp" "$name/bin/node"
mkdir -p "$dest"
cp "$tmp/$name/bin/node" "$dest/node.new"
chmod 755 "$dest/node.new"
mv -f "$dest/node.new" "$dest/node"
printf '%s\n' "$version" > "$dest/.klasnote-node"
"$dest/node" --version >/dev/null || { echo "받은 Node.js가 실행되지 않아요."; exit 1; }
echo "Node.js $version 설치 완료 (klasnote 전용): $dest/node"
