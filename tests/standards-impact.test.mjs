// 規範漂移與影響分析（skills/adf-project-install/scripts/standards-impact.mjs）與 module-check 的 S-*、G-12、G-08。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';
import {standardsAt, cmpVersion, parseApplies, defaultApplies, readStandards, analyzeImpact, moduleState, impactMarkdown, S_CODES} from '../skills/adf-project-install/scripts/standards-impact.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/standards-impact.mjs');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const git = (r, ...a) => { const x = spawnSync('git', a, {cwd: r, encoding: 'utf8'}); assert.equal(x.status, 0, x.stderr); return x.stdout.trim(); };
const hasGit = spawnSync('git', ['--version']).status === 0;

const std = (id, {version = '1.0', status = 'APPROVED', policy = 'REQUIRED', applies} = {}) =>
  `---\nid: ${id}\nversion: ${version}\nstatus: ${status}\nchange_policy: ${policy}\n${applies ? `applies: ${applies}\n` : ''}---\n# ${id}\n\n- **${id}-R1** 規則一\n- **${id}-R2** 規則二\n`;

function manifest({type = 'NEW', stage = 'done', comparison = 'not_applicable', base = 'null', revalidation = '', trigger = '', all = false} = {}) {
  const st = all ? 'done' : 'pending';
  return `module:
  id: m1
  name: 範例
  origin: ${type === 'MIGRATION' ? 'MIGRATION' : 'NEW'}
work_item:
  id: WI-001
  type: ${type}
  intents: []
  title: 範例
  trigger:
${trigger || '    type: USER_REQUIREMENT\n    standards: []'}
  base_ref: ${base}
  changes:
    added: []
    modified: []
    removed: []
behavior:
  change_allowed: true
revalidation:
${revalidation || '  required: false\n  reason: null\n  standards: []'}
status:
  analysis: done
  standards: ${stage}
  design: ${st}
  verification:
    normalization: ${type === 'MIGRATION' ? comparison : 'not_applicable'}
    comparison: ${comparison}
    traceability: ${st}
    acceptance: ${all ? 'passed' : 'pending'}
blockers: []
review:
  status: IN_PROGRESS
`;
}
const stdTable = rows => `# Applicable Standards\n\n| Standard | 版本 | 適用 | 理由 |\n|---|---|---|---|\n${rows.map(r => `| ${r.join(' | ')} |`).join('\n')}\n`;

function project(t, {standards = {}, modules = {}} = {}) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-std-'));
  t.after(() => fs.rmSync(r, {recursive: true, force: true}));
  fs.mkdirSync(path.join(r, 'standards'), {recursive: true});
  write(r, '.adf/migration.json', '{}');
  for (const [p, c] of Object.entries(standards)) write(r, `standards/${p}`, c);
  for (const [m, files] of Object.entries(modules)) for (const [p, c] of Object.entries(files)) write(r, `modules/${m}/${p}`, c);
  return r;
}
const run = (r, m = 'm1', o = {}) => checkModule(path.join(r, 'modules', m), {project: r, hooks: false, secrets: false, git: false, ...o});
const codes = (res, code) => res.findings.filter(f => f.code === code);
const g = (res, id) => res.gate.gates.find(x => x.id === id);

// ---------- 基本函式 ----------
test('cmpVersion compares dotted numbers, accepts a leading v and reports NaN for non-numeric differences', () => {
  assert.equal(cmpVersion('1.0', '1'), 0);
  assert.equal(cmpVersion('v1.1', '1.1'), 0);
  assert.equal(cmpVersion('1.2', '1.10'), -1);
  assert.equal(cmpVersion('2.0', '1.9.9'), 1);
  assert.ok(Number.isNaN(cmpVersion('2024-A', '2024-B')));
});

test('applies defaults: DEV-* all Work Types, MIG-* only MIGRATION; explicit lists and 全部 are parsed', () => {
  assert.deepEqual(defaultApplies('DEV-X-001'), ['NEW', 'CHANGE', 'MIGRATION']);
  assert.deepEqual(defaultApplies('MIG-X-001'), ['MIGRATION']);
  assert.deepEqual([...parseApplies('[NEW, CHANGE]').applies], ['NEW', 'CHANGE']);
  assert.deepEqual([...parseApplies('全部').applies], ['NEW', 'CHANGE', 'MIGRATION']);
  assert.deepEqual(parseApplies('[NEW, BUGFIX]').invalid, ['BUGFIX']);
  assert.equal(parseApplies(undefined).applies, null);
});

test('S_CODES covers S-01 to S-09', () => {
  assert.deepEqual(Object.keys(S_CODES), ['S-01', 'S-02', 'S-03', 'S-04', 'S-05', 'S-06', 'S-07', 'S-08', 'S-09']);
});

test('readStandards reports duplicate IDs (S-01) and invalid frontmatter (S-02), ignoring impact records and hook files', t => {
  const r = project(t, {standards: {
    'development/a.md': std('DEV-A-001'),
    'development/a-copy.md': std('DEV-A-001', {version: '2.0'}),
    'development/b.md': '---\nid: DEV-B-001\nstatus: APPROVED\nchange_policy: SOMETIMES\napplies: [NEW, BUGFIX]\n---\n# DEV-B-001\n',
    'migration/null-empty.md': '# MIG-NULL-001\n說明\n',
    'impact/DEV-A-001-1.0.md': '---\nstandard: DEV-A-001\nversion: 1.0\n---\n# DEV-A-001 影響分析\n',
    'hooks.md': '---\nstatus: DRAFT\n---\n# 專案自訂 Hook\n',
  }});
  const s = readStandards(r);
  assert.ok(['standards/development/a.md', 'standards/development/a-copy.md'].includes(s.map.get('DEV-A-001').file));
  const s01 = s.problems.filter(p => p.code === 'S-01');
  assert.equal(s01.length, 1);
  assert.equal(s01[0].level, 'ERROR');
  const s02 = s.problems.filter(p => p.code === 'S-02').map(p => p.message).join('\n');
  assert.match(s02, /沒有 version/);
  assert.match(s02, /change_policy「SOMETIMES」.*視為 REQUIRED/);
  assert.match(s02, /BUGFIX/);
  assert.match(s02, /MIG-NULL-001.*沒有 frontmatter/);
  assert.doesNotMatch(s02, /影響分析|專案自訂 Hook/);
  assert.equal(s.map.get('DEV-B-001').policy, 'REQUIRED');
});

// ---------- S-03 未評估 ----------
test('S-03: an applicable REQUIRED standard missing from spec/standards.md blocks G-12 once the standards stage is done', t => {
  const r = project(t, {standards: {'d.md': std('DEV-A-001'), 'm.md': std('MIG-A-001')}, modules: {m1: {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([])}}});
  const res = run(r, 'm1', {gate: true});
  const s03 = codes(res, 'S-03');
  assert.equal(s03.length, 1, 'MIG-* does not apply to NEW');
  assert.equal(s03[0].level, 'WARN');
  assert.match(s03[0].message, /DEV-A-001.*退回 adf-standards-applicability/);
  assert.equal(g(res, 'G-12').state, 'BLOCKED');
  assert.equal(res.standards[0].kind, 'unassessed');
});

test('S-03: RECOMMENDED goes to Human; pending stage is INFO; not_applicable stage asks Human', t => {
  const r = project(t, {standards: {'d.md': std('DEV-A-001', {policy: 'RECOMMENDED'})}, modules: {
    m1: {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([])},
    m2: {'manifest.yaml': manifest({stage: 'pending'}), 'spec/standards.md': stdTable([])},
    m3: {'manifest.yaml': manifest({stage: 'not_applicable'})},
  }});
  assert.equal(g(run(r, 'm1', {gate: true}), 'G-12').state, 'HUMAN');
  const pending = run(r, 'm2');
  assert.equal(codes(pending, 'S-03')[0].level, 'INFO');
  assert.match(codes(pending, 'S-03')[0].message, /standards 階段尚未完成/);
  const na = run(r, 'm3', {gate: true});
  assert.match(codes(na, 'S-03')[0].message, /標為不適用/);
  assert.equal(g(na, 'G-12').state, 'HUMAN');
});

test('G-12 passes when the project has no applicable APPROVED standard, and stays HUMAN without a standards/ folder', t => {
  const r = project(t, {standards: {'m.md': std('MIG-A-001'), 'd.md': std('DEV-D-001', {status: 'DRAFT'})}, modules: {m1: {'manifest.yaml': manifest()}}});
  assert.equal(g(run(r, 'm1', {gate: true}), 'G-12').state, 'PASS');
  fs.rmSync(path.join(r, 'standards'), {recursive: true});
  assert.equal(g(run(r, 'm1', {gate: true}), 'G-12').state, 'HUMAN');
});

test('assessing a standard by a sub rule (-R<n>) counts as assessed and compares the parent version', t => {
  const r = project(t, {standards: {'d.md': std('DEV-A-001', {version: '1.1'})}, modules: {m1: {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([['DEV-A-001-R2', 'v1.1', '適用', '']])}}});
  const res = run(r, 'm1', {gate: true});
  assert.equal(codes(res, 'S-03').length, 0);
  assert.equal(codes(res, 'S-04').length, 0);
  assert.equal(g(res, 'G-12').state, 'PASS');
});

// ---------- S-04 版本落差 ----------
test('S-04: version drift of a REQUIRED standard blocks; missing version asks Human; a newer recorded version is an ERROR', t => {
  const r = project(t, {standards: {'a.md': std('DEV-A-001', {version: '1.2'}), 'b.md': std('DEV-B-001', {version: '2.0', policy: 'RECOMMENDED'})}, modules: {
    m1: {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([['DEV-A-001', '1.1', '適用', ''], ['DEV-B-001', '2.0', '不適用', '沒有清單']])},
    m2: {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([['DEV-A-001', '', '適用', ''], ['DEV-B-001', '1.0', '不適用', '沒有清單']])},
    m3: {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([['DEV-A-001', '1.3', '適用', ''], ['DEV-B-001', '2.0', '適用', '']])},
  }});
  const a = run(r, 'm1', {gate: true});
  assert.match(codes(a, 'S-04')[0].message, /依版本 1\.1 評估，規範現行版本為 1\.2/);
  assert.equal(g(a, 'G-12').state, 'BLOCKED');
  const b = run(r, 'm2', {gate: true});
  assert.ok(codes(b, 'S-04').some(f => /沒有記錄評估時的版本/.test(f.message)));
  assert.ok(codes(b, 'S-04').some(f => /DEV-B-001 依版本 1\.0/.test(f.message)), 'drift is checked on 不適用 rows too');
  assert.equal(g(b, 'G-12').state, 'HUMAN');
  const c = run(r, 'm3', {gate: true});
  assert.equal(codes(c, 'S-04')[0].level, 'ERROR');
  assert.equal(g(c, 'G-12').state, 'BLOCKED');
  assert.equal(g(c, 'G-01').state, 'BLOCKED');
});

test('S-05: a MIG-* standard marked 適用 on a NEW module asks Human', t => {
  const r = project(t, {standards: {'m.md': std('MIG-A-001'), 'n.md': std('MIG-N-001', {applies: '[NEW, MIGRATION]'})}, modules: {
    m1: {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([['MIG-A-001', '1.0', '適用', ''], ['MIG-N-001', '1.0', '適用', '']])},
  }});
  const res = run(r, 'm1', {gate: true});
  assert.equal(codes(res, 'S-05').length, 1);
  assert.match(codes(res, 'S-05')[0].message, /MIG-A-001.*不含本 Module 的 NEW/);
  assert.equal(g(res, 'G-12').state, 'HUMAN');
  assert.equal(codes(res, 'S-03').length, 0, 'MIG-N-001 applies to NEW explicitly and is assessed');
});

test('S-02 problems on a relevant standard ask Human; S-01 blocks G-12', t => {
  const r = project(t, {standards: {'a.md': '---\nid: DEV-A-001\nstatus: APPROVED\nchange_policy: REQUIRED\n---\n# DEV-A-001\n', 'b.md': std('DEV-B-001'), 'b2.md': std('DEV-B-001')}, modules: {
    m1: {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([['DEV-A-001', '', '適用', ''], ['DEV-B-001', '1.0', '適用', '']])},
  }});
  const res = run(r, 'm1', {gate: true});
  assert.ok(codes(res, 'S-02').some(f => f.file === 'standards/a.md'));
  assert.equal(codes(res, 'S-01').length, 1);
  assert.equal(g(res, 'G-12').state, 'BLOCKED');
});

// ---------- S-09 ----------
test('S-09: pending revalidation blocks; STANDARD_CHANGE without standards or with unknown IDs is an ERROR', t => {
  const r = project(t, {standards: {'a.md': std('DEV-A-001')}, modules: {
    m1: {'manifest.yaml': manifest({revalidation: '  required: true\n  reason: DEV-A-001 升版\n  standards: [DEV-A-001]'}), 'spec/standards.md': stdTable([['DEV-A-001', '1.0', '適用', '']])},
    m2: {'manifest.yaml': manifest({type: 'CHANGE', trigger: '    type: STANDARD_CHANGE\n    standards: []'}), 'spec/standards.md': stdTable([['DEV-A-001', '1.0', '適用', '']])},
    m3: {'manifest.yaml': manifest({type: 'CHANGE', trigger: '    type: STANDARD_CHANGE\n    standards: [DEV-Z-001, FOO]'}), 'spec/standards.md': stdTable([['DEV-A-001', '1.0', '適用', '']])},
  }});
  const a = run(r, 'm1', {gate: true});
  assert.match(codes(a, 'S-09')[0].message, /revalidation\.required 為 true/);
  assert.equal(g(a, 'G-12').state, 'BLOCKED');
  assert.match(codes(run(r, 'm2'), 'S-09')[0].message, /沒有列出觸發的規範/);
  const c = codes(run(r, 'm3'), 'S-09').map(f => f.message).join('\n');
  assert.match(c, /DEV-Z-001 在專案 standards\/ 中不存在/);
  assert.match(c, /「FOO」不是 DEV-\*／MIG-\* 識別碼/);
});

// ---------- S-07／S-08：比對報告 ----------
const CMP = ({applied = null, diffs = [], basis = true} = {}) => `# Result Comparison

${applied === null ? '' : `## 套用的 Migration Rule\n\n| MIG | 版本 | 來源 |\n|---|---|---|\n${applied.map(a => `| ${a.join(' | ')} |`).join('\n')}\n`}
## 差異清單

| TC | LB | 欄位 | 分類 |${basis ? ' 依據 |' : ''}
|---|---|---|---|${basis ? '---|' : ''}
${diffs.map(d => `| ${d.join(' | ')} |`).join('\n')}
`;
const MIG_MODULE = (cmp, rows, extra = {}) => ({
  'manifest.yaml': manifest({type: 'MIGRATION', comparison: 'done'}),
  'spec/standards.md': stdTable(rows),
  'spec/rules.md': '# Rules\n\n## Migration Rules\n\n| ID | 規則 | Status |\n|---|---|---|\n| MIG-M1-001 | 空白視為 null | DRAFT |\n',
  'analysis/legacy-behavior.md': '# Legacy\n\n| ID | 入口 | 類別 | 行為 | 證據位置 | 確定度 | 風險 |\n|---|---|---|---|---|---|---|\n| LB-001 | 查詢 | 查詢 | 依日期查詢 | a.jsp | CONFIRMED | NORMAL |\n',
  'verification/test-cases.md': '# TC\n\n| ID | Source | Expected Result | Status |\n|---|---|---|---|\n| TC-001 | LB-001 | 一筆 | APPROVED |\n| TC-002 | LB-001 | 一筆 | APPROVED |\n',
  'verification/comparison.md': cmp,
  ...extra,
});

test('S-07: comparison done with an outdated REQUIRED MIG version blocks G-08 and names the stages to rerun', t => {
  const r = project(t, {standards: {'m.md': std('MIG-DATE-001', {version: '1.1'})}, modules: {
    m1: MIG_MODULE(CMP({applied: [['MIG-DATE-001', '1.0', '專案']], diffs: [['TC-001', 'LB-001', 'date', 'PASS', '']]}), [['MIG-DATE-001', '1.1', '適用', '']]),
  }});
  const res = run(r, 'm1', {gate: true});
  const s07 = codes(res, 'S-07');
  assert.equal(s07.length, 1);
  assert.equal(s07[0].level, 'WARN');
  assert.match(s07[0].message, /比對依 MIG-DATE-001 版本 1\.0，規範現行為 1\.1.*adf-result-normalization、adf-result-comparison/);
  assert.equal(g(res, 'G-08').state, 'BLOCKED');
  assert.ok(g(res, 'G-08').reasons.some(x => /MIG-DATE-001 1\.0，現行 1\.1/.test(x)));
});

test('S-07: missing applied table, applicable MIG not applied, unapproved MIG applied', t => {
  const r = project(t, {standards: {'m.md': std('MIG-DATE-001'), 'n.md': std('MIG-NULL-001', {policy: 'RECOMMENDED'}), 'x.md': std('MIG-X-001', {status: 'DRAFT'})}, modules: {
    m1: MIG_MODULE(CMP({diffs: [['TC-001', 'LB-001', 'date', 'PASS', '']]}), [['MIG-DATE-001', '1.0', '適用', '']]),
    m2: MIG_MODULE(CMP({applied: [['MIG-DATE-001', '1.0', '專案']], diffs: []}), [['MIG-DATE-001', '1.0', '適用', ''], ['MIG-NULL-001', '1.0', '適用', '']]),
    m3: MIG_MODULE(CMP({applied: [['MIG-X-001', '1.0', '專案'], ['MIG-M1-001', '—', 'Module']], diffs: []}), [['MIG-DATE-001', '1.0', '不適用', '沒有日期'], ['MIG-NULL-001', '1.0', '不適用', '沒有空值']]),
  }});
  const a = run(r, 'm1', {gate: true});
  assert.match(codes(a, 'S-07')[0].message, /沒有「套用的 Migration Rule」表格/);
  assert.ok(g(a, 'G-08').reasons.some(x => /比對報告沒有記錄套用的 MIG 與版本/.test(x)));
  const b = run(r, 'm2', {gate: true});
  assert.ok(codes(b, 'S-07').some(f => /MIG-NULL-001 在 spec\/standards\.md 標為適用，但沒有列在/.test(f.message)));
  const c = codes(run(r, 'm3'), 'S-07');
  assert.ok(c.some(f => f.level === 'ERROR' && /MIG-X-001 狀態是 DRAFT/.test(f.message)));
  assert.ok(c.some(f => f.level === 'ERROR' && /模組層 MIG-M1-001 狀態是 DRAFT/.test(f.message)));
});

test('S-07 is INFO while the comparison stage is still pending', t => {
  const mod = MIG_MODULE(CMP({applied: [['MIG-DATE-001', '1.0', '專案']]}), [['MIG-DATE-001', '1.1', '適用', '']]);
  mod['manifest.yaml'] = manifest({type: 'MIGRATION', comparison: 'pending'});
  const r = project(t, {standards: {'m.md': std('MIG-DATE-001', {version: '1.1'})}, modules: {m1: mod}});
  assert.equal(codes(run(r), 'S-07')[0].level, 'INFO');
});

test('S-08: APPROVED_BEHAVIOR_CHANGE must cite an APPROVED MIG that the Module marked 適用', t => {
  const r = project(t, {standards: {'m.md': std('MIG-DATE-001'), 'x.md': std('MIG-X-001', {status: 'DRAFT'}), 'o.md': std('MIG-O-001')}, modules: {
    m1: MIG_MODULE(CMP({applied: [['MIG-DATE-001', '1.0', '專案']], diffs: [
      ['TC-001', 'LB-001', 'date', 'APPROVED_BEHAVIOR_CHANGE', 'LB-001'],
      ['TC-002', 'LB-001', 'name', 'APPROVED_BEHAVIOR_CHANGE', 'MIG-X-001'],
    ]}), [['MIG-DATE-001', '1.0', '適用', ''], ['MIG-O-001', '1.0', '不適用', '無'], ['MIG-X-001', '1.0', '不適用', '草案']]),
    m2: MIG_MODULE(CMP({applied: [['MIG-DATE-001', '1.0', '專案']], basis: false, diffs: [['TC-001', 'LB-001', 'date', 'APPROVED_BEHAVIOR_CHANGE']]}), [['MIG-DATE-001', '1.0', '適用', ''], ['MIG-O-001', '1.0', '不適用', '無']]),
    m3: MIG_MODULE(CMP({applied: [['MIG-DATE-001', '1.0', '專案']], diffs: [['TC-001', 'LB-001', 'date', 'APPROVED_BEHAVIOR_CHANGE', 'MIG-O-001'], ['TC-002', 'LB-001', 'date', 'APPROVED_BEHAVIOR_CHANGE', 'MIG-DATE-001']]}), [['MIG-DATE-001', '1.0', '適用', ''], ['MIG-O-001', '1.0', '不適用', '無']]),
  }});
  const a = run(r, 'm1', {gate: true});
  const s08 = codes(a, 'S-08');
  assert.ok(s08.some(f => f.level === 'ERROR' && /TC-001 .*沒有引用 MIG/.test(f.message)));
  assert.ok(s08.some(f => f.level === 'ERROR' && /TC-002 引用的 MIG-X-001 狀態是 DRAFT/.test(f.message)));
  assert.equal(g(a, 'G-08').state, 'BLOCKED');
  assert.match(codes(run(r, 'm2'), 'S-08')[0].message, /沒有「依據」欄/);
  const c = codes(run(r, 'm3'), 'S-08');
  assert.equal(c.length, 1);
  assert.equal(c[0].level, 'WARN');
  assert.match(c[0].message, /MIG-O-001 沒有在 spec\/standards\.md 標為適用/);
});

// ---------- git：NEW_WORK_ONLY 與 S-06 ----------
function gitProject(t, standardsAtBase, moduleFiles) {
  const r = project(t, {standards: standardsAtBase, modules: {m1: moduleFiles}});
  git(r, 'init', '-q'); git(r, 'config', 'user.email', 't@example.com'); git(r, 'config', 'user.name', 't');
  git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base');
  const base = git(r, 'rev-parse', 'HEAD');
  write(r, 'modules/m1/manifest.yaml', fs.readFileSync(path.join(r, 'modules/m1/manifest.yaml'), 'utf8').replace('base_ref: null', `base_ref: ${base}`));
  return r;
}

test('NEW_WORK_ONLY: approved after base_ref is not required; approved before base_ref must be assessed; no base_ref asks Human', {skip: !hasGit}, t => {
  const r = gitProject(t, {'old.md': std('DEV-OLD-001', {policy: 'NEW_WORK_ONLY'})}, {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([])});
  write(r, 'standards/new.md', std('DEV-NEW-001', {policy: 'NEW_WORK_ONLY'}));
  const res = checkModule(path.join(r, 'modules/m1'), {project: r, hooks: false, secrets: false, gate: true});
  const s03 = codes(res, 'S-03');
  assert.equal(s03.find(f => f.id === 'DEV-NEW-001').level, 'INFO');
  assert.match(s03.find(f => f.id === 'DEV-NEW-001').message, /本 Work Item 開始後才核准/);
  assert.equal(s03.find(f => f.id === 'DEV-OLD-001').level, 'WARN');
  assert.equal(g(res, 'G-12').state, 'BLOCKED');
  const noGit = run(r, 'm1', {gate: true});
  assert.ok(codes(noGit, 'S-03').every(f => /沒有版控基準/.test(f.message)));
  assert.equal(g(noGit, 'G-12').state, 'HUMAN');
});

test('NEW_WORK_ONLY drift: a version bump after base_ref is not required, a bump before base_ref is', {skip: !hasGit}, t => {
  const r = gitProject(t, {'a.md': std('DEV-A-001', {version: '1.0', policy: 'NEW_WORK_ONLY'}), 'b.md': std('DEV-B-001', {version: '2.0', policy: 'NEW_WORK_ONLY'})},
    {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([['DEV-A-001', '1.0', '適用', ''], ['DEV-B-001', '1.0', '適用', '']]), 'x.md': ''});
  write(r, 'standards/a.md', std('DEV-A-001', {version: '1.1', policy: 'NEW_WORK_ONLY'}));
  write(r, 'standards/impact/DEV-A-001-1.1.md', '---\nstandard: DEV-A-001\nversion: 1.1\n---\n');
  const res = checkModule(path.join(r, 'modules/m1'), {project: r, hooks: false, secrets: false, gate: true});
  const s04 = codes(res, 'S-04');
  assert.equal(s04.find(f => f.id === 'DEV-A-001').level, 'INFO');
  assert.equal(s04.find(f => f.id === 'DEV-B-001').level, 'WARN');
  assert.equal(g(res, 'G-12').state, 'BLOCKED');
  assert.equal(codes(res, 'S-06').length, 0, 'impact record exists');
});

test('S-06: a standard approved or bumped after base_ref needs standards/impact/<ID>-<version>.md', {skip: !hasGit}, t => {
  const r = gitProject(t, {'a.md': std('DEV-A-001', {status: 'DRAFT'})}, {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([['DEV-A-001', '1.0', '適用', '']])});
  write(r, 'standards/a.md', std('DEV-A-001'));
  write(r, 'standards/b.md', std('DEV-B-001', {policy: 'RECOMMENDED'}));
  const res = checkModule(path.join(r, 'modules/m1'), {project: r, hooks: false, secrets: false, gate: true});
  const s06 = codes(res, 'S-06');
  assert.deepEqual(s06.map(f => f.id).sort(), ['DEV-A-001', 'DEV-B-001']);
  assert.match(s06.find(f => f.id === 'DEV-A-001').message, /改為 APPROVED.*standards\/impact\/DEV-A-001-1\.0\.md/);
  write(r, 'standards/impact/DEV-A-001-1.0.md', '---\nstandard: DEV-A-001\n---\n');
  write(r, 'standards/impact/DEV-B-001-1.0.md', '---\nstandard: DEV-B-001\n---\n');
  assert.equal(codes(checkModule(path.join(r, 'modules/m1'), {project: r, hooks: false, secrets: false}), 'S-06').length, 0);
});

// ---------- 影響分析 ----------
test('moduleState: completed only when every status is done, passed or not_applicable', () => {
  assert.equal(moduleState({status: {a: 'done', b: {status: 'not_applicable', reason: 'x'}, c: {d: 'passed'}}}), 'completed');
  assert.equal(moduleState({status: {a: 'done', b: 'pending'}}), 'in_progress');
});

function impactProject(t) {
  return project(t, {standards: {'a.md': std('DEV-A-001', {version: '1.1'}), 'r.md': std('DEV-R-001', {policy: 'RECOMMENDED'}), 'm.md': std('MIG-DATE-001')}, modules: {
    done1: {'manifest.yaml': manifest({all: true}), 'spec/standards.md': stdTable([['DEV-A-001', '1.0', '適用', '']])},
    wip: {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([['DEV-R-001', '1.0', '適用', '']])},
    ok: {'manifest.yaml': manifest({all: true}), 'spec/standards.md': stdTable([['DEV-A-001', '1.1', '適用', ''], ['DEV-R-001', '1.0', '適用', '']])},
    mig: {'manifest.yaml': manifest({type: 'MIGRATION', comparison: 'done', all: true}), 'spec/standards.md': stdTable([['DEV-A-001', '1.1', '適用', ''], ['DEV-R-001', '1.0', '適用', '']]),
      'verification/comparison.md': CMP({applied: [], diffs: [['TC-001', 'LB-001', 'd', 'MIGRATION_DEFECT', ''], ['TC-002', 'LB-001', 'd', 'PASS', '']]})},
  }});
}

test('analyzeImpact applies the change policy to completed and in-progress Modules', t => {
  const r = impactProject(t);
  const rep = analyzeImpact({project: r, ids: ['DEV-A-001', 'DEV-R-001', 'MIG-DATE-001']});
  const res = (m, s) => rep.modules.find(x => x.module === `modules/${m}`).results.find(x => x.standard === s);
  assert.equal(res('done1', 'DEV-A-001').level, 'ACTION');
  assert.match(res('done1', 'DEV-A-001').action, /建議建立 CHANGE.*STANDARD_CHANGE.*DEV-A-001/);
  assert.equal(res('wip', 'DEV-A-001').level, 'ACTION');
  assert.match(res('wip', 'DEV-A-001').action, /回到最早受影響 Stage 重新驗證（standards）.*revalidation\.required: true/);
  assert.equal(res('done1', 'DEV-R-001').level, 'HUMAN');
  assert.equal(res('ok', 'DEV-A-001').result, '已依現行版本評估');
  assert.equal(res('ok', 'MIG-DATE-001').result, '不適用（Work Type 為 NEW）');
  assert.equal(res('mig', 'MIG-DATE-001').level, 'ACTION');
  assert.deepEqual(res('mig', 'MIG-DATE-001').stages, ['standards', 'normalization', 'comparison']);
  assert.equal(rep.modules.find(x => x.module === 'modules/mig').comparison.MIGRATION_DEFECT, 1);
  assert.equal(rep.exit, 1);
  const md = impactMarkdown(rep, 'MIG-DATE-001', new Date('2026-01-02T00:00:00Z'));
  assert.match(md, /^---\nstandard: MIG-DATE-001\nversion: 1\.0\n/);
  assert.match(md, /## Migration 差異分類/);
  assert.match(md, /\| modules\/mig \| 1 \| 0 \| 1 \|/);
  assert.match(md, /## Human 決策/);
});

test('CLI: exit codes, JSON, --write creates the record once and never overwrites', t => {
  const r = impactProject(t);
  const cmd = (...a) => spawnSync(process.execPath, [cli, r, ...a], {encoding: 'utf8', input: ''});
  const all = cmd();
  assert.equal(all.status, 1, all.stderr);
  assert.match(all.stdout, /\[需處理\] modules\/done1/);
  assert.equal(cmd('--standard', 'DEV-R-001').status, 3);
  const json = JSON.parse(cmd('--standard', 'DEV-A-001', '--json').stdout);
  assert.equal(json.tool, 'adf-standards-impact');
  assert.equal(json.standards[0].impact_exists, false);
  assert.equal(cmd('--write').status, 2, '--write needs --standard');
  assert.equal(cmd('--standard', 'DEV-A-001', '--write').status, 2, 'no TTY and no --yes');
  assert.equal(fs.existsSync(path.join(r, 'standards/impact/DEV-A-001-1.1.md')), false);
  const w = cmd('--standard', 'DEV-A-001', '--write', '--yes');
  assert.match(w.stdout, /已寫入：standards\/impact\/DEV-A-001-1\.1\.md/);
  const before = fs.readFileSync(path.join(r, 'standards/impact/DEV-A-001-1.1.md'), 'utf8');
  assert.match(before, /\| modules\/done1 \| WI-001 \| NEW \| 已完成 \|/);
  assert.match(cmd('--standard', 'DEV-A-001', '--write', '--yes').stdout, /已存在，不覆蓋/);
  assert.equal(fs.readFileSync(path.join(r, 'standards/impact/DEV-A-001-1.1.md'), 'utf8'), before);
  assert.equal(readStandards(r).problems.length, 0, 'impact records are not read as standards');
  assert.equal(cmd('--standard', 'DEV-NOPE-001').status, 2);
});

test('module-check --json includes the standards items', t => {
  const r = impactProject(t);
  const out = spawnSync(process.execPath, [path.join(repo, 'skills/adf-project-install/scripts/module-check.mjs'), path.join(r, 'modules/wip'), '--project', r, '--json', '--no-git'], {encoding: 'utf8'});
  const j = JSON.parse(out.stdout);
  assert.ok(j.standards.some(x => x.code === 'S-03' && x.standard === 'DEV-A-001'));
  assert.ok(j.findings.some(f => f.code === 'S-04' && f.id === 'DEV-R-001') === false, 'DEV-R-001 1.0 is current');
});

test('Hook 與導引登記檔不是規範：frontmatter 有 id 也不產生 S-*，不影響 G-12（舊版範例帶有 id: HOOKS）', {skip: !hasGit}, t => {
  const registry = id => `---\nid: ${id}\nstatus: APPROVED\n---\n# 登記檔\n`;
  const root = project(t, {standards: {'development/a.md': std('DEV-A-001'), 'hooks.md': registry('HOOKS'), 'guidance.md': registry('GUIDANCE')},
    modules: {m1: {'manifest.yaml': manifest(), 'spec/standards.md': stdTable([['DEV-A-001', '1.0', '適用', 'x']])}}});
  assert.deepEqual([...readStandards(root).map.keys()], ['DEV-A-001']);
  const r = run(root, 'm1', {gate: true});
  assert.equal(r.findings.filter(f => f.code.startsWith('S-')).length, 0);
  assert.equal(g(r, 'G-12').state, 'PASS');
  git(root, 'init', '-q'); git(root, 'add', '-A');
  git(root, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'x');
  assert.deepEqual([...standardsAt(root, 'HEAD').keys()], ['DEV-A-001']);
  // 官方範例本身也不再帶 id
  assert.doesNotMatch(fs.readFileSync(path.join(repo, 'skills/adf-project-install/assets/hooks/standards/hooks.md'), 'utf8'), /^id:/m);
});
