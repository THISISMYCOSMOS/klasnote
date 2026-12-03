import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { storeManifest } from '../scripts/build-store.mjs';

const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
const pngSize = (file) => {
  const b = fs.readFileSync(file);
  assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test('the Web Store package drops only the fixed-ID key', () => {
  // 웹스토어는 key가 든 새 항목을 받지 않는다. 나머지(권한·버전·스크립트)는 학생용 ZIP과 같아야 한다.
  const store = storeManifest(manifest);
  assert.ok(manifest.key, 'the ZIP build keeps its fixed ID');
  assert.equal('key' in store, false);
  const { key, ...rest } = manifest;
  assert.deepEqual(store, rest);
});

test('every icon the manifest names exists at its declared size', () => {
  const icons = { ...manifest.icons, ...Object.fromEntries(Object.entries(manifest.action.default_icon).map(([s, f]) => [`action-${s}`, f])) };
  assert.ok(manifest.icons['128'], 'the store needs a 128px icon');
  for (const [size, file] of Object.entries(icons)) {
    const n = Number(String(size).replace('action-', ''));
    assert.deepEqual(pngSize(path.join(root, 'extension', file)), [n, n], file);
  }
});

test('store images have the sizes the Web Store accepts', () => {
  const dir = path.join(root, 'store', 'images');
  for (const f of fs.readdirSync(dir).filter((x) => x.startsWith('screenshot-'))) assert.deepEqual(pngSize(path.join(dir, f)), [1280, 800], f);
  assert.deepEqual(pngSize(path.join(dir, 'promo-small-440x280.png')), [440, 280]);
  // 스토어 요약은 manifest의 description(132자 이하)을 쓴다.
  assert.ok(manifest.description.length <= 132, manifest.description);
});
