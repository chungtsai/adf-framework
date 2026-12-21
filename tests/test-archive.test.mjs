// 測試報告與證據檔封存（skills/adf-project-install/scripts/test-archive.mjs），依 core/module-format.md 12.7。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';
import {T_CODES} from '../skills/adf-project-install/scripts/test-report.mjs';
import {
  HISTORY_FILE, HISTORY_FIELDS, LARGE_EVIDENCE_BYTES,
  archiveCandidates, planArchive, applyArchive, restoreArchive, readHistory, archiveChecks,
} from '../skills/adf-project-install/scripts/test-archive.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/test-archive.mjs');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {cwd, encoding: 'utf8', windowsHide: true});
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}：${r.stderr}`);
  return r.stdout.trim();
};
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');

const manifest = (wi, baseRef) => `module:
  id: account
  name: 帳號維護
  origin: NEW
work_item:
  id: ${wi}
  type: CHANGE
  intents:
    - FEATURE
  title: 帳號查詢
  base_ref: ${baseRef ?? 'null'}
  changes:
    added: []
    modified: []
    removed: []
status:
  analysis: pending
`;
const report = (wi, verdict = 'PASS', extra = '') => `# 測試報告：${wi}

## 1. 測試摘要

| 項目 | 內容 |
|---|---|
| Module | account |
| Work Item | ${wi} |
| 測試時間 | 2026-12-05 14:30 |
| 測試版本（Commit） | abc1234 |
| 測試環境 | local |
| E2E 測試適用性 | 必要 |
| E2E 不適用理由 | 無 |
| 測試結論 | ${verdict} |

## 2. 測試執行紀錄

| 紀錄 ID | 測試類型 | 對應 TC | 執行時間 | 測試環境 | 執行指令／方式 | 實際結果與證據 | 結果 |
|---|---|---|---|---|---|---|---|
| TR-001 | E2E | TC-001 | 2026-12-05 14:25 | local | npx playwright test | 1 passed | PASS |
${extra}`;

/** git 專案：WI-001 的報告與證據已提交，接著開始 WI-002（base_ref＝該 commit） */
function setup(t, {commitOld = true, baseRef = 'HEAD'} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-arc-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const dir = path.join(root, 'modules/account');
  write(dir, 'manifest.yaml', manifest('WI-001'));
  write(dir, 'verification/test-report-WI-001.md', report('WI-001'));
  write(dir, 'verification/evidence/WI-001/e2e.png', PNG);
  write(dir, 'verification/evidence/WI-001/logs/run.log', 'ok 1 passed\n');
  write(dir, 'verification/acceptance-WI-001.md', '# 驗收\n');
  git(root, 'init', '-q');
  if (commitOld) { git(root, 'add', '-A'); git(root, 'commit', '-qm', 'WI-001'); }
  else { git(root, 'add', 'modules/account/manifest.yaml'); git(root, 'commit', '-qm', 'init'); }
  const head = git(root, 'rev-parse', 'HEAD');
  write(dir, 'manifest.yaml', manifest('WI-002', baseRef === 'HEAD' ? head : baseRef));
  return {root, dir, head};
}
const exists = (dir, p) => fs.existsSync(path.join(dir, p));
const codes = (r, code) => r.findings.filter(f => f.code === code);

test('T_CODES 含 T-13～T-15；HISTORY_FIELDS 與 core/module-format.md 12.7 一致', () => {
  for (const c of ['T-13', 'T-14', 'T-15']) assert.ok(T_CODES[c], c);
  const doc = fs.readFileSync(path.join(repo, 'skills/adf-project-install/references/core-module-format.md'), 'utf8');
  const sec = doc.slice(doc.indexOf('### 12.7'));
  for (const f of HISTORY_FIELDS) assert.ok(sec.includes(`| \`${f.name}\` |`), f.name);
  assert.equal(LARGE_EVIDENCE_BYTES, 5 * 1024 * 1024);
});

test('archiveCandidates：只列出不是目前 Work Item 的報告與證據資料夾，依 Work Item 分組', t => {
  const {dir} = setup(t);
  write(dir, 'verification/test-report-WI-002.md', report('WI-002'));
  write(dir, 'verification/evidence/WI-002/a.log', 'x\n');
  write(dir, 'verification/evidence/loose.txt', 'x\n');
  const g = archiveCandidates(dir, 'WI-002');
  assert.deepEqual(g.map(x => x.wi), ['WI-001']);
  assert.equal(g[0].report, 'verification/test-report-WI-001.md');
  assert.equal(g[0].evidence, 'verification/evidence/WI-001/');
  assert.deepEqual(g[0].files.sort(), ['verification/evidence/WI-001/e2e.png', 'verification/evidence/WI-001/logs/run.log', 'verification/test-report-WI-001.md']);
});

test('--dry-run（planArchive）不寫檔；封存後檔案移除、留下紀錄、T-13 消失、可逐位元組取回', t => {
  const {root, dir, head} = setup(t);
  const before = checkModule(dir, {project: root});
  assert.equal(codes(before, 'T-13').length, 1);
  assert.equal(codes(before, 'T-13')[0].level, 'INFO');

  const plan = planArchive({project: root, module: 'modules/account'});
  assert.equal(plan.status, 'READY', plan.problems.join('\n'));
  assert.equal(plan.commit, head);
  assert.ok(exists(dir, 'verification/test-report-WI-001.md'));
  assert.ok(!exists(dir, HISTORY_FILE));

  const r = applyArchive(plan, {project: root, now: () => new Date(2026, 11, 16, 10, 30)});
  assert.equal(r.status, 'ARCHIVED');
  assert.ok(!exists(dir, 'verification/test-report-WI-001.md'));
  assert.ok(!exists(dir, 'verification/evidence/WI-001'));
  assert.ok(!exists(dir, 'verification/evidence'), '空的 evidence/ 一併移除');
  assert.ok(exists(dir, 'verification/acceptance-WI-001.md'), '驗收清單不封存');
  const h = readHistory(dir);
  assert.deepEqual(h.problems, []);
  assert.equal(h.rows.length, 1);
  assert.equal(h.rows[0].wi, 'WI-001');
  assert.equal(h.rows[0].verdict, 'PASS');
  assert.equal(h.rows[0].tested, 'abc1234');
  assert.equal(h.rows[0].commit, head);
  assert.equal(h.rows[0].count, '3');
  assert.equal(h.rows[0].time, '2026-12-16 10:30');

  const after = checkModule(dir, {project: root});
  assert.deepEqual(codes(after, 'T-13'), []);
  assert.deepEqual(codes(after, 'T-14'), []);

  // 重複執行不重複寫紀錄
  assert.equal(planArchive({project: root, module: 'modules/account'}).status, 'NOTHING');

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-restore-test-'));
  t.after(() => fs.rmSync(out, {recursive: true, force: true}));
  const rr = restoreArchive({project: root, module: 'modules/account', workItem: 'WI-001', to: out});
  assert.equal(rr.files.length, 3);
  assert.deepEqual(fs.readFileSync(path.join(out, 'verification/evidence/WI-001/e2e.png')), PNG);
  assert.equal(fs.readFileSync(path.join(out, 'verification/test-report-WI-001.md'), 'utf8'), report('WI-001'));
  assert.throws(() => restoreArchive({project: root, module: 'modules/account', workItem: 'WI-001', to: path.join(dir, 'x')}), /不得取回到 Module/);
  assert.throws(() => restoreArchive({project: root, module: 'modules/account', workItem: 'WI-009'}), /沒有 WI-009/);
});

test('專案經過 symlink 路徑開啟（macOS /var → /private/var）時，仍不得取回到 Module 內尚未存在的資料夾', t => {
  const {root} = setup(t);
  applyArchive(planArchive({project: root, module: 'modules/account'}), {project: root});
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-link-'));
  t.after(() => fs.rmSync(base, {recursive: true, force: true}));
  fs.symlinkSync(path.dirname(root), path.join(base, 'tmp'), 'dir');
  const viaLink = path.join(base, 'tmp', path.basename(root));
  assert.throws(() => restoreArchive({project: viaLink, module: 'modules/account', workItem: 'WI-001', to: path.join(viaLink, 'modules/account/new/x')}), /不得取回到 Module/);
});

test('安全檢查：未提交、提交後又修改、仍被本次報告引用時整批不刪', t => {
  const uncommitted = setup(t, {commitOld: false});
  const p1 = planArchive({project: uncommitted.root, module: 'modules/account'});
  assert.equal(p1.status, 'BLOCKED');
  assert.ok(p1.problems.some(x => /尚未提交/.test(x)));
  assert.equal(applyArchive(p1, {project: uncommitted.root}).archived.length, 0);
  assert.ok(exists(uncommitted.dir, 'verification/evidence/WI-001/e2e.png'));

  const modified = setup(t);
  write(modified.dir, 'verification/evidence/WI-001/logs/run.log', 'changed\n');
  const p2 = planArchive({project: modified.root, module: 'modules/account'});
  assert.equal(p2.status, 'BLOCKED');
  assert.ok(p2.problems.some(x => /內容不同/.test(x)));
  assert.ok(exists(modified.dir, 'verification/test-report-WI-001.md'), '一個檔案不符就全部保留');

  const referenced = setup(t);
  write(referenced.dir, 'verification/test-report-WI-002.md', report('WI-002', 'PASS', '\n## 3. 證據檔案清單\n\n| 對應紀錄 | 類型 | 檔案路徑 | 檔案內容說明 |\n|---|---|---|---|\n| TR-001 | IMAGE | verification/evidence/WI-001/e2e.png | 沿用的畫面截圖 |\n'));
  const p3 = planArchive({project: referenced.root, module: 'modules/account'});
  assert.equal(p3.status, 'BLOCKED');
  assert.ok(p3.problems.some(x => /仍引用/.test(x)));
});

test('base_ref 為 null 時需以 --ref 指定；不在版控內不封存也不提示 T-13', t => {
  const {root} = setup(t, {baseRef: null});
  const p = planArchive({project: root, module: 'modules/account'});
  assert.equal(p.status, 'BLOCKED');
  assert.ok(p.problems.some(x => /--ref HEAD/.test(x)));
  assert.equal(planArchive({project: root, module: 'modules/account', ref: 'HEAD'}).status, 'READY');

  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-arc-nogit-'));
  t.after(() => fs.rmSync(plain, {recursive: true, force: true}));
  const dir = path.join(plain, 'modules/account');
  write(dir, 'manifest.yaml', manifest('WI-002'));
  write(dir, 'verification/test-report-WI-001.md', report('WI-001'));
  assert.equal(planArchive({project: plain, module: 'modules/account'}).status, 'NOT_APPLICABLE');
  assert.deepEqual(codes(checkModule(dir, {project: plain}), 'T-13'), []);
  assert.ok(exists(dir, 'verification/test-report-WI-001.md'));
});

test('T-14：封存紀錄的 Commit 或檔案找不到時 WARN；T-15：本次證據檔過大 INFO；都不產生 ERROR', t => {
  const {root, dir, head} = setup(t);
  applyArchive(planArchive({project: root, module: 'modules/account'}), {project: root});
  const hp = path.join(dir, HISTORY_FILE);
  const text = fs.readFileSync(hp, 'utf8');
  fs.writeFileSync(hp, `${text}| WI-000 | PASS | — | ${'0'.repeat(40)} | \`verification/test-report-WI-000.md\` | 無 | 1 | 1 KB | 2026-01-01 00:00 |\n| WI-00X | PASS | — | ${head} | \`verification/test-report-WI-00X.md\` | 無 | 1 | 1 KB | 2026-01-01 00:00 |\n`);
  write(dir, 'verification/evidence/WI-002/huge.log', Buffer.alloc(LARGE_EVIDENCE_BYTES + 1, 'a'));
  const f = archiveChecks({dir, manifest: {work_item: {id: 'WI-002'}}});
  const t14 = f.filter(x => x.code === 'T-14');
  assert.equal(t14.length, 2);
  assert.ok(t14.every(x => x.level === 'WARN'));
  assert.ok(t14.some(x => /找不到/.test(x.message)) && t14.some(x => /不在封存 Commit/.test(x.message)));
  const t15 = f.filter(x => x.code === 'T-15');
  assert.equal(t15.length, 1);
  assert.equal(t15[0].level, 'INFO');
  assert.ok(!f.some(x => x.level === 'ERROR'));
  assert.deepEqual(archiveChecks({dir, manifest: {work_item: {id: 'WI-002'}}, gitEnabled: false}).filter(x => x.code === 'T-14'), [], '--no-git 不比對 git');
});

test('CLI：沒有互動終端且沒有 --yes 時不刪除；--dry-run 與 --yes、history、restore', t => {
  const {root, dir} = setup(t);
  const run = (...a) => spawnSync(process.execPath, [cli, ...a], {cwd: root, encoding: 'utf8', input: '', env: {...process.env, ADF_YES: ''}});
  const dry = run('archive', root, '--module', 'modules/account', '--dry-run');
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /--dry-run/);
  const noTty = run('archive', root, '--module', 'modules/account');
  assert.equal(noTty.status, 2);
  assert.match(noTty.stderr, /--yes/);
  assert.ok(exists(dir, 'verification/test-report-WI-001.md'));
  const yes = run('archive', root, '--module', 'modules/account', '--yes', '--json');
  assert.equal(yes.status, 0, yes.stderr);
  assert.equal(JSON.parse(yes.stdout).status, 'ARCHIVED');
  const hist = run('history', root, '--module', 'modules/account', '--json');
  assert.equal(JSON.parse(hist.stdout).rows[0].wi, 'WI-001');
  const rs = run('restore', root, '--module', 'modules/account', '--work-item', 'WI-001', '--json');
  const out = JSON.parse(rs.stdout);
  t.after(() => fs.rmSync(out.to, {recursive: true, force: true}));
  assert.equal(out.files.length, 3);
  assert.ok(!out.to.startsWith(root));
  const blocked = setup(t, {commitOld: false});
  const b = spawnSync(process.execPath, [cli, 'archive', blocked.root, '--module', 'modules/account', '--yes'], {encoding: 'utf8'});
  assert.equal(b.status, 1);
  assert.match(b.stdout, /不封存/);
});
