// 基準切換（skills/adf-project-install/scripts/baseline-cutover.mjs）與 module-check 的 B-01～B-06、G-18，依 core/module-format.md 第 18 節。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {BASELINE_FIELDS, B_CODES, AUTHORITY, CUTOVER_STATUS, baselineChecks, setBaselineText, planCutover, applyCutover, statusOf} from '../skills/adf-project-install/scripts/baseline-cutover.mjs';
import {checkModule, parseYaml} from '../skills/adf-project-install/scripts/module-check.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/baseline-cutover.mjs');
const template = fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/manifest.yaml'), 'utf8');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const sh = (cwd, ...args) => spawnSync('git', args, {cwd, encoding: 'utf8', windowsHide: true});

const LB = `# Legacy Behavior\n\n## 行為清單\n\n| ID | 入口 | 類別 | 行為 | 證據位置 | 確定度 | 風險 | 規則 |\n|---|---|---|---|---|---|---|---|\n| LB-001 | 查詢 | 查詢 | 空白不加條件 | a:1 | CONFIRMED | NORMAL | BR-001 |\n`;
const LB_HIGH = LB + '| LB-002 | 查詢 | 交易 | 失敗回滾 | a:2 | CONFIRMED | HIGH | |\n';
const CMP = `# Result Comparison\n\n## 差異清單\n\n| TC | LB | 面向 | 欄位 | Legacy | Target | 分類 | 依據 | 處理 |\n|---|---|---|---|---|---|---|---|---|\n| TC-001 | LB-001 | 畫面 | name | A | A | PASS | — | — |\n`;

// 移轉中的 Module：MIGRATION Work Item、基準仍是 LEGACY／PENDING；lb 與 cmp 決定 G-08
function manifest(name, {wi = 'WI-001', type = 'MIGRATION', intents = ['FEATURE'], baseline = 'legacy'} = {}) {
  let m = template.replace(/CHANGE_ME/g, name).replace(`id: ${name}\n  type`, `id: ${wi}\n  type`)
    .replace('  origin: NEW', '  origin: MIGRATION').replace('  type: NEW', `  type: ${type}`).replace('    - FEATURE', intents.map(i => `    - ${i}`).join('\n'))
    .replace('    comparison: not_applicable', '    comparison: done');
  if (baseline === 'legacy') m = m.replace('    authority: APPROVED_BASELINE', '    authority: LEGACY').replace('      status: NOT_APPLICABLE', '      status: PENDING');
  if (baseline === 'none') m = m.replace(/  baseline:\n(?: {4}.*\n| {6}.*\n)+/, '');
  return m;
}

function project(t, mods = {order: {}}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-baseline-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, '.adf/migration.json', '{"status":"verified"}');
  for (const [name, o] of Object.entries(mods)) {
    write(root, `modules/${name}/manifest.yaml`, manifest(name, o));
    if (o.lb !== false) write(root, `modules/${name}/analysis/legacy-behavior.md`, o.lb ?? LB);
    if (o.cmp !== false) write(root, `modules/${name}/verification/comparison.md`, o.cmp ?? CMP);
  }
  return root;
}
const mod = (root, m = 'order') => path.join(root, 'modules', m);
const readManifest = (root, m = 'order') => parseYaml(fs.readFileSync(path.join(mod(root, m), 'manifest.yaml'), 'utf8'));
const check = (root, m = 'order', o = {}) => checkModule(mod(root, m), {project: root, git: false, gate: true, ...o});
const codes = (r, p = 'B-') => r.findings.filter(f => f.code.startsWith(p)).map(f => f.code);
const g18 = r => r.gate.gates.find(g => g.id === 'G-18');
const BY = {by: '王小明', legacyRef: 'legacy-v1.0', note: null};

test('範本、欄位表與代碼：manifest 範本含全部 BASELINE_FIELDS，預設是 NEW 的 APPROVED_BASELINE', () => {
  const m = parseYaml(template);
  for (const f of BASELINE_FIELDS) assert.notEqual(f.path.reduce((x, k) => x?.[k], m.module.baseline), undefined, f.name);
  assert.deepEqual([m.module.baseline.authority, m.module.baseline.cutover.status], ['APPROVED_BASELINE', 'NOT_APPLICABLE']);
  assert.deepEqual(Object.keys(B_CODES), ['B-01', 'B-02', 'B-03', 'B-04', 'B-05', 'B-06']);
  assert.deepEqual([AUTHORITY, CUTOVER_STATUS], [['LEGACY', 'APPROVED_BASELINE'], ['NOT_APPLICABLE', 'PENDING', 'CUTOVER_DONE']]);
});

test('舊 Module 沒有 module.baseline：沒有任何 B-* 與 M-01 提示，G-18 不適用', t => {
  const root = project(t, {order: {baseline: 'none', type: 'NEW'}});
  const r = check(root);
  assert.deepEqual(codes(r), []);
  assert.equal(r.findings.filter(f => f.code === 'M-01').length, 0);
  assert.equal(g18(r).state, 'NOT_APPLICABLE');
});

test('新 Module（NEW 預設）：G-18 不適用；移轉中（LEGACY／PENDING）：G-18 通過並說明基準仍是 Legacy', t => {
  assert.equal(g18(check(project(t, {order: {baseline: 'default', type: 'NEW'}}))).state, 'NOT_APPLICABLE');
  const r = check(project(t));
  assert.equal(g18(r).state, 'PASS');
  assert.match(g18(r).reasons[0], /尚未切換.*Legacy/);
});

test('B-01／B-05：欄位不完整或值不合法為 ERROR 並阻擋；authority 與 status 矛盾為 B-05', t => {
  const root = project(t);
  const f = path.join(mod(root), 'manifest.yaml');
  const base = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, base.replace('    authority: LEGACY', '    authority: OLD'));
  let r = check(root);
  assert.deepEqual(codes(r), ['B-01']);
  assert.equal(g18(r).state, 'BLOCKED');
  assert.ok(!r.gate.gates.find(g => g.id === 'G-01').reasons.join().includes('B-0'), 'B-* 由 G-18 判定，不併入 G-01');
  fs.writeFileSync(f, base.replace('      note: null\n', ''));
  assert.match(check(root).findings.find(x => x.code === 'B-01').message, /cutover\.note 缺少/);
  fs.writeFileSync(f, base.replace('    authority: LEGACY', '    authority: APPROVED_BASELINE'));
  r = check(root);
  assert.deepEqual(codes(r), ['B-05']);
  assert.equal(g18(r).state, 'BLOCKED');
});

test('setBaselineText：取代或新增 module.baseline，保留其他內容與註解，結果可解析', () => {
  const b = {authority: 'APPROVED_BASELINE', cutover: {status: 'CUTOVER_DONE', work_item: 'WI-001', decided_by: '王小明', decided_at: '2026-12-21T01:02:03Z', ref: 'abc123', legacy_ref: 'v1.0', legacy_disposition: 'RETIRED', note: '含 "引號" 與 # 井號'}};
  const out = setBaselineText(template.replace(/CHANGE_ME/g, 'x'), b);
  const m = parseYaml(out);
  assert.equal(m.module.baseline.cutover.decided_by, '王小明');
  assert.equal(m.module.baseline.cutover.note, "含 '引號' 與 # 井號");
  assert.equal(m.module.baseline.cutover.legacy_disposition, 'RETIRED');
  assert.equal(m.work_item.id, 'x');
  assert.ok(out.includes('# - RETROFIT_VERIFY（已移轉、Legacy 仍在，只驗證）：'), '範本下方的註解不動');
  assert.equal(out.match(/^ {2}baseline:/gm).length, 1);
  // 沒有 baseline 的舊 manifest：接在 module: 區塊最後
  const old = manifest('x', {baseline: 'none'});
  const added = setBaselineText(old, b);
  assert.deepEqual(Object.keys(parseYaml(added).module), ['id', 'name', 'origin', 'baseline']);
  assert.equal(setBaselineText(added, b), added, '重複寫入結果相同');
});

test('plan：缺少 --by／legacy_ref、G-08 阻擋或待確認、Work Item 不是 MIGRATION 都不能切換', async t => {
  const root = project(t, {a: {}, blocked: {lb: false, cmp: false}, high: {lb: LB_HIGH}, change: {type: 'CHANGE'}});
  const p = Object.fromEntries((await planCutover(root, ['a', 'blocked', 'high', 'change'], {...BY, note: 'x'})).map(x => [x.module, x]));
  assert.equal(p.a.ok, true);
  assert.equal(p.blocked.ok, false);
  assert.match(p.blocked.problems.join(), /G-08 阻擋/);
  assert.equal(p.high.ok, true, '有 note 時 G-08 待確認可以切換');
  assert.equal(p.high.human, true);
  assert.match(p.change.problems.join(), /不是 MIGRATION 或 RETROFIT_VERIFY/);
  const noNote = (await planCutover(root, ['high'], BY))[0];
  assert.match(noNote.problems.join(), /G-08 待 Human 確認.*--note/);
  const noBy = (await planCutover(root, ['a'], {legacyRef: 'v1'}))[0];
  assert.match(noBy.problems.join(), /缺少 --by/);
  const noRef = (await planCutover(root, ['a'], {by: 'x'}))[0];
  assert.match(noRef.problems.join(), /缺少 --legacy-ref/);
  const badDisp = (await planCutover(root, ['a'], {...BY, disposition: 'GONE'}))[0];
  assert.match(badDisp.problems.join(), /--legacy-disposition/);
});

test('apply：寫入 module.baseline，其他欄位不變；之後 G-18 通過，不能重複切換', async t => {
  const root = project(t);
  sh(root, 'init', '-q'); sh(root, 'config', 'user.email', 'a@b.c'); sh(root, 'config', 'user.name', 'a');
  sh(root, 'add', '.'); sh(root, 'commit', '-qm', 'init');
  const head = sh(root, 'rev-parse', 'HEAD').stdout.trim();
  const before = readManifest(root);
  const r = await applyCutover(root, ['order'], {...BY, disposition: 'RETIRED'});
  assert.deepEqual(r.written, ['order']);
  const after = readManifest(root);
  const {baseline: b, ...rest} = after.module;
  assert.deepEqual(rest, (({baseline, ...x}) => x)(before.module));
  assert.deepEqual([after.work_item, after.status, after.review], [before.work_item, before.status, before.review]);
  assert.deepEqual([b.authority, b.cutover.status, b.cutover.work_item, b.cutover.decided_by, b.cutover.ref, b.cutover.legacy_ref, b.cutover.legacy_disposition], ['APPROVED_BASELINE', 'CUTOVER_DONE', 'WI-001', '王小明', head, 'legacy-v1.0', 'RETIRED']);
  assert.match(b.cutover.decided_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  const c = check(root);
  assert.deepEqual(codes(c), []);
  assert.equal(g18(c).state, 'PASS');
  assert.match(g18(c).reasons[0], /王小明 切換為 APPROVED_BASELINE/);
  assert.equal(c.gate.gates.find(g => g.id === 'G-08').state, 'PASS', '結案 Work Item 仍照常比對');
  const again = (await planCutover(root, ['order'], BY))[0];
  assert.equal(again.ok, false);
  assert.match(again.problems.join(), /已是 APPROVED_BASELINE/);
});

test('apply --all 全部通過才寫入，任何一個不通過就一個都不寫', async t => {
  const root = project(t, {a: {}, b: {lb: false, cmp: false}});
  const text = m => fs.readFileSync(path.join(mod(root, m), 'manifest.yaml'), 'utf8');
  const before = [text('a'), text('b')];
  const r = await applyCutover(root, ['a', 'b'], {...BY, note: '無版控'});
  assert.deepEqual(r.written, []);
  assert.deepEqual([text('a'), text('b')], before);
  const ok = await applyCutover(root, ['a'], {...BY, note: '無版控'});
  assert.deepEqual(ok.written, ['a']);
  assert.equal(readManifest(root, 'a').module.baseline.cutover.ref, null, '沒有版控時 ref 為 null，note 說明原因');
});

test('已切換後：B-02 缺少切換資訊、B-03 沒有 legacy_ref、B-04 又開 MIGRATION、結案 Work Item 的 G-08 被阻擋', async t => {
  const root = project(t);
  const f = path.join(mod(root), 'manifest.yaml');
  await applyCutover(root, ['order'], {by: '王小明', note: '舊程式在其他 repo，無版控'});
  assert.deepEqual(codes(check(root)), [], 'ref 與 legacy_ref 為空但 note 已說明：B-02、B-03 不回報');
  const done = fs.readFileSync(f, 'utf8');
  // note 也空白：ref、legacy_ref 都沒有說明
  fs.writeFileSync(f, done.replace(/note: ".*"/, 'note: null'));
  let r = check(root);
  assert.deepEqual(codes(r).sort(), ['B-02', 'B-03']);
  assert.equal(g18(r).state, 'BLOCKED');
  // 切換後又開 MIGRATION Work Item（cutover.work_item 是 WI-001）
  fs.writeFileSync(f, done.replace('work_item:\n  id: WI-001', 'work_item:\n  id: WI-002'));
  r = check(root);
  assert.deepEqual(codes(r), ['B-04']);
  assert.equal(g18(r).state, 'HUMAN');
  assert.match(g18(r).reasons[0], /WI-001 切換為 APPROVED_BASELINE.*改開 CHANGE/);
  // 同一個 Work Item 是 CHANGE 時不回報
  fs.writeFileSync(f, done.replace('work_item:\n  id: WI-001', 'work_item:\n  id: WI-002').replace('  type: MIGRATION', '  type: CHANGE'));
  assert.deepEqual(codes(check(root)), []);
  // 結案 Work Item 的 G-08 被阻擋（比對檔被刪除）：G-18 阻擋
  fs.writeFileSync(f, done);
  fs.rmSync(path.join(mod(root), 'verification/comparison.md'));
  r = check(root);
  assert.equal(r.gate.gates.find(g => g.id === 'G-08').state, 'BLOCKED');
  assert.equal(g18(r).state, 'BLOCKED');
  assert.match(g18(r).reasons.join(), /G-08 被阻擋/);
});

test('B-06：切換後 comparison.md 與切換 commit 不同（需要版控）', async t => {
  const root = project(t);
  sh(root, 'init', '-q'); sh(root, 'config', 'user.email', 'a@b.c'); sh(root, 'config', 'user.name', 'a');
  sh(root, 'add', '.'); sh(root, 'commit', '-qm', 'init');
  await applyCutover(root, ['order'], BY);
  assert.deepEqual(codes(checkModule(mod(root), {project: root, gate: true})), []);
  fs.appendFileSync(path.join(mod(root), 'verification/comparison.md'), '\n| TC-002 | LB-001 | 畫面 | name | A | B | MIGRATION_DEFECT | — | — |\n');
  const r = checkModule(mod(root), {project: root, gate: true});
  assert.deepEqual(codes(r), ['B-06']);
  assert.equal(r.gate.gates.find(g => g.id === 'G-18').state, 'HUMAN');
  assert.deepEqual(codes(checkModule(mod(root), {project: root, git: false, gate: true})), [], '--no-git 時不比對');
});

test('statusOf 與 baselineChecks：沒有 module.baseline 的 MIGRATION Module 視為 LEGACY，可以切換並寫入', async t => {
  const root = project(t, {old: {baseline: 'none'}, fresh: {baseline: 'default', type: 'NEW'}});
  const s = Object.fromEntries((await statusOf(root)).map(x => [x.module, x]));
  assert.equal(s.old.declared, false);
  assert.equal(s.fresh.status, 'NOT_APPLICABLE');
  assert.equal((await planCutover(root, ['old'], {...BY, note: '無版控'}))[0].ok, true);
  assert.match((await planCutover(root, ['fresh'], BY))[0].problems.join(), /不是 MIGRATION|已是 APPROVED_BASELINE/);
  await applyCutover(root, ['old'], {...BY, note: '無版控'});
  assert.equal(readManifest(root, 'old').module.baseline.authority, 'APPROVED_BASELINE');
  assert.deepEqual(baselineChecks({dir: mod(root, 'old'), manifest: readManifest(root, 'old'), gitEnabled: false}).findings, []);
});

test('CLI：status／plan／apply 的輸出與 exit code', t => {
  const root = project(t, {a: {}, b: {}, c: {lb: false, cmp: false}});
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], {encoding: 'utf8', env: {...process.env, ADF_YES: ''}, windowsHide: true});
  let r = run('status', root, '--json');
  const s = JSON.parse(r.stdout);
  assert.deepEqual([r.status, s.total, s.pending, s.cutover_done], [0, 3, 3, 0]);
  r = run('plan', root, '--all', '--by', '王小明', '--legacy-ref', 'v1', '--note', '無版控');
  assert.equal(r.status, 1, 'c 不符前置條件');
  assert.match(r.stdout, /c  不可切換/);
  assert.match(r.stdout, /一個都不寫入/);
  r = run('apply', root, '--module', 'a', '--by', '王小明', '--legacy-ref', 'v1', '--note', '無版控');
  assert.equal(r.status, 1, '沒有 --yes 且 stdin 沒有確認：不寫入');
  assert.equal(readManifest(root, 'a').module.baseline.cutover.status, 'PENDING');
  r = run('apply', root, '--module', 'a', '--by', '王小明', '--legacy-ref', 'v1', '--note', '無版控', '--yes');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /已寫入 1 個 Module/);
  assert.equal(readManifest(root, 'a').module.baseline.cutover.status, 'CUTOVER_DONE');
  r = run('status', root);
  assert.match(r.stdout, /已切換 1／3/);
  assert.equal(run('plan', root).status, 2);
  assert.equal(run('apply', path.join(root, 'nope'), '--all').status, 2);
});
