// revisions.mjs：由 manifest.yaml 的版控歷史取得 Module 的版本號、是否結案後異動與重複異動的功能（core/module-format.md 10.11）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createRunCache} from '../skills/adf-project-install/scripts/run-cache.mjs';
import {buildReport, compareReports, reportSheets, renderViewer, summarize} from '../skills/adf-project-install/scripts/report.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const template = fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/manifest.yaml'), 'utf8');
const hasGit = spawnSync('git', ['--version'], {windowsHide: true}).status === 0;
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const list = a => `[${(a || []).join(', ')}]`;

// done：適用 Stage 全部完成
function manifest(mod, wi, {type = 'NEW', done = false, changes = {}, acceptance = true} = {}) {
  let s = template.replace(/id: CHANGE_ME/, `id: ${mod}`).replace(/id: CHANGE_ME/, `id: ${wi}`).replace(/CHANGE_ME/g, `${wi} 標題`)
    .replace('type: NEW', `type: ${type}`).replace('added: []', `added: ${list(changes.added)}`).replace('modified: []', `modified: ${list(changes.modified)}`).replace('removed: []', `removed: ${list(changes.removed)}`);
  if (done) s = s.replace(/: pending/g, ': done');
  return acceptance ? s : s.replace(/^ {4}acceptance: .*\n/m, '');
}
function project(t, withGit = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-rev-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  let n = 0;
  const git = (...a) => {
    const date = new Date(Date.UTC(2026, 0, ++n)).toISOString();
    const r = spawnSync('git', ['-C', root, '-c', 'user.email=a@b', '-c', 'user.name=a', ...a], {encoding: 'utf8', windowsHide: true, env: {...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date}});
    assert.equal(r.status, 0, r.stderr);
  };
  if (withGit) git('init', '-q');
  const put = (mod, ...a) => write(root, `modules/${mod}/manifest.yaml`, manifest(mod, ...a));
  const commit = (mod, ...a) => { put(mod, ...a); git('add', '-A'); git('commit', '-qm', 'x'); };
  return {root, put, commit};
}
const build = (root, o = {}) => buildReport(root, {now: new Date(0), ...o});
const mod = (r, id) => r.modules.find(m => m.id === id);

test('版本號與性質：首次開發、結案後異動、前版未完成又異動；重複異動不計新增與 TC', {skip: !hasGit}, t => {
  const p = project(t);
  p.commit('a', 'WI-1', {changes: {added: ['REQ-001', 'REQ-002']}});
  p.commit('a', 'WI-1', {done: true, changes: {added: ['REQ-001', 'REQ-002']}});
  p.commit('a', 'WI-2', {type: 'CHANGE', changes: {modified: ['REQ-001', 'REQ-002', 'TC-001']}});
  p.commit('a', 'WI-3', {type: 'CHANGE', changes: {modified: ['REQ-001', 'TC-001']}});
  p.commit('b', 'WI-9', {});
  const r = build(p.root), R = mod(r, 'a').revisions;
  assert.deepEqual(R.versions.map(v => [v.version, v.id, v.phase, v.state, v.current]), [
    [1, 'WI-1', 'INITIAL', 'CLOSED', false], [2, 'WI-2', 'POST_CLOSE', 'SUPERSEDED', false], [3, 'WI-3', 'OVERLAP', 'IN_PROGRESS', true]]);
  assert.equal(R.current, 3);
  assert.ok(R.versions[0].started_at < R.versions[0].closed_at);
  assert.equal(R.versions[1].closed_at, null);
  assert.deepEqual(R.repeated.map(x => [x.id, x.times, x.history.map(h => `${h.version}${h.kind}`)]), [['REQ-001', 2, ['1added', '2modified', '3modified']]]);
  assert.deepEqual(r.revisions, {modules: 2, phases: {INITIAL: 1, POST_CLOSE: 0, OVERLAP: 1, UNKNOWN: 0}, delivered: 1, post_close_open: 0, versions: 4, reopened: 0, repeated: 1});
  assert.equal(summarize(r).modules[0].version, 3);
  const sheets = Object.fromEntries(reportSheets(r).map(s => [s.name, s.rows]));
  assert.deepEqual(sheets['變更紀錄'].slice(1, 4).map(x => [x[2], x[7]]), [['V1', '首次開發'], ['V2', '結案後異動'], ['V3', '前版未完成又異動']]);
  assert.equal(sheets['重複異動功能'][1][1], 'REQ-001');
  // 逐一計算（沒有跨 Module 預取）與沿用快取的結果相同
  assert.deepEqual(mod(build(p.root, {modules: ['a']}), 'a').revisions, R);
  build(p.root, {reuse: true});
  assert.deepEqual(mod(build(p.root, {reuse: true}), 'a').revisions, R);
});

test('尚未 commit 的新 Work Item 算新的一版；完成後退回未完成記為重開', {skip: !hasGit}, t => {
  const p = project(t);
  p.commit('a', 'WI-1', {done: true});
  p.put('a', 'WI-1', {});
  let R = mod(build(p.root), 'a').revisions;
  assert.deepEqual([R.versions.length, R.versions[0].state, R.versions[0].reopened, R.versions[0].closed_at], [1, 'IN_PROGRESS', 1, null]);
  p.put('a', 'WI-2', {type: 'CHANGE'});
  R = mod(build(p.root), 'a').revisions;
  assert.deepEqual([R.versions[1].phase, R.versions[1].version, R.versions[1].started_at], ['POST_CLOSE', 2, null]);
});

test('5.5.0 之前沒有 acceptance 欄位：被取代的版本其餘 Stage 完成即視為完成，目前版本不放寬', {skip: !hasGit}, t => {
  const p = project(t);
  p.commit('a', 'WI-1', {done: true, acceptance: false});
  assert.equal(mod(build(p.root), 'a').revisions.versions[0].state, 'IN_PROGRESS');
  p.commit('a', 'WI-2', {type: 'CHANGE'});
  assert.equal(mod(build(p.root), 'a').revisions.versions[1].phase, 'POST_CLOSE');
});

test('沒有版控：只有目前版本；有舊 Work Item 的檔案時標示無法排序，不猜測前一版', t => {
  const p = project(t, false);
  p.put('a', 'WI-2', {type: 'CHANGE'});
  p.put('b', 'WI-1', {});
  write(p.root, 'modules/c/manifest.yaml', template);
  write(p.root, 'modules/a/verification/acceptance-WI-1.md', '# x\n');
  const r = build(p.root), R = mod(r, 'a').revisions;
  assert.equal(R.source, 'manifest');
  assert.deepEqual(R.unordered, ['WI-1']);
  assert.equal(R.versions[0].phase, 'UNKNOWN');
  assert.equal(mod(r, 'b').revisions.versions[0].phase, 'INITIAL');
  assert.equal(mod(r, 'c').revisions.current, null, '尚未建立 Work Item');
});

test('效能：git 呼叫次數固定，不隨 Module 數與版本數增加', {skip: !hasGit}, t => {
  const spawns = (mods, versions) => {
    const p = project(t), cache = createRunCache();
    for (let v = 1; v <= versions; v++) for (let i = 0; i < mods; i++) p.commit(`m${i}`, `WI-${v}`, {done: true});
    build(p.root, {cache});
    return cache.stats.spawn;
  };
  assert.equal(spawns(2, 2), spawns(5, 4));
});

test('比較：開始新的一版時完成 % 下降不算退步；沒有 revisions 的舊資料照常比較與匯出', {skip: !hasGit}, t => {
  const p = project(t);
  p.commit('a', 'WI-1', {done: true});
  const a = build(p.root);
  p.commit('a', 'WI-2', {type: 'CHANGE'});
  const b = build(p.root), row = compareReports(a, b).modules[0];
  assert.ok(row.percent.delta < 0);
  assert.equal(row.percent.trend, 'changed');
  assert.deepEqual(row.work_item, {a: 'WI-1', b: 'WI-2', changed: true, version_a: 1, version_b: 2, phase: 'POST_CLOSE'});
  const old = JSON.parse(JSON.stringify(a)); delete old.revisions; for (const m of old.modules) delete m.revisions;
  assert.equal(compareReports(old, b).modules[0].work_item.version_a, null);
  assert.equal(reportSheets(old).find(s => s.name === '變更紀錄').rows.length, 1);
  assert.match(renderViewer(b), /function revisionsView\(R,snap\)/);
});
