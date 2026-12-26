// 進度報表的文件閱讀（core/module-format.md 10.12）：文件清單、Markdown 轉換與本機伺服器的讀取範圍。
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {listDocs, renderMarkdown} from '../skills/adf-project-install/scripts/doc-view.mjs';
import {renderViewer, startServer, exportHtml, tree} from '../skills/adf-project-install/scripts/report.mjs';

const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-docs-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, 'glossary.md', '# 專案通用語言\n');
  write(root, 'README.md', '# 不開放\n');
  write(root, '.env', 'SECRET=1\n');
  write(root, 'modules/a/manifest.yaml', 'module:\n  id: a\n');
  write(root, 'modules/a/spec/rules.md', '# Rules\n\nSECRET_MARK\n');
  write(root, 'modules/a/decisions/WI-1.md', '# 決策\n');
  write(root, 'modules/a/prototype/prototype.md', '# `畫面` 原型\n');
  write(root, 'modules/a/evidence.log', 'x');
  write(root, 'standards/dev/page.md', '---\nid: "DEV-PAGE-001" # 註解\nversion: 1.1\nstatus: APPROVED\n---\n# 分頁\n');
  return root;
}
const html = (s, o) => renderMarkdown(s, o).html;

test('文件清單：專案共用、Module（固定順序）、規範；含沒有列入 Module 檔案清單的文件，略過其他檔案', t => {
  const docs = listDocs(project(t));
  assert.deepEqual(docs.map(d => d.path), ['glossary.md', 'modules/a/manifest.yaml', 'modules/a/spec/rules.md', 'modules/a/decisions/WI-1.md', 'modules/a/prototype/prototype.md', 'standards/dev/page.md']);
  assert.deepEqual(docs.map(d => d.label), ['專案通用語言', 'Manifest', '規則', '決策紀錄 WI-1', '畫面 原型', '分頁']);
  const s = docs.at(-1);
  assert.deepEqual([s.id, s.version, s.status, s.group], ['DEV-PAGE-001', '1.1', 'APPROVED', 'standards']);
});

test('Markdown：標題與目錄、清單、表格、程式碼、行號與 ID 定義列', () => {
  const r = renderMarkdown('# A\n\n## B **c**\n\n- x\n  - y\n- [x] z\n\n1. 一\n2. 二\n\n| ID | 說明 |\n|---|:-:|\n| BR-001 | a \\| `b` |\n| BR-002 |  |\n\n```mermaid\nA-->B\n```\n');
  assert.deepEqual(r.toc.map(x => [x.level, x.text, x.line]), [[1, 'A', 1], [2, 'B c', 3]]);
  assert.match(r.html, /<li data-line="5"><span data-line="5">x<\/span><ul data-line="6"><li data-line="6">/);
  assert.match(r.html, /class="task">☑ /);
  assert.match(r.html, /<ol data-line="9">/);
  assert.match(r.html, /<tr data-line="14" data-def="BR-001">/);
  assert.match(r.html, /<td data-l="說明" style="text-align:center">a \| <code>b<\/code><\/td>/);
  assert.match(r.html, /data-l="說明"[^>]*class="blank"/);
  assert.match(r.html, /<div class="mm" data-line="17">[\s\S]*<pre><code>A--&gt;B<\/code><\/pre><\/div>$/, 'Mermaid 保留跳脫後的原始碼，由畫面畫成圖');
});

test('Markdown：文件內的 HTML、危險連結與外部圖片不會生效', () => {
  const h = html('<script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) [y](data:text/html,1) [z](//evil.example)\n\n![p](https://evil.example/a.png)\n\n[q](https://ok.example/"onmouseover="x)\n\n| <b>a</b> |\n|---|\n| <i>"b"</i> |\n\n```"><script>\n</code><script>\n```\n\n# <svg onload=1>\n');
  const tags = [...new Set([...h.matchAll(/<\/?([a-z0-9]+)/gi)].map(m => m[1]))].sort();
  assert.deepEqual(tags, ['a', 'code', 'div', 'h1', 'p', 'pre', 'span', 'table', 'tbody', 'td', 'th', 'thead', 'tr']);
  assert.doesNotMatch(h, /href="(?!https:\/\/ok\.example)/);
  assert.doesNotMatch(h, /<[^>]*\son\w+=/i);
  assert.match(h, /圖片：p/);
  assert.match(html('a<br>b <!-- 隱藏\n還是隱藏 -->c'), /a<br>b\s+c/);
  assert.doesNotMatch(html('a <!-- 隱藏\n還是隱藏 -->c'), /隱藏/);
  assert.match(html('```\n<!-- 保留 -->\n```'), /保留/);
});

test('Markdown：ID 連結帶出表格列的資訊，連結與網址內不重複加連結', () => {
  const seen = [];
  const opts = {idHref: (id, s) => { seen.push([id, s.module ?? null, s.col ?? null, s.row?.['目標 Module'] ?? null, !!s.def]); return s.def ? null : `#doc/x::${id}`; }, linkHref: u => `#doc/${u}`};
  const h = html('見 BR-001、`UI-002`、admin-auth:LB-011、UTF-8\n\n| ID | 目標 Module | 目標功能 |\n|---|---|---|\n| FS-001 | b | UI-001 |\n\n[BR-009](a.md) https://x.example/BR-010', opts);
  assert.deepEqual(seen, [['UI-002', null, null, null, false], ['BR-001', null, null, null, false], ['LB-011', 'admin-auth', null, null, false],
    ['FS-001', null, 'ID', 'b', true], ['UI-001', null, '目標功能', 'b', false]]);
  assert.match(h, /<code><a href="#doc\/x::UI-002">UI-002<\/a><\/code>/);
  assert.match(h, /<a href="#doc\/a\.md">BR-009<\/a>/);
  assert.doesNotMatch(h, /<a [^>]*>[^<]*<a /);
});

test('Markdown：frontmatter、YAML 逐行、空白與未關閉的語法不中斷', () => {
  assert.match(html('---\nid: DEV-A-001\nstatus: APPROVED\n---\n# T'), /<th>id<\/th><td>DEV-A-001<\/td>/);
  assert.match(html('a: <b>\n\nb: 1', {plain: true}), /<span data-line="1">a: &lt;b&gt;<\/span>\n<span data-line="2"> <\/span>\n<span data-line="3">b: 1/);
  assert.equal(html(''), '');
  for (const s of ['```\nx', '| a |\n|---|', '- ', '> ', '**a', '`a', '[a](', '---\nx', '<!-- x', '\u00000\u0000', '1. a\n\n\n   b', `${'- '.repeat(60)}x`, `${'> '.repeat(60)}x`]) assert.equal(typeof html(s), 'string', s);
});

test('本機伺服器：讀取目前內容，只開放 modules／standards／.adf 與兩個根目錄檔案；快照與離線單檔不含內文', async t => {
  const root = project(t);
  const s = await startServer(root, {git: false});
  t.after(() => s.close());
  const get = p => fetch(`http://127.0.0.1:${s.port}${p}${p.includes('?') ? '&' : '?'}t=${s.token}`);
  const doc = p => get(`/api/doc?path=${encodeURIComponent(p)}`);
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/api/docs`)).status, 403, '沒有 token');
  assert.equal((await (await get('/api/docs')).json()).docs.length, 6);
  assert.match((await (await doc('modules/a/spec/rules.md')).json()).text, /SECRET_MARK/);
  write(root, 'modules/a/spec/rules.md', '# 改過\nSECRET_MARK\n');
  assert.match((await (await doc('modules/a/spec/rules.md')).json()).text, /改過/, '即時讀取');
  assert.equal((await doc('glossary.md')).status, 200);
  assert.equal((await get('/files/glossary.md')).status, 200);
  for (const bad of ['README.md', '.env', 'modules/../README.md', 'modules/a/evidence.log', 'modules/a/none.md', '']) assert.equal((await doc(bad)).status, 404, bad);
  assert.equal((await get('/files/README.md')).status, 404);
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(root, '.env'), path.join(root, 'module-map.md'));
    assert.equal((await doc('module-map.md')).status, 404, '根目錄檔案不跟隨 symlink');
    assert.equal((await get('/files/module-map.md')).status, 403);
    assert.ok(!listDocs(root).some(d => d.path === 'module-map.md'));
    assert.ok(!tree(root).some(n => n.name === 'module-map.md'));
  }
  const out = path.join(root, 'out.html');
  exportHtml(root, out, {git: false});
  assert.doesNotMatch(fs.readFileSync(out, 'utf8'), /SECRET_MARK/);
});

test('Mermaid：內附程式由本機伺服器提供，需要 token，解壓後與登錄的 sha256 相同', async t => {
  const s = await startServer(project(t), {git: false});
  t.after(() => s.close());
  const url = `http://127.0.0.1:${s.port}/api/mermaid`;
  assert.equal((await fetch(url)).status, 403);
  const r = await fetch(url, {headers: {'X-ADF-Token': s.token}});
  assert.match(r.headers.get('content-type'), /javascript/);
  const meta = JSON.parse(fs.readFileSync(new URL('../skills/adf-project-install/assets/report/vendor/mermaid.json', import.meta.url), 'utf8'));
  assert.equal(crypto.createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex'), meta.sha256);
  assert.ok(!renderViewer({mode: 'static'}).includes('__esbuild_esm_mermaid'), '離線單檔不內嵌');
});

test('畫面注入 renderMarkdown，注入後的函式可獨立執行', () => {
  const page = renderViewer({mode: 'serve'});
  assert.ok(page.includes('var renderMarkdown=function renderMarkdown('));
  assert.equal(new Function(`return (${renderMarkdown.toString()})('**a**').html`)(), '<p data-line="1"><strong>a</strong></p>');
  assert.equal(page.match(/<\/script>/g).length, 2, '注入內容不可提早結束 script');
});

test('檢查發現的檔案連結：Module 內的相對路徑與專案根目錄的檔案分開處理', () => {
  const src = renderViewer({mode: 'serve'}).match(/function findingPath\(m,f\)\{.*\}/)[0], f = new Function(`${src};return findingPath;`)();
  const m = {path: 'modules/a'};
  assert.deepEqual(['spec/rules.md', 'spec/standards.md', 'glossary.md', 'module-map.md', 'srs.md', 'standards/hooks.md'].map(x => f(m, x)),
    ['modules/a/spec/rules.md', 'modules/a/spec/standards.md', 'glossary.md', 'module-map.md', 'srs.md', 'standards/hooks.md']);
});
