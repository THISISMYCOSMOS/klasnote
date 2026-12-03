// 학생 배포용 ZIP(Windows·macOS 공용)을 만든다: downloads/klasnote-<버전>.zip
// 사용: node scripts/vendor.mjs (최초 1회, node_modules 필요) → node scripts/build-package.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkSource, toCrlf } from './setup.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = checkSource(root); // 필수 파일(vendor 포함)이 없으면 여기서 멈춘다
const stage = path.join(root, 'dist', 'klasnote');
const out = path.join(root, 'downloads', `klasnote-${version}.zip`);
const include = ['extension', 'native-host/host.mjs', 'native-host/groq.mjs', 'native-host/savedir.mjs', 'scripts/platform.mjs', 'scripts/setup.mjs', 'scripts/get-node.ps1', 'scripts/get-node.sh', 'scripts/node-dist.txt', 'scripts/start.mjs', 'scripts/chrome-launch.mjs',
  'start.cmd', 'install.cmd', 'uninstall.ps1', 'start.command', 'install.command', 'uninstall.command', 'README.md', 'TROUBLESHOOTING.md', 'docs/licenses', 'docs/images', 'package.json'];

fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
for (const item of include) {
  const from = path.join(root, item);
  if (!fs.existsSync(from)) throw Error(`누락: ${item}`);
  fs.cpSync(from, path.join(stage, item), { recursive: true });
}
// cmd.exe는 LF만 있는 배치 파일의 한글 줄을 잘못 끊어 읽어 설치 단계를 건너뛴다. 어느 OS에서 빌드해도 CRLF로 넣는다.
for (const name of fs.readdirSync(stage, { recursive: true })) {
  if (!/\.(cmd|bat)$/i.test(name)) continue;
  const file = path.join(stage, name);
  fs.writeFileSync(file, toCrlf(fs.readFileSync(file, 'utf8')));
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true });
// Windows PowerShell 5.1의 Compress-Archive는 경로를 역슬래시로 저장해 macOS에서 폴더 구조가 깨진다.
// Windows 10 이상 내장 tar(bsdtar)로 표준 zip(슬래시 경로)을 만든다.
const r = process.platform === 'win32'
  // PATH의 다른 tar(Git의 GNU tar)는 'C:'를 원격 호스트로 해석하므로 System32의 bsdtar를 직접 지정한다.
  ? spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-cf', out, 'klasnote'], { cwd: path.dirname(stage), stdio: 'inherit' })
  : spawnSync('zip', ['-qr', out, 'klasnote'], { cwd: path.dirname(stage), stdio: 'inherit' });
if (r.status !== 0) throw Error('ZIP 생성 실패');
const size = `${(fs.statSync(out).size / 1e6).toFixed(1)} MB`;
// 다운로드 안내 페이지(GitHub Pages: docs/index.html)의 받기 링크·버전·크기를 새 ZIP에 맞춘다. 커밋해야 페이지에 반영된다.
const page = path.join(root, 'docs', 'index.html');
if (fs.existsSync(page)) {
  fs.writeFileSync(page, fs.readFileSync(page, 'utf8')
    .replace(/klasnote-\d+\.\d+\.\d+\.zip/g, `klasnote-${version}.zip`)
    .replace(/(<span data-zip-version>)[^<]*/g, `$1${version}`)
    .replace(/(<span data-zip-size>)[^<]*/g, `$1${size}`)
    .replace(/("softwareVersion": ")[^"]*/, `$1${version}`));
}
console.log(`만들었습니다: ${path.relative(root, out)} (${size})`);
