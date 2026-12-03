// 模組關聯（skills/adf-project-install/scripts/module-links.mjs），依共用規範 core/module-format.md 第 11 節。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {parseModuleLinks, parseParams, LINK_FIELDS, ENTRY_FIELDS} from '../skills/adf-project-install/scripts/module-links.mjs';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';

const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };

const manifest = (id, changes = {}) => `module:
  id: ${id}
  name: ${id}
  origin: NEW
work_item:
  id: WI-${id}
  type: NEW
  intents:
    - FEATURE
  title: ${id}
  base_ref: null
  changes:
    added: []
    modified: [${(changes.modified || []).join(', ')}]
    removed: [${(changes.removed || []).join(', ')}]
status:
  analysis: pending
review:
  status: IN_PROGRESS
`;
const rules = ids => `# Rules\n\n## UI Rules\n\n| ID | 規則 | 條件 | 預期行為 | Source | Status |\n|---|---|---|---|---|---|\n${ids.map(([id, st]) => `| ${id} | 規則 | 條件 | 行為 | Approved Baseline | ${st || 'APPROVED'} |`).join('\n')}\n`;
const LINK_HEAD = '| 類型 | 觸發 | 目標 Module | 目標功能 | 參數 | 說明 | 過渡處理 | Status |\n|---|---|---|---|---|---|---|---|';
const ENTRY_HEAD = '| 功能 | 類型 | 參數 | 說明 | Status |\n|---|---|---|---|---|';
const design = ({links = [], entries = null}) => `# Design\n\n## Database\n\n### Module Links\n\n${LINK_HEAD}\n${links.join('\n')}\n` +
  (entries ? `\n### Entry Points\n\n${ENTRY_HEAD}\n${entries.join('\n')}\n` : '');

// order-list（A，清單）→ order-maint（B，維護）
function project(t, {aLinks, aRules = [['UI-005']], bRules = [['UI-002']], bEntries = null, bChanges = {}, aExtra = ''} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-ml-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, '.adf/migration.json', '{}');
  write(root, 'modules/order-list/manifest.yaml', manifest('order-list'));
  write(root, 'modules/order-list/spec/rules.md', rules(aRules));
  write(root, 'modules/order-list/design/design.md', design({links: aLinks ?? ['| NAVIGATE | UI-005 | order-maint | UI-002 | orderNo | 清單點擊開啟明細 | 不適用 | APPROVED |']}) + aExtra);
  write(root, 'modules/order-maint/manifest.yaml', manifest('order-maint', bChanges));
  write(root, 'modules/order-maint/spec/rules.md', rules(bRules));
  write(root, 'modules/order-maint/design/design.md', design({entries: bEntries}));
  return root;
}
const xs = (root, mod = 'order-list', opts = {}) => checkModule(path.join(root, 'modules', mod), {git: false, ...opts}).findings.filter(f => f.code.startsWith('X-'));
const codes = list => list.map(f => `${f.level} ${f.code}`).sort();

test('parseModuleLinks: reads every defined field, params and status', () => {
  const r = parseModuleLinks(design({
    links: ['| NAVIGATE | UI-005、FS-004 | order-maint | UI-002 | orderNo、mode | 清單點擊開啟明細 | 不適用 | APPROVED |', '| API | API-003 | customer | API-001 | 無 | 帶出客戶名稱 | 不適用 | DRAFT |'],
    entries: ['| UI-002 | NAVIGATE、EMBED | orderNo、mode? | 需有查詢權限 | APPROVED |'],
  }));
  assert.equal(r.found, true);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.links[0], {line: r.links[0].line, type: 'NAVIGATE', triggers: ['UI-005', 'FS-004'], target: 'order-maint', feature: 'UI-002', tbd: false, params: ['orderNo', 'mode'], desc: '清單點擊開啟明細', interim: null, status: 'APPROVED'});
  assert.deepEqual(r.links[1].params, []);
  assert.deepEqual(r.entries[0].types, ['NAVIGATE', 'EMBED']);
  assert.deepEqual(r.entries[0].params, [{name: 'orderNo', required: true}, {name: 'mode', required: false}]);
  assert.equal(parseModuleLinks('# Design\n').found, false);
});

test('parseModuleLinks: the template comment row and the empty table are not data', () => {
  const r = parseModuleLinks(`### Module Links\n<!-- | NAVIGATE | UI-001 | x | UI-002 | a | b | 不適用 | DRAFT | -->\n${LINK_HEAD}\n`);
  assert.deepEqual([r.links, r.problems], [[], []]);
});

test('X-01: missing / misspelled / empty fields are reported, never silently ignored', () => {
  const missing = parseModuleLinks('### Module Links\n\n| 類型 | 觸發 | 目標模組 | 目標功能 | 說明 | 過渡處理 | Status |\n|---|---|---|---|---|---|---|\n| NAVIGATE | UI-005 | order-maint | UI-002 | x | 不適用 | APPROVED |\n');
  assert.deepEqual(codes(missing.problems), ['ERROR X-01', 'WARN X-01']);
  assert.match(missing.problems.find(p => p.level === 'ERROR').message, /缺少欄位：目標 Module、參數.*整張表未被讀取/);
  assert.match(missing.problems.find(p => p.level === 'WARN').message, /不認得的欄位「目標模組」/);
  assert.equal(missing.links.length, 0);
  const empty = parseModuleLinks(design({links: ['| NAVIGATE | UI-005 | order-maint | UI-002 | | 說明 | 不適用 | APPROVED |', '| NAVIGATE | UI-005 | order-maint |']}));
  assert.deepEqual(codes(empty.problems), ['ERROR X-01', 'ERROR X-01']);
  assert.match(empty.problems[0].message, /參數 未填（沒有參數填「無」）/);
  assert.match(empty.problems[1].message, /有 3 欄，表頭有 8 欄/);
  assert.equal(parseModuleLinks('### Module Links\n\n沒有表格\n').problems[0].code, 'X-01');
  // 英文欄位名稱也可
  assert.deepEqual(parseModuleLinks('### Module Links\n| Type | Trigger | Target Module | Target Feature | Params | Description | Interim | Status |\n|---|---|---|---|---|---|---|---|\n| API | API-001 | b | API-002 | 無 | x | 不適用 | DRAFT |\n').problems, []);
});

test('X-02 / X-03 / X-04 / X-05 / X-06: values and ID syntax inside design.md', () => {
  const r = parseModuleLinks(design({links: [
    '| JUMP | UI-005 | order-maint | UI-002 | 無 | x | 不適用 | DONE |',
    '| NAVIGATE | BR-001 | ../etc | UI-002、UI-003 | order no | x | 不適用 | APPROVED |',
    '| NAVIGATE | UI-005 | order-maint | TC-001 | 無 | x | 不適用 | APPROVED |',
    '| API | API-001 | b | API-002 | id、id | x | 不適用 | DRAFT |',
    '| API | API-001 | b | API-002 | id | 重複 | 不適用 | DRAFT |',
  ]}));
  const by = c => r.problems.filter(p => p.code === c).length;
  assert.equal(by('X-02'), 2);  // JUMP、DONE
  assert.equal(by('X-03'), 1);  // BR-001
  assert.equal(by('X-04'), 1);  // ../etc
  assert.equal(by('X-05'), 2);  // 兩個目標、TC-001
  assert.equal(by('X-06'), 3);  // 「order no」寫法、id 重複、與上一列同一個關聯
  assert.deepEqual(parseParams('orderNo、mode?', {allowOptional: true}).params.map(p => p.required), [true, false]);
  assert.deepEqual(parseParams('mode?').bad, ['mode?']); // 只有 Entry Points 可標選填
});

test('a valid link between two existing modules has no findings', t => {
  const root = project(t);
  assert.deepEqual(xs(root), []);
  assert.deepEqual(xs(root, 'order-maint'), []);
});

test('X-03 / X-04 / X-05: trigger, target module and target feature must exist', t => {
  const root = project(t, {aRules: [['UI-005', 'REMOVED']], aLinks: [
    '| NAVIGATE | UI-005、UI-009 | order-maint | UI-002 | orderNo | x | 不適用 | APPROVED |',
    '| NAVIGATE | FS-001 | order-list | UI-002 | 無 | 自己 | 不適用 | APPROVED |',
    '| NAVIGATE | FS-001 | nowhere | UI-002 | 無 | x | 不適用 | APPROVED |',
    '| NAVIGATE | FS-001 | order-maint | UI-404 | 無 | x | 不適用 | APPROVED |',
    '| NAVIGATE | UI-404 | nowhere | UI-404 | 無 | 已刪除的關聯不檢查 | 不適用 | REMOVED |',
  ]});
  const f = xs(root);
  assert.ok(f.some(x => x.code === 'X-03' && x.id === 'UI-005' && /REMOVED/.test(x.message)));
  assert.ok(f.some(x => x.code === 'X-03' && x.id === 'UI-009' && /不存在/.test(x.message)));
  assert.ok(f.some(x => x.code === 'X-03' && x.id === 'FS-001'));
  assert.ok(f.some(x => x.code === 'X-04' && /是本 Module/.test(x.message)));
  assert.ok(f.some(x => x.code === 'X-04' && /nowhere/.test(x.message)));
  assert.ok(f.some(x => x.code === 'X-05' && x.id === 'UI-404' && /order-maint 的 UI-404 不存在/.test(x.message)));
  assert.ok(f.every(x => x.file === 'design/design.md' && x.level === 'ERROR'));
  // 目標功能 REMOVED
  const r2 = project(t, {bRules: [['UI-002', 'REMOVED']]});
  assert.match(xs(r2).find(x => x.code === 'X-05').message, /已標 REMOVED/);
});

test('X-07 / X-08: optional Entry Points are compared only when the target declares them', t => {
  const entries = ['| UI-002 | NAVIGATE | orderNo、mode? | 需有查詢權限 | APPROVED |', '| API-001 | API | id | 查詢 | APPROVED |'];
  const root = project(t, {bEntries: entries, aLinks: [
    '| NAVIGATE | UI-005 | order-maint | UI-002 | orderNo、mode | ok | 不適用 | APPROVED |',
    '| EMBED | UI-005 | order-maint | UI-002 | mode、extra | 類型不符、缺必填、多傳 | 不適用 | APPROVED |',
    '| API | UI-005 | order-maint | API-009 | 無 | 沒有開放 | 不適用 | APPROVED |',
  ]});
  const f = xs(root);
  assert.deepEqual(codes(f), ['ERROR X-08', 'WARN X-07', 'WARN X-07', 'WARN X-08']);
  assert.match(f.find(x => x.level === 'ERROR').message, /必填參數：orderNo/);
  assert.match(f.find(x => x.code === 'X-08' && x.level === 'WARN').message, /沒有宣告參數：extra/);
  assert.ok(f.some(x => /只開放 NAVIGATE，不含 EMBED/.test(x.message)));
  assert.ok(f.some(x => /沒有開放 API-009/.test(x.message)));
  // 目標沒有 Entry Points：UI-* 不比對參數；API-* 只提示無法確認
  const r2 = project(t, {aLinks: ['| NAVIGATE | UI-005 | order-maint | UI-002 | anything | x | 不適用 | APPROVED |', '| API | UI-005 | order-maint | API-001 | 無 | x | 不適用 | APPROVED |']});
  assert.deepEqual(codes(xs(r2)), ['INFO X-07']);
});

test('X-09: Entry Points must point at this module\'s own live IDs, once', t => {
  const root = project(t, {bEntries: ['| UI-002 | NAVIGATE | 無 | x | APPROVED |', '| UI-002 | EMBED | 無 | 重複 | APPROVED |', '| UI-777 | NAVIGATE | 無 | 不存在 | DRAFT |', '| API-001 | API | 無 | API 不查定義 | DRAFT |'],
    aLinks: ['| NAVIGATE | UI-005 | order-maint | UI-002 | 無 | x | 不適用 | APPROVED |']});
  const f = xs(root, 'order-maint');
  assert.deepEqual(codes(f), ['ERROR X-09', 'ERROR X-09']);
  assert.ok(f.some(x => /重複/.test(x.message)) && f.some(x => x.id === 'UI-777'));
});

test('X-10: changing a feature other modules use warns the changing module', t => {
  const root = project(t, {bChanges: {modified: ['UI-002']}});
  const f = xs(root, 'order-maint');
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'WARN');
  assert.match(f[0].message, /本次修改的 UI-002 被 order-list 使用（order-list\/design\/design\.md:\d+，NAVIGATE，觸發 UI-005，參數 orderNo）/);
});

test('X-* errors block the gate through G-01; --no links option skips them', t => {
  const root = project(t, {aLinks: ['| NAVIGATE | UI-005 | nowhere | UI-002 | 無 | x | 不適用 | APPROVED |']});
  const r = checkModule(path.join(root, 'modules/order-list'), {git: false, gate: true});
  const g1 = r.gate.gates.find(g => g.id === 'G-01');
  assert.equal(g1.state, 'BLOCKED');
  assert.match(g1.reasons[0], /X-04/);
  assert.deepEqual(xs(root, 'order-list', {links: false}), []);
});

test('field lists are explicit and unique', () => {
  for (const fields of [LINK_FIELDS, ENTRY_FIELDS]) {
    const names = fields.flatMap(f => [f.name, ...f.aliases].map(n => n.toLowerCase()));
    assert.equal(new Set(names).size, names.length);
    assert.ok(fields.every(f => f.desc));
  }
});

test('PENDING: target not migrated yet — interim handling is required, the gate asks a Human instead of blocking', t => {
  // 目標 Module 尚未建立、目標功能待定
  const root = project(t, {aLinks: ['| NAVIGATE | UI-005 | order-report | 待定 | orderNo | 清單點擊開啟報表 | LEGACY | PENDING |']});
  const f = xs(root);
  assert.deepEqual(codes(f), ['INFO X-11']);
  assert.match(f[0].message, /等待 order-report 待定（過渡處理 LEGACY）：目標 Module 尚未建立/);
  const g = checkModule(path.join(root, 'modules/order-list'), {git: false, gate: true}).gate.gates;
  assert.doesNotMatch(g.find(x => x.id === 'G-01').reasons.join(), /X-/); // 不因關聯阻擋（測試用 manifest 本身另有 M-* 錯誤）
  assert.equal(g.find(x => x.id === 'G-05').state, 'HUMAN');
  assert.match(g.find(x => x.id === 'G-05').reasons[0], /order-report 待定（LEGACY/);
  // 寫法：PENDING 必須有過渡處理；「待定」只用於 PENDING；非 PENDING 留著過渡處理提醒改「不適用」
  const r = parseModuleLinks(design({links: [
    '| NAVIGATE | UI-005 | b | 待定 | 無 | x | 不適用 | PENDING |',
    '| NAVIGATE | UI-005 | b | 待定 | 無 | x | 不適用 | APPROVED |',
    '| NAVIGATE | UI-005 | b | UI-001 | 無 | x | HIDE | APPROVED |',
    '| NAVIGATE | UI-006 | b | UI-001 | 無 | x | 暫時 | DRAFT |',
  ]}));
  assert.deepEqual(codes(r.problems), ['ERROR X-02', 'ERROR X-02', 'ERROR X-05', 'WARN X-02']);
  // 目標 Module 已建立、功能尚未定義 → INFO；已定義 → 提醒改為正式關聯
  const r2 = project(t, {aLinks: ['| NAVIGATE | UI-005 | order-maint | UI-009 | orderNo | x | DISABLE | PENDING |']});
  assert.match(xs(r2).find(x => x.code === 'X-11').message, /尚未定義 UI-009/);
  const r3 = project(t, {aLinks: ['| NAVIGATE | UI-005 | order-maint | UI-002 | orderNo | x | HIDE | PENDING |']});
  const w = xs(r3);
  assert.equal(w[0].level, 'WARN');
  assert.match(w[0].message, /已定義 UI-002：請開 CHANGE/);
  // 目標 Module 這一側：提醒有 Module 正在等待
  const b = xs(r3, 'order-maint');
  assert.deepEqual(codes(b), ['WARN X-11']);
  assert.match(b[0].message, /order-list 正在等待本 Module 的 UI-002.*過渡處理 HIDE/);
  // Entry Points 不使用 PENDING
  assert.equal(parseModuleLinks(design({entries: ['| UI-002 | NAVIGATE | 無 | x | PENDING |']})).problems[0].code, 'X-02');
});
