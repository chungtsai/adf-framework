// 專案自訂 Hook（skills/adf-project-install/scripts/hooks.mjs）與 module-check 的 H-*、G-13，依 core/module-format.md 第 8 節。
// 假腳本一律用 .mjs（任何作業系統都能執行）；.sh 只在有 bash 的環境測試。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseHooks, loadHooks, runHooks, recordHook, readRecords, commandFor, launcher, samplePlan, sampleInstall, samples, POSITIONS, stageState, missingHooks, validFlowHooks} from '../skills/adf-project-install/scripts/hooks.mjs';
import {checkModule, parseYaml} from '../skills/adf-project-install/scripts/module-check.mjs';
import {skillHash} from '../skills/adf-project-install/scripts/project.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/hooks.mjs');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const read = (r, p) => fs.readFileSync(path.join(r, p), 'utf8');
const skipGit = spawnSync('git', ['--version']).status !== 0;
const skipSh = process.platform === 'win32' || spawnSync('bash', ['--version']).status !== 0;
const gitRun = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {cwd, encoding: 'utf8'});
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

const TEMPLATE = read(repo, 'skills/adf-feature-init/assets/manifest.yaml');
/** manifest：status 以 {路徑: 值} 覆寫，例如 {'development.backend': 'done'} */
function manifest({type = 'CHANGE', base = null, status = {}} = {}) {
  let m = TEMPLATE.replace(/CHANGE_ME/g, 'x').replace('  type: NEW', `  type: ${type}`).replace('  id: x\n  type', '  id: WI-001\n  type')
    .replace('base_ref: null', `base_ref: ${base ?? 'null'}`);
  const i = m.indexOf('\nstatus:');
  let head = m.slice(0, i), st = m.slice(i);
  for (const [k, v] of Object.entries(status)) {
    const leaf = k.split('.').pop();
    st = st.replace(new RegExp(`^(\\s+)${leaf}: \\S+`, 'm'), `$1${leaf}: ${v}`);
  }
  return head + st;
}
const HEAD = '| Hook | 位置 | 啟用 | 必要 | 適用 | 說明 | 流程 | 指令 | Windows 指令 | Unix 指令 | 逾時 | Standard |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n';
const hooksMd = (rows, status = 'APPROVED') => `---\nid: HOOKS\nstatus: ${status}\n---\n# 專案自訂 Hook\n\n## Hook 清單\n\n${HEAD}${rows.map(r => `| ${r.join(' | ')} |`).join('\n')}\n`;
// [id, 位置, 啟用, 必要, 適用, 說明, 流程, 指令, Windows, Unix, 逾時, Standard]
const row = (id, pos, {enabled = 'Y', required = 'Y', applies = '全部', flow = '—', cmd = '—', win = '—', unix = '—', timeout = '—'} = {}) =>
  [id, pos, enabled, required, applies, '說明', flow, cmd, win, unix, timeout, '不適用'];
// 假腳本：exit 依參數；ok 寫結果 JSON
const SCRIPT = `import fs from 'node:fs';
const mode = process.argv[2] || 'ok';
if (process.env.ADF_RESULT && mode !== 'nojson') fs.writeFileSync(process.env.ADF_RESULT, JSON.stringify({format: 1, summary: '假檢查', findings: mode === 'fail' || mode === 'okfind' ? [{rule: 'DEV-X-001-R1', file: 'a.java', line: 3, message: '違規'}] : []}));
if (mode === 'env') fs.writeFileSync('env.json', JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('ADF_')))));
if (mode === 'sleep') { setTimeout(() => {}, 5000); } else process.exit({ok: 0, okfind: 0, nojson: 0, env: 0, fail: 1, crash: 2}[mode] ?? 0);
`;

function project(t, {rows = [], status = 'APPROVED', m = {}} = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adf-hooks-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, '.adf/migration.json', '{"status":"verified"}');
  write(root, 'modules/a/manifest.yaml', manifest(m));
  write(root, 'tools/check.mjs', SCRIPT);
  write(root, 'standards/hooks/flow.md', '---\nhook: HK-FLOW-01\n---\n# 流程\n');
  if (rows) write(root, 'standards/hooks.md', hooksMd(rows, status));
  return root;
}
const run = (root, o) => runHooks({project: root, module: 'modules/a', ...o});
const codes = (findings, prefix = 'H-') => findings.filter(f => f.code.startsWith(prefix)).map(f => `${f.level} ${f.code}`);
const gate = root => checkModule(path.join(root, 'modules/a'), {gate: true, project: root});
const g13 = r => r.gate.gates.find(g => g.id === 'G-13');

test('插入點清單與階段狀態', () => {
  assert.ok(POSITIONS.includes('after:development.backend') && POSITIONS.includes('before:completion'));
  assert.ok(!POSITIONS.includes('after:completion'));
  const m = {status: {development: {backend: 'done', frontend: 'not_applicable'}, verification: {security: 'not_applicable'}, prototype: {status: 'pending'}}};
  assert.equal(stageState(m, 'development'), 'done');
  assert.equal(stageState(m, 'development.frontend'), 'not_applicable');
  assert.equal(stageState(m, 'security'), 'not_applicable');
  assert.equal(stageState(m, 'prototype'), 'pending');
});

test('H-01～H-03 登記檔格式：ID、插入點、Y/N、適用、腳本類型與參數、路徑安全、流程檔', t => {
  const root = project(t, {rows: []});
  write(root, 'standards/hooks.md', hooksMd([
    row('HK-A-01', 'after:design', {cmd: 'tools/check.mjs ok'}),
    row('HK-A-01', 'after:design', {cmd: 'tools/check.mjs'}),
    row('bad', 'after:design'),
    row('HK-B-01', 'after:deploy', {enabled: 'yes', cmd: 'tools/check.mjs'}),
    row('HK-C-01', 'after:design', {applies: 'BUGFIX', cmd: 'tools/check.exe'}),
    row('HK-D-01', 'after:design', {cmd: 'tools/check.mjs a&b'}),
    row('HK-E-01', 'after:design', {cmd: '../outside.mjs'}),
    row('HK-F-01', 'after:design', {cmd: 'tools/missing.mjs'}),
    row('HK-G-01', 'after:design'),
    row('HK-H-01', 'after:design', {flow: 'hooks/none.md'}),
    row('HK-I-01', 'after:design', {flow: 'hooks/flow.md', timeout: '0', cmd: 'tools/check.mjs'}),
  ]));
  const msgs = loadHooks(root).problems.map(p => `${p.code} ${p.id ?? ''} ${p.message}`);
  const has = (code, id, re) => assert.ok(msgs.some(m => m.startsWith(`${code} ${id}`) && re.test(m)), `${code} ${id} ${re}\n${msgs.join('\n')}`);
  has('H-01', 'HK-A-01', /重複/);
  has('H-01', 'bad', /不是有效的 Hook ID/);
  has('H-01', 'HK-B-01', /插入點/);
  has('H-01', 'HK-B-01', /Y 或 N/);
  has('H-01', 'HK-C-01', /BUGFIX/);
  has('H-01', 'HK-C-01', /不支援的腳本類型/);
  has('H-01', 'HK-D-01', /不允許的字元/);
  has('H-03', 'HK-E-01', /專案內/);
  has('H-03', 'HK-F-01', /找不到腳本/);
  has('H-02', 'HK-G-01', /必須填「流程」/);
  has('H-02', 'HK-H-01', /找不到流程檔/);
  has('H-01', 'HK-I-01', /逾時/);
  // 格式錯誤時 run 不執行任何指令、G-13 阻擋
  write(root, 'modules/a/manifest.yaml', manifest({status: {design: 'done'}}));
  const r = run(root, {at: 'after:design'});
  assert.equal(r.exit, 2);
  assert.ok(!fs.existsSync(path.join(root, 'modules/a/verification/hooks.md')));
  assert.equal(g13(gate(root)).state, 'BLOCKED');
});

test('沒有登記檔、DRAFT、停用、Work Type 不適用、階段不適用時都不執行', t => {
  const st = {status: {'development.backend': 'done', security: 'not_applicable'}};
  const none = project(t, {rows: null, m: st});
  assert.match(run(none, {all: true}).note, /沒有 standards\/hooks.md/);
  assert.equal(g13(gate(none)).state, 'PASS');
  const draft = project(t, {rows: [row('HK-A-01', 'after:development.backend', {cmd: 'tools/check.mjs fail'})], status: 'DRAFT', m: st});
  assert.match(run(draft, {all: true}).note, /只有 APPROVED 才生效/);
  assert.equal(g13(gate(draft)).state, 'PASS');
  const r = project(t, {m: st, rows: [
    row('HK-A-01', 'after:development.backend', {enabled: 'N', cmd: 'tools/check.mjs fail'}),
    row('HK-B-01', 'after:development.backend', {applies: 'NEW,MIGRATION', cmd: 'tools/check.mjs fail'}),
    row('HK-C-01', 'after:security', {cmd: 'tools/check.mjs fail'}),
  ]});
  const res = run(r, {all: true});
  assert.deepEqual(res.results, []);
  assert.equal(res.exit, 0);
  assert.equal(g13(gate(r)).state, 'PASS');
});

test('指令型：exit 0／1／2、逾時，紀錄由 hooks.mjs 寫入並附 log 與 findings', t => {
  const root = project(t, {m: {status: {design: 'done'}}, rows: [
    row('HK-OK-01', 'after:design', {cmd: 'tools/check.mjs ok'}),
    row('HK-FAIL-01', 'after:design', {cmd: 'tools/check.mjs fail'}),
    row('HK-CRASH-01', 'after:design', {cmd: 'tools/check.mjs crash', required: 'N'}),
    row('HK-SLOW-01', 'after:design', {cmd: 'tools/check.mjs sleep', timeout: '1'}),
  ]});
  const r = run(root, {at: 'after:design'});
  const by = Object.fromEntries(r.results.map(x => [x.hook, x]));
  assert.equal(by['HK-OK-01'].result, 'PASS');
  assert.equal(by['HK-FAIL-01'].result, 'FAIL');
  assert.deepEqual(by['HK-FAIL-01'].findings.map(f => f.rule), ['DEV-X-001-R1']);
  assert.equal(by['HK-CRASH-01'].result, 'ERROR');
  assert.equal(by['HK-SLOW-01'].result, 'ERROR');
  assert.match(by['HK-SLOW-01'].message, /逾時/);
  assert.equal(r.exit, 1);
  const recs = readRecords(path.join(root, 'modules/a'));
  assert.deepEqual(recs.map(x => [x.hook, x.result, x.by, x.wi]), [['HK-OK-01', 'PASS', 'hooks.mjs', 'WI-001'], ['HK-FAIL-01', 'FAIL', 'hooks.mjs', 'WI-001'], ['HK-CRASH-01', 'ERROR', 'hooks.mjs', 'WI-001'], ['HK-SLOW-01', 'ERROR', 'hooks.mjs', 'WI-001']]);
  assert.match(read(root, '.adf/hook-logs/WI-001/HK-FAIL-01.log'), /結果：FAIL/);
  const c = checkModule(path.join(root, 'modules/a'), {project: root});
  assert.deepEqual(codes(c.findings).filter(x => !x.startsWith('INFO')).sort(), ['ERROR H-09', 'ERROR H-10', 'WARN H-10']);
});

test('exit 0 但結果 JSON 有 findings：以結束代碼為準並在 log 註明', t => {
  const root = project(t, {m: {status: {design: 'done'}}, rows: [row('HK-A-01', 'after:design', {cmd: 'tools/check.mjs okfind'})]});
  assert.equal(run(root, {at: 'after:design'}).results[0].result, 'PASS');
  assert.match(read(root, '.adf/hook-logs/WI-001/HK-A-01.log'), /exit 0 但結果 JSON 有 1 個 findings/);
});

test('環境變數與異動檔案清單', {skip: skipGit}, t => {
  const root = project(t, {m: {status: {design: 'done'}}, rows: [row('HK-ENV-01', 'after:design', {cmd: 'tools/check.mjs env'})]});
  gitRun(root, 'init', '-q'); gitRun(root, 'add', '-A'); gitRun(root, 'commit', '-q', '-m', 'base');
  const base = gitRun(root, 'rev-parse', 'HEAD');
  write(root, 'modules/a/manifest.yaml', manifest({base, status: {design: 'done'}}));
  write(root, 'src/A.java', 'class A {}');
  run(root, {at: 'after:design'});
  const env = JSON.parse(read(root, 'env.json'));
  assert.equal(env.ADF_WORK_ITEM, 'WI-001');
  assert.equal(env.ADF_WORK_TYPE, 'CHANGE');
  assert.equal(env.ADF_HOOK, 'HK-ENV-01');
  assert.equal(env.ADF_POSITION, 'after:design');
  assert.equal(env.ADF_BASE_REF, base);
  assert.equal(fs.realpathSync(env.ADF_PROJECT), root);
  const changed = fs.readFileSync(env.ADF_CHANGED_FILES, 'utf8').split('\n').filter(Boolean);
  assert.ok(changed.includes('src/A.java') && changed.includes('modules/a/manifest.yaml'), changed.join(','));
  assert.match(readRecords(path.join(root, 'modules/a'))[0].commit, new RegExp(`^${base}\\+dirty$`));
});

test('跨平台：專用欄優先；選出的指令在這個作業系統無法執行時為 ERROR，不會略過', t => {
  const h = {cmd: {common: {script: 'a.mjs', args: []}, win: {script: 'a.bat', args: []}, unix: null}};
  assert.equal(commandFor(h, 'win32').script, 'a.bat');
  assert.equal(commandFor(h, 'linux').script, 'a.mjs');
  assert.equal(launcher('a.bat', 'linux'), null);
  assert.equal(launcher('a.sh', 'win32'), null);
  assert.equal(launcher('a.ps1', 'linux').file, 'pwsh');
  assert.equal(launcher('a.mjs', 'win32').file, process.execPath);
  const root = project(t, {m: {status: {design: 'done'}}, rows: [row('HK-BAT-01', 'after:design', {win: 'tools/check.bat'})]});
  write(root, 'tools/check.bat', '@echo off\r\nexit /b 0\r\n');
  const r = run(root, {at: 'after:design', platform: 'linux'});
  assert.equal(r.results[0].result, 'ERROR');
  assert.match(r.results[0].message, /沒有可用的指令/);
  assert.equal(r.exit, 1);
});

test('.sh 腳本以 bash 執行', {skip: skipSh}, t => {
  const root = project(t, {m: {status: {design: 'done'}}, rows: [row('HK-SH-01', 'after:design', {unix: 'tools/check.sh', win: 'tools/check.mjs'})]});
  write(root, 'tools/check.sh', '#!/usr/bin/env bash\necho "hook ${ADF_HOOK}"\nexit 1\n');
  const r = run(root, {at: 'after:design'});
  assert.equal(r.results[0].result, 'FAIL');
  assert.match(read(root, '.adf/hook-logs/WI-001/HK-SH-01.log'), /hook HK-SH-01/);
});

test('流程型：未記錄時 exit 3；record 只接受流程型結果，WAIVED 須寫核准；結案時交 Human 確認', t => {
  const root = project(t, {m: {status: {design: 'done'}}, rows: [
    row('HK-FLOW-01', 'before:design', {flow: 'hooks/flow.md'}),
    row('HK-CMD-01', 'after:design', {cmd: 'tools/check.mjs fail'}),
  ]});
  const r = run(root, {at: 'before:design'});
  assert.equal(r.exit, 3);
  assert.equal(r.results[0].result, 'NOT_RUN');
  assert.throws(() => recordHook({project: root, module: 'modules/a', hook: 'HK-CMD-01', result: 'PASS', evidence: 'x'}), /只能由 hooks.mjs run/);
  assert.throws(() => recordHook({project: root, module: 'modules/a', hook: 'HK-FLOW-01', result: 'PASS', evidence: ''}), /--evidence 必填/);
  assert.throws(() => recordHook({project: root, module: 'modules/a', hook: 'HK-FLOW-01', result: 'WAIVED', evidence: 'x'}), /--approval/);
  assert.throws(() => recordHook({project: root, module: 'modules/a', hook: 'HK-NONE-01', result: 'PASS', evidence: 'x'}), /沒有登記/);
  recordHook({project: root, module: 'modules/a', hook: 'HK-FLOW-01', result: 'PASS', evidence: 'DBA 確認，Issue #12'});
  assert.equal(run(root, {at: 'before:design'}).exit, 0);
  recordHook({project: root, module: 'modules/a', hook: 'HK-CMD-01', result: 'WAIVED', evidence: '誤判', approval: '王小明：第三方產生的程式'});
  const c = gate(root), g = g13(c);
  assert.equal(g.state, 'HUMAN', JSON.stringify(g));
  assert.ok(g.reasons.some(x => /HK-FLOW-01 的流程結果/.test(x)));
  assert.ok(codes(c.findings).includes('WARN H-06'));
});

test('結案：重新執行必要的指令型 Hook，AI 手寫的 PASS 無效；before:completion 的流程沒有紀錄即阻擋', t => {
  const root = project(t, {m: {status: {'development.backend': 'done', 'development.frontend': 'not_applicable'}}, rows: [
    row('HK-CMD-01', 'after:development.backend', {cmd: 'tools/check.mjs fail'}),
    row('HK-END-01', 'before:completion', {flow: 'hooks/flow.md'}),
  ]});
  // 繞過：直接在紀錄寫一列 PASS
  write(root, 'modules/a/verification/hooks.md', `## Hook 執行紀錄\n\n| Work Item | Hook | 位置 | Result | Commit | 時間 | 執行者 | Evidence | 核准 |\n|---|---|---|---|---|---|---|---|---|\n| WI-001 | HK-CMD-01 | after:development.backend | PASS | — | — | hooks.mjs | 偽造 | — |\n`);
  const c = gate(root), g = g13(c);
  assert.equal(g.state, 'BLOCKED');
  assert.ok(g.reasons.some(x => /HK-CMD-01 已重新執行：FAIL/.test(x)));
  assert.ok(codes(c.findings).includes('ERROR H-09'));
  assert.ok(c.findings.some(f => f.code === 'H-04' && f.level === 'ERROR' && f.id === 'HK-END-01'));
  assert.equal(c.gate.verdict, 'BLOCKED');
  // 非結案的自檢：手寫的指令型紀錄不採信
  write(root, 'modules/a/verification/hooks.md', read(root, 'modules/a/verification/hooks.md') + '| WI-001 | HK-CMD-01 | after:development.backend | PASS | — | — | AI | 手寫 | — |\n');
  assert.ok(codes(checkModule(path.join(root, 'modules/a'), {project: root}).findings).includes('ERROR H-05'));
});

test('版控：跳步、停用或刪除 Hook、修改腳本都會被偵測', {skip: skipGit}, t => {
  const root = project(t, {rows: [
    row('HK-CMD-01', 'after:development.backend', {cmd: 'tools/check.mjs ok'}),
    row('HK-FLOW-01', 'after:design', {flow: 'hooks/flow.md'}),
  ]});
  gitRun(root, 'init', '-q'); gitRun(root, 'add', '-A'); gitRun(root, 'commit', '-q', '-m', 'base');
  const base = gitRun(root, 'rev-parse', 'HEAD');
  const m = s => write(root, 'modules/a/manifest.yaml', manifest({base, status: s}));
  // H-04：基準時就登記的必要 Hook，階段完成卻沒有紀錄
  m({design: 'done'});
  let c = checkModule(path.join(root, 'modules/a'), {project: root});
  assert.ok(c.findings.some(f => f.code === 'H-04' && f.level === 'ERROR' && f.id === 'HK-FLOW-01'));
  // H-08：把必要改成非必要、停用另一個
  write(root, 'standards/hooks.md', hooksMd([
    row('HK-CMD-01', 'after:development.backend', {enabled: 'N', cmd: 'tools/check.mjs ok'}),
    row('HK-FLOW-01', 'after:design', {required: 'N', flow: 'hooks/flow.md'}),
  ]));
  c = gate(root);
  const h08 = c.findings.filter(f => f.code === 'H-08').map(f => f.message).join('\n');
  assert.match(h08, /HK-CMD-01 的啟用由 Y 改為 N/);
  assert.match(h08, /HK-FLOW-01 的必要由 Y 改為 N/);
  assert.ok(codes(c.findings).includes('WARN H-07'));
  assert.notEqual(g13(c).state, 'PASS');
  // H-08：整個登記檔被刪除或改回 DRAFT
  fs.rmSync(path.join(root, 'standards/hooks.md'));
  c = gate(root);
  assert.match(c.findings.find(f => f.code === 'H-08').message, /被刪除/);
  assert.equal(g13(c).state, 'HUMAN');
  write(root, 'standards/hooks.md', hooksMd([row('HK-CMD-01', 'after:development.backend', {cmd: 'tools/check.mjs ok'})], 'DRAFT'));
  assert.match(gate(root).findings.find(f => f.code === 'H-08').message, /status 由 APPROVED 改為 DRAFT/);
  // H-07：只改腳本
  gitRun(root, 'checkout', '-q', '--', 'standards/hooks.md');
  write(root, 'tools/check.mjs', 'process.exit(0)\n');
  m({});
  c = checkModule(path.join(root, 'modules/a'), {project: root});
  assert.match(c.findings.find(f => f.code === 'H-07').message, /tools\/check\.mjs/);
});

test('H-12 工具完整性：adf-project-install 與 skills-lock.json 的雜湊不同時阻擋', t => {
  const root = project(t, {m: {}, rows: [row('HK-CMD-01', 'after:design', {cmd: 'tools/check.mjs ok'})]});
  const skill = path.join(root, '.claude/skills/adf-project-install');
  fs.cpSync(path.join(repo, 'skills/adf-project-install'), skill, {recursive: true});
  const rels = [];
  const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else rels.push(path.relative(skill, p).split(path.sep).join('/')); } };
  walk(skill);
  write(root, 'skills-lock.json', JSON.stringify({version: 2, skills: {'adf-project-install': {computedHash: skillHash(skill, rels, 2)}}}));
  return import(pathToFileURL(path.join(skill, 'scripts/hooks.mjs')).href).then(mod => {
    assert.equal(mod.toolIntegrity(root).state, 'ok');
    fs.appendFileSync(path.join(skill, 'scripts/module-check.mjs'), '\n// 改過\n');
    assert.equal(mod.toolIntegrity(root).state, 'fail');
  });
});

test('範例：不指定時只列出；指定後只新增所選範例，一律 DRAFT 且停用，.bat 為 CRLF', t => {
  const root = project(t, {rows: null});
  assert.deepEqual(samples().map(s => s.id), ['HK-MYBATIS-01', 'HK-ASM-01', 'HK-DBA-01']);
  assert.equal(samplePlan(root, []).mode, 'list');
  assert.ok(!fs.existsSync(path.join(root, 'standards/hooks.md')));
  assert.throws(() => samplePlan(root, ['HK-NOPE-01']), /沒有這個範例/);
  const res = sampleInstall(root, ['HK-ASM-01'], {ref: 'v5.8.0'});
  assert.deepEqual(res.written.sort(), ['standards/hooks.md', 'standards/hooks/asm-check.md', 'tools/adf/hooks/asm-check.bat', 'tools/adf/hooks/asm-check.sh']);
  const h = loadHooks(root);
  assert.equal(h.status, 'DRAFT');
  assert.deepEqual(h.hooks.map(x => [x.id, x.enabled]), [['HK-ASM-01', false]]);
  assert.match(read(root, 'standards/hooks.md'), /^source: adf-framework\/template\/hooks\/standards\/hooks\.md@v5\.8\.0$/m);
  assert.match(read(root, 'tools/adf/hooks/asm-check.bat'), /\r\n/);
  assert.doesNotMatch(read(root, 'tools/adf/hooks/asm-check.sh'), /\r/);
  // 已存在的 hooks.md 不修改，只印出登記列；既有檔案不覆寫
  write(root, 'standards/hooks/mybatis-dollar.md', '自訂');
  const before = read(root, 'standards/hooks.md');
  const res2 = sampleInstall(root, ['HK-MYBATIS-01']);
  assert.equal(read(root, 'standards/hooks.md'), before);
  assert.equal(read(root, 'standards/hooks/mybatis-dollar.md'), '自訂');
  assert.deepEqual(res2.written, ['tools/adf/hooks/mybatis-dollar.mjs']);
  assert.match(res2.rows[0], /^\| HK-MYBATIS-01 \| after:development\.backend \| N \|/);
  // 尚未安裝 ADF
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-hooks-bare-'));
  t.after(() => fs.rmSync(bare, {recursive: true, force: true}));
  assert.throws(() => sampleInstall(bare, ['HK-ASM-01']), /尚未安裝 ADF/);
});

test('範例 CLI：沒有互動終端又沒有 --yes 時不寫入；--yes 才安裝', t => {
  const root = project(t, {rows: null});
  const sh = (...args) => spawnSync(process.execPath, [cli, 'sample', root, ...args], {encoding: 'utf8', input: '', env: {...process.env, ADF_YES: ''}});
  let r = sh('HK-DBA-01');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /沒有互動終端/);
  assert.ok(!fs.existsSync(path.join(root, 'standards/hooks.md')));
  r = sh('HK-DBA-01', '--dry-run');
  assert.equal(r.status, 0);
  assert.ok(!fs.existsSync(path.join(root, 'standards/hooks.md')));
  r = sh('--all', '--yes');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(loadHooks(root).hooks.map(h => h.enabled), [false, false, false]);
});

test('範例 HK-MYBATIS-01：違規、ADF-ALLOW 例外、異動清單與專案外參數', t => {
  const root = project(t, {rows: null});
  sampleInstall(root, ['HK-MYBATIS-01']);
  const script = path.join(root, 'tools/adf/hooks/mybatis-dollar.mjs');
  const exec = (args = [], env = {}) => spawnSync(process.execPath, [script, ...args], {cwd: root, encoding: 'utf8', env: {...process.env, ADF_CHANGED_FILES: '', ADF_RESULT: '', ...env}});
  write(root, 'src/m/A.xml', '<mapper namespace="a">\n<!-- ADF-ALLOW DEV-SEC-SQL-001-R3: SortWhitelist -->\nORDER BY ${sort}\nWHERE n LIKE \'%${kw}%\'\n</mapper>\n');
  write(root, 'src/m/beans.xml', '<beans>${x}</beans>\n');
  let r = exec();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /src\/m\/A\.xml:4/);
  assert.doesNotMatch(r.stdout, /A\.xml:3|beans/);
  write(root, 'changed.txt', 'src/m/beans.xml\nsrc/gone.xml\n');
  assert.equal(exec([], {ADF_CHANGED_FILES: path.join(root, 'changed.txt')}).status, 0);
  assert.equal(exec(['../..']).status, 2);
});

test('module-check：DRAFT 範例不影響既有結案預檢', t => {
  const root = project(t, {rows: null});
  sampleInstall(root, [], {all: true});
  const c = gate(root);
  assert.equal(g13(c).state, 'PASS');
  assert.deepEqual(codes(c.findings).filter(x => !x.startsWith('INFO')), []);
  // validate 檢查的條件：範例 hooks.md 本身可解析且沒有格式問題
  assert.deepEqual(parseHooks(read(repo, 'skills/adf-project-install/assets/hooks/standards/hooks.md')).problems, []);
});

test('module-check CLI --gate --no-rerun-hooks：唯讀預檢不執行 Hook、不寫紀錄，G-13 依既有紀錄（adf-ask 使用）', t => {
  const root = project(t, {m: {status: {'development.backend': 'done', 'development.frontend': 'not_applicable'}}, rows: [
    row('HK-CMD-01', 'after:development.backend', {cmd: 'tools/check.mjs fail'}),
  ]});
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '../skills/adf-project-install/scripts/module-check.mjs');
  const rec = path.join(root, 'modules/a/verification/hooks.md');
  const before = fs.existsSync(rec) ? fs.readFileSync(rec, 'utf8') : null;
  const res = spawnSync(process.execPath, [cli, path.join(root, 'modules/a'), '--project', root, '--gate', '--no-rerun-hooks', '--json'], {encoding: 'utf8', windowsHide: true});
  const out = JSON.parse(res.stdout);
  const g = out.gate.gates.find(x => x.id === 'G-13');
  assert.ok(!g.reasons.some(x => /已重新執行/.test(x)), g.reasons.join('；'));
  assert.equal(fs.existsSync(rec) ? fs.readFileSync(rec, 'utf8') : null, before);
  assert.ok(!fs.existsSync(path.join(root, '.adf/hook-logs')));
  // 不加 --no-rerun-hooks 時照常重新執行
  const full = JSON.parse(spawnSync(process.execPath, [cli, path.join(root, 'modules/a'), '--project', root, '--gate', '--json'], {encoding: 'utf8', windowsHide: true}).stdout);
  assert.ok(full.gate.gates.find(x => x.id === 'G-13').reasons.some(x => /HK-CMD-01 已重新執行：FAIL/.test(x)));
});

test('流程型 Hook 通過後程式又變更：run 要求重做、H-05 提示、G-13 交 Human；只提交、換行或改文件不算', {skip: skipGit}, t => {
  const root = project(t, {rows: [row('HK-REVIEW-01', 'before:test_generation', {flow: 'hooks/flow.md'}), row('HK-DBA-01', 'before:design', {flow: 'hooks/flow.md'}),
    row('HK-BE-01', 'after:development.backend', {flow: 'hooks/flow.md'})]});
  write(root, 'src/old.java', 'old\n');
  gitRun(root, 'init', '-q'); gitRun(root, 'add', '-A'); gitRun(root, 'commit', '-q', '-m', 'base');
  const base = gitRun(root, 'rev-parse', 'HEAD');
  write(root, 'modules/a/manifest.yaml', manifest({base, status: {design: 'done', 'development.backend': 'done', 'development.frontend': 'done', test_generation: 'done'}}));
  write(root, 'src/問卷.java', 'a < b\n');
  gitRun(root, 'mv', 'src/old.java', 'src/renamed.java');
  const rec = id => recordHook({project: root, module: 'modules/a', hook: id, result: 'PASS', evidence: '審查通過'});
  ['HK-REVIEW-01', 'HK-DBA-01', 'HK-BE-01'].forEach(rec);
  const h05 = () => checkModule(path.join(root, 'modules/a'), {project: root}).findings.filter(f => f.code === 'H-05');
  const again = () => run(root, {at: 'before:test_generation'});
  assert.deepEqual([h05().length, again().exit], [0, 0]);
  // 提交、改文件、改 Module Artifact、CRLF 都不是程式變更
  gitRun(root, 'add', '-A'); gitRun(root, 'commit', '-q', '-m', 'work');
  write(root, 'modules/a/verification/test-cases.md', '# TC\n'); write(root, 'docs/x.md', '# x\n'); write(root, 'src/問卷.java', 'a < b\r\n');
  assert.deepEqual([h05().length, again().exit], [0, 0]);
  // 新增檔案：審查過期；after:development.backend 不計另一端之後新增的檔案；before:design 與程式無關
  write(root, 'src/new.jsx', 'x\n');
  assert.deepEqual(h05().map(f => f.id), ['HK-REVIEW-01']);
  // 修改審查過的檔案，提交後仍偵測得到
  fs.rmSync(path.join(root, 'src/new.jsx')); write(root, 'src/問卷.java', 'a <= b\n');
  gitRun(root, 'add', '-A'); gitRun(root, 'commit', '-q', '-m', 'late');
  assert.deepEqual(h05().map(f => f.id).sort(), ['HK-BE-01', 'HK-REVIEW-01']);
  assert.match(h05()[0].message, /REVIEW_REQUIRED.*src\/問卷\.java/);
  const r = again();
  assert.deepEqual([r.exit, r.results[0].result], [3, 'NOT_RUN']);
  assert.match(r.results[0].message, /後又變更 src\/問卷\.java/);
  const g = g13(gate(root));
  assert.equal(g.state, 'HUMAN');
  assert.ok(g.reasons.some(x => /HK-REVIEW-01 通過後又變更 src\/問卷\.java/.test(x)));
  // 重新審查後恢復
  rec('HK-REVIEW-01');
  assert.deepEqual([h05().map(f => f.id), again().exit], [['HK-BE-01'], 0]);
  // 舊版紀錄沒有程式狀態：不誤報，結案時說明無法判斷
  fs.rmSync(path.join(root, '.adf/hook-logs'), {recursive: true});
  assert.deepEqual([h05().length, again().exit], [0, 0]);
  assert.ok(g13(gate(root)).reasons.some(x => /HK-REVIEW-01.*無法判斷之後是否又修改程式/.test(x)));
});

test('派工當下仍有效的流程型 Hook 不必重做；程式變更後要重做', {skip: skipGit}, t => {
  const root = project(t, {rows: [row('HK-REVIEW-01', 'before:test_generation', {flow: 'hooks/flow.md'})]});
  gitRun(root, 'init', '-q'); gitRun(root, 'add', '-A'); gitRun(root, 'commit', '-q', '-m', 'base');
  const text = manifest({base: gitRun(root, 'rev-parse', 'HEAD'), status: {test_generation: 'done'}});
  write(root, 'modules/a/manifest.yaml', text);
  write(root, 'src/a.java', '1\n');
  recordHook({project: root, module: 'modules/a', hook: 'HK-REVIEW-01', result: 'PASS', evidence: 'x'});
  const dir = path.join(root, 'modules/a'), m = parseYaml(text), since = '9999-01-01T00:00:00.000Z';
  const miss = () => missingHooks({root, moduleDir: dir, manifest: m, stage: 'verification.test_generation', since, valid: validFlowHooks(root, dir, m)}).map(x => x.hook);
  assert.deepEqual(miss(), []);
  write(root, 'src/a.java', '2\n');
  assert.deepEqual(miss(), ['HK-REVIEW-01']);
});
