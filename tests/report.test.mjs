// ADF 進度報表（skills/adf-project-install/scripts/report.mjs）：彙整 module-check 結果、快照、版本比較、本機伺服器與匯出單檔。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';
import {buildReport, renderViewer, exportHtml, stageProgress, nextHint, openCommand, openInBrowser, createSnapshot, listSnapshots, readSnapshot,
  pruneSnapshots, compareReports, snapshotId, startServer, checkPort, tree, parseTableUsage, SNAPSHOT_KEEP} from '../skills/adf-project-install/scripts/report.mjs';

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
  assert.deepEqual(beta.next, {skill: 'adf-requirement-analysis', reason: 'adf-ask 依實際 Artifact 判斷', source: 'adf-ask'});
  assert.equal(r.format, 2);
  assert.equal(r.snapshot, null);
  assert.equal(r.sitemap, undefined, '檔案樹改由伺服器即時提供，不放進資料');
  assert.throws(() => buildReport(project(t), {modules: ['nope']}), /找不到 Module：nope/);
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
  let closed = false;
  const s = await startServer(root, {git: false, idleMinutes: 1, checkMs: 20, onClose: () => { closed = true; }});
  t.after(() => s.close());
  s.state.lastSeen = Date.now() - 120000;
  await new Promise(r => setTimeout(r, 120));
  assert.equal(closed, true);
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
