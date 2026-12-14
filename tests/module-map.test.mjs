// ADF 模組地圖（skills/adf-project-install/scripts/module-map.mjs）與 module-check 的 K-02，依 core/module-format.md 第 17 節。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {scanProject, buildPlan, checkMap, parseMap, renderMap, readFeatures, inScope, tablesIn, MAP_FIELDS, UNASSIGNED_FIELDS, MAP_TEMPLATE, MAP_FILE} from '../skills/adf-project-install/scripts/module-map.mjs';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/module-map.mjs');
const manifest = fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/manifest.yaml'), 'utf8');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const run = (...args) => spawnSync(process.execPath, [cli, ...args], {encoding: 'utf8', windowsHide: true});

function tmp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-modmap-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
}

// Legacy ASP 請假／加班，選單 menu.xml，Target 已有請假查詢的 Controller
function legacyProject(t) {
  const r = tmp(t);
  write(r, 'legacy/common/db.inc', 'conn\n');
  write(r, 'legacy/leave/apply.asp', '<!-- #include file="../common/db.inc" -->\n<% sql = "INSERT INTO LEAVE_FORM (A) VALUES (1)" %>\n');
  write(r, 'legacy/leave/apply_save.asp', '<% sql = "UPDATE LEAVE_FORM SET X=1" %>\n');
  write(r, 'legacy/leave/query.asp', '<!-- #include file="../common/db.inc" -->\n<% sql = "SELECT * FROM LEAVE_FORM l JOIN EMP e" %>\n');
  write(r, 'legacy/ot/query.asp', '<!-- #include file="../common/db.inc" -->\nSELECT * FROM OT_FORM\n');
  write(r, 'legacy/tools/fix.asp', 'x\n');
  write(r, 'legacy/menu.xml', '<menu>\n <item name="請假申請" url="leave/apply.asp"/>\n <item name="請假查詢" url="leave/query.asp"/>\n <item name="加班查詢" url="ot/query.asp"/>\n</menu>\n');
  write(r, 'src/main/java/com/acme/leave/LeaveQueryController.java', '@RestController\n@RequestMapping("/api/leave/query")\npublic class LeaveQueryController {}\n');
  write(r, 'src/main/resources/mapper/LeaveQueryMapper.xml', '<select>select * from leave_form where emp_id = #{id}</select>\n');
  write(r, 'node_modules/x/index.asp', 'ignored\n');
  return r;
}
const addModule = (r, m) => write(r, `modules/${m}/manifest.yaml`, manifest.replace(/CHANGE_ME/g, m));
const mapText = (rows, un = [], fm = 'status: APPROVED\nstrategy: S1') => `---\n${fm}\n---\n# 模組地圖\n\n## 模組清單\n\n| ${MAP_FIELDS.map(f => f.name).join(' | ')} |\n|${MAP_FIELDS.map(() => '---').join('|')}|\n${rows.map(x => `| ${x.join(' | ')} |`).join('\n')}\n\n## 未分配\n\n| ${UNASSIGNED_FIELDS.map(f => f.name).join(' | ')} |\n|---|---|---|\n${un.map(x => `| ${x.join(' | ')} |`).join('\n')}\n`;
const codes = (r, c) => r.findings.filter(f => f.code === c);

test('scan detects the project state: empty, adopted later, or with modules', t => {
  const empty = tmp(t);
  assert.equal(scanProject(empty).state, 'A');
  const r = legacyProject(t);
  const s = scanProject(r);
  assert.equal(s.state, 'B');
  assert.deepEqual(s.tech, ['API', 'ASP', 'Java']);
  assert.ok(!s.entries.some(e => e.path.startsWith('node_modules')), 'node_modules 不掃描');
  assert.ok(!s.entries.some(e => e.path.endsWith('db.inc')), '被 include 的檔案不是入口');
  assert.equal(s.entries.find(e => e.path === 'legacy/ot/query.asp').menu, 'legacy/menu.xml:4', '同檔名時以較長的路徑比對選單');
  assert.equal(s.entries.find(e => e.path === 'legacy/ot/query.asp').label, '加班查詢');
  assert.deepEqual(s.entries.find(e => e.kind === 'api').routes, ['/api/leave/query']);
  assert.deepEqual(s.entries.find(e => e.kind === 'api').tables, ['LEAVE_FORM'], 'Controller 合併同名 Mapper 的資料表');
  assert.deepEqual(s.shared, [{path: 'legacy/common/db.inc', by: 3}]);
  addModule(r, 'leave-query');
  assert.equal(scanProject(r).state, 'C');
});

test('S1 groups by menu task, merges helper pages, proposes a shared module and keeps unlisted pages unassigned', t => {
  const r = legacyProject(t);
  const p = buildPlan(r);
  assert.equal(p.recommended, 'S1');
  assert.deepEqual(p.rows.map(x => [x.module, x.name, x.scenario, x.priority]), [
    ['common', '共用程式（待確認）', 'MIGRATION', 0],
    ['leave-apply', '請假申請', 'MIGRATION', 1],
    ['leave-query', '請假查詢', 'MIGRATION', 2],
    ['ot-query', '加班查詢', 'MIGRATION', 3],
  ]);
  assert.deepEqual(p.rows[1].scope.sort(), ['legacy/leave/apply.asp', 'legacy/leave/apply_save.asp']);
  assert.ok(p.rows[2].scope.includes('src/main/java/com/acme/leave/LeaveQueryController.java'));
  assert.match(p.rows[2].notes.join(), /RETROFIT_VERIFY/);
  assert.deepEqual(p.rows[1].deps, ['common']);
  assert.deepEqual(p.unassigned.map(u => u.scope), ['legacy/tools/fix.asp']);
  const s2 = buildPlan(r, {strategy: 'S2'});
  assert.deepEqual(s2.rows.map(x => x.module), ['common', 'leave', 'ot']);
  assert.match(s2.rows[1].name, /待確認/, 'S2 一個 Module 含多個作業，名稱交 Human');
  const s3 = buildPlan(r, {strategy: 'S3'});
  assert.ok(s3.rows.some(x => x.module === 'acme-leave' && x.scenario === 'BASELINE_ADOPTION'));
  assert.ok(!s3.rows.some(x => x.module === 'common'));
});

test('empty project plans from a task list; the rendered map parses back without problems', t => {
  const r = tmp(t);
  const features = readFeatures('# 作業\nleave-request 請假申請\n- 請假查詢\n');
  const p = buildPlan(r, {features});
  assert.equal(p.scan.state, 'A');
  assert.deepEqual(p.rows.map(x => [x.module, x.name, x.scenario, x.scope]), [['leave-request', '請假申請', 'NEW', ['待定']], ['module-02', '請假查詢', 'NEW', ['待定']]]);
  const m = parseMap(renderMap(p));
  assert.deepEqual(m.problems, []);
  assert.equal(m.status, 'DRAFT');
  assert.deepEqual(m.rows.map(x => x.module), ['leave-request', 'module-02']);
  assert.deepEqual(m.rows[0].scopeList, [], '待定不是範圍');
  const tpl = parseMap(fs.readFileSync(MAP_TEMPLATE, 'utf8'));
  assert.deepEqual(tpl.problems, []);
  assert.deepEqual(tpl.head, MAP_FIELDS.map(f => f.name));
  assert.deepEqual(tpl.unassignedHead, UNASSIGNED_FIELDS.map(f => f.name));
});

test('plan --write creates module-map.md once and never overwrites it', t => {
  const r = legacyProject(t);
  let res = run('plan', r);
  assert.equal(res.status, 0);
  assert.ok(!fs.existsSync(path.join(r, MAP_FILE)), '預設只預覽');
  res = run('plan', r, '--write');
  assert.equal(res.status, 0);
  const first = fs.readFileSync(path.join(r, MAP_FILE), 'utf8');
  assert.match(first, /^status: DRAFT$/m);
  write(r, 'legacy/ot/apply.asp', 'x\n');
  write(r, 'legacy/menu.xml', '<menu>\n <item name="請假申請" url="leave/apply.asp"/>\n <item name="請假查詢" url="leave/query.asp"/>\n <item name="加班查詢" url="ot/query.asp"/>\n <item name="加班申請" url="ot/apply.asp"/>\n</menu>\n');
  res = run('plan', r, '--write', '--json');
  const j = JSON.parse(res.stdout);
  assert.equal(j.exists, true);
  assert.equal(j.written, false);
  assert.deepEqual(j.uncovered.map(x => x.module), ['ot-apply']);
  assert.equal(fs.readFileSync(path.join(r, MAP_FILE), 'utf8'), first);
  assert.equal(run('plan', r, '--strategy', 'S9').status, 2);
});

test('check reports K-01 to K-06', t => {
  const r = legacyProject(t);
  addModule(r, 'leave-query');
  addModule(r, 'payroll');
  write(r, MAP_FILE, mapText([
    ['leave-query', '請假查詢', 'legacy/leave/query.asp、src/main/java/**', 'MIGRATION', '1', '', 'legacy/menu.xml:3', 'ACTIVE'],
    ['leave-all', '請假', 'legacy/leave/', 'MIGRATION', '2', '', '', 'PLANNED'],
    ['ot-query', '加班查詢', 'legacy/ot/*.asp', 'MIGRATION', '3', 'auth', '', 'PLANNED'],
  ], [['legacy/tools/', '管理員工具', '不移轉']], 'status: APPROVED\nstrategy: S1\nmax_entries: 2'));
  const c = checkMap(r);
  assert.deepEqual(codes(c, 'K-01').map(f => f.message), ['「依賴」的 auth 不在模組地圖中']);
  assert.deepEqual(codes(c, 'K-02').map(f => f.id), ['payroll']);
  assert.deepEqual(codes(c, 'K-03').map(f => f.id), ['leave-all', 'ot-query']);
  assert.deepEqual(codes(c, 'K-04').map(f => f.id), [], '全部入口都有負責的 Module 或在未分配');
  assert.deepEqual(codes(c, 'K-05').map(f => f.id), ['leave-query、leave-all']);
  assert.deepEqual(codes(c, 'K-06').map(f => f.id), ['leave-all'], 'leave-all 有 3 個入口，超過 max_entries 2');
  write(r, MAP_FILE, mapText([['leave-query', '請假查詢', 'legacy/leave/query.asp', 'MIGRATION', '1', '', '', 'ACTIVE'], ['payroll', '薪資', '待定', 'NEW', '', '', '', 'ACTIVE']]));
  assert.deepEqual(codes(checkMap(r), 'K-04').map(f => f.id).sort(), ['legacy/leave/apply.asp', 'legacy/leave/apply_save.asp', 'legacy/ot/query.asp', 'legacy/tools/fix.asp', 'src/main/java/com/acme/leave/LeaveQueryController.java']);
  assert.equal(run('check', r).status, 3);
  write(r, MAP_FILE, mapText([['Leave_Query', '', 'x', 'MIGRATE', 'a', '', '', 'DONE']], [], 'status: OK\nstrategy: S7'));
  const bad = checkMap(r);
  assert.ok(codes(bad, 'K-01').length >= 6);
  assert.equal(run('check', r).status, 1);
  fs.rmSync(path.join(r, MAP_FILE));
  assert.equal(checkMap(r).exists, false);
  assert.equal(run('check', r).status, 0);
});

test('module-check reports K-02 only when the project has a map that does not list the module', t => {
  const r = tmp(t);
  write(r, '.adf/migration.json', '{"status":"verified"}');
  addModule(r, 'leave-query');
  const k02 = () => checkModule(path.join(r, 'modules/leave-query'), {git: false, gate: true, project: r}).findings.filter(f => f.code === 'K-02');
  assert.deepEqual(k02(), []);
  write(r, MAP_FILE, mapText([['leave-apply', '請假申請', '待定', 'NEW', '1', '', '', 'PLANNED']]));
  const f = k02();
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'WARN');
  const res = checkModule(path.join(r, 'modules/leave-query'), {git: false, gate: true, project: r});
  assert.equal(res.gate.gates.find(g => g.id === 'G-01').state, 'PASS', 'K-02 不阻擋結案');
  write(r, MAP_FILE, mapText([['leave-query', '請假查詢', '待定', 'NEW', '1', '', '', 'ACTIVE']]));
  assert.deepEqual(k02(), []);
});

test('scope matching and table detection', () => {
  assert.ok(inScope('legacy/leave/query.asp', ['legacy/leave/']));
  assert.ok(inScope('legacy/leave/query.asp', ['legacy/leave']));
  assert.ok(!inScope('legacy/leave2/query.asp', ['legacy/leave']));
  assert.ok(inScope('legacy/ot/query.asp', ['legacy/*/query.asp']));
  assert.ok(!inScope('legacy/ot/sub/query.asp', ['legacy/*/query.asp']));
  assert.ok(inScope('src/a/b/C.java', ['src/**/*.java']));
  assert.ok(inScope('src/C.java', ['src/**/*.java']));
  assert.ok(inScope('src/a/C.java', ['src/**']));
  assert.deepEqual([...tablesIn('select * from leave_form l join HR.EMP e; // copied from the list\nUPDATE DUAL')], ['LEAVE_FORM', 'HR.EMP']);
});
