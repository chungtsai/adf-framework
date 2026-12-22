// ADF 進度報表（skills/adf-project-install/scripts/report.mjs）：彙整 module-check 結果、快照、版本比較、本機伺服器與匯出單檔。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {setBaselineText} from '../skills/adf-project-install/scripts/baseline-cutover.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';
import {buildReport, renderViewer, exportHtml, stageProgress, nextHint, openCommand, openInBrowser, createSnapshot, listSnapshots, readSnapshot,
  pruneSnapshots, compareReports, snapshotId, startServer, checkPort, tree, parseTableUsage, SNAPSHOT_KEEP,
  traceGraph, traceIndex, moduleGraph, reportSheets, xlsxBytes, findServer, stopServer, stateFile, CODE_ID, migrationOf, migrationTotals, COMPARE_ORDER} from '../skills/adf-project-install/scripts/report.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/report.mjs');
const template = fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/manifest.yaml'), 'utf8');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const manifest = (id, edits = []) => edits.reduce((s, [a, b]) => s.replace(a, b), template.replace(/CHANGE_ME/g, id));

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-report-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, '.adf/migration.json', '{"status":"verified"}');
  write(root, '.adf/project.yaml', 'tool_version: 5.7.2\n');
  write(root, 'modules/alpha/manifest.yaml', manifest('alpha', [['analysis: pending', 'analysis: done']]));
  write(root, 'modules/beta/manifest.yaml', manifest('beta', [['unresolved: 0', 'unresolved: 2'], ['total: 0', 'total: 2']]));
  write(root, 'modules/broken/manifest.yaml', 'a: &x 1\n');
  write(root, 'modules/alpha/spec/requirements.md', '# R\n\n| ID | 名稱 | Status |\n|---|---|---|\n| REQ-001 | <script>alert(1)</script> | DRAFT |\n');
  write(root, 'modules/alpha/verification/test-report-alpha.md', '# 測試報告：alpha\n');
  return root;
}

test('Stage 進度：不適用不計分母，第一個未完成即目前 Stage', () => {
  const p = stageProgress({status: {analysis: 'done', specification: 'passed', standards: 'not_applicable', prototype: {status: 'not_applicable', reason: 'x'}, design: 'pending'}});
  assert.equal(p.total, 13);
  assert.equal(p.done, 2);
  assert.equal(p.percent, 15);
  assert.equal(p.current, 'design');
  assert.equal(stageProgress({status: {verification: {acceptance: 'in_review'}}}).stages.at(-1).state, 'review');
});

test('下一步提示：未解問題優先、MIGRATION 分析交 adf-legacy-analysis、全部完成交結案', () => {
  const pending = stageProgress({status: {}});
  assert.equal(nextHint({manifest: {review: {questions: {unresolved: 1}}}, progress: pending}).skill, 'Human Review');
  assert.equal(nextHint({manifest: {work_item: {type: 'MIGRATION', intents: []}}, progress: pending}).skill, 'adf-legacy-analysis');
  assert.equal(nextHint({manifest: {work_item: {intents: ['SECURITY_FIX']}}, progress: pending}).skill, 'adf-develop');
  const all = {...pending, current: null};
  assert.equal(nextHint({manifest: {}, progress: all, gate: {verdict: 'READY', gates: []}}).skill, 'adf-development-complete');
});

test('彙整多個 Module：壞掉的 manifest 不中斷整份報表', t => {
  const r = buildReport(project(t), {git: false, next: {beta: 'adf-requirement-analysis'}});
  assert.equal(r.tool, 'adf-report');
  assert.equal(r.project.tool_version, '5.7.2');
  assert.deepEqual(r.modules.map(m => m.id), ['alpha', 'beta', 'broken']);
  assert.match(r.modules[2].fatal, /YAML/);
  assert.equal(r.totals.verdicts.FATAL, 1);
  const [alpha, beta] = r.modules;
  assert.equal(alpha.progress.current, 'specification');
  assert.equal(alpha.ids.REQ.DRAFT, 1);
  assert.ok(alpha.files.find(f => f.file === 'modules/alpha/spec/requirements.md').exists);
  assert.deepEqual(alpha.files.find(f => f.file === 'modules/alpha/verification/test-report-alpha.md'), {file: 'modules/alpha/verification/test-report-alpha.md', label: '測試報告 alpha', exists: true});
  assert.deepEqual(beta.next, {skill: 'adf-requirement-analysis', reason: 'adf-ask 依實際 Artifact 判斷', source: 'adf-ask'});
  assert.equal(r.format, 2);
  assert.equal(r.snapshot, null);
  assert.equal(r.sitemap, undefined, '檔案樹改由伺服器即時提供，不放進資料');
  assert.throws(() => buildReport(project(t), {modules: ['nope']}), /找不到 Module：nope/);
});

test('Work Type 不需要的檔案與覆蓋率：MIGRATION 不需要 Requirement、NEW／CHANGE 不需要 Legacy 行為清單與結果比對；已存在照常列出', t => {
  const root = project(t);
  write(root, 'modules/mig/manifest.yaml', manifest('mig', [['origin: NEW', 'origin: MIGRATION'], ['type: NEW', 'type: MIGRATION']]));
  write(root, 'modules/mig2/manifest.yaml', manifest('mig2', [['origin: NEW', 'origin: MIGRATION'], ['type: NEW', 'type: MIGRATION']]));
  write(root, 'modules/mig2/spec/requirements.md', '# R\n\n| ID | 名稱 | Status |\n|---|---|---|\n| REQ-001 | 需求 | DRAFT |\n');
  const r = buildReport(root, {git: false, modules: ['alpha', 'beta', 'mig', 'mig2']});
  const by = Object.fromEntries(r.modules.map(m => [m.id, m]));
  const file = (m, f) => by[m].files.find(x => x.file === `modules/${m}/${f}`);
  assert.equal(file('mig', 'spec/requirements.md').not_needed, true);
  assert.equal(by.mig.coverage.requirement.total, 0);
  assert.equal(by.mig.coverage.requirement.not_needed, true);
  assert.equal(file('mig', 'analysis/legacy-behavior.md').not_needed, undefined, 'MIGRATION 需要 Legacy 行為清單');
  assert.equal(file('mig', 'verification/comparison.md').not_needed, undefined);
  // MIGRATION 已寫了 REQ：檔案與覆蓋率照常顯示
  assert.ok(file('mig2', 'spec/requirements.md').exists);
  assert.equal(file('mig2', 'spec/requirements.md').not_needed, undefined);
  assert.equal(by.mig2.coverage.requirement.not_needed, undefined);
  // NEW：Requirement 仍需要（沒有檔案時仍是「尚未建立」），Legacy 行為清單與結果比對不需要
  assert.equal(file('beta', 'spec/requirements.md').not_needed, undefined);
  assert.equal(by.beta.coverage.requirement.not_needed, undefined);
  assert.equal(file('beta', 'analysis/legacy-behavior.md').not_needed, true);
  assert.equal(file('beta', 'verification/comparison.md').not_needed, true);
  const html = renderViewer(r);
  assert.match(html, /function notNeeded\(type\)/);
  assert.match(html, /f\.not_needed\?/);
});

test('資料表與功能：解析 design.md 的 Table Usage（現行／額外新增、CRUD、用途、限制），格式問題不中斷', t => {
  const tpl = fs.readFileSync(path.join(repo, 'skills/adf-development-design/assets/design.md'), 'utf8');
  assert.deepEqual(parseTableUsage(tpl), {found: true, rows: [], issues: []}, '範本的註解範例不計入');
  const md = tpl.replace('|---|---|---|---|---|---|\n', '|---|---|---|---|---|---|\n' +
    '| SYS_USER_ROLE | EXISTING | R | API-001、UI-002 | 查詢使用者權限 | 唯讀，由權限系統維護 |\n' +
    '| `ORDER_AUDIT` | 新增 | 新增／查詢 | API-003 | 記錄異動 | — |\n' +
    '| ORDER | 現行 | CRUDX | API-004 | | |\n');
  const r = parseTableUsage(md);
  assert.deepEqual(r.rows.map(x => [x.table, x.source, x.ops.join('')]), [['SYS_USER_ROLE', 'EXISTING', 'R'], ['ORDER_AUDIT', 'NEW', 'CR'], ['ORDER', 'EXISTING', '']]);
  assert.deepEqual(r.rows[0].features, ['API-001', 'UI-002']);
  assert.equal(r.rows[0].purpose, '查詢使用者權限');
  assert.equal(r.rows[0].limits, '唯讀，由權限系統維護');
  assert.ok(r.issues.some(i => /ORDER：無法辨識的操作「CRUDX」/.test(i.message)));
  assert.ok(r.issues.some(i => /ORDER：未填用途/.test(i.message)));
  assert.equal(r.issues[0].line, md.split('\n').findIndex(l => l.startsWith('| ORDER |')) + 1);
  assert.equal(parseTableUsage('# Design\n## Database\n').found, false);
  assert.match(parseTableUsage('### 資料表使用\n| 用途 |\n|---|\n').issues[0].message, /表頭缺少/);

  const root = project(t);
  write(root, 'modules/alpha/design/design.md', md);
  const rep = buildReport(root, {git: false});
  const [alpha, beta, broken] = rep.modules;
  assert.equal(alpha.tables.file, 'design/design.md');
  assert.equal(alpha.tables.rows.length, 3);
  assert.deepEqual(beta.tables, {file: null, found: false, rows: [], issues: []});
  assert.ok(broken.fatal && broken.tables, 'manifest 壞掉仍保留資料表資訊');
  assert.ok(fs.readFileSync(path.join(repo, 'skills/adf-project-install/assets/report/viewer.html'), 'utf8').includes('資料表與功能（CRUD）'));
});

test('模組關聯：Module Links 反查「被誰使用」、共用資料表、斷鏈、等待移轉與目標本次變更；Excel 有模組關聯與開放入口', t => {
  const tpl = fs.readFileSync(path.join(repo, 'skills/adf-development-design/assets/design.md'), 'utf8');
  const root = project(t);
  const rules = '# Rules\n\n## UI Rules\n\n| ID | 規則 | 條件 | 預期行為 | Source | Status |\n|---|---|---|---|---|---|\n| UI-001 | a | b | c | Approved Baseline | APPROVED |\n| UI-002 | a | b | c | Approved Baseline | APPROVED |\n';
  write(root, 'modules/alpha/spec/rules.md', rules);
  write(root, 'modules/beta/spec/rules.md', rules);
  write(root, 'modules/beta/manifest.yaml', manifest('beta', [['modified: []', 'modified: [UI-002]']]));
  const linkHead = '| 類型 | 觸發 | 目標 Module | 目標功能 | 參數 | 說明 | 過渡處理 | Status |\n|---|---|---|---|---|---|---|---|\n';
  write(root, 'modules/alpha/design/design.md', tpl.replace(linkHead, linkHead +
    '| NAVIGATE | UI-001 | beta | UI-002 | id | 清單點擊開啟明細 | 不適用 | APPROVED |\n' +
    '| NAVIGATE | UI-001 | nowhere | UI-001 | 無 | 斷鏈 | 不適用 | APPROVED |\n' +
    '| NAVIGATE | UI-001 | gamma | 待定 | id | 尚未移轉 | LEGACY | PENDING |\n').replace('|---|---|---|---|---|---|\n', '|---|---|---|---|---|---|\n| ORDER | EXISTING | CU | UI-001 | 維護 | — |\n'));
  write(root, 'modules/beta/design/design.md', tpl.replace('| 功能 | 類型 | 參數 | 說明 | Status |\n|---|---|---|---|---|\n', '| 功能 | 類型 | 參數 | 說明 | Status |\n|---|---|---|---|---|\n| UI-002 | NAVIGATE | id | 明細 | APPROVED |\n')
    .replace('|---|---|---|---|---|---|\n', '|---|---|---|---|---|---|\n| ORDER | EXISTING | R | UI-002 | 查詢 | — |\n'));
  const rep = buildReport(root, {git: false});
  const alpha = rep.modules.find(m => m.id === 'alpha');
  assert.equal(alpha.links.links.length, 3);
  assert.equal(alpha.links.links[0].affected, 'modified', 'beta 本次修改 UI-002');
  assert.ok(alpha.links.links[1].issues.some(i => i.code === 'X-04'));
  assert.equal(alpha.links.links[2].interim, 'LEGACY');
  assert.deepEqual(rep.modules.find(m => m.id === 'beta').links.entries.map(e => e.feature), ['UI-002']);
  const g = moduleGraph(rep);
  const e = (from, to, kind) => g.edges.find(x => x.from === from && x.to === to && x.kind === kind);
  assert.ok(e('alpha', 'beta', 'LINK') && g.affected(e('alpha', 'beta', 'LINK')) && !g.broken(e('alpha', 'beta', 'LINK')));
  assert.deepEqual(e('alpha', 'beta', 'DATA').tables, ['ORDER'], '共用資料表：alpha 寫入、beta 讀取');
  assert.ok(g.broken(e('alpha', 'nowhere', 'LINK')));
  assert.ok(g.pending(e('alpha', 'gamma', 'LINK')) && !g.broken(e('alpha', 'gamma', 'LINK')));
  assert.deepEqual(g.planned.sort(), ['gamma', 'nowhere']);
  assert.deepEqual(g.inc.beta.map(x => x.from), ['alpha', 'alpha']);
  assert.ok(rep.modules.find(m => m.id === 'beta').findings.some(f => f.code === 'X-10'));
  const sheets = reportSheets(rep), by = Object.fromEntries(sheets.map(s => [s.name, s.rows]));
  assert.ok(by['模組關聯'].some(r => r[0] === 'alpha' && r[3] === 'gamma' && r[4] === '待定' && /LEGACY/.test(r[7]) && r[8] === 'PENDING'));
  assert.ok(by['模組關聯'].some(r => r[1] === 'DATA 共用資料表' && r[3] === 'beta'));
  assert.deepEqual(by['開放入口'][1], ['beta', 'UI-002', 'NAVIGATE', 'id', '明細', 'APPROVED', 'alpha']);
  assert.ok(fs.readFileSync(path.join(repo, 'skills/adf-project-install/assets/report/viewer.html'), 'utf8').includes('模組關聯圖'));
});

test('大量共用的資料表不逐對展開：連線數不隨 Module 數平方成長，少量共用維持原樣', () => {
  const R = n => ({modules: Array.from({length: n}, (_, i) => ({id: `M${i}`, path: `modules/M${i}`, fatal: 'x', tables: {file: 'design/design.md', rows: [{table: 'T', ops: ['C', 'R'], features: [], line: 1}]}}))});
  assert.equal(moduleGraph(R(10)).edges.length, 90);
  assert.equal(moduleGraph(R(10)).hubs.length, 0);
  const g = moduleGraph(R(1000));
  assert.equal(g.edges.length, 0);
  assert.deepEqual([g.hubs[0].table, g.hubs[0].writers.length, g.hubs[0].readers.length, g.hubsOf.M5.length], ['T', 1000, 1000, 1]);
  assert.equal(reportSheets(R(1000)).find(s => s.name === '模組關聯').rows.length, 2);
});

const at = (d, h) => new Date(Date.parse(d) + h * 3600000);
const T0 = '2026-12-01T00:00:00Z';

test('快照：依時間命名、內容沒變不新增、同秒加序號，不改動 Artifact', t => {
  const root = project(t);
  const before = fs.readFileSync(path.join(root, 'modules/alpha/manifest.yaml'), 'utf8');
  assert.equal(snapshotId(new Date('2026-12-03T06:20:15.123Z')), '20261203T062015Z');
  const a = createSnapshot(root, {git: false, now: at(T0, 0)});
  assert.equal(a.created, true);
  assert.equal(a.id, '20261201T000000Z');
  assert.ok(fs.existsSync(path.join(root, '.adf/reports/snapshots/20261201T000000Z.json')));
  assert.deepEqual(readSnapshot(root, a.id).snapshot, {id: a.id, trigger: 'cli', label: null, git: null});
  const same = createSnapshot(root, {git: false, now: at(T0, 1)});
  assert.equal(same.created, false);
  assert.equal(same.id, a.id);
  const labeled = createSnapshot(root, {git: false, now: at(T0, 0), label: '結案 alpha'});
  assert.equal(labeled.id, '20261201T000000Z-2', '標籤版本即使內容相同也建立；同秒加序號');
  write(root, 'modules/beta/manifest.yaml', manifest('beta', [['analysis: pending', 'analysis: done']]));
  const changed = createSnapshot(root, {git: false, now: at(T0, 2), trigger: 'web'});
  assert.equal(changed.created, true);
  const list = listSnapshots(root);
  assert.deepEqual(list.map(s => s.id), ['20261201T000000Z', '20261201T000000Z-2', '20261201T020000Z']);
  assert.equal(list[1].label, '結案 alpha');
  assert.deepEqual(list[2].modules.find(m => m.id === 'broken'), {id: 'broken', verdict: 'FATAL', percent: null, error: 0, warn: 0, blockers: 0});
  assert.equal(readSnapshot(root, '../../x'), null);
  assert.equal(fs.readFileSync(path.join(root, 'modules/alpha/manifest.yaml'), 'utf8'), before);
});

test('自動保留最新 10 份沒有標籤的資料，有標籤與無法讀取的一律保留', t => {
  const root = project(t);
  assert.equal(SNAPSHOT_KEEP, 10);
  createSnapshot(root, {git: false, now: at(T0, 0), label: '結案'});
  let pruned = [];
  for (let i = 1; i <= 12; i++) {
    write(root, `modules/m${String(i).padStart(2, '0')}/manifest.yaml`, manifest(`m${i}`));
    pruned = pruned.concat(createSnapshot(root, {git: false, now: at(T0, i)}).pruned);
  }
  write(root, '.adf/reports/snapshots/20261101T000000Z.json', '{壞掉');
  const list = listSnapshots(root);
  assert.equal(list.filter(s => !s.label && !s.broken).length, 10);
  assert.ok(list.some(s => s.label === '結案'));
  assert.ok(list.some(s => s.broken));
  assert.deepEqual(pruned, ['20261201T010000Z', '20261201T020000Z']);
  assert.deepEqual(pruneSnapshots(root, 3).length, 7);
  assert.throws(() => pruneSnapshots(root, 0), /正整數/);
});

test('比較：總覽增減與方向、Module 新增／移除、Stage／Gate／檢查發現變化', t => {
  const root = project(t);
  const a = buildReport(root, {git: false});
  write(root, 'modules/alpha/manifest.yaml', manifest('alpha', [['analysis: pending', 'analysis: done'], ['specification: pending', 'specification: done']]));
  fs.rmSync(path.join(root, 'modules/broken'), {recursive: true});
  write(root, 'modules/gamma/manifest.yaml', manifest('gamma'));
  fs.rmSync(path.join(root, 'modules/alpha/spec/requirements.md'));
  const b = buildReport(root, {git: false});
  const c = compareReports(a, b);
  assert.equal(c.totals.fatal.delta, -1);
  assert.equal(c.totals.fatal.trend, 'better');
  assert.equal(c.totals.stages_done.trend, 'better');
  assert.equal(c.totals.modules.trend, 'same');
  const by = id => c.modules.find(m => m.id === id);
  assert.equal(by('gamma').status, 'added');
  assert.equal(by('broken').status, 'removed');
  assert.equal(by('beta').status, 'same');
  const alpha = by('alpha');
  assert.equal(alpha.status, 'changed');
  assert.deepEqual(alpha.stages.map(s => [s.key, s.a, s.b]), [['specification', 'pending', 'done']]);
  assert.ok(alpha.findings.added.length + alpha.findings.resolved.length > 0);
  assert.equal(c.flow['BLOCKED>BLOCKED'] >= 1, true);
  assert.ok(c.stages.find(s => s.key === 'specification').b.done > c.stages.find(s => s.key === 'specification').a.done);
  const same = compareReports(a, a);
  assert.ok(same.modules.every(m => m.status === 'same'));
  assert.equal(same.findings.added.length, 0);
});

test('畫面：viewer 為固定檔，注入資料與比較函式；匯出單檔無外部資源、Artifact 內容不會變成標籤', t => {
  const root = project(t);
  const viewer = fs.readFileSync(path.join(repo, 'skills/adf-project-install/assets/report/viewer.html'), 'utf8');
  assert.ok(viewer.includes('<script type="application/json" id="adf-boot">null</script>'));
  assert.ok(viewer.includes('/*ADF:COMPARE*/'));
  const html = renderViewer({mode: 'static', list: [], snapshots: {x: buildReport(root, {git: false})}});
  assert.ok(!/<script[^>]+src=|<link[^>]+href=/i.test(html));
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(html.includes('var compareReports=function compareReports('));
  assert.ok(!html.includes('/*ADF:COMPARE*/'));
  const out = path.join(root, '..', `${path.basename(root)}-out`, 'status.html');
  t.after(() => fs.rmSync(path.dirname(out), {recursive: true, force: true}));
  assert.equal(exportHtml(root, out, {git: false}).count, 1, '沒有快照時內嵌一份未保存的資料');
  assert.match(fs.readFileSync(out, 'utf8'), /"id":"live"/);
  assert.ok(!fs.existsSync(path.join(root, '.adf/reports')), '匯出不建立快照');
  createSnapshot(root, {git: false, now: at(T0, 0)});
  createSnapshot(root, {git: false, now: at(T0, 1), label: 'L'});
  exportHtml(root, out, {git: false});
  const boot = JSON.parse(fs.readFileSync(out, 'utf8').match(/id="adf-boot">([^<]*)<\/script>/)[1]);
  assert.deepEqual(Object.keys(boot.snapshots), ['20261201T000000Z', '20261201T010000Z']);
  assert.equal(boot.link_base, `../${path.basename(root)}/`);
  assert.ok(boot.sitemap.some(n => n.path === 'modules'));
});

test('CLI：snapshot／list／prune／--json／--out；找不到專案 exit 2', t => {
  const root = project(t);
  const run = (...a) => spawnSync(process.execPath, [cli, root, ...a], {encoding: 'utf8', env: {...process.env, ADF_NO_OPEN: '1'}});
  let r = run('snapshot', '--no-git', '--label', '週會');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /已建立報表資料 \d{8}T\d{6}Z/);
  assert.match(r.stdout, /Module 3 個/);
  r = run('list');
  assert.match(r.stdout, /標籤：週會/);
  assert.equal(run('prune', '--keep', '1').status, 0);
  const j = run('--json', '--no-git', '--module', 'alpha');
  assert.deepEqual(JSON.parse(j.stdout).modules.map(m => m.id), ['alpha']);
  const out = path.join(root, '..', `${path.basename(root)}-cli`, 'r.html');
  t.after(() => fs.rmSync(path.dirname(out), {recursive: true, force: true}));
  r = run('--out', out, '--no-git');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /內嵌 1 份資料/);
  assert.equal(spawnSync(process.execPath, [cli, path.join(root, 'nope'), 'list'], {encoding: 'utf8'}).status, 2);
  assert.equal(run('--module', 'nope', '--json').status, 2);
  assert.equal(run('bogus').status, 2);
  r = spawnSync(process.execPath, [cli, root], {encoding: 'utf8', env: {...process.env, CI: '1'}});
  assert.equal(r.status, 2);
  assert.match(r.stderr, /CI 環境不啟動本機伺服器/);
});

test('埠：不使用常用服務埠與 1024 以下', () => {
  assert.equal(checkPort('47123'), 47123);
  for (const p of ['80', '443', '8080', '3000', '5173', '8000']) assert.throws(() => checkPort(p), /常用服務埠|1024/);
  assert.throws(() => checkPort('abc'), /整數/);
});

test('本機伺服器：token、Host、Origin 檢查，更新資料寫快照，檔案限專案內', async t => {
  const root = project(t);
  const s = await startServer(root, {git: false, next: {alpha: 'adf-business-rule'}, module: 'alpha'});
  t.after(() => s.close());
  assert.ok(!COMMON(s.port));
  const base = `http://127.0.0.1:${s.port}`, q = `?t=${s.token}`, H = {'X-ADF-Token': s.token};
  assert.equal((await fetch(`${base}/api/snapshots`)).status, 403, '沒有 token');
  assert.equal((await fetch(`${base}/api/snapshots?t=x`)).status, 403);
  const page = await fetch(`${base}/${q}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(await page.text(), /var compareReports=/);
  assert.deepEqual((await (await fetch(`${base}/api/info${q}`)).json()).next, {alpha: 'adf-business-rule'});
  assert.deepEqual((await (await fetch(`${base}/api/snapshots${q}`)).json()).snapshots, []);
  assert.equal((await fetch(`${base}/api/refresh${q}`, {method: 'POST'})).status, 403, 'POST 只接受 header token');
  assert.equal((await fetch(`${base}/api/refresh`, {method: 'POST', headers: {...H, Origin: 'http://evil.example'}})).status, 403);
  const r1 = await (await fetch(`${base}/api/refresh`, {method: 'POST', headers: H})).json();
  assert.equal(r1.created, true);
  assert.equal(readSnapshot(root, r1.id).snapshot.trigger, 'web');
  assert.equal((await (await fetch(`${base}/api/refresh`, {method: 'POST', headers: H})).json()).created, false);
  assert.equal((await (await fetch(`${base}/api/snapshots/${r1.id}${q}`)).json()).snapshot.id, r1.id);
  assert.equal((await fetch(`${base}/api/snapshots/..%2F..%2Fx${q}`)).status, 404);
  assert.ok((await (await fetch(`${base}/api/sitemap${q}`)).json()).sitemap.some(n => n.path === 'modules'));
  const f = await fetch(`${base}/files/modules/alpha/spec/requirements.md${q}`);
  assert.equal(f.status, 200);
  assert.match(f.headers.get('content-type'), /^text\/plain/);
  write(root, '../outside-secret.txt', 'x');
  t.after(() => fs.rmSync(path.join(root, '../outside-secret.txt'), {force: true}));
  for (const bad of ['modules/../../outside-secret.txt', 'src/app.js', 'modules/%2e%2e/x']) assert.notEqual((await fetch(`${base}/files/${bad}${q}`)).status, 200, bad);
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(root, '../outside-secret.txt'), path.join(root, 'modules/alpha/link.txt'));
    assert.equal((await fetch(`${base}/files/modules/alpha/link.txt${q}`)).status, 403);
  }
  const http = await import('node:http');
  const status = await new Promise(res => http.get({host: '127.0.0.1', port: s.port, path: `/api/info${q}`, headers: {Host: `evil.example:${s.port}`}}, r => { r.resume(); res(r.statusCode); }));
  assert.equal(status, 403, 'Host 不符（DNS rebinding）');
  await fetch(`${base}/api/next`, {method: 'POST', headers: {...H, 'Content-Type': 'application/json'}, body: JSON.stringify({next: {beta: 'adf-develop'}, module: null})});
  assert.deepEqual((await (await fetch(`${base}/api/info${q}`)).json()).next, {beta: 'adf-develop'});
});

test('本機伺服器：閒置超過設定時間自動結束', async t => {
  const root = project(t);
  let resolveClose;
  const closed = new Promise(r => { resolveClose = r; });
  const s = await startServer(root, {git: false, idleMinutes: 1, checkMs: 20, onClose: () => { resolveClose(true); }});
  t.after(() => s.close());
  s.state.lastSeen = Date.now() - 120000;
  assert.equal(await Promise.race([closed, new Promise(r => setTimeout(() => r(false), 1000))]), true);
});

test('更新 ADF 後沿用的伺服器是舊程式時，結束並重新啟動（含沒有 code 與 /api/shutdown 的舊版）', async t => {
  const root = project(t);
  const env = {...process.env}; delete env.CI;
  // 模擬更新前安裝的舊版：複製 skills 後改動 report.mjs（程式識別不同），並拿掉 code 與 /api/shutdown
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-report-old-'));
  t.after(() => fs.rmSync(old, {recursive: true, force: true}));
  fs.cpSync(path.join(repo, 'skills/adf-project-install'), path.join(old, 'skills/adf-project-install'), {recursive: true});
  const oldCli = path.join(old, 'skills/adf-project-install/scripts/report.mjs');
  const src = fs.readFileSync(oldCli, 'utf8');
  const legacy = src.replace(", code: CODE_ID});", "});").replace(/^.*p === '\/api\/shutdown'.*$/m, '');
  assert.notEqual(legacy, src);
  fs.writeFileSync(oldCli, legacy);
  const run = c => spawnSync(process.execPath, [c, root, '--no-open', '--no-git'], {encoding: 'utf8', env, timeout: 30000});
  t.after(async () => { const s = await findServer(root); if (s) await stopServer(root, s); });

  assert.equal(run(oldCli).status, 0);
  const before = await findServer(root);
  assert.ok(before, '舊伺服器已啟動');
  assert.equal(before.code, null);
  assert.equal(before.stale, true);

  const r = run(cli);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ADF 已更新/);
  assert.doesNotMatch(r.stdout, /沿用已在執行/);
  assert.throws(() => process.kill(before.pid, 0), '舊伺服器已結束');
  const after = await findServer(root);
  assert.notEqual(after.pid, before.pid);
  assert.equal(after.code, CODE_ID);
  assert.equal(after.stale, false);
  assert.equal(JSON.parse(fs.readFileSync(stateFile(root), 'utf8')).code, CODE_ID);

  // 同一版本：照常沿用
  const again = run(cli);
  assert.match(again.stdout, /沿用已在執行的報表伺服器/);
  assert.equal((await findServer(root)).pid, after.pid);

  // 新版伺服器以 /api/shutdown 自行結束
  assert.equal(await stopServer(root, after), true);
  assert.equal(fs.existsSync(stateFile(root)), false);
  assert.equal(await findServer(root), null);
});

const COMMON = p => [80, 443, 8080, 3000].includes(p);

test('開啟瀏覽器：依作業系統選擇指令，不經 shell；啟動失敗只回傳 false', async () => {
  assert.deepEqual(openCommand('C:\\r a.html', 'win32'), ['explorer.exe', ['C:\\r a.html']]);
  assert.deepEqual(openCommand('/t/r.html', 'darwin'), ['open', ['/t/r.html']]);
  assert.deepEqual(openCommand('/t/r.html', 'linux'), ['xdg-open', ['/t/r.html']]);
  const calls = [];
  const fake = ev => (cmd, args, o) => { calls.push([cmd, args, o.detached]); const h = {}; return {once: (e, f) => { h[e] = f; if (e === ev) queueMicrotask(f); }, unref() {}}; };
  assert.equal(await openInBrowser('/t/r.html', {platform: 'linux', spawnImpl: fake('spawn')}), true);
  assert.equal(await openInBrowser('/t/r.html', {platform: 'linux', spawnImpl: fake('error')}), false);
  assert.equal(await openInBrowser('/t/r.html', {platform: 'linux', spawnImpl: () => { throw new Error('x'); }}), false);
  let opts;
  await openInBrowser('/t/r.html', {platform: 'win32', spawnImpl: (cmd, args, o) => { opts = o; return fake('spawn')(); }});
  assert.equal(opts.windowsHide, true, 'Windows 不可彈出主控台視窗');
  assert.deepEqual(calls[0], ['xdg-open', ['/t/r.html'], true]);
});

test('結案預檢不重新執行專案 Hook（報表維持唯讀），module-check --gate 照常執行', t => {
  const root = project(t);
  write(root, 'tools/check.mjs', 'process.exit(0);\n');
  write(root, 'standards/hooks.md', '---\nid: HOOKS\nstatus: APPROVED\n---\n# 專案自訂 Hook\n\n## Hook 清單\n\n' +
    '| Hook | 位置 | 啟用 | 必要 | 適用 | 說明 | 流程 | 指令 | Windows 指令 | Unix 指令 | 逾時 | Standard |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n' +
    '| HK-CMD-01 | before:completion | Y | Y | 全部 | 說明 | — | tools/check.mjs | — | — | — | 不適用 |\n');
  const rec = path.join(root, 'modules/alpha/verification/hooks.md');
  const r = buildReport(root, {git: false, modules: ['alpha']});
  assert.ok(!fs.existsSync(rec));
  assert.equal(r.modules[0].gate.gates.find(g => g.id === 'G-13').state, 'BLOCKED');
  checkModule(path.join(root, 'modules/alpha'), {git: false, gate: true});
  assert.ok(fs.existsSync(rec), '對照：module-check --gate 會重新執行並寫入紀錄');
});

// ---------- 追溯圖、資料表與 Excel（v5.8.0：core/module-format.md 10.6、10.7） ----------
function traced(t) {
  const root = project(t);
  const m = 'modules/alpha';
  write(root, `${m}/spec/requirements.md`, '# R\n\n| ID | 名稱 | Status |\n|---|---|---|\n| REQ-001 | 查詢 | APPROVED |\n| REQ-002 | 停用 | APPROVED |\n| REQ-003 | 匯出 | DRAFT |\n| REQ-004 | 舊功能 | REMOVED |\n');
  write(root, `${m}/spec/rules.md`, '# Rules\n\n## Business Rules\n\n| ID | 規則 | 預期行為 | Source | Status |\n|---|---|---|---|---|\n| BR-001 | 狀態 D 不可修改 | 拒絕 | REQ-002 | APPROVED |\n\n' +
    '## Validation Rules\n\n| ID | 規則 | 預期行為 | Source | Status |\n|---|---|---|---|---|\n| VAL-001 | 帳號必填 | 錯誤 | REQ-001 | APPROVED |\n');
  write(root, `${m}/verification/functional-scenarios.md`, '# FS\n\n| ID | Source | User Flow | UI Expected | Related Test | Status |\n|---|---|---|---|---|---|\n| FS-001 | REQ-001 | 查詢 | 結果 | TC-001 | APPROVED |\n');
  write(root, `${m}/verification/test-cases.md`, '# TC\n\n| ID | Source | Scenario | Expected Result | Status |\n|---|---|---|---|---|\n' +
    '| TC-001 | VAL-001 | FS-001 | 查到 | APPROVED |\n| TC-002 | BR-001 | | 拒絕 | DRAFT |\n| TC-003 | REQ-009 | | =SUM(A1) & <b> | APPROVED |\n| TC-004 | REQ-004 | | 舊 | APPROVED |\n');
  write(root, `${m}/verification/traceability.md`, '# T\n\n| Source | Rule | Functional Scenario | Test | Result |\n|---|---|---|---|---|\n| REQ-001 | VAL-001 | FS-001 | TC-001 | PASS |\n| REQ-002 | BR-001 | | TC-002 | NOT_RUN |\n');
  write(root, `${m}/design/design.md`, '# D\n\n## Database\n\n### Table Usage\n\n| 資料表 | 來源 | 操作 | 功能 | 用途 | 限制 |\n|---|---|---|---|---|---|\n| SYS_USER | EXISTING | R | REQ-001 | 查詢 | 唯讀 |\n| SYS_LOG | NEW | C | REQ-002 | 記錄 | — |\n');
  write(root, 'modules/beta/design/design.md', '# D\n\n## Database\n\n### Table Usage\n\n| 資料表 | 來源 | 操作 | 功能 | 用途 |\n|---|---|---|---|---|\n| SYS_USER | EXISTING | U | REQ-001 | 停用 |\n');
  return root;
}

test('追溯圖：需求 → 規則 → 情境 → 測試，含 traceability 的同一列；REMOVED 不列入、未定義的引用標示 missing', t => {
  const r = buildReport(traced(t), {git: false});
  const tr = r.modules[0].trace;
  const ids = tr.nodes.map(n => n.id);
  assert.deepEqual(ids, ['REQ-001', 'REQ-002', 'REQ-003', 'REQ-009', 'BR-001', 'VAL-001', 'FS-001', 'TC-001', 'TC-002', 'TC-003', 'TC-004']);
  assert.ok(!ids.includes('REQ-004') && !tr.edges.some(([a]) => a === 'REQ-004'), 'REMOVED 的需求與它的連結都不列入');
  assert.equal(tr.nodes.find(n => n.id === 'REQ-009').missing, true);
  assert.equal(tr.nodes.find(n => n.id === 'TC-001').result, 'PASS');
  assert.equal(tr.nodes.find(n => n.id === 'REQ-001').file, 'spec/requirements.md');
  for (const e of [['REQ-001', 'VAL-001'], ['REQ-001', 'FS-001'], ['VAL-001', 'FS-001'], ['FS-001', 'TC-001'], ['VAL-001', 'TC-001'], ['REQ-002', 'BR-001'], ['BR-001', 'TC-002'], ['REQ-009', 'TC-003']])
    assert.ok(tr.edges.some(([a, b]) => a === e[0] && b === e[1]), e.join('→'));
  assert.ok(tr.edges.every(([a, b]) => ['REQ', 'RULE', 'FS', 'TC'].indexOf(tr.nodes.find(n => n.id === a).col) < ['REQ', 'RULE', 'FS', 'TC'].indexOf(tr.nodes.find(n => n.id === b).col)), '連結一律由上游指向下游');
  const x = traceIndex(tr);
  assert.deepEqual(x.tests('REQ-001'), ['TC-001']);
  assert.equal(x.uncovered('REQ-001'), false);
  assert.equal(x.uncovered('REQ-002'), true, '只有 DRAFT 的測試不算涵蓋（與覆蓋率相同）');
  assert.equal(x.uncovered('REQ-003'), true);
  assert.equal(x.uncovered('TC-004'), true, '上游已 REMOVED 的測試視為沒有上游');
  assert.deepEqual(x.reach('FS-001').sort(), ['FS-001', 'REQ-001', 'TC-001', 'VAL-001']);
  assert.deepEqual(traceGraph({}), {nodes: [], edges: []});
  assert.deepEqual(r.modules[1].trace, {nodes: [], edges: []});
});

const unzip = bytes => {
  const b = Buffer.from(bytes), files = {};
  const crc = d => { let c = 0xFFFFFFFF; for (const x of d) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; } return (c ^ 0xFFFFFFFF) >>> 0; };
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let off = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    assert.equal(b.readUInt32LE(off), 0x02014b50);
    const n = b.readUInt16LE(off + 28), local = b.readUInt32LE(off + 42), name = b.toString('utf8', off + 46, off + 46 + n);
    const size = b.readUInt32LE(local + 18), start = local + 30 + b.readUInt16LE(local + 26), data = b.subarray(start, start + size);
    assert.equal(crc(data), b.readUInt32LE(off + 16), `${name} CRC`);
    files[name] = data.toString('utf8');
    off += 46 + n;
  }
  return files;
};

test('匯出 Excel：工作表涵蓋總覽、Module、Stage、結案預檢、覆蓋率、追溯、資料表與檢查發現；ZIP 結構與 CRC 正確', t => {
  const r = buildReport(traced(t), {git: false});
  const sheets = reportSheets(r);
  assert.deepEqual(sheets.map(s => s.name), ['總覽', 'Module', 'Stage', '結案預檢', '覆蓋率', '移轉進度', '需求追溯', '追溯連結', '資料表', '模組關聯', '開放入口', '變更紀錄', '重複異動功能', '檢查發現']);
  const by = Object.fromEntries(sheets.map(s => [s.name, s.rows]));
  assert.deepEqual(by['資料表'].slice(1).map(r => [r[0], r[2], r.slice(3, 7).join('')]), [['SYS_LOG', 'alpha', 'Y'], ['SYS_USER', 'alpha', 'Y'], ['SYS_USER', 'beta', 'Y']]);
  const req2 = by['需求追溯'].find(r => r[0] === 'alpha' && r[1] === 'REQ-002');
  assert.equal(req2[7], 'TC-002');
  assert.equal(req2[9], 'Y', '沒有已核准測試');
  assert.ok(by['檢查發現'].some(r => r[0] === 'broken' && r[1] === 'ERROR'), '無法檢查的 Module 列在檢查發現');
  const files = unzip(xlsxBytes(sheets));
  assert.deepEqual(Object.keys(files).slice(0, 5), ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml']);
  assert.equal(Object.keys(files).filter(f => f.startsWith('xl/worksheets/')).length, sheets.length);
  assert.match(files['xl/workbook.xml'], /<sheet name="需求追溯" sheetId="7" r:id="rId7"\/>/);
  const trace = files['xl/worksheets/sheet7.xml'];
  assert.match(trace, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/);
  assert.match(trace, /=SUM\(A1\) &amp; &lt;b&gt;/, '文字一律以字串寫入並跳脫，不會變成公式或標籤');
  assert.doesNotMatch(trace, /<f>/);
  // 工作表名稱：去除不允許的字元、截到 31 字、重複時加序號
  const wb = unzip(xlsxBytes([{name: 'a/b', rows: [['x']]}, {name: 'A/B', rows: []}, {name: 'x'.repeat(40), rows: [[1, null, '']]}]))['xl/workbook.xml'];
  assert.match(wb, /name="a_b"/); assert.match(wb, /name="A_B_2"/); assert.match(wb, new RegExp(`name="${'x'.repeat(31)}"`));
});

test('畫面注入追溯、Excel 函式；舊版資料（沒有 trace／tables）也能匯出', t => {
  const html = renderViewer({mode: 'static', list: [], snapshots: {}, sitemap: []});
  for (const f of ['compareReports', 'traceIndex', 'moduleGraph', 'reportSheets', 'xlsxBytes']) assert.match(html, new RegExp(`var ${f}=`));
  assert.ok(!html.includes('/*ADF:COMPARE*/'));
  const r = buildReport(project(t), {git: false});
  for (const m of r.modules) { delete m.trace; delete m.tables; delete m.links; }
  assert.deepEqual(moduleGraph(r).edges, []);
  const sheets = reportSheets(r);
  assert.equal(sheets.find(s => s.name === '需求追溯').rows.length, 1);
  assert.ok(xlsxBytes(sheets).length > 1000);
});

test('CLI --xlsx：當下計算並寫出 Excel，不建立報表資料', t => {
  const root = traced(t), out = path.join(root, 'out', 'r.xlsx');
  const res = spawnSync(process.execPath, [cli, root, '--xlsx', out, '--no-git'], {encoding: 'utf8'});
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /已匯出 Excel/);
  assert.ok(Object.keys(unzip(fs.readFileSync(out))).includes('xl/worksheets/sheet9.xml'));
  assert.ok(!fs.existsSync(path.join(root, '.adf/reports')));
});

// 移轉進度（core/module-format.md 10.10）
function migrated(t) {
  const root = project(t);
  const mig = (id, edits = []) => manifest(id, [['origin: NEW', 'origin: MIGRATION'], ['type: NEW', 'type: MIGRATION'], ...edits]);
  write(root, 'modules/m1/manifest.yaml', mig('m1', [['comparison: not_applicable', 'comparison: done']]));
  write(root, 'modules/m1/analysis/legacy-behavior.md', '# LB\n\n| ID | 入口 | 類別 | 行為 | 證據位置 | 確定度 | 風險 | 規則 | Status |\n|---|---|---|---|---|---|---|---|---|\n' +
    '| LB-001 | q.asp | 查詢 | 查詢 | q.asp:1 | CONFIRMED | HIGH | | |\n| LB-002 | q.asp | 分支 | 停用 | q.asp:9 | UNKNOWN | NORMAL | | |\n| LB-003 | q.asp | 交易 | 存檔 | q.asp:20 | CONFIRMED | HIGH | | |\n');
  write(root, 'modules/m1/verification/test-cases.md', '# TC\n\n| ID | Source | Expected Result | Status |\n|---|---|---|---|\n| TC-001 | LB-001 | 查到 | APPROVED |\n| TC-002 | LB-002 | 停用 | APPROVED |\n| TC-003 | LB-003 | 存檔 | APPROVED |\n');
  write(root, 'modules/m1/verification/comparison.md', '# C\n\n## 差異清單\n\n| TC | LB | 面向 | 欄位 | Legacy | Target | 分類 | 依據 | 處理 |\n|---|---|---|---|---|---|---|---|---|\n' +
    '| TC-001 | LB-001 | 畫面 | — | a | a | PASS | | |\n| TC-002 | LB-002 | 畫面 | x | 1 | 2 | PASS | | |\n| TC-002 | LB-002 | DB 寫入 | y | 1 | 3 | MIGRATION_DEFECT | | |\n| TC-003 | LB-003 | DB 寫入 | z | 1 | 1 | REVIEW_REQUIRED | | |\n');
  write(root, 'modules/m2/manifest.yaml', mig('m2'));
  write(root, 'module-map.md', '---\nstatus: APPROVED\nstrategy: S1\n---\n# 模組地圖\n\n## 模組清單\n\n| Module | 名稱 | 範圍 | 情境 | 優先順序 | 依賴 | 依據 | Status |\n|---|---|---|---|---|---|---|---|\n' +
    '| m1 | 查詢 | 待定 | MIGRATION | 1 | | | ACTIVE |\n| m2 | 停用 | 待定 | MIGRATION | 2 | | | ACTIVE |\n| m3 | 匯出 | 待定 | MIGRATION | 3 | | | PLANNED |\n| m4 | 列印 | 待定 | MIGRATION | | | | DROPPED |\n| alpha | 新功能 | 待定 | NEW | | | | ACTIVE |\n\n## 未分配\n\n| 範圍 | 原因 | 處理 |\n|---|---|---|\n');
  return root;
}

test('移轉進度：每個 Module 的 LB 涵蓋、比對分類（每個 TC 取最嚴重）與狀態；專案加總與模組地圖的建立／完成', t => {
  const r = buildReport(migrated(t), {git: false});
  const by = Object.fromEntries(r.modules.map(m => [m.id, m]));
  const g = by.m1.migration;
  assert.equal(g.type, 'MIGRATION');
  assert.equal(g.state, 'COMPARED', '結果比對 Stage 完成');
  assert.deepEqual(g.lb, {total: 3, compared: 2, high: 2, high_compared: 1, passed: 1, unknown: 1}, '與 module-check 的 Legacy 覆蓋率相同');
  assert.deepEqual(g.high_uncovered, ['LB-003'], 'REVIEW_REQUIRED 不算已比對');
  assert.equal(g.tc, 3);
  assert.equal(g.classes.PASS, 1);
  assert.equal(g.classes.MIGRATION_DEFECT, 1, 'TC-002 同時有 PASS 與 MIGRATION_DEFECT，取最嚴重');
  assert.equal(g.classes.REVIEW_REQUIRED, 1);
  assert.equal(Object.values(g.classes).reduce((a, b) => a + b, 0), g.tc, '各分類加總等於比對 TC 數');
  assert.deepEqual(g.defects, ['TC-002']);
  assert.equal(by.m2.migration.state, 'NOT_STARTED');
  assert.equal(by.alpha.migration, null, 'NEW 沒有 Legacy 行為清單時不計入');
  const M = r.migration;
  assert.equal(M.modules, 2);
  assert.deepEqual(M.states, {DONE: 0, COMPARED: 1, COMPARING: 0, NOT_STARTED: 1});
  assert.equal(M.lb.total, 3);
  assert.equal(M.classes.MIGRATION_DEFECT, 1);
  assert.deepEqual({total: M.map.total, created: M.map.created, planned: M.map.planned, dropped: M.map.dropped, done: M.map.done}, {total: 3, created: 2, planned: 1, dropped: 1, done: 0}, '只計 MIGRATION／RETROFIT_VERIFY，不做的不在分母');
  assert.deepEqual(M.map.rows.map(x => [x.module, x.state]), [['m1', 'COMPARED'], ['m2', 'NOT_STARTED'], ['m3', 'PLANNED'], ['m4', 'DROPPED']]);
  // --module 只看部分 Module 時不比對模組地圖
  assert.equal(buildReport(migrated(t), {git: false, modules: ['m1']}).migration.map, null);
  // Excel：移轉進度工作表含尚未建立的作業，總覽有移轉摘要
  const sheets = reportSheets(r), sh = Object.fromEntries(sheets.map(s => [s.name, s.rows]));
  const head = sh['移轉進度'][0];
  const row = sh['移轉進度'].find(x => x[0] === 'm1');
  assert.equal(row[head.indexOf('MIGRATION_DEFECT')], 1);
  assert.equal(row[head.indexOf('整體涵蓋（已比對／總數）')], '2／3（66%）');
  assert.ok(sh['移轉進度'].some(x => x[0] === 'm3' && x[3] === '尚未建立'));
  assert.deepEqual(head.slice(11, 11 + COMPARE_ORDER.length), COMPARE_ORDER, 'Excel 的分類順序與 COMPARE_ORDER 相同');
  assert.ok(sh['總覽'].some(x => x[0] === '移轉完成' && x[1] === '0／3（0%）'));
  // 舊資料沒有 migration：Excel 照常產生
  const old = JSON.parse(JSON.stringify(r)); delete old.migration; for (const m of old.modules) delete m.migration;
  assert.equal(reportSheets(old).find(s => s.name === '移轉進度').rows.length, 1);
  assert.match(renderViewer(r), /function migrationView\(R,snap\)/);
});

test('移轉進度：適用 Stage 全部完成為 DONE；只有差異清單時為 COMPARING', () => {
  const progress = (done, total, cmp) => ({done, total, stages: [{key: 'verification.comparison', state: cmp, raw: cmp}]});
  const coverage = {legacy: null};
  assert.equal(migrationOf({type: 'MIGRATION', coverage, progress: progress(5, 5, 'done')}).state, 'DONE');
  assert.equal(migrationOf({type: 'MIGRATION', coverage, rowsBy: {'差異清單': [{vals: {tc: ['TC-1'], cls: 'SPEC_GAP'}}]}, progress: progress(1, 5, 'pending')}).state, 'COMPARING');
  assert.equal(migrationOf({type: 'NEW', coverage, progress: progress(1, 5, 'pending')}), null);
  assert.equal(migrationTotals([]).map, null);
});

test('大型追溯：關聯上千條時查詢結果依節點記住，畫面有上限與分頁', () => {
  const nodes = [], edges = [];
  for (let i = 1; i <= 40; i++) nodes.push({id: `REQ-${i}`, col: 'REQ', status: 'APPROVED'});
  for (let i = 1; i <= 300; i++) nodes.push({id: `TC-${i}`, col: 'TC', status: i % 2 ? 'APPROVED' : 'DRAFT'});
  for (let i = 1; i <= 40; i++) for (let j = 1; j <= 30; j++) edges.push([`REQ-${i}`, `TC-${(i * 7 + j) % 300 + 1}`]);
  const x = traceIndex({nodes, edges});
  assert.equal(edges.length, 1200);
  assert.equal(x.tests('REQ-1'), x.tests('REQ-1'), '同一節點只計算一次');
  assert.equal(x.tests('REQ-1').length, 30);
  assert.equal(x.uncovered('REQ-1'), false);
  const html = renderViewer({mode: 'static', list: [], snapshots: {}, sitemap: []});
  assert.match(html, /var TRACE_MAX_NODES=150,TRACE_MAX_EDGES=300,TRACE_PAGE=50;/);
  assert.match(html, /function pager\(total,pg,key\)/);
});

test('基準切換（core/module-format.md 第 18 節）：migration.cutover、專案加總「已切換 X／Y」、畫面與 Excel 欄位', t => {
  const root = migrated(t);
  const setBaseline = (m, b) => { const f = path.join(root, `modules/${m}/manifest.yaml`); fs.writeFileSync(f, setBaselineText(fs.readFileSync(f, 'utf8'), b)); };
  setBaseline('m1', {authority: 'APPROVED_BASELINE', cutover: {status: 'CUTOVER_DONE', work_item: 'WI-001', decided_by: '王小明', decided_at: '2026-12-21T01:02:03Z', ref: null, legacy_ref: 'legacy-v1.0', legacy_disposition: 'RETIRED', note: '無版控'}});
  setBaseline('m2', {authority: 'LEGACY', cutover: {status: 'PENDING'}});
  const r = buildReport(root, {git: false});
  const by = Object.fromEntries(r.modules.map(m => [m.id, m]));
  assert.deepEqual(by.m1.migration.cutover, {authority: 'APPROVED_BASELINE', status: 'CUTOVER_DONE', work_item: 'WI-001', decided_by: '王小明', decided_at: '2026-12-21T01:02:03Z', legacy_ref: 'legacy-v1.0', legacy_disposition: 'RETIRED'});
  assert.equal(by.m2.migration.cutover.status, 'PENDING');
  assert.deepEqual(r.migration.cutover, {total: 2, done: 1, pending: 1});
  const sh = Object.fromEntries(reportSheets(r).map(s => [s.name, s.rows]));
  const head = sh['移轉進度'][0], row = sh['移轉進度'].find(x => x[0] === 'm1');
  assert.equal(row[head.indexOf('基準切換')], 'CUTOVER_DONE');
  assert.equal(row[head.indexOf('舊程式 legacy_ref')], 'legacy-v1.0');
  assert.ok(sh['總覽'].some(x => x[0].startsWith('已切換基準') && /1／2/.test(x[1])));
  assert.match(renderViewer(r), /function cutLabel\(c\)/);
  // 範本預設（NOT_APPLICABLE）與沒有 module.baseline 的舊 Module 都不計入
  const plain = buildReport(migrated(t), {git: false});
  assert.equal(plain.modules.find(m => m.id === 'm1').migration.cutover.status, 'NOT_APPLICABLE');
  assert.deepEqual(plain.migration.cutover, {total: 0, done: 0, pending: 0});
});
