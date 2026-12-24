// 進度報表的規格查詢與 ID 詳細頁（core/module-format.md 10.13）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {moduleItems, mentionsOf, createItemStore} from '../skills/adf-project-install/scripts/spec-items.mjs';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';
import {listDocs} from '../skills/adf-project-install/scripts/doc-view.mjs';
import {startServer} from '../skills/adf-project-install/scripts/report.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const template = fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/manifest.yaml'), 'utf8');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const table = (head, ...rows) => [head, head.map(() => '---'), ...rows].map(r => `| ${r.join(' | ')} |`).join('\n');
const rules = text => `# Rules\n\n## Business Rules\n\n${table(['ID', '規則', '條件', '預期行為', 'Boundary', 'Source', 'Status', '自訂欄'], ['BR-001', text, '金額 \\| 幣別', '顯示 `錯誤`', '邊界值', 'REQ-001', 'APPROVED', '自訂內容'], ['BR-0011', '相近 ID', 'x', 'x', 'x', 'REQ-001', 'DRAFT', ''])}\n`;

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-items-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  for (const id of ['a', 'b']) {
    write(root, `modules/${id}/manifest.yaml`, template.replace(/CHANGE_ME/g, id).replace('modified: []', 'modified: [BR-001]'));
    write(root, `modules/${id}/spec/requirements.md`, `# R\n\n${table(['ID', '名稱', 'Status'], ['REQ-001', '需求', 'APPROVED'])}\n`);
    write(root, `modules/${id}/spec/rules.md`, rules(`規則 ${id}`));
  }
  write(root, 'modules/a/verification/test-cases.md', `# T\n\n${table(['ID', '名稱', 'Source', 'Expected Result', 'Status'], ['TC-001', '測試', 'BR-001', '結果', 'APPROVED'], ['TC-002', '未定義來源', 'BR-009', '結果', 'DRAFT'])}\n`);
  write(root, 'modules/a/verification/traceability.md', `# X\n\n${table(['Source', 'Rule', 'Test', 'Result'], ['REQ-001', 'BR-001', 'TC-001', 'FAIL'])}\n`);
  write(root, 'modules/a/decisions/a.md', '# D\n\n- 依 BR-001 決定\n- BR-0011 與 BR-001-X 不算\n- b:BR-001 是別的 Module\n');
  write(root, 'modules/b/design/design.md', `# D\n\n### Module Links\n\n${table(['類型', '觸發', '目標 Module', '目標功能'], ['API', 'BR-001', 'a', 'REQ-001'], ['API', 'REQ-001', 'c', 'BR-001'])}\n\n見 a:BR-001\n`);
  write(root, 'glossary.md', `# G\n\n${table(['術語', 'Module', '來源 ID'], ['甲', 'a、b', 'REQ-001'], ['乙', 'b', 'REQ-001'], ['丙', '全部', 'a:REQ-001'])}\n`);
  return root;
}

test('項目：完整原文（含自訂欄位與跳脫的 |）、狀態、本次變更、測試結果與上下游', t => {
  const m = moduleItems(project(t), 'a');
  assert.deepEqual(m.items.map(i => i.id), ['REQ-001', 'BR-001', 'BR-0011', 'TC-001', 'TC-002']);
  const br = m.items[1];
  assert.deepEqual([br.title, br.status, br.change, br.file, br.line], ['規則 a', 'APPROVED', 'modified', 'spec/rules.md', 7]);
  assert.match(br.md, /^\| ID \|[^\n]*自訂欄 \|\n\| --- [^\n]*\n\| BR-001 \|[^\n]*金額 \\\| 幣別[^\n]*自訂內容 \|$/);
  assert.equal(m.items[3].result, 'FAIL');
  assert.ok(m.trace.edges.some(([x, y]) => x === 'BR-001' && y === 'TC-001'));
  assert.ok(m.trace.nodes.find(n => n.id === 'BR-009').missing, '被引用但沒有定義');
});

test('標題寫法的定義取到下一個標題；manifest 無法解析時不中斷', t => {
  const root = project(t);
  write(root, 'modules/a/spec/requirements.md', '# R\n\n## REQ-001 登入\n\nStatus: APPROVED\n\n說明文字\n\n## REQ-002 登出\n\nStatus: DRAFT\n');
  const r = moduleItems(root, 'a').items[0];
  assert.match(r.title, /登入/);
  assert.match(r.md, /說明文字$/);
  write(root, 'modules/a/manifest.yaml', 'a: &x 1\n');
  const bad = moduleItems(root, 'a');
  assert.ok(bad.error);
  assert.deepEqual(bad.items, []);
});

test('提到 ID 的文件：不混入相近 ID 與其他 Module 的同名 ID', t => {
  const root = project(t), docs = listDocs(root);
  const of = (mod, id, o) => Object.fromEntries(mentionsOf(root, docs, mod, id, o).map(m => [m.path, m.count]));
  assert.deepEqual(of('a', 'BR-001', {file: 'spec/rules.md', line: 7, skip: new Set(['TC-001'])}),
    {'modules/a/decisions/a.md': 1, 'modules/a/verification/traceability.md': 1, 'modules/b/design/design.md': 1});
  const b = of('b', 'BR-001', {file: 'spec/rules.md', line: 7});
  assert.equal(b['modules/a/decisions/a.md'], 1, 'b:BR-001');
  assert.equal(b['modules/b/design/design.md'], 1, '觸發是本 Module，目標功能屬於目標 Module');
  assert.equal(of('a', 'REQ-001')['glossary.md'], 2, 'Module 欄含 a，或寫明 a:REQ-001');
  assert.equal(of('b', 'REQ-001')['glossary.md'], 2);
});

test('快取：檔案改變才重讀，刪除的 Module 不再出現', t => {
  const root = project(t), s = createItemStore(root), first = s.all();
  assert.equal(s.all()[0], first[0]);
  write(root, 'modules/a/spec/rules.md', rules('改過的規則'));
  const next = s.all();
  assert.equal(next[0].items[1].title, '改過的規則');
  assert.equal(next[1], first[1], '沒變的 Module 沿用');
  fs.rmSync(path.join(root, 'modules/b'), {recursive: true});
  assert.deepEqual(s.all().map(m => m.id), ['a']);
});

test('本機伺服器：/api/items、/api/item；未定義的 ID 仍回傳引用位置，不接受其他輸入，不寫入專案', async t => {
  const root = project(t), s = await startServer(root, {git: false});
  t.after(() => s.close());
  const get = p => fetch(`http://127.0.0.1:${s.port}${p}${p.includes('?') ? '&' : '?'}t=${s.token}`);
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/api/items`)).status, 403);
  assert.deepEqual((await (await get('/api/items')).json()).modules.map(m => m.id), ['a', 'b']);
  const one = await (await get('/api/item?module=a&id=BR-001')).json();
  assert.equal(one.item.title, '規則 a');
  assert.equal(one.module.items[0].md, undefined);
  const none = await (await get('/api/item?module=a&id=BR-009')).json();
  assert.equal(none.item, null);
  assert.equal(none.mentions.length, 0, 'TC-002 是直接下游，列在上下游');
  assert.ok(none.module.trace.edges.some(e => e[0] === 'BR-009'));
  for (const q of ['module=..&id=BR-001', 'module=zz&id=BR-001', 'module=a&id=.*', 'module=a&id=', '']) assert.equal((await get(`/api/item?${q}`)).status, 404, q);
  assert.ok(!fs.existsSync(path.join(root, '.adf')));
});

test('規格查詢只取定義：與完整檢查的定義、表格列相同，且不查看證據檔', t => {
  const root = project(t), dir = path.join(root, 'modules/a');
  const full = checkModule(dir, {project: root, git: false}), defs = checkModule(dir, {project: root, git: false, definitionsOnly: true});
  assert.deepEqual([...defs.defs], [...full.defs]);
  assert.deepEqual(defs.rowsBy, full.rowsBy);
  assert.deepEqual(defs.manifest, full.manifest);
  assert.equal(defs.findings, undefined, '沒有檢查結果，不可當成檢查使用');
});

test('關鍵字比對所有欄位；清單不含原文與規範評估', t => {
  const s = createItemStore(project(t)), a = s.all()[0], i = a.items[0];
  assert.ok(i.md);
  assert.deepEqual(s.match(`${i.id} |`)[a.id], a.items.filter(x => x.md.includes('|') && `${x.id} ${x.title} ${x.md}`.includes(i.id)).map(x => x.id));
  assert.deepEqual(s.match('不存在的關鍵字'), {});
  assert.ok(s.summary().every(m => m.standards === undefined && m.items.every(x => x.md === undefined)));
});

test('本機伺服器：文件沒變回 304，改檔後立即取得新內容（含大小相同的修改）', async t => {
  const root = project(t), s = await startServer(root, {git: false});
  t.after(() => s.close());
  const get = (p, tag) => fetch(`http://127.0.0.1:${s.port}${p}`, {headers: {'X-ADF-Token': s.token, ...(tag ? {'If-None-Match': tag} : {})}});
  const urls = ['/api/docs', '/api/items', '/api/items?q=BR-001', '/api/item?module=a&id=BR-001', '/api/knowledge', '/api/knowledge?part=std', '/api/knowledge?part=dec', '/api/search?q=BR-001', '/api/doc?path=modules/a/spec/rules.md'];
  const tags = new Map();
  for (const u of urls) {
    const r = await get(u);
    assert.equal(r.status, 200, u);
    tags.set(u, r.headers.get('etag'));
    assert.equal((await get(u, tags.get(u))).status, 304, u);
  }
  const f = path.join(root, 'modules/a/spec/rules.md'), before = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, before.replace('規則 a', '規則 Z'));
  for (const u of urls) assert.equal((await get(u, tags.get(u))).status, 200, u);
  assert.equal((await (await get('/api/item?module=a&id=BR-001')).json()).item.title, '規則 Z');
  assert.equal((await get('/api/knowledge?part=x')).status, 404);
  assert.equal((await get('/api/item?module=a&id=x', tags.get('/api/docs'))).status, 404);
});
