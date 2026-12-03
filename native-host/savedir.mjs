// savedir.mjs — 설정에서 고른 폴더에 결과 HTML을 쓴다.
// Chrome 확장은 다운로드 폴더 밖에 파일을 만들 수 없어서, 학생이 다른 폴더를 고르면 이 연결 프로그램이 대신 쓴다.
// 보안
// - 저장 폴더는 이 PC의 폴더 선택 창으로만 정한다. 확장은 경로를 보낼 수 없고, 고른 경로는 이 폴더의 save-config.json에만 둔다.
// - 확장은 과목 폴더 이름과 파일 이름만 보낸다. 둘 다 한 단계 이름인지 검사하고, 최종 경로가 고른 폴더 안인지 다시 확인한다.
// - .html만 쓰고, 같은 이름이 있으면 덮어쓰지 않고 '이름 (1).html'처럼 새 이름으로 쓴다.
// - '폴더 열기'는 이미 있는 .html 파일을 탐색기(Finder)에서 보여 주기만 한다(실행하지 않는다).
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { dirname, join, resolve, relative, isAbsolute, extname } from 'node:path';
import { randomUUID } from 'node:crypto';

// Chrome → 연결 프로그램 메시지는 64 MiB까지다. JSON 여유를 두고 HTML은 60 MiB(문자)까지만 받는다.
export const MAX_HTML_CHARS = 60 * 1024 * 1024;
const PROMPT = 'klasnote: HTML을 저장할 폴더를 고르세요';

function failure(code, message) { throw Object.assign(new Error(message), { code }); }

// 한 단계 이름(과목 폴더·파일 이름)만 받는다. 확장의 safeName과 같은 규칙을 다시 검사한다.
export function cleanSegment(value, what) {
  const bad = () => failure('SAVE_NAME', `${what} 이름이 올바르지 않습니다.`);
  if (typeof value !== 'string') bad();
  const s = value.normalize('NFC').trim();
  if (!s || s.length > 120 || /^\.+$/.test(s) || /[\\/:*?"<>|\u0000-\u001f\u007f]/.test(s) || /[. ]$/.test(s)
    || /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(\.|$)/i.test(s)) bad();
  return s;
}

function runCapture(cmd, args, { env } = {}) {
  return new Promise((resolvePromise, reject) => {
    const p = spawn(cmd, args, { shell: false, windowsHide: true, env: env ?? process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => { out += d; if (out.length > 64 * 1024) out = out.slice(0, 64 * 1024); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 8 * 1024) err = err.slice(-8 * 1024); });
    p.on('error', reject);
    p.on('close', (code) => resolvePromise({ code, out, err }));
  });
}

// 이 PC의 폴더 선택 창. 취소하면 null.
export async function defaultPicker({ platform, initial }) {
  if (platform === 'win32') {
    // 인자에 큰따옴표를 쓰지 않아야 Node가 감싼 따옴표와 섞이지 않는다. 처음 위치는 환경 변수로 넘긴다(명령에 끼워 넣지 않음).
    const script = [
      "$ErrorActionPreference='Stop'",
      '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$owner=New-Object System.Windows.Forms.Form',
      '$owner.TopMost=$true',
      '$owner.ShowInTaskbar=$false',
      '$d=New-Object System.Windows.Forms.FolderBrowserDialog',
      `$d.Description='${PROMPT}'`,
      '$d.ShowNewFolderButton=$true',
      '$init=$env:KLASNOTE_INITIAL_DIR',
      'if($init -and (Test-Path -LiteralPath $init -PathType Container)){$d.SelectedPath=$init}',
      '$r=$d.ShowDialog($owner)',
      '$owner.Dispose()',
      'if($r -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Out.Write($d.SelectedPath)}',
    ].join(';');
    const r = await runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { env: { ...process.env, KLASNOTE_INITIAL_DIR: initial || '' } });
    if (r.code !== 0) failure('SAVE_PICKER', `폴더 선택 창을 열지 못했어요. ${r.err.trim().slice(-200)}`.trim());
    return r.out.trim() || null;
  }
  if (platform === 'darwin') {
    const lines = ['on run argv', 'try', 'activate', 'end try', `set p to "${PROMPT}"`,
      'if (count of argv) > 0 then', 'return POSIX path of (choose folder with prompt p default location (POSIX file (item 1 of argv)))', 'end if',
      'return POSIX path of (choose folder with prompt p)', 'end run'];
    const r = await runCapture('osascript', [...lines.flatMap((l) => ['-e', l]), ...(initial ? [initial] : [])]);
    if (r.code !== 0) { if (/-128/.test(r.err)) return null; failure('SAVE_PICKER', `폴더 선택 창을 열지 못했어요. ${r.err.trim().slice(-200)}`.trim()); }
    return r.out.trim() || null;
  }
  for (const [cmd, args] of [
    ['zenity', ['--file-selection', '--directory', `--title=${PROMPT}`, ...(initial ? [`--filename=${initial}/`] : [])]],
    ['kdialog', ['--getexistingdirectory', initial || process.env.HOME || '/', '--title', PROMPT]],
  ]) {
    let r;
    try { r = await runCapture(cmd, args); } catch (e) { if (e?.code === 'ENOENT') continue; throw e; }
    if (r.code === 1) return null;
    if (r.code !== 0) failure('SAVE_PICKER', `폴더 선택 창을 열지 못했어요. ${r.err.trim().slice(-200)}`.trim());
    return r.out.trim() || null;
  }
  failure('SAVE_PICKER', '이 PC에서는 폴더 선택 창을 열 수 없어요.');
}

// 받은 파일을 탐색기(Finder)에서 보여 준다. 띄우기만 하고 기다리지 않는다.
export function defaultReveal({ platform, path }) {
  const [cmd, args, extra] = platform === 'win32' ? ['explorer.exe', [`/select,"${path}"`], { windowsVerbatimArguments: true }]
    : platform === 'darwin' ? ['open', ['-R', path], {}]
      : ['xdg-open', [dirname(path)], {}];
  return new Promise((resolvePromise, reject) => {
    const p = spawn(cmd, args, { shell: false, detached: true, stdio: 'ignore', ...extra });
    p.once('error', () => reject(Object.assign(new Error('폴더를 열지 못했어요.'), { code: 'SAVE_REVEAL' })));
    p.once('spawn', () => { p.unref(); resolvePromise(); });
  });
}

export function createSaveDirStore({ file, platform = process.platform, pickFolder = defaultPicker, reveal = defaultReveal } = {}) {
  if (typeof file !== 'string' || !file) failure('SAVE_CONFIG', '저장 위치 설정 파일 경로가 필요합니다.');
  async function readDir() {
    try {
      const st = await fs.stat(file);
      if (!st.isFile() || st.size > 8192) return null;
      const dir = JSON.parse(await fs.readFile(file, 'utf8'))?.dir;
      return typeof dir === 'string' && isAbsolute(dir) ? dir : null;
    } catch { return null; }
  }
  async function usable(dir) {
    try { if (!(await fs.stat(dir)).isDirectory()) return false; await fs.access(dir, fsConstants.W_OK); return true; } catch { return false; }
  }
  async function writeDir(dir) {
    const temporary = join(dirname(file), `.save-${randomUUID()}.tmp`);
    await fs.mkdir(dirname(file), { recursive: true });
    await fs.writeFile(temporary, JSON.stringify({ dir }) + '\n', { flag: 'wx' });
    await fs.rename(temporary, file);
  }
  return {
    async status() { const dir = await readDir(); return { dir, exists: dir ? await usable(dir) : false }; },
    async pick() {
      const current = await readDir();
      const chosen = await pickFolder({ platform, initial: current && await usable(current) ? current : null });
      if (!chosen) return { dir: current, exists: current ? await usable(current) : false, cancelled: true };
      const dir = resolve(chosen);
      if (!await usable(dir)) failure('SAVE_DIR_UNWRITABLE', '고른 폴더에 파일을 쓸 수 없어요. 다른 폴더를 골라 주세요.');
      await writeDir(dir);
      return { dir, exists: true, cancelled: false };
    },
    async clear() { await fs.rm(file, { force: true }); return { dir: null, exists: false }; },
    async save({ folder, name, html }) {
      const dir = await readDir();
      if (!dir) failure('SAVE_DIR_MISSING', '저장 폴더가 정해져 있지 않아요.');
      if (!await usable(dir)) failure('SAVE_DIR_GONE', `설정한 저장 폴더를 찾지 못했어요 (${dir}). 폴더를 옮기거나 지웠다면 설정 › 저장 위치에서 다시 고르거나 기본 위치로 바꿔 주세요.`);
      if (typeof html !== 'string' || !html || html.length > MAX_HTML_CHARS) failure('SAVE_NAME', 'HTML 내용이 올바르지 않습니다.');
      const sub = join(dir, cleanSegment(folder, '과목 폴더')), base = cleanSegment(name, '파일');
      const rel = relative(dir, sub);
      if (!rel || rel.startsWith('..') || isAbsolute(rel)) failure('SAVE_NAME', '과목 폴더 이름이 올바르지 않습니다.');
      const writeFailed = (e) => failure('SAVE_WRITE', `설정한 저장 폴더에 쓰지 못했어요 (${e?.code || e?.message || e}). 폴더 권한과 남은 저장 공간을 확인하거나 설정 › 저장 위치에서 다른 폴더를 골라 주세요.`);
      try { await fs.mkdir(sub, { recursive: true }); } catch (e) { writeFailed(e); }
      for (let i = 0; i < 1000; i++) {
        const target = join(sub, i ? `${base} (${i}).html` : `${base}.html`);
        try { await fs.writeFile(target, html, { flag: 'wx' }); return { path: target }; }
        catch (e) { if (e?.code !== 'EEXIST') writeFailed(e); }
      }
      failure('SAVE_WRITE', '같은 이름의 파일이 너무 많아요. 폴더를 정리한 뒤 다시 받아 주세요.');
    },
    async reveal(path) {
      const missing = () => failure('SAVE_NOT_FOUND', '파일을 찾지 못했어요. 옮기거나 지웠다면 HTML을 다시 받으세요.');
      if (typeof path !== 'string' || !isAbsolute(path) || extname(path).toLowerCase() !== '.html') missing();
      try { if (!(await fs.stat(path)).isFile()) missing(); } catch (e) { if (e?.code === 'SAVE_NOT_FOUND') throw e; missing(); }
      await reveal({ platform, path });
      return {};
    },
  };
}
