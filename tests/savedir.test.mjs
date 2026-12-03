import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSaveDirStore, cleanSegment, MAX_HTML_CHARS } from '../native-host/savedir.mjs';

function setup({ picked = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'klasnote-save-'));
  const hostDir = path.join(root, 'host'), target = path.join(root, '수업 노트');
  fs.mkdirSync(hostDir); fs.mkdirSync(target);
  const calls = { pick: [], reveal: [] };
  const store = createSaveDirStore({
    file: path.join(hostDir, 'save-config.json'), platform: 'linux',
    pickFolder: async (o) => { calls.pick.push(o); return typeof picked === 'function' ? picked(target) : picked; },
    reveal: async (o) => { calls.reveal.push(o); },
  });
  return { root, hostDir, target, store, calls, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('the save folder is set only through the picker and kept in the host config', async () => {
  const t = setup({ picked: (dir) => dir });
  try {
    assert.deepEqual(await t.store.status(), { dir: null, exists: false });
    const r = await t.store.pick();
    assert.deepEqual(r, { dir: t.target, exists: true, cancelled: false });
    assert.equal(JSON.parse(fs.readFileSync(path.join(t.hostDir, 'save-config.json'), 'utf8')).dir, t.target);
    // 다시 고를 때는 지금 폴더에서 시작한다.
    await t.store.pick(); assert.equal(t.calls.pick.at(-1).initial, t.target);
    assert.deepEqual(await t.store.clear(), { dir: null, exists: false });
    assert.equal(fs.existsSync(path.join(t.hostDir, 'save-config.json')), false);
  } finally { t.done(); }
});

test('cancelling the picker keeps the current folder', async () => {
  const t = setup({ picked: null });
  try {
    fs.writeFileSync(path.join(t.hostDir, 'save-config.json'), JSON.stringify({ dir: t.target }));
    assert.deepEqual(await t.store.pick(), { dir: t.target, exists: true, cancelled: true });
  } finally { t.done(); }
});

test('HTML is written under <folder>/<course>/<name>.html without overwriting', async () => {
  const t = setup({ picked: (dir) => dir });
  try {
    await assert.rejects(t.store.save({ folder: '운영체제', name: '3주차_스케줄링', html: '<p>1</p>' }), (e) => e.code === 'SAVE_DIR_MISSING');
    await t.store.pick();
    const a = await t.store.save({ folder: '운영체제', name: '3주차_스케줄링', html: '<p>1</p>' });
    assert.equal(a.path, path.join(t.target, '운영체제', '3주차_스케줄링.html'));
    const b = await t.store.save({ folder: '운영체제', name: '3주차_스케줄링', html: '<p>2</p>' });
    assert.equal(b.path, path.join(t.target, '운영체제', '3주차_스케줄링 (1).html'));
    assert.equal(fs.readFileSync(a.path, 'utf8'), '<p>1</p>');
    assert.equal(fs.readFileSync(b.path, 'utf8'), '<p>2</p>');
  } finally { t.done(); }
});

test('names that could leave the chosen folder or break on Windows are refused', async () => {
  const t = setup({ picked: (dir) => dir });
  try {
    await t.store.pick();
    for (const [folder, name] of [['..', 'x'], ['a/b', 'x'], ['a\\b', 'x'], ['과목', '../x'], ['과목', 'CON'], ['과목', 'x.'], ['', 'x'], ['과목', 'a'.repeat(121)], ['과목', 'a\u0000b']]) {
      await assert.rejects(t.store.save({ folder, name, html: '<p></p>' }), (e) => e.code === 'SAVE_NAME', `${folder} / ${name}`);
    }
    await assert.rejects(t.store.save({ folder: '과목', name: 'x', html: '' }), (e) => e.code === 'SAVE_NAME');
    assert.ok(MAX_HTML_CHARS < 64 * 1024 * 1024);
    assert.deepEqual(fs.readdirSync(t.target), []);
    assert.equal(cleanSegment('  강의 제목 ', '파일'), '강의 제목');
  } finally { t.done(); }
});

test('a folder that was moved or deleted is reported, not recreated elsewhere', async () => {
  const t = setup({ picked: (dir) => dir });
  try {
    await t.store.pick();
    fs.rmSync(t.target, { recursive: true });
    assert.deepEqual(await t.store.status(), { dir: t.target, exists: false });
    await assert.rejects(t.store.save({ folder: '과목', name: 'x', html: '<p></p>' }), (e) => e.code === 'SAVE_DIR_GONE' && e.message.includes(t.target));
    assert.equal(fs.existsSync(t.target), false);
  } finally { t.done(); }
});

test('open folder reveals only an existing .html file', async () => {
  const t = setup({ picked: (dir) => dir });
  try {
    await t.store.pick();
    const { path: file } = await t.store.save({ folder: '과목', name: 'x', html: '<p></p>' });
    await t.store.reveal(file);
    assert.deepEqual(t.calls.reveal, [{ platform: 'linux', path: file }]);
    for (const bad of [path.join(t.target, '과목', 'none.html'), path.join(t.target, '과목'), 'relative.html', '/bin/sh', null]) {
      await assert.rejects(t.store.reveal(bad), (e) => e.code === 'SAVE_NOT_FOUND', String(bad));
    }
    assert.equal(t.calls.reveal.length, 1);
  } finally { t.done(); }
});
