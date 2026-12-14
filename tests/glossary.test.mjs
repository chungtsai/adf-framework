// ADF 專案通用語言（skills/adf-project-install/scripts/glossary.mjs）與 module-check 的 U-01～U-06、G-16，依 core/module-format.md 第 15 節。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseGlossary, glossaryChecks, termsFor, initGlossary, readGlossary, TERM_FIELDS, CHANGE_FIELDS, U_CODES, GLOSSARY_TEMPLATE} from '../skills/adf-project-install/scripts/glossary.mjs';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/glossary.mjs');
const template = fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/manifest.yaml'), 'utf8');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };

const REQS = `# Requirements

| ID | 名稱 | 描述 | Status |
|---|---|---|---|
| REQ-001 | 客戶查詢 | 依客戶編號查詢客戶資料 | APPROVED |
| REQ-002 | 匯出 | 會員資料匯出 Excel | APPROVED |
`;
const glossary = (terms, changes) => `# 專案通用語言\n\n## 術語\n\n| ${TERM_FIELDS.map(f => f.name).join(' | ')} |\n|${TERM_FIELDS.map(() => '---').join('|')}|\n${terms.map(r => `| ${r.join(' | ')} |`).join('\n')}\n\n## 變更紀錄\n\n| ${CHANGE_FIELDS.map(f => f.name).join(' | ')} |\n|${CHANGE_FIELDS.map(() => '---').join('|')}|\n${changes.map(r => `| ${r.join(' | ')} |`).join('\n')}\n`;
const CUSTOMER = ['客戶', 'Customer', '與本公司簽約的法人或個人', '顧客', '會員', 'order, billing', 'order:REQ-001', 'APPROVED', 'WI-001'];

function project(t, {terms = [CUSTOMER], changes = [['WI-002', 'order', 'NONE', '—', '本次沒有新術語']], wi = 'WI-002', g = true} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-glossary-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, '.adf/migration.json', '{"status":"verified"}');
  for (const m of ['order', 'billing']) {
    write(root, `modules/${m}/manifest.yaml`, template.replace(/CHANGE_ME/g, m).replace(`id: ${m}\n  type`, `id: ${wi}\n  type`));
    write(root, `modules/${m}/spec/requirements.md`, REQS);
  }
  if (g) write(root, 'glossary.md', glossary(terms, changes));
  return root;
}
const check = (root, m = 'order', o = {}) => checkModule(path.join(root, 'modules', m), {git: false, gate: true, ...o});
const u = (r, code) => r.findings.filter(f => f.code === code);
const g16 = r => r.gate.gates.find(g => g.id === 'G-16');

test('範本：表頭與 TERM_FIELDS／CHANGE_FIELDS 一致，沒有內容列也沒有格式錯誤', () => {
  const p = parseGlossary(fs.readFileSync(GLOSSARY_TEMPLATE, 'utf8'));
  assert.deepEqual(p.termHead, TERM_FIELDS.map(f => f.name));
  assert.deepEqual(p.changeHead, CHANGE_FIELDS.map(f => f.name));
  assert.deepEqual([p.terms, p.changes, p.problems], [[], [], []]);
  assert.deepEqual(Object.keys(U_CODES), ['U-01', 'U-02', 'U-03', 'U-04', 'U-05', 'U-06']);
});

test('沒有 glossary.md：G-16 不適用，不回報 U-*', t => {
  const r = check(project(t, {g: false}));
  assert.equal(g16(r).state, 'NOT_APPLICABLE');
  assert.equal(r.findings.filter(f => f.code.startsWith('U-')).length, 0);
});

test('本次 Work Item 已記錄（NONE）且術語已確認：G-16 PASS', t => {
  const r = check(project(t));
  assert.equal(g16(r).state, 'PASS');
  assert.deepEqual(u(r, 'U-04'), []);
});

test('U-04：本次 Work Item 沒有變更紀錄時 G-16 阻擋結案', t => {
  const r = check(project(t, {changes: [['WI-001', 'order', 'ADDED', '客戶', '初版']]}));
  assert.equal(u(r, 'U-04').length, 1);
  assert.equal(g16(r).state, 'BLOCKED');
});

test('U-05：本次新增的術語仍為 DRAFT 時 G-16 待 Human 確認', t => {
  const draft = ['訂單', 'Order', '客戶送出的購買請求', '', '', 'order', 'REQ-002', 'DRAFT', 'WI-002'];
  const r = check(project(t, {terms: [CUSTOMER, draft], changes: [['WI-002', 'order', 'ADDED', '訂單', '新增']]}));
  assert.deepEqual(u(r, 'U-05').map(f => f.id), ['訂單']);
  assert.equal(g16(r).state, 'HUMAN');
});

test('U-03：Artifact 使用「避免使用」的說法；同一行寫出標準術語時視為對照說明', t => {
  const root = project(t);
  let r = check(root);
  assert.deepEqual(u(r, 'U-03').map(f => [f.file, f.line, f.id]), [['spec/requirements.md', 6, '會員']]);
  write(root, 'modules/order/spec/requirements.md', REQS.replace('會員資料', '客戶（舊稱會員）資料'));
  r = check(root);
  assert.deepEqual(u(r, 'U-03'), []);
  // DEPRECATED 術語本身也不可再使用
  write(root, 'glossary.md', glossary([CUSTOMER, ['匯出', 'Export', '已停用，改用「下載報表」', '', '', '全部', '', 'DEPRECATED', 'WI-002']], [['WI-002', 'order', 'DEPRECATED', '匯出', '改名']]));
  write(root, 'modules/order/spec/requirements.md', REQS.replace('會員資料', '客戶資料'));
  r = check(root);
  assert.deepEqual(u(r, 'U-03').map(f => f.id), ['匯出']);
});

test('U-02：Module 不存在、本 Module 的來源 ID 不存在；其他 Module 的來源 ID 不在本 Module 回報', t => {
  const bad = ['帳單', 'Bill', '每月結算的應收明細', '', '', 'billing, ghost', 'billing:REQ-009, order:REQ-099', 'APPROVED', 'WI-001'];
  const root = project(t, {terms: [CUSTOMER, bad]});
  const order = check(root);
  assert.deepEqual(u(order, 'U-02').map(f => f.message).sort(), ['術語「帳單」的 Module「ghost」不存在於 modules/', '術語「帳單」的來源 ID order:REQ-099 在本 Module 不存在'].sort());
  const billing = check(root, 'billing');
  assert.ok(u(billing, 'U-02').some(f => f.message.includes('billing:REQ-009')));
  assert.ok(!u(billing, 'U-02').some(f => f.message.includes('order:REQ-099')));
});

test('U-01：缺欄位、術語重複、Status 不合法時為 ERROR 並併入 G-01；U-06：同一說法對應兩個術語', t => {
  const dup = [...CUSTOMER];
  const other = ['顧客', 'Client', '零售買家', '', '', 'order', '', 'FROZEN', 'WI-002'];
  const r = check(project(t, {terms: [CUSTOMER, dup, other]}));
  const msgs = u(r, 'U-01').map(f => f.message);
  assert.ok(msgs.some(m => m.includes('重複定義')));
  assert.ok(msgs.some(m => m.includes('FROZEN')));
  assert.ok(u(r, 'U-01').every(f => f.level === 'ERROR'));
  assert.equal(r.gate.gates.find(g => g.id === 'G-01').state, 'BLOCKED');
  assert.ok(u(r, 'U-06').some(f => f.message.includes('顧客')));
  const missing = parseGlossary('## 術語\n\n| 術語 | 定義 |\n|---|---|\n| A | B |\n');
  assert.ok(missing.problems.some(p => p.message.includes('缺少必要欄位')));
  assert.ok(missing.problems.some(p => p.message.includes('變更紀錄')));
});

test('termsFor：只取適用 Module 的術語，「全部」適用所有 Module，預設不含 DEPRECATED', () => {
  const g = parseGlossary(glossary([CUSTOMER, ['金額', 'Amount', '含稅金額', '', '', '全部', '', 'APPROVED', 'WI-001'], ['舊稱', 'Old', '停用', '', '', '全部', '', 'DEPRECATED', 'WI-001'], ['帳單', 'Bill', '應收明細', '', '', 'billing', '', 'APPROVED', 'WI-001']], []));
  assert.deepEqual(termsFor(g, 'order').map(t => t.term), ['客戶', '金額']);
  assert.deepEqual(termsFor(g, 'order', {withDeprecated: true}).map(t => t.term), ['客戶', '金額', '舊稱']);
  assert.deepEqual(termsFor(g, null).map(t => t.term), ['客戶', '金額', '帳單']);
});

test('CLI：init 只在不存在時建立；列出 Module 適用的術語（--json）', t => {
  const root = project(t, {g: false});
  let r = spawnSync(process.execPath, [cli, 'init', root], {encoding: 'utf8', windowsHide: true});
  assert.equal(r.status, 0);
  assert.match(r.stdout, /已建立/);
  assert.equal(initGlossary(root), false);
  assert.deepEqual(readGlossary(root).problems, []);
  write(root, 'glossary.md', glossary([CUSTOMER], []));
  r = spawnSync(process.execPath, [cli, root, '--module', 'order', '--json'], {encoding: 'utf8', windowsHide: true});
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.tool, 'adf-glossary');
  assert.deepEqual(j.terms.map(x => [x.term, x.avoid]), [['客戶', ['會員']]]);
  r = spawnSync(process.execPath, [cli, root, '--module', 'order'], {encoding: 'utf8', windowsHide: true});
  assert.match(r.stdout, /客戶（Customer） \[APPROVED\]/);
  assert.match(r.stdout, /避免使用：會員/);
});

test('glossaryChecks：沒有 work_item.id 時不檢查變更紀錄', t => {
  const root = project(t);
  const r = glossaryChecks({root, module: 'order', manifest: {}, modules: ['order', 'billing']});
  assert.equal(r.gate.state, 'PASS');
  assert.deepEqual(r.findings.filter(f => f.code === 'U-04'), []);
});
