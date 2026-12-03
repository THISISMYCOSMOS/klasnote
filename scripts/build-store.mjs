// Chrome 웹스토어에 올릴 확장 ZIP을 만든다: store/out/klasnote-<버전>-webstore.zip
// 사용: node scripts/vendor.mjs (최초 1회) → node scripts/build-store.mjs
// 학생용 설치 ZIP(build-package.mjs)과 다른 점:
// - manifest의 key를 뺀다. 웹스토어는 key가 든 새 항목을 받지 않고, 처음 올릴 때 새 확장 ID를 정해 준다.
//   그 ID는 scripts/platform.mjs의 STORE_EXTENSION_ID에 넣어야 연결 프로그램이 스토어판을 받아 준다.
// - ZIP 맨 위에 manifest.json이 오도록 extension 폴더 안의 내용만 담는다.
// - 함께 넣은 외부 코드(mp4box)의 라이선스 고지를 licenses/에 담는다.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkSource } from './setup.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 웹스토어용 manifest: key만 빼고 나머지는 학생용과 같게 둔다.
export function storeManifest(manifest) {
  const { key, ...rest } = manifest;
  return rest;
}

function build() {
  const { version } = checkSource(root); // 필수 파일(vendor 포함)이 없으면 여기서 멈춘다
  const outDir = path.join(root, 'store', 'out');
  const stage = path.join(outDir, 'stage');
  const out = path.join(outDir, `klasnote-${version}-webstore.zip`);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'extension'), stage, { recursive: true });
  const manifestFile = path.join(stage, 'manifest.json');
  fs.writeFileSync(manifestFile, JSON.stringify(storeManifest(JSON.parse(fs.readFileSync(manifestFile, 'utf8'))), null, 2) + '\n');
  fs.cpSync(path.join(root, 'docs', 'licenses'), path.join(stage, 'licenses'), { recursive: true });
  fs.rmSync(out, { force: true });
  const names = fs.readdirSync(stage).sort();
  const r = process.platform === 'win32'
    // build-package.mjs와 같은 이유로 System32의 bsdtar를 직접 쓴다(슬래시 경로의 표준 zip).
    ? spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-cf', out, ...names], { cwd: stage, stdio: 'inherit' })
    : spawnSync('zip', ['-qrX', out, ...names], { cwd: stage, stdio: 'inherit' });
  if (r.status !== 0) throw Error('ZIP 생성 실패');
  fs.rmSync(stage, { recursive: true, force: true });
  console.log(`만들었습니다: ${path.relative(root, out)} (${(fs.statSync(out).size / 1e6).toFixed(2)} MB)`);
  console.log('개발자 대시보드에 처음 올린 뒤 받은 확장 ID를 scripts/platform.mjs의 STORE_EXTENSION_ID에 넣으세요.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build();
