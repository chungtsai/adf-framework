// run-cache.mjs：報表共用快取（同一查詢只執行一次，結果與不使用快取時相同）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createRunCache, git, memo, prefetchShow} from '../skills/adf-project-install/scripts/run-cache.mjs';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';
import {buildReport} from '../skills/adf-project-install/scripts/report.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const template = fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/manifest.yaml'), 'utf8');
const hasGit = spawnSync('git', ['--version'], {windowsHide: true}).status === 0;
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const sh = (root, ...a) => { const r = spawnSync('git', ['-C', root, ...a], {encoding: 'utf8', windowsHide: true}); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const LINK_HEAD = '| 類型 | 觸發 | 目標 Module | 目標功能 | 參數 | 說明 | 過渡處理 | Status |\n|---|---|---|---|---|---|---|---|';
const req = ids => `# R\n\n| ID | 名稱 | Status |\n|---|---|---|\n${ids.map(i => `| ${i} | 需求「中文」 | APPROVED |`).join('\n')}\n`;

// 三個 Module：有 git 歷史、base_ref、changes 與互相的 Module Links
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-cache-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, '.adf/project.yaml', 'tool_version: 5.9.0\n');
  write(root, 'standards/dev-001.md', '---\nid: DEV-001\nversion: 1.0.0\nstatus: APPROVED\nchange_policy: NEW_WORK_ONLY\n---\n# DEV-001\n');
  sh(root, 'init', '-q'); sh(root, 'config', 'user.email', 'a@b'); sh(root, 'config', 'user.name', 'a');
  const ids = ['m1', 'm2', 'm3'];
  ids.forEach((id, i) => {
    write(root, `modules/${id}/manifest.yaml`, template.replace(/CHANGE_ME/g, id));
    write(root, `modules/${id}/spec/requirements.md`, req(['REQ-001', 'REQ-002']));
    write(root, `modules/${id}/design/design.md`, `# Design\n\n## Database\n\n### Module Links\n\n${LINK_HEAD}\n| NAVIGATE | REQ-001 | ${ids[(i + 1) % 3]} | REQ-002 | 無 | 開啟 | 不適用 | APPROVED |\n`);
  });
  sh(root, 'add', '-A'); sh(root, 'commit', '-qm', 'init');
  const base = sh(root, 'rev-parse', 'HEAD');
  for (const id of ids) {
    const f = path.join(root, `modules/${id}/manifest.yaml`);
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/base_ref:.*$/m, `base_ref: ${base}`).replace(/modified: \[\]/, 'modified: [REQ-002]'));
  }
  sh(root, 'commit', '-qam', 'base_ref');
  write(root, 'modules/m1/spec/requirements.md', req(['REQ-001', 'REQ-002', 'REQ-003']));
  return {root, base};
}

test('memo 與 git：沒有快取時直接執行，有快取時同一查詢只執行一次', {skip: !hasGit}, t => {
  const {root} = project(t);
  let n = 0;
  assert.equal(memo(undefined, 'k', 'a', () => ++n), 1);
  assert.equal(memo(undefined, 'k', 'a', () => ++n), 2);
  const c = createRunCache();
  assert.equal(memo(c, 'k', 'a', () => ++n), 3);
  assert.equal(memo(c, 'k', 'a', () => ++n), 3);
  assert.equal(git(root, ['rev-parse', 'HEAD'], c), git(root, ['rev-parse', 'HEAD']));
  const spawned = c.stats.spawn;
  git(root, ['rev-parse', 'HEAD'], c);
  assert.equal(c.stats.spawn, spawned);
  // 同一 repo 的子資料夾沿用 top，不再執行 git
  assert.equal(git(path.join(root, 'modules/m1'), ['rev-parse', '--show-toplevel'], c), git(path.join(root, 'modules/m1'), ['rev-parse', '--show-toplevel']));
  const s2 = c.stats.spawn;
  assert.equal(git(path.join(root, 'modules/m2/spec'), ['rev-parse', '--show-toplevel'], c), git(path.join(root, 'modules/m2/spec'), ['rev-parse', '--show-toplevel']));
  assert.equal(c.stats.spawn, s2);
});

test('巢狀 repo 不沿用外層 top', {skip: !hasGit}, t => {
  const {root} = project(t);
  const inner = path.join(root, 'modules/m3/vendor');
  fs.mkdirSync(inner, {recursive: true});
  sh(inner, 'init', '-q');
  const c = createRunCache();
  git(path.join(root, 'modules/m1'), ['rev-parse', '--show-toplevel'], c);
  assert.equal(git(inner, ['rev-parse', '--show-toplevel'], c), git(inner, ['rev-parse', '--show-toplevel']));
  assert.notEqual(git(inner, ['rev-parse', '--show-toplevel'], c), git(root, ['rev-parse', '--show-toplevel'], c));
});

test('prefetchShow：一次讀取多個檔案，內容（含中文）與不存在的結果都和 git show 相同', {skip: !hasGit}, t => {
  const {root, base} = project(t);
  const top = git(root, ['rev-parse', '--show-toplevel']).trim();
  const specs = [`${base}:modules/m1/spec/requirements.md`, `${base}:modules/m2/manifest.yaml`, `${base}:modules/nope.md`, 'HEAD:modules/m1/manifest.yaml'];
  const c = createRunCache();
  prefetchShow(top, specs, c);
  assert.equal(c.stats.spawn, 1);
  for (const s of specs) assert.equal(git(top, ['show', s], c), git(top, ['show', s]), s);
  assert.equal(c.stats.spawn, 1);
  prefetchShow(top, specs, createRunCache()); // 不會丟例外
  prefetchShow(top, specs, undefined);        // 沒有快取時不做任何事
});

test('checkModule 使用快取的結果與不使用快取時完全相同（M-09、R-05、S-*、X-*）', {skip: !hasGit}, t => {
  const {root} = project(t);
  const c = createRunCache();
  for (const id of ['m1', 'm2', 'm3']) {
    const dir = path.join(root, 'modules', id);
    const plain = checkModule(dir, {project: root, gate: true, rerunHooks: false});
    const cached = checkModule(dir, {project: root, gate: true, rerunHooks: false, cache: c});
    assert.deepEqual(cached.findings, plain.findings, id);
    assert.deepEqual(cached.gate, plain.gate, id);
    assert.deepEqual(cached.coverage, plain.coverage, id);
  }
  assert.ok(c.stats.hit > 0);
  const codes = checkModule(path.join(root, 'modules/m1'), {project: root, cache: c}).findings.map(f => f.code);
  assert.ok(codes.includes('R-05'), '測試資料應觸發 R-05（base_ref 實際差異）');
  assert.ok(codes.includes('X-10'), '測試資料應觸發 X-10（關聯的功能本次修改）');
});

test('buildReport 每個 Module 的 git 呼叫次數不隨 Module 數量重複（共用 top、status、base 檔案清單）', {skip: !hasGit}, t => {
  const {root} = project(t);
  const c = createRunCache();
  const r = buildReport(root, {cache: c, now: new Date(0)});
  assert.deepEqual(r.modules.map(m => m.id), ['m1', 'm2', 'm3']);
  // 每個 Module：log（manifest 歷史）＋ cat-file --batch；共用：top、cat-file -e、ls-tree、base 時的規範
  assert.ok(c.stats.spawn <= 3 * 2 + 6, `git 執行 ${c.stats.spawn} 次`);
});
