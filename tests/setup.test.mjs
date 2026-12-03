import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {validateTarget,checkSource,toCrlf,hostManifest} from '../scripts/setup.mjs';
import {EXTENSION_ID,STORE_EXTENSION_ID,EXTENSION_IDS} from '../scripts/platform.mjs';
const root=path.resolve(import.meta.dirname,'../../installer-fixtures');
fs.mkdirSync(root,{recursive:true});
test('installer rejects missing bundled dependencies before installation writes',()=>{
  assert.throws(()=>checkSource(root),/설치 파일 누락/);
});
test('installer preserves an existing unowned folder',()=>{
  const folder=path.join(root,'unowned');fs.mkdirSync(folder,{recursive:true});
  assert.throws(()=>validateTarget(folder,null),/기존 파일을 보존/);
});
test('installer accepts owned update but preserves a conflicting host registration',()=>{
  const folder=path.join(root,'owned');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'.klas-summarizer-host'),'com.klas_summarizer.host');
  assert.equal(validateTarget(folder,null),path.join(folder,'com.klas_summarizer.host.json'));
  assert.throws(()=>validateTarget(folder,path.join(root,'another-host.json')),/기존 등록을 보존/);
});
test('Windows batch files ship with CRLF so cmd.exe reaches the install step',()=>{
  // LF-only install.cmd made cmd.exe run fragments of Korean lines and skip setup.mjs (host not found).
  for(const file of ['install.cmd','start.cmd','native-host/host.bat']){
    const text=fs.readFileSync(path.resolve(import.meta.dirname,'..',file),'utf8');
    assert.ok(text.includes('\r\n'),file);assert.doesNotMatch(text,/(^|[^\r])\n/,file);
  }
  assert.equal(toCrlf('a\nb\r\nc\n'),'a\r\nb\r\nc\r\n');
});
test('install fetches only pinned official Node.js builds, and only after asking',()=>{
  const read=f=>fs.readFileSync(path.resolve(import.meta.dirname,'..',f),'utf8');
  const lines=read('scripts/node-dist.txt').split('\n').filter(l=>l&&!l.startsWith('#'));
  const files=lines.map(l=>{const m=l.match(/^([0-9a-f]{64}) {2}(node-(v\d+\.\d+\.\d+)-(win-x64\.zip|win-arm64\.zip|darwin-arm64\.tar\.gz|darwin-x64\.tar\.gz))$/);assert.ok(m,l);return m;});
  assert.deepEqual(files.map(m=>m[4]).sort(),['darwin-arm64.tar.gz','darwin-x64.tar.gz','win-arm64.zip','win-x64.zip']);
  assert.equal(new Set(files.map(m=>m[3])).size,1,'one Node.js version for every platform');
  assert.equal(new Set(files.map(m=>m[1])).size,4);
  // Windows PowerShell 5.1은 BOM 없는 UTF-8 스크립트의 한글을 깨뜨린다.
  const ps=fs.readFileSync(path.resolve(import.meta.dirname,'..','scripts/get-node.ps1'));
  assert.deepEqual([...ps.subarray(0,3)],[0xef,0xbb,0xbf]);
  for(const f of ['scripts/get-node.ps1','scripts/get-node.sh']){
    const t=read(f);assert.match(t,/node-dist\.txt/,f);assert.match(t,/https:\/\/nodejs\.org\/dist\//,f);assert.match(t,/공식 파일과 달라서 설치하지 않았어요/,f);
  }
  // 묻기 전에는 받지 않는다.
  const cmd=read('install.cmd'),mac=read('install.command');
  assert.ok(cmd.indexOf('choice /c YN')>0&&cmd.indexOf('choice /c YN')<cmd.indexOf('get-node.ps1"'));
  assert.ok(mac.indexOf('read -r answer')>0&&mac.indexOf('read -r answer')<mac.indexOf('sh scripts/get-node.sh'));
  for(const f of ['scripts/get-node.ps1','scripts/get-node.sh','scripts/node-dist.txt'])assert.match(read('scripts/build-package.mjs'),new RegExp(`'${f.replace('.','\\.')}'`),f);
});
test('the connection program lets both the ZIP extension and the Web Store extension in',()=>{
  // 웹스토어는 key를 뺀 패키지에 새 ID를 준다. 그 ID가 빠지면 스토어판은 "forbidden"으로 연결되지 않는다.
  assert.equal(EXTENSION_IDS[0],EXTENSION_ID);
  assert.ok(STORE_EXTENSION_ID===''||(/^[a-p]{32}$/.test(STORE_EXTENSION_ID)&&STORE_EXTENSION_ID!==EXTENSION_ID),STORE_EXTENSION_ID);
  const m=JSON.parse(hostManifest('C:\\x\\host.bat'));
  assert.deepEqual(m.allowed_origins,EXTENSION_IDS.map(id=>`chrome-extension://${id}/`));
  for(const o of m.allowed_origins)assert.match(o,/^chrome-extension:\/\/[a-p]{32}\/$/);
  assert.equal(m.name,'com.klas_summarizer.host');assert.equal(m.type,'stdio');
});
