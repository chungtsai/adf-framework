// 教學網站（skills/adf-tech/scripts/open.mjs）：開啟 Skill 內附的本地靜態網頁，不連 GitHub、不寫檔。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {EventEmitter} from 'node:events';
import {pagePath, openCommand, openInBrowser, parseArgs, SITE_DIR, PAGES} from '../skills/adf-tech/scripts/open.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-tech/scripts/open.mjs');

test('本地網頁與 docs/workbench（唯一來源）逐位元組一致，且不載入外部資源', () => {
  for (const f of Object.values(PAGES)) {
    const local = fs.readFileSync(path.join(SITE_DIR, f));
    assert.ok(local.equals(fs.readFileSync(path.join(repo, 'docs/workbench', f))), `${f} 需執行 npm run sync-site`);
    assert.doesNotMatch(local.toString(), /<(script|img|iframe)[^>]+src=["']?https?:|<link[^>]+href=["']?https?:/i);
  }
});

test('頁面選擇：index（預設）、flows；其他值與不認得的參數為錯誤', () => {
  assert.equal(pagePath(), path.join(SITE_DIR, 'index.html'));
  assert.equal(pagePath('flows'), path.join(SITE_DIR, 'flows.html'));
  assert.throws(() => pagePath('../x'), /--page 只接受/);
  assert.throws(() => pagePath('constructor'), /--page 只接受/);
  assert.deepEqual(parseArgs(['--page', 'flows', '--no-open', '--json']), {page: 'flows', open: false, json: true});
  assert.throws(() => parseArgs(['--online']), /不認得的參數/);
});

test('開啟瀏覽器：依作業系統選擇指令、不經 shell；啟動失敗只回傳 false', async () => {
  assert.deepEqual(openCommand('C:\\a b\\index.html', 'win32'), ['explorer.exe', ['C:\\a b\\index.html']]);
  assert.deepEqual(openCommand('/x/index.html', 'darwin'), ['open', ['/x/index.html']]);
  assert.deepEqual(openCommand('/x/index.html', 'linux'), ['xdg-open', ['/x/index.html']]);
  const fake = ev => () => { const c = new EventEmitter(); c.unref = () => {}; setImmediate(() => c.emit(ev, new Error('x'))); return c; };
  assert.equal(await openInBrowser('/x', {platform: 'linux', spawnImpl: fake('spawn')}), true);
  assert.equal(await openInBrowser('/x', {platform: 'linux', spawnImpl: fake('error')}), false);
  assert.equal(await openInBrowser('/x', {platform: 'linux', spawnImpl: () => { throw new Error('ENOENT'); }}), false);
  let opts;
  await openInBrowser('/x', {platform: 'win32', spawnImpl: (cmd, args, o) => { opts = o; return fake('spawn')(); }});
  assert.equal(opts.windowsHide, true, 'Windows 不可彈出主控台視窗');
  assert.equal(opts.detached, true);
});

test('CLI：--no-open／CI 只印出 file:// 網址，不開瀏覽器、不寫檔；參數錯誤 exit 2', () => {
  const run = (args, env = {}) => spawnSync(process.execPath, [cli, ...args], {encoding: 'utf8', env: {...process.env, ...env}});
  const r = run(['--no-open', '--json']);
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.url, pathToFileURL(path.join(SITE_DIR, 'index.html')).href);
  assert.equal(j.opened, false);
  const ci = run(['--page', 'flows'], {CI: 'true'});
  assert.equal(ci.status, 0);
  assert.match(ci.stdout, /flows\.html/);
  assert.match(ci.stdout, /未開啟瀏覽器/);
  assert.doesNotMatch(ci.stdout + ci.stderr, /github/i);
  assert.equal(run(['--page', 'nope']).status, 2);
});
