// report-cache.mjs：報表的增量重算（輸入沒變的 Module 沿用上一次結果，結果必須與完整重算相同）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildReport, createSnapshot, startServer} from '../skills/adf-project-install/scripts/report.mjs';
import {CACHE_DIR, dirSig} from '../skills/adf-project-install/scripts/report-cache.mjs';

import {recordHook} from '../skills/adf-project-install/scripts/hooks.mjs';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/report.mjs');
const template = fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/manifest.yaml'), 'utf8');
const hasGit = spawnSync('git', ['--version'], {windowsHide: true}).status === 0;
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const sh = (root, ...a) => { const r = spawnSync('git', ['-C', root, ...a], {encoding: 'utf8', windowsHide: true}); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const LINK_HEAD = '| 類型 | 觸發 | 目標 Module | 目標功能 | 參數 | 說明 | 過渡處理 | Status |\n|---|---|---|---|---|---|---|---|';
const req = ids => `# R\n\n| ID | 名稱 | Status |\n|---|---|---|\n${ids.map(i => `| ${i} | 需求 | APPROVED |`).join('\n')}\n`;
const link = (target, feature) => `# Design\n\n## Database\n\n### Module Links\n\n${LINK_HEAD}\n| NAVIGATE | REQ-001 | ${target} | ${feature} | 無 | 開啟 | 不適用 | APPROVED |\n`;
// 測試報告：證據檔放在 Module 外（專案根目錄的 shared/）
const testReport = `# 測試報告：m3\n\n## 1. 測試摘要\n\n| 項目 | 內容 |\n|---|---|\n| Module | m3 |\n| Work Item | m3 |\n| 測試時間 | 2026-12-05 14:30 |\n| 測試版本（Commit） | abc1234 |\n| 測試環境 | local |\n| E2E 測試適用性 | 必要 |\n| E2E 不適用理由 | 不適用 |\n| 測試結論 | PASS |\n\n## 2. 測試執行紀錄\n\n| 紀錄 ID | 測試類型 | 對應 TC | 執行時間 | 測試環境 | 執行指令／方式 | 實際結果與證據 | 結果 |\n|---|---|---|---|---|---|---|---|\n| TR-001 | E2E | TC-001 | 2026-12-05 14:25 | local | npx playwright test | 1 passed | PASS |\n\n## 3. 證據檔案清單\n\n| 對應紀錄 | 類型 | 檔案路徑 | 檔案內容說明 |\n|---|---|---|---|\n| TR-001 | LOG | shared/e2e.log | Playwright 執行輸出：1 passed |\n\n## 4. 異常與備註\n\n無\n`;

// m1 → m2 的 Module Links；m3 有測試報告，證據在 Module 外
function project(t, {withGit = false} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-rcache-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, '.adf/migration.json', '{"status":"verified"}');
  write(root, '.adf/project.yaml', 'tool_version: 5.9.0\n');
  write(root, 'standards/dev-001.md', '---\nid: DEV-001\nversion: 1.0.0\nstatus: APPROVED\nchange_policy: REQUIRED\n---\n# DEV-001\n');
  for (const id of ['m1', 'm2', 'm3']) {
    write(root, `modules/${id}/manifest.yaml`, template.replace(/CHANGE_ME/g, id));
    write(root, `modules/${id}/spec/requirements.md`, req(['REQ-001', 'REQ-002']));
  }
  write(root, 'modules/m1/design/design.md', link('m2', 'REQ-002'));
  write(root, 'modules/m3/verification/test-report-m3.md', testReport);
  if (withGit) {
    sh(root, 'init', '-q'); sh(root, 'config', 'user.email', 'a@b'); sh(root, 'config', 'user.name', 'a');
    sh(root, 'add', '-A'); sh(root, 'commit', '-qm', 'init');
  }
  return root;
}
const opts = {git: false, now: new Date(0)};
const json = r => JSON.stringify(r);
// 增量重算與完整重算的結果相同，回傳增量的統計
function same(root, o = opts) {
  const inc = buildReport(root, {...o, reuse: true});
  assert.equal(json(inc), json(buildReport(root, o)));
  return inc.build;
}

test('沒有變化時全部沿用，結果與完整重算相同；快取在 .adf/reports/cache 並自帶 .gitignore', t => {
  const root = project(t);
  assert.deepEqual(same(root), {reused: 0, computed: 3, reasons: {new: 3}});
  assert.deepEqual(same(root), {reused: 3, computed: 0, reasons: {}});
  assert.match(fs.readFileSync(path.join(root, CACHE_DIR, '.gitignore'), 'utf8'), /^\*$/m);
  // 沒有 reuse 時不讀寫快取
  assert.deepEqual(buildReport(root, opts).build, {reused: 0, computed: 3, reasons: {}});
});

test('Module 檔案改變只重算它與關聯到它的 Module；新增檔案也會偵測', t => {
  const root = project(t);
  same(root);
  write(root, 'modules/m2/spec/requirements.md', req(['REQ-001']));        // m1 的關聯目標 REQ-002 不見了
  assert.deepEqual(same(root), {reused: 1, computed: 2, reasons: {changed: 2}});
  const r = buildReport(root, {...opts, reuse: true});
  assert.ok(r.modules[0].findings.some(f => f.code.startsWith('X-')), 'm1 應回報關聯目標功能不存在');
  write(root, 'modules/m3/spec/notes.md', '# 新檔\n');
  assert.deepEqual(same(root), {reused: 2, computed: 1, reasons: {changed: 1}});
});

test('其他 Module 新增指向自己的關聯、Module 清單或 standards 改變時重算', t => {
  const root = project(t);
  same(root);
  write(root, 'modules/m3/design/design.md', link('m1', 'REQ-001'));      // m3 → m1：m1（被指向）與 m3 重算
  assert.deepEqual(same(root), {reused: 1, computed: 2, reasons: {changed: 2}});
  write(root, 'standards/dev-001.md', '---\nid: DEV-001\nversion: 1.1.0\nstatus: APPROVED\nchange_policy: REQUIRED\n---\n# DEV-001\n');
  assert.equal(same(root).computed, 3);
  write(root, 'modules/m4/manifest.yaml', template.replace(/CHANGE_ME/g, 'm4'));
  assert.deepEqual(same(root), {reused: 0, computed: 4, reasons: {changed: 3, new: 1}});
});

test('專案通用語言 glossary.md 建立或改變時全部重算（U-*／G-16 依它判斷）', t => {
  const root = project(t);
  same(root);
  write(root, 'glossary.md', fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/glossary.md'), 'utf8'));
  assert.equal(same(root).computed, 3);
  const r = buildReport(root, {...opts, reuse: true});
  assert.ok(r.modules[0].findings.some(f => f.code === 'U-04'), '沒有本次 Work Item 的變更紀錄應回報 U-04');
  fs.appendFileSync(path.join(root, 'glossary.md'), '| m1 | m1 | NONE | — | 無新術語 |\n');
  assert.equal(same(root).computed, 3);
});

test('測試報告引用的 Module 外證據檔出現或改變時重算', t => {
  const root = project(t);
  const t11 = r => r.modules.find(m => m.id === 'm3').findings.filter(f => f.code === 'T-11').length;
  assert.ok(t11(buildReport(root, {...opts, reuse: true})) > 0, '證據檔不存在應回報 T-11');
  write(root, 'shared/e2e.log', '[2026-12-05T14:25:00Z] Running 1 test\n  ok 1 e2e/a.spec.ts:5:1 › query (1.2s)\n1 passed (1.3s)\n');
  assert.deepEqual(same(root), {reused: 2, computed: 1, reasons: {evidence: 1}});
  assert.equal(t11(buildReport(root, {...opts, reuse: true})), 0);
});

test('--next 只套用在輸出，不寫進快取', t => {
  const root = project(t);
  same(root);
  const r = buildReport(root, {...opts, reuse: true, next: {m1: 'adf-requirement-analysis'}});
  assert.equal(r.build.reused, 3);
  assert.equal(r.modules[0].next.source, 'adf-ask');
  assert.equal(buildReport(root, {...opts, reuse: true}).modules[0].next.source, 'tool');
});

test('版控：commit 後 Module 的 tree 改變即重算，其他沿用', {skip: !hasGit}, t => {
  const root = project(t, {withGit: true});
  const o = {now: new Date(0)};
  same(root, o);
  assert.equal(same(root, o).reused, 3);
  write(root, 'modules/m3/spec/requirements.md', req(['REQ-001', 'REQ-002', 'REQ-003']));
  sh(root, 'commit', '-qam', 'm3');
  const b = same(root, o);
  assert.equal(b.reused, 2);
  assert.equal(b.computed, 1);
});

test('createSnapshot 預設沿用，有標籤（例如結案）時完整重算；CLI --json 只讀快取、--full 完整重算', t => {
  const root = project(t);
  createSnapshot(root, {git: false});
  assert.equal(createSnapshot(root, {git: false}).build.reused, 3);
  assert.equal(createSnapshot(root, {git: false, label: '結案'}).build.reused, 0);
  fs.rmSync(path.join(root, CACHE_DIR), {recursive: true});
  const res = spawnSync(process.execPath, [cli, root, '--json', '--no-git'], {encoding: 'utf8', windowsHide: true});
  assert.equal(res.status, 0, res.stderr);
  assert.ok(!fs.existsSync(path.join(root, CACHE_DIR)), '--json 不寫入快取');
  const snap = spawnSync(process.execPath, [cli, root, 'snapshot', '--no-git'], {encoding: 'utf8', windowsHide: true});
  assert.match(snap.stdout, /重新計算全部 3 個 Module/);
  const again = spawnSync(process.execPath, [cli, root, 'snapshot', '--no-git'], {encoding: 'utf8', windowsHide: true});
  assert.match(again.stdout, /沿用 3 個沒有變化/);
  const full = spawnSync(process.execPath, [cli, root, 'snapshot', '--no-git', '--full'], {encoding: 'utf8', windowsHide: true});
  assert.match(full.stdout, /重新計算全部 3 個 Module/);
});

test('快取損壞或格式不符時當作沒有快取', t => {
  const root = project(t);
  same(root);
  fs.writeFileSync(path.join(root, CACHE_DIR, 'modules.json'), '{壞掉');
  assert.equal(same(root).computed, 3);
  assert.equal(same(root).reused, 3);
  assert.equal(dirSig(path.join(root, 'nope')), null);
});

test('專案 Hook 生效時：沒有版控不沿用；有版控時 git status 改變即重算', t => {
  const hooks = fs.readFileSync(path.join(repo, 'skills/adf-project-install/assets/hooks/standards/hooks.md'), 'utf8').replace('status: DRAFT', 'status: APPROVED');
  const plain = project(t);
  write(plain, 'standards/hooks.md', hooks);
  same(plain);
  assert.deepEqual(same(plain), {reused: 0, computed: 3, reasons: {'hooks-without-git': 3}});
  const root = project(t, {withGit: true});
  write(root, 'standards/hooks.md', hooks);
  sh(root, 'add', '-A'); sh(root, 'commit', '-qm', 'hooks');
  const o = {now: new Date(0)};
  same(root, o);
  assert.equal(same(root, o).reused, 3);
  write(root, 'docs/new.md', '# 新檔\n'); // Module 外新增檔案：Hook 檢查依 git status 判斷，全部重算
  assert.equal(same(root, o).computed, 3);
  assert.equal(same(root, o).reused, 3);
});

test('流程型 Hook 生效時：同一個未提交的程式檔再次修改也會重算（H-05 依內容判斷）', {skip: !hasGit}, t => {
  const root = project(t, {withGit: true});
  write(root, 'standards/hooks/f.md', '# f\n');
  write(root, 'standards/hooks.md', '---\nstatus: APPROVED\n---\n\n## Hook 清單\n\n| Hook | 位置 | 啟用 | 必要 | 適用 | 說明 | 流程 |\n|---|---|---|---|---|---|---|\n| HK-REVIEW-01 | before:test_generation | Y | Y | 全部 | t | hooks/f.md |\n');
  sh(root, 'add', '-A'); sh(root, 'commit', '-qm', 'hooks');
  const mf = path.join(root, 'modules/m1/manifest.yaml');
  fs.writeFileSync(mf, fs.readFileSync(mf, 'utf8').replace(/base_ref: .*/, `base_ref: ${sh(root, 'rev-parse', 'HEAD').trim()}`).replace('test_generation: pending', 'test_generation: done'));
  write(root, 'src/a.java', '1\n');
  recordHook({project: root, module: 'modules/m1', hook: 'HK-REVIEW-01', result: 'PASS', evidence: 'x'});
  const o = {now: new Date(0)};
  same(root, o);
  assert.equal(same(root, o).reused, 3);
  write(root, 'src/a.java', '2\n');
  assert.ok(same(root, o).computed >= 1);
  write(root, 'src/a.java', '1\n');
  assert.ok(same(root, o).computed >= 1);
});

test('網頁「完整重算」（POST /api/refresh {full: true}）不沿用但寫回快取，之後的「更新資料」可沿用', async t => {
  const root = project(t);
  const s = await startServer(root, {git: false});
  t.after(() => s.close());
  const post = body => fetch(`http://127.0.0.1:${s.port}/api/refresh`, {method: 'POST', headers: {'X-ADF-Token': s.token, 'Content-Type': 'application/json'}, body: JSON.stringify(body)}).then(r => r.json());
  assert.deepEqual((await post({})).build, {reused: 0, computed: 3, reasons: {new: 3}});
  assert.deepEqual((await post({full: true})).build, {reused: 0, computed: 3, reasons: {full: 3}});
  assert.equal((await post({})).build.reused, 3);
});
