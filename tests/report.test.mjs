// ADF 進度報表（skills/adf-project-install/scripts/report.mjs）：彙整 module-check 結果，輸出 JSON 與單檔 HTML。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';
import {buildReport, renderHtml, stageProgress, nextHint, openCommand, openInBrowser} from '../skills/adf-project-install/scripts/report.mjs';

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
  assert.ok(r.sitemap.some(n => n.path === 'modules'));
  assert.throws(() => buildReport(project(t), {modules: ['nope']}), /找不到 Module：nope/);
});

test('HTML：單檔、無外部資源，Artifact 內容不會變成可執行的標籤', t => {
  const html = renderHtml(buildReport(project(t), {git: false}), {linkBase: '../'});
  assert.ok(!/<script[^>]+src=|<link[^>]+href=/i.test(html));
  assert.ok(!html.includes('<script>alert(1)'));
  assert.equal((html.match(/<script/g) || []).length, 2);
});

test('CLI：只寫入 --out，不改動專案內任何 Artifact', t => {
  const root = project(t);
  const before = fs.readFileSync(path.join(root, 'modules/alpha/manifest.yaml'), 'utf8');
  const out = path.join(root, '..', `${path.basename(root)}-out`, 'status.html');
  t.after(() => fs.rmSync(path.dirname(out), {recursive: true, force: true}));
  const r = spawnSync(process.execPath, [cli, root, '--out', out, '--no-git', '--no-open'], {encoding: 'utf8'});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Module 3 個/);
  assert.ok(fs.readFileSync(out, 'utf8').includes(`"link_base":"../${path.basename(root)}/"`));
  assert.equal(fs.readFileSync(path.join(root, 'modules/alpha/manifest.yaml'), 'utf8'), before);
  const j = spawnSync(process.execPath, [cli, root, '--json', '--no-git', '--module', 'alpha'], {encoding: 'utf8'});
  assert.deepEqual(JSON.parse(j.stdout).modules.map(m => m.id), ['alpha']);
  assert.equal(spawnSync(process.execPath, [cli, path.join(root, 'nope'), '--no-open'], {encoding: 'utf8'}).status, 2);
});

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
