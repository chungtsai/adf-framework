// 專案導引（skills/adf-project-install/scripts/guidance.mjs）與 module-check 的 I-*、G-17，依 core/module-format.md 第 16 節。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseGuidance, loadGuidance, listGuidance, recordGuide, readRecords, guidanceChecks, samplePlan, sampleInstall, samples, positions, hashText, I_CODES, GUIDE_FIELDS} from '../skills/adf-project-install/scripts/guidance.mjs';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';
import {buildInventory} from '../skills/adf-project-install/scripts/rule-inventory.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/guidance.mjs');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const read = (r, p) => fs.readFileSync(path.join(r, p), 'utf8');
const skipGit = spawnSync('git', ['--version'], {windowsHide: true}).status !== 0;
const gitRun = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {cwd, encoding: 'utf8', windowsHide: true});
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

const TEMPLATE = read(repo, 'skills/adf-feature-init/assets/manifest.yaml');
/** manifest：status 以 {葉節點: 值} 覆寫，例如 {analysis: 'done'} */
function manifest({type = 'MIGRATION', base = null, status = {}} = {}) {
  let m = TEMPLATE.replace(/CHANGE_ME/g, 'x').replace('  type: NEW', `  type: ${type}`).replace('  id: x\n  type', '  id: WI-001\n  type')
    .replace('base_ref: null', `base_ref: ${base ?? 'null'}`);
  const i = m.indexOf('\nstatus:');
  let head = m.slice(0, i), st = m.slice(i);
  for (const [k, v] of Object.entries(status)) st = st.replace(new RegExp(`^(\\s+)${k}: \\S+`, 'm'), `$1${k}: ${v}`);
  return head + st;
}
const HEAD = `| ${GUIDE_FIELDS.map(f => f.name).join(' | ')} |\n|${GUIDE_FIELDS.map(() => '---').join('|')}|\n`;
const guidanceMd = (rows, status = 'APPROVED') => `---\nstatus: ${status}\n---\n# 專案導引\n\n## 導引清單\n\n${HEAD}${rows.map(r => `| ${r.join(' | ')} |`).join('\n')}\n`;
// [導引, 位置, 啟用, 逐項回應, 適用 Skill, 適用, 內容, 說明]
const row = (id, pos, {enabled = 'Y', respond = 'Y', skills = '—', applies = '全部', content = 'guidance/a.md'} = {}) => [id, pos, enabled, respond, skills, applies, content, '說明'];
const LEGACY = row('GD-LEGACY-01', 'before:analysis', {skills: 'adf-legacy-analysis', applies: 'MIGRATION'});
const REQ = '# R\n\n| ID | 名稱 | Status |\n|---|---|---|\n| REQ-001 | 需求 | APPROVED |\n';

function project(t, {rows = [LEGACY], status = 'APPROVED', m = {}, content = '# 追查重點\n\n追到 DateUtil 時確認轉換。\n'} = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adf-guidance-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, '.adf/migration.json', '{"status":"verified"}');
  write(root, 'modules/a/manifest.yaml', manifest(m));
  write(root, 'modules/a/spec/requirements.md', REQ);
  write(root, 'standards/guidance/a.md', content);
  if (rows) write(root, 'standards/guidance.md', guidanceMd(rows, status));
  return root;
}
const codes = r => r.findings.filter(f => f.code.startsWith('I-')).map(f => `${f.code}:${f.level}`);
const gate = (root, opts = {}) => checkModule(path.join(root, 'modules/a'), {project: root, gate: true, rerunHooks: false, git: false, ...opts});
const g17 = r => r.gate.gates.find(g => g.id === 'G-17');

test('位置只允許 before:<階段>；格式錯誤回報 I-01／I-02', t => {
  assert.ok(positions().includes('before:analysis') && positions().includes('before:test_generation'));
  assert.ok(!positions().some(p => p.startsWith('after:') || p === 'before:completion'));
  const root = project(t, {rows: [
    row('GD-A-01', 'after:analysis'), row('GD-A-01', 'before:analysis'), row('bad', 'before:analysis'),
    row('GD-B-01', 'before:analysis', {enabled: 'X', applies: 'FOO'}), row('GD-C-01', 'before:design', {skills: 'adf-legacy-analysis'}),
    row('GD-D-01', 'before:analysis', {content: 'other/a.md'}), row('GD-E-01', 'before:analysis', {content: 'guidance/none.md'}),
    row('GD-F-01', 'before:analysis', {content: 'guidance/../a.md'}),
  ]});
  const g = loadGuidance(root);
  const msgs = g.problems.map(p => `${p.code} ${p.id} ${p.message}`).join('\n');
  assert.match(msgs, /I-01 GD-A-01 位置「after:analysis」/);
  assert.match(msgs, /I-01 GD-A-01 GD-A-01 重複登記/);
  assert.match(msgs, /I-01 bad /);
  assert.match(msgs, /I-01 GD-B-01 「啟用」只能是 Y 或 N/);
  assert.match(msgs, /I-01 GD-B-01 「適用」的「FOO」/);
  assert.match(msgs, /I-01 GD-C-01 「適用 Skill」的「adf-legacy-analysis」不屬於 design/);
  assert.match(msgs, /I-02 GD-D-01 .*必須在 standards\/guidance\//);
  assert.match(msgs, /I-02 GD-E-01 找不到內容檔/);
  assert.match(msgs, /I-02 GD-F-01 .*不可含 \.\./);
  const r = gate(root);
  assert.ok(codes(r).includes('I-01:ERROR') && codes(r).includes('I-02:ERROR'));
  assert.equal(g17(r).state, 'BLOCKED');
  assert.ok(!r.gate.gates.find(x => x.id === 'G-01').reasons.some(x => /I-0/.test(x)), 'I-* 不計入 G-01');
});

test('沒有 guidance.md 或不是 APPROVED 時 G-17 為 NOT_APPLICABLE，結果與沒有導引相同', t => {
  const none = project(t, {rows: null});
  const r = gate(none);
  assert.deepEqual(codes(r), []);
  assert.equal(g17(r).state, 'NOT_APPLICABLE');
  const draft = project(t, {status: 'DRAFT'});
  const d = gate(draft);
  assert.deepEqual(codes(d), ['I-08:INFO']);
  assert.equal(g17(d).state, 'NOT_APPLICABLE');
  assert.equal(listGuidance({project: draft, module: 'modules/a', at: 'before:analysis'}).guides.length, 0);
  const off = checkModule(path.join(none, 'modules/a'), {project: none, gate: true, rerunHooks: false, git: false, guidance: false});
  assert.deepEqual(r.findings, off.findings);
});

test('list 依位置、啟用、適用 Skill、Work Type 與階段 not_applicable 篩選並印出全文', t => {
  const root = project(t, {rows: [
    LEGACY, row('GD-OFF-01', 'before:analysis', {enabled: 'N'}), row('GD-NEW-01', 'before:analysis', {applies: 'NEW'}),
    row('GD-ALL-01', 'before:analysis', {respond: 'N'}), row('GD-SEC-01', 'before:security'), row('GD-TEST-01', 'before:test_generation'),
  ]});
  const ids = o => listGuidance({project: root, module: 'modules/a', ...o}).guides.map(g => g.id);
  assert.deepEqual(ids({at: 'before:analysis', skill: 'adf-legacy-analysis'}), ['GD-LEGACY-01', 'GD-ALL-01']);
  assert.deepEqual(ids({at: 'before:analysis', skill: 'adf-requirement-analysis'}), ['GD-ALL-01']);
  assert.deepEqual(ids({}), ['GD-LEGACY-01', 'GD-ALL-01', 'GD-TEST-01'], 'security 是 not_applicable、GD-NEW-01 不適用 MIGRATION');
  const l = listGuidance({project: root, module: 'modules/a', at: 'before:analysis', skill: 'adf-legacy-analysis'});
  assert.equal(l.exit, 3);
  assert.deepEqual(l.pending, ['GD-LEGACY-01']);
  assert.match(l.guides[0].text, /DateUtil/);
  assert.throws(() => listGuidance({project: root, at: 'after:analysis'}), /before:<階段>/);
  const out = spawnSync(process.execPath, [cli, 'list', root, '--module', 'modules/a', '--at', 'before:analysis', '--skill', 'adf-legacy-analysis'], {encoding: 'utf8', windowsHide: true});
  assert.equal(out.status, 3);
  assert.match(out.stdout, /==== GD-LEGACY-01（before:analysis、需逐項回應）/);
  assert.match(out.stdout, /追到 DateUtil/);
  assert.match(out.stdout, /guidance\.mjs record 記錄逐項回應：GD-LEGACY-01/);
});

test('record 只新增、由工具計算內容雜湊；I-03／I-04／I-05 與 G-17', t => {
  const root = project(t, {m: {status: {analysis: 'done'}}});
  let r = gate(root);
  assert.deepEqual(codes(r), ['I-03:INFO'], '沒有版控可判斷，I-03 為 INFO');
  assert.equal(g17(r).state, 'PASS');
  assert.throws(() => recordGuide({project: root, module: 'modules/a', guide: 'GD-LEGACY-01', result: 'OK', evidence: 'x'}), /--result/);
  assert.throws(() => recordGuide({project: root, module: 'modules/a', guide: 'GD-LEGACY-01', result: 'APPLIED', evidence: ''}), /--evidence/);
  assert.throws(() => recordGuide({project: root, module: 'modules/a', guide: 'GD-NONE-01', result: 'APPLIED', evidence: 'x'}), /沒有登記/);
  recordGuide({project: root, module: 'modules/a', guide: 'GD-LEGACY-01', result: 'APPLIED', evidence: '只看了一下'});
  const rec = readRecords(path.join(root, 'modules/a'));
  assert.equal(rec.length, 1);
  assert.equal(rec[0].hash, hashText(read(root, 'standards/guidance/a.md')));
  r = gate(root);
  assert.deepEqual(codes(r), ['I-05:WARN'], '沒有引用 ID 或檔案位置');
  assert.equal(g17(r).state, 'HUMAN');
  recordGuide({project: root, module: 'modules/a', guide: 'GD-LEGACY-01', result: 'APPLIED', evidence: 'REQ-009'});
  assert.match(gate(root).findings.find(f => f.code === 'I-05').message, /REQ-009 在本 Module 不存在/);
  recordGuide({project: root, module: 'modules/a', guide: 'GD-LEGACY-01', result: 'APPLIED', evidence: 'REQ-001、DEV-X-001；src/a.java:12'});
  r = gate(root);
  assert.deepEqual(codes(r), []);
  assert.equal(g17(r).state, 'PASS');
  assert.equal(readRecords(path.join(root, 'modules/a')).length, 3, '只新增');
  write(root, 'standards/guidance/a.md', '# 追查重點\n\n新增一條：Trigger 以 TRG_ 開頭。\n');
  r = gate(root);
  assert.deepEqual(codes(r), ['I-04:WARN']);
  assert.equal(g17(r).state, 'HUMAN');
  assert.equal(listGuidance({project: root, module: 'modules/a', at: 'before:analysis'}).exit, 0);
  recordGuide({project: root, module: 'modules/a', guide: 'GD-LEGACY-01', result: 'NOT_APPLICABLE', evidence: '沒有用到共用 Util'});
  r = gate(root);
  assert.deepEqual(codes(r), []);
  assert.equal(g17(r).state, 'HUMAN', 'NOT_APPLICABLE 交 Human 確認');
});

test('I-07 未登記的導引、I-08 DRAFT 內容檔、佔位字與長度上限', t => {
  const root = project(t, {rows: [LEGACY, row('GD-B-01', 'before:analysis', {content: 'guidance/b.md'}), row('GD-C-01', 'before:analysis', {content: 'guidance/c.md'})]});
  write(root, 'standards/guidance/b.md', '---\nstatus: DRAFT\n---\n# b\n');
  write(root, 'standards/guidance/c.md', `# c\n\n<填寫：共用類別>\n${'很長的說明。'.repeat(1500)}\n`);
  recordGuide({project: root, module: 'modules/a', guide: 'GD-LEGACY-01', result: 'APPLIED', evidence: 'REQ-001'});
  fs.appendFileSync(path.join(root, 'modules/a/verification/guidance.md'), '| WI-001 | GD-GONE-01 | before:analysis | APPLIED | abc | — | REQ-001 |\n');
  const r = gate(root);
  const msgs = r.findings.filter(f => f.code.startsWith('I-')).map(f => `${f.code} ${f.message}`).join('\n');
  assert.match(msgs, /I-07 GD-GONE-01 沒有登記/);
  assert.match(msgs, /I-08 GD-B-01 已啟用，但內容檔的 status 是 DRAFT/);
  assert.match(msgs, /I-08 GD-C-01 的內容仍有範例佔位字/);
  assert.match(msgs, /I-08 before:analysis 的導引內容共 \d+ 字，超過 8000 字/);
  assert.deepEqual(listGuidance({project: root, module: 'modules/a', at: 'before:analysis'}).guides.map(g => g.id), ['GD-LEGACY-01', 'GD-C-01'], 'DRAFT 內容檔不生效');
});

test('I-03 與 I-06 比對 base_ref 時的登記檔（有版控）', {skip: skipGit}, t => {
  const root = project(t, {rows: [LEGACY, row('GD-T-01', 'before:test_generation', {skills: 'adf-test-generation'})]});
  gitRun(root, 'init', '-q'); gitRun(root, 'add', '-A'); gitRun(root, 'commit', '-qm', 'base');
  const base = gitRun(root, 'rev-parse', 'HEAD');
  write(root, 'modules/a/manifest.yaml', manifest({base, status: {analysis: 'done'}}));
  let r = checkModule(path.join(root, 'modules/a'), {project: root, gate: true, rerunHooks: false});
  assert.deepEqual(codes(r), ['I-03:WARN'], 'base_ref 時已登記的導引沒有回應為 WARN');
  assert.equal(g17(r).state, 'HUMAN');
  write(root, 'standards/guidance.md', guidanceMd([row('GD-LEGACY-01', 'before:analysis', {respond: 'N', skills: 'adf-legacy-analysis', applies: 'MIGRATION'})]));
  r = checkModule(path.join(root, 'modules/a'), {project: root, gate: true, rerunHooks: false});
  const w = r.findings.filter(f => f.code === 'I-06').map(f => f.message).join('\n');
  assert.match(w, /GD-LEGACY-01 的逐項回應由 Y 改為 N/);
  assert.match(w, /GD-T-01 被刪除/);
  assert.equal(g17(r).state, 'HUMAN');
  write(root, 'standards/guidance.md', guidanceMd([LEGACY], 'DRAFT'));
  r = checkModule(path.join(root, 'modules/a'), {project: root, gate: true, rerunHooks: false});
  assert.match(r.findings.find(f => f.code === 'I-06').message, /status 由 APPROVED 改為 DRAFT/);
  assert.equal(g17(r).state, 'HUMAN');
  fs.rmSync(path.join(root, 'standards/guidance.md'));
  r = checkModule(path.join(root, 'modules/a'), {project: root, gate: true, rerunHooks: false});
  assert.match(r.findings.find(f => f.code === 'I-06').message, /standards\/guidance\.md 被刪除/);
});

test('sample：只列出、dry-run 不寫入、寫入一律 DRAFT 且停用、只新增', t => {
  const root = project(t, {rows: null});
  assert.deepEqual(samples().map(s => s.id), ['GD-LEGACY-01', 'GD-TEST-01']);
  assert.equal(samplePlan(root, []).mode, 'list');
  assert.throws(() => samplePlan(root, ['GD-NONE-01']), /沒有這個範例/);
  const out = spawnSync(process.execPath, [cli, 'sample', root, 'GD-LEGACY-01', '--dry-run'], {encoding: 'utf8', windowsHide: true});
  assert.equal(out.status, 0);
  assert.ok(!fs.existsSync(path.join(root, 'standards/guidance.md')));
  const noTty = spawnSync(process.execPath, [cli, 'sample', root, 'GD-LEGACY-01'], {encoding: 'utf8', input: '', windowsHide: true, env: {...process.env, ADF_YES: ''}});
  assert.equal(noTty.status, 2);
  assert.ok(!fs.existsSync(path.join(root, 'standards/guidance.md')));
  const r = sampleInstall(root, ['GD-LEGACY-01']);
  assert.deepEqual(r.written.sort(), ['standards/guidance.md', 'standards/guidance/legacy-tracing.md']);
  const g = loadGuidance(root);
  assert.equal(g.status, 'DRAFT');
  assert.deepEqual(g.guides.map(x => [x.id, x.enabled, x.draft]), [['GD-LEGACY-01', false, true]]);
  assert.deepEqual(g.problems, []);
  const again = sampleInstall(root, ['GD-LEGACY-01', 'GD-TEST-01']);
  assert.deepEqual(again.written, ['standards/guidance/test-musts.md']);
  assert.equal(again.rows.length, 2, 'guidance.md 已存在時只印出登記列');
  assert.match(read(root, 'standards/guidance.md'), /GD-LEGACY-01/);
  assert.doesNotMatch(read(root, 'standards/guidance.md'), /GD-TEST-01/);
  const noAdf = project(t, {rows: null});
  fs.rmSync(path.join(noAdf, '.adf'), {recursive: true});
  assert.throws(() => sampleInstall(noAdf, ['GD-LEGACY-01']), /尚未安裝 ADF/);
});

test('導引檔不會被當成規範（S-*），rule-inventory 列出升格候選', t => {
  const root = project(t);
  write(root, 'modules/b/manifest.yaml', manifest());
  write(root, 'modules/b/spec/requirements.md', REQ);
  for (const m of ['a', 'b']) recordGuide({project: root, module: `modules/${m}`, guide: 'GD-LEGACY-01', result: 'APPLIED', evidence: 'REQ-001'});
  const r = gate(root);
  assert.deepEqual(r.findings.filter(f => f.code.startsWith('S-')).map(f => f.code), []);
  const inv = buildInventory(root);
  assert.equal(inv.guidanceFile.active, true);
  assert.deepEqual(inv.gaps.guidancePromotionCandidates.map(g => [g.id, g.moduleCount]), [['GD-LEGACY-01', 2]]);
});

test('parseGuidance：表頭別名不接受、缺欄位為 I-01；I_CODES 等級', () => {
  const p = parseGuidance('---\nstatus: APPROVED\n---\n## 導引清單\n\n| 導引 | 位置 |\n|---|---|\n| GD-A-01 | before:analysis |\n');
  assert.match(p.problems[0].message, /缺少必要欄位/);
  assert.equal(parseGuidance('# 沒有表').problems[0].code, 'I-01');
  assert.equal(I_CODES['I-01'].level, 'ERROR');
  assert.equal(I_CODES['I-08'].level, 'INFO');
});

test('guidanceChecks 不使用版控時可直接呼叫', t => {
  const root = project(t, {m: {status: {analysis: 'not_applicable'}}});
  const r = guidanceChecks({root, moduleDir: path.join(root, 'modules/a'), manifest: {work_item: {id: 'WI-001', type: 'MIGRATION'}, status: {analysis: 'not_applicable'}}, gitEnabled: false});
  assert.deepEqual(r.findings, []);
  assert.equal(r.gate.state, 'PASS');
});
