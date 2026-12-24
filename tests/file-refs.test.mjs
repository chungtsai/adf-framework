// 進度報表的檔案連結與預覽（core/module-format.md 10.15）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {refsIn, projectFiles, createFileRefs, decodeText, REF_PATTERN} from '../skills/adf-project-install/scripts/file-refs.mjs';
import {createDocStore, renderMarkdown} from '../skills/adf-project-install/scripts/doc-view.mjs';
import {startServer} from '../skills/adf-project-install/scripts/report.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-refs-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, 'modules/a/design/design.md', ['# 設計', '見 verification/evidence/a.png 與 `web/LoginServlet.java:21`，另見 schema.sql:4-6、only-b.log。',
    '`.env`、`secrets.json`、`../outside.txt`、`node_modules/x.js`、https://example.com/LoginServlet.java、`config/app.properties`'].join('\n'));
  write(root, 'modules/a/verification/evidence/a.png', PNG);
  write(root, 'modules/b/design/design.md', '# B\n`verification/evidence/a.png`');
  write(root, 'modules/b/verification/only-b.log', 'b');
  write(root, 'legacy/src/web/LoginServlet.java', 'class A {}\n');
  write(root, 'legacy/db/schema.sql', 'x'); write(root, 'app/db/schema.sql', 'y');
  write(root, 'legacy/not-mentioned.java', 'x'); write(root, 'legacy/config/app.properties', 'k=v');
  write(root, '.env', 'S=1'); write(root, 'secrets.json', '{}'); write(root, 'node_modules/x.js', 'x');
  return root;
}

test('取出文件提到的檔名：不含行號、網址、上層路徑與絕對路徑', () => {
  assert.deepEqual(refsIn('見legacy/a.jsp:4。`b c.png` `../x.txt` /etc/a.conf https://h/y.js v1.2.3 a.b.log `報告 1.html:3`').sort(), ['1.html', 'a.b.log', 'b c.png', 'c.png', 'legacy/a.jsp', '報告 1.html'].sort());
});

test('對應檔案：自己的 Module 優先、modules 外比對結尾、多個候選、不猜其他 Module，不列機密與相依套件', async t => {
  const root = project(t), refs = createFileRefs(root, createDocStore(root)), r = await refs.load();
  assert.deepEqual({...r.refs.a}, {'verification/evidence/a.png': 1, 'web/LoginServlet.java': 'legacy/src/web/LoginServlet.java', 'schema.sql': ['app/db/schema.sql', 'legacy/db/schema.sql'], 'config/app.properties': 'legacy/config/app.properties'});
  assert.deepEqual({...r.refs.b}, {}, 'a 的同名檔案不算 b 的');
  assert.ok(refs.allows('legacy/db/schema.sql'));
  for (const p of ['legacy/not-mentioned.java', '.env', 'secrets.json', 'node_modules/x.js']) assert.ok(!refs.allows(p), p);
  const all = await projectFiles(root);
  assert.ok(!all.some(p => /env|secrets|node_modules/.test(p)));
  assert.equal(await refs.load(), r, '沒有變化時沿用');
});

test('Markdown：一般文字的檔名加上連結與行號，沒有對應時維持文字，網址與程式碼不重複處理', () => {
  const seen = [], html = renderMarkdown('見 web/A.java:3-5、none.log、https://h/web/A.java 與 `web/A.java`', {fileRe: REF_PATTERN, fileHref: (p, a, b) => { seen.push([p, a, b]); return p === 'none.log' ? null : '/files/' + p; }}).html;
  assert.deepEqual(seen, [['web/A.java', '3', '5'], ['none.log', undefined, undefined]]);
  assert.equal(html.match(/<a /g).length, 2);
  assert.match(html, />web\/A\.java:3-5<\/a>/);
});

test('文字編碼：UTF-8、Big5 與二進位檔', () => {
  assert.equal(decodeText(Buffer.from('中文')).text, '中文');
  assert.deepEqual(decodeText(Buffer.from([0xa4, 0xa4, 0xa4, 0xe5])), {text: '中文', encoding: 'big5'});
  assert.equal(decodeText(PNG), null);
});

test('本機伺服器：只開放文件提到的檔案，移除引用後不再開放，不寫入專案', async t => {
  const root = project(t), s = await startServer(root, {git: false});
  t.after(() => s.close());
  const get = p => fetch(`http://127.0.0.1:${s.port}${p}`, {headers: {'X-ADF-Token': s.token}}), file = p => get(`/api/file?path=${encodeURIComponent(p)}`);
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/api/refs`)).status, 403);
  const r = await get('/api/refs');
  assert.equal(r.status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/api/refs`, {headers: {'X-ADF-Token': s.token, 'If-None-Match': r.headers.get('etag')}})).status, 304);
  const j = await (await file('legacy/src/web/LoginServlet.java')).json();
  assert.equal(j.text, 'class A {}\n');
  assert.equal((await (await file('modules/a/verification/evidence/a.png')).json()).binary, true);
  assert.equal((await get('/files/legacy/src/web/LoginServlet.java')).status, 200);
  for (const p of ['legacy/not-mentioned.java', '.env', 'secrets.json', 'node_modules/x.js', '../x', 'legacy/../.env']) assert.equal((await file(p)).status, 404, p);
  fs.writeFileSync(path.join(root, 'modules/a/design/design.md'), '# 設計');
  await get('/api/refs');
  assert.equal((await file('legacy/src/web/LoginServlet.java')).status, 404);
  assert.ok(!fs.existsSync(path.join(root, '.adf')));
});
