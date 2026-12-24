// 進度報表的全文搜尋與規範、術語、決策專頁（core/module-format.md 10.14）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {knowledge, createSearch, SEARCH_HITS} from '../skills/adf-project-install/scripts/knowledge.mjs';
import {createItemStore} from '../skills/adf-project-install/scripts/spec-items.mjs';
import {listDocs} from '../skills/adf-project-install/scripts/doc-view.mjs';
import {startServer} from '../skills/adf-project-install/scripts/report.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const template = fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/manifest.yaml'), 'utf8');
const decisionTpl = fs.readFileSync(path.join(repo, 'skills/adf-autopilot/assets/decisions.md'), 'utf8');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const table = (head, ...rows) => [head, head.map(() => '---'), ...rows].map(r => `| ${r.join(' | ')} |`).join('\n');
const std = (id, version, status, extra = '') => `---\nid: ${id}\nversion: ${version}\nstatus: ${status}\nchange_policy: REQUIRED\n${extra}---\n# ${id} 標題\n`;
const STD = ['Standard', '版本', '適用', '理由'];

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-know-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  for (const id of ['a', 'b']) write(root, `modules/${id}/manifest.yaml`, template.replace(/CHANGE_ME/g, id));
  write(root, 'standards/x.md', std('DEV-X-001', '1.1', 'APPROVED'));
  write(root, 'standards/y.md', std('DEV-Y-001', '1.0', 'DRAFT'));
  write(root, 'standards/m.md', std('MIG-Z-001', '1.0', 'APPROVED'));
  write(root, 'modules/a/spec/standards.md', `# S\n\n${table(STD, ['DEV-X-001', '1.0', '適用', '清單分頁'], ['DEV-X-001-R2', 'v1.1', '不適用', '沒有匯出'])}\n`);
  write(root, 'glossary.md', `# G\n\n## 術語\n\n${table(['術語', 'English', '定義', '同義詞', '避免使用', 'Module', '來源 ID', 'Status', 'Work Item'], ['問卷', 'Survey', '調查', '表單、調查表', '試卷', 'a、b', 'a:LB-001', 'APPROVED', 'a'])}\n\n## 變更紀錄\n\n${table(['Work Item', 'Module', '異動', '術語', '說明'], ['a', 'a', 'ADDED', '問卷', '新增'])}\n`);
  const head = decisionTpl.split('\n').find(l => l.startsWith('| ID |'));
  write(root, 'modules/b/decisions/b.md', `# 決策\n\n${head}\n${head.replace(/[^|]+/g, '---')}\n| DEC-001 | D3 | 權限 | 是否開放 \\| 匿名 | — | — | A | x.md | BR-001 | specification | — | DEFERRED | T-1 |\n`);
  write(root, 'modules/a/spec/rules.md', `# Rules\n\n## Business Rules\n\n${table(['ID', '規則', '預期行為', 'Source', 'Status'], ['BR-001', '登入 `逾時`', '顯示 Timeout 訊息', 'REQ-001', 'DRAFT'])}\n`);
  write(root, 'modules/a/design/design.md', `# 設計\n\n> - 依 BR-001 處理 timeout\n\n${Array.from({length: 8}, (_, i) => `重複內容 ${i}`).join('\n\n')}\n`);
  return root;
}
const know = root => knowledge(root, listDocs(root), createItemStore(root).all());

test('規範：版本落差、尚未評估、子項併入，DRAFT 與不適用的 Work Type 不標示', t => {
  const {standards} = know(project(t));
  assert.deepEqual(standards.map(s => [s.id, s.title]), [['DEV-X-001', 'DEV-X-001 標題'], ['DEV-Y-001', 'DEV-Y-001 標題'], ['MIG-Z-001', 'MIG-Z-001 標題']]);
  assert.deepEqual(standards[0].uses.map(u => [u.module, u.id, u.applies ?? null, u.state]), [['a', 'DEV-X-001', '適用', 'STALE'], ['a', 'DEV-X-001-R2', '不適用', 'ASSESSED'], ['b', 'DEV-X-001', null, 'MISSING']]);
  assert.equal(standards[0].uses[0].reason, '清單分頁');
  assert.deepEqual(standards[1].uses, [], 'DRAFT 不要求評估');
  assert.deepEqual(standards[2].uses, [], 'MIG 只適用 MIGRATION');
});

test('術語與決策：沿用既有解析；沒有 standards、glossary、decisions 時不中斷', t => {
  const root = project(t), k = know(root);
  assert.deepEqual([k.glossary.terms[0].synonyms, k.glossary.terms[0].modules, k.glossary.changes.length], [['表單', '調查表'], ['a', 'b'], 1]);
  const d = k.decisions[0];
  assert.deepEqual([d.module, d.id, d.level, d.status, d.question, d.line], ['b', 'DEC-001', 'D3', 'DEFERRED', '是否開放 | 匿名', 5]);
  assert.equal(d.md.split('\n').length, 3);
  for (const p of ['standards', 'glossary.md', 'modules/b/decisions']) fs.rmSync(path.join(root, p), {recursive: true});
  assert.deepEqual(know(root), {standards: [], glossary: null, decisions: []});
});

test('全文搜尋：同一列須含全部關鍵字、不分大小寫、定義在前、每份文件有上限', t => {
  const root = project(t), search = createSearch(root);
  const r = search('TIMEOUT 逾時');
  assert.deepEqual(r.docs.map(d => d.path), ['modules/a/spec/rules.md']);
  assert.deepEqual([r.docs[0].hits[0].item, r.docs[0].hits[0].line, r.docs[0].hits[0].section], ['BR-001', 7, 'Business Rules']);
  const id = search('BR-001');
  assert.equal(id.docs[0].path, 'modules/a/spec/rules.md');
  assert.equal(id.docs.find(d => d.path.endsWith('design.md')).hits[0].text, '依 BR-001 處理 timeout', '去除引用與清單符號');
  const many = search('重複內容').docs[0];
  assert.deepEqual([many.count, many.hits.length], [8, SEARCH_HITS]);
  assert.equal(search('DEV-Y-001').docs[0].path, 'standards/y.md');
  assert.deepEqual(search('  ').docs, []);
  assert.equal(search('.*').total, 0, '關鍵字不是 regex');
  write(root, 'modules/a/design/design.md', '# 設計\n\n改成新的內容\n');
  assert.equal(search('重複內容').total, 0, '檔案改變後重讀');
  assert.equal(search('新的內容').total, 1);
});

test('本機伺服器：/api/search、/api/knowledge 需要 token，不寫入專案', async t => {
  const root = project(t), s = await startServer(root, {git: false});
  t.after(() => s.close());
  const base = `http://127.0.0.1:${s.port}`;
  assert.equal((await fetch(`${base}/api/search?q=x`)).status, 403);
  assert.equal((await fetch(`${base}/api/knowledge`)).status, 403);
  assert.equal((await (await fetch(`${base}/api/search?q=${encodeURIComponent('逾時')}&t=${s.token}`)).json()).matched, 1);
  assert.equal((await (await fetch(`${base}/api/knowledge?t=${s.token}`)).json()).decisions.length, 1);
  assert.ok(!fs.existsSync(path.join(root, '.adf')));
});

test('報表相關程式互相引用時，從任何一支載入都不會初始化失敗', () => {
  for (const f of ['knowledge', 'spec-items', 'doc-view', 'report']) {
    const r = spawnSync(process.execPath, ['-e', `import(${JSON.stringify(new URL(`../skills/adf-project-install/scripts/${f}.mjs`, import.meta.url).href)}).catch(e => { console.error(e); process.exit(1); })`], {encoding: 'utf8'});
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});
