// ADF 自動駕駛（skills/adf-project-install/scripts/autopilot.mjs、decisions.mjs）與 P-01～P-05、G-15，依 core/module-format.md 第 14 節。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {constraint, nextInteractive, questions, answer as reply, undispatch, setExecution, start, next, handoff, decide, record, packet, applyReview, status, setYamlScalar, loadPolicy, parseReport, REPORT_MARKER, AP_DIR, POLICY_TEMPLATE, PIPELINE, stageDone}
  from '../skills/adf-project-install/scripts/autopilot.mjs';
import {decisionChecks, parseDecisions, appendDecision, nextDecisionId, P_CODES, DEC_FIELDS} from '../skills/adf-project-install/scripts/decisions.mjs';
import {POSITIONS, runHooks, recordHook} from '../skills/adf-project-install/scripts/hooks.mjs';
import {modelsFor, sameModel, actualModel} from '../skills/adf-project-install/scripts/subagent-model.mjs';
import {markdownSections} from '../skills/adf-project-install/scripts/project.mjs';
import {withFileLock} from '../skills/adf-project-install/scripts/file-lock.mjs';
import {checkModule, parseYaml} from '../skills/adf-project-install/scripts/module-check.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/autopilot.mjs');
const template = fs.readFileSync(path.join(repo, 'skills/adf-feature-init/assets/manifest.yaml'), 'utf8');
// 本檔多數測試驗證逐 Stage 派工的行為；工作段派工（預設）另有測試
const STAGE_POLICY = POLICY_TEMPLATE.replace('dispatch_unit: phase', 'dispatch_unit: stage');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };
const read = (r, p) => fs.readFileSync(path.join(r, p), 'utf8');

// 只留 analysis、specification、standards、design 四個 Stage（其他標 not_applicable），讓流程短一點
const SHORT = ['prototype:\n    status: pending', 'backend: pending', 'frontend: pending', 'test_generation: pending', 'execution: pending', 'traceability: pending'];
function manifest(id, {type = 'NEW', short = true, edits = []} = {}) {
  let s = template.replace(/CHANGE_ME/g, id).replace('type: NEW', `type: ${type}`);
  if (short) for (const x of SHORT) s = s.replace(x, x.replace('pending', 'not_applicable'));
  return edits.reduce((t, [a, b]) => t.replace(a, b), s);
}
function project(t, modules = {alpha: {}}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-autopilot-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  for (const [id, o] of Object.entries(modules)) write(root, `modules/${id}/manifest.yaml`, manifest(id, o));
  write(root, `${AP_DIR}/policy.yaml`, STAGE_POLICY);
  return root;
}
const plan = root => JSON.parse(fs.readFileSync(path.join(root, AP_DIR, 'runs', status(root).run, 'plan.json'), 'utf8'));
const stageOf = (root, mod, key) => key.split('.').reduce((o, k) => o?.[k], parseYaml(read(root, `modules/${mod}/manifest.yaml`)).status);

/** 模擬子代理：把 manifest 的 Stage 標 done，在交接檔填回報 */
function finish(root, task, {result = 'DONE', mark = true, needs = null, note = '完成', changed = '', ctx = null} = {}) {
  const t = plan(root).tasks.find(x => x.id === task);
  if (mark && result === 'DONE') {
    const f = path.join(root, `modules/${t.module}/manifest.yaml`);
    fs.writeFileSync(f, setYamlScalar(fs.readFileSync(f, 'utf8'), `status.${t.stage}`, 'done'));
  }
  const h = path.join(root, AP_DIR, 'runs', plan(root).run, 'handoff', `${task}.md`);
  const text = fs.readFileSync(h, 'utf8');
  fs.writeFileSync(h, text.slice(0, text.lastIndexOf(REPORT_MARKER)) + `${REPORT_MARKER}\n\`\`\`yaml\nresult: ${result}\nneeds_approval: ${needs ?? ''}\nchanged: [${changed}]\nblocked_reason: 測試\nnote: ${note}\n\`\`\`\n`);
  return record(root, task, ctx);
}
function answer(root, answers) {
  const p = path.join(root, AP_DIR, 'runs', plan(root).run, 'review-packet.md');
  const text = fs.readFileSync(p, 'utf8');
  fs.writeFileSync(p, text.replace(/```yaml\nanswers:[\s\S]*```\s*$/, `\`\`\`yaml\nanswers:\n${Object.entries(answers).map(([k, v]) => `  ${k}: ${JSON.stringify(v)}`).join('\n')}\n\`\`\`\n`));
  return applyReview(root);
}

test('start：只為未完成的 Stage 建任務，依 Work Type 選 Skill，同時只能有一個進行中的 run', t => {
  const root = project(t, {alpha: {edits: [['analysis: pending', 'analysis: done']]}, mig: {type: 'MIGRATION'}});
  const p = start(root, {goal: '測試', modules: ['alpha', 'mig']});
  assert.deepEqual(p.tasks.filter(x => x.module === 'alpha').map(x => x.stage), ['specification', 'standards', 'design']);
  assert.equal(p.tasks.find(x => x.module === 'mig' && x.stage === 'analysis').skill, 'adf-legacy-analysis');
  assert.deepEqual(p.tasks.find(x => x.module === 'alpha' && x.stage === 'standards').depends_on, ['T-001']);
  assert.equal(p.tasks.find(x => x.stage === 'design').gate, true);
  assert.ok(fs.existsSync(path.join(root, AP_DIR, 'runs', p.run, 'progress.md')));
  assert.throws(() => start(root, {goal: 'x', modules: ['alpha']}), /已有進行中的自動駕駛/);
});

test('start：Work Item 尚未建立時拒絕', t => {
  const root = project(t, {});
  write(root, 'modules/raw/manifest.yaml', template);
  assert.throws(() => start(root, {goal: 'x', modules: ['raw']}), /work_item\.id 尚未填寫/);
});

test('next／handoff：同一個 Module 一次一個任務、不同 Module 並行，先行深度限制往下做幾個 Stage', t => {
  const root = project(t, {alpha: {}, beta: {}});
  write(root, `${AP_DIR}/policy.yaml`, STAGE_POLICY.replace('provisional_depth: 2', 'provisional_depth: 1'));
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  assert.deepEqual(next(root).tasks.map(x => x.id), ['T-001', 'T-005']);
  handoff(root, 'T-001');
  assert.throws(() => handoff(root, 'T-002'), /上游尚未完成/);
  assert.deepEqual(next(root).tasks.map(x => x.id), ['T-005']);
  assert.equal(finish(root, 'T-001').status, 'PROVISIONAL');      // analysis 是 Human Gate
  assert.equal(stageOf(root, 'alpha', 'analysis'), 'provisional');
  handoff(root, 'T-002');
  assert.equal(finish(root, 'T-002').status, 'PROVISIONAL');      // specification 是 Gate
  // T-003（standards）上游已有 2 個先行，超過 provisional_depth: 1
  assert.ok(!next(root).tasks.some(x => x.id === 'T-003'));
  assert.throws(() => handoff(root, 'T-003'), /先行深度/);
});

test('record：回報格式錯誤或 manifest 未更新算失敗，達 retry 次數標 FAILED，其他 Module 繼續', t => {
  const root = project(t, {alpha: {}, beta: {}});
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  handoff(root, 'T-001');
  const r1 = record(root, 'T-001');                               // 子代理沒填回報
  assert.equal(r1.status, 'TODO');
  assert.match(r1.failure, /result 必須是/);
  handoff(root, 'T-001');
  const r2 = finish(root, 'T-001', {mark: false});                // 回報 DONE 但 manifest 沒改
  assert.equal(r2.status, 'FAILED');
  assert.match(r2.failure, /manifest status\.analysis 是 pending/);
  assert.deepEqual(next(root).tasks.map(x => x.id), ['T-005']);
});

test('record：module-check 的 ERROR 比開始時多時算失敗', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  write(root, 'modules/alpha/spec/requirements.md', '# R\n\n| ID | 名稱 | Status |\n|---|---|---|\n| REQ-1 | a | DRAFT |\n| REQ-1 | b | DRAFT |\n');
  const r = finish(root, 'T-001');
  assert.equal(r.status, 'TODO');
  assert.match(r.failure, /ERROR 由 0 增加為/);
});

test('decide：依 policy 與 Evidence 自動升級，D3 與不允許自動決定的等級改為 DEFERRED', t => {
  const root = project(t, {alpha: {edits: [['preserve: []', 'preserve: [BR-009]']]}});
  write(root, `${AP_DIR}/policy.yaml`, STAGE_POLICY.replace('MEDIUM: true', 'MEDIUM: false').replace('learned_overrides: []', 'learned_overrides: ["日期"]').replace('max_affected_ids: 10', 'max_affected_ids: 2'));
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  const base = {task: 'T-001', question: 'q', decision: 'A', evidence: 'x.java:1', stages: 'specification'};
  assert.equal(decide(root, {...base, level: 'D1'}).status, 'AUTO');
  const c = decide(root, {...base, level: 'D1', category: '日期'});
  assert.deepEqual([c.level, c.status], ['D2', 'DEFERRED']);         // 曾被推翻的類別升一級；MEDIUM 不自動決定
  assert.equal(decide(root, {...base, level: 'D1', conflict: true}).level, 'D2');
  assert.equal(decide(root, {...base, level: 'D1', ids: 'REQ-1,REQ-2,REQ-3'}).level, 'D3');
  assert.equal(decide(root, {...base, level: 'D1', ids: 'BR-009'}).level, 'D3');
  const h = decide(root, {...base, level: 'D3', options: 'B'});
  assert.equal(h.status, 'DEFERRED');
  const rows = parseDecisions(read(root, 'modules/alpha/decisions/alpha.md')).rows.map(r => r.v);
  assert.deepEqual(rows.map(r => r.id), ['DEC-001', 'DEC-002', 'DEC-003', 'DEC-004', 'DEC-005', 'DEC-006']);
  assert.equal(rows[1].decision, '—');
  assert.match(rows[1].options, /建議：A/);
  assert.throws(() => decide(root, {...base, level: 'D0'}), /--level/);
  // 決策紀錄本身格式正確
  const dc = decisionChecks({dir: path.join(root, 'modules/alpha'), manifest: parseYaml(read(root, 'modules/alpha/manifest.yaml'))});
  assert.deepEqual(dc.findings.filter(f => f.code !== 'P-03'), []);
});

test('D4：不可回復的動作讓任務 BLOCKED，自動駕駛停止並在審查包「必須先處理」列出', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  const d = decide(root, {task: 'T-001', level: 'D4', question: '刪除舊資料表', evidence: 'db.sql:3', stages: 'analysis'});
  assert.equal(d.status, 'DEFERRED');
  assert.match(d.instruction, /BLOCKED/);
  const r = finish(root, 'T-001', {result: 'BLOCKED'});
  assert.equal(r.status, 'BLOCKED');
  assert.ok(r.stop);
  assert.match(r.reason, /D4/);
  assert.ok(next(root).stop);
  packet(root);
  const text = read(root, `${AP_DIR}/runs/${plan(root).run}/review-packet.md`);
  assert.match(text, /## 1\. 必須先處理[\s\S]*T-001[\s\S]*DEC-001/);
  const a = answer(root, {'T-001': 'RETRY: 不刪除，改為新增欄位', 'DEC-001': '不執行'});
  assert.equal(plan(root).tasks[0].status, 'TODO');
  assert.equal(plan(root).tasks[0].note, '不刪除，改為新增欄位');
  assert.deepEqual(a.problems, []);
});

test('審查包與 apply-review：Gate 依序核准並帶動先行任務，推翻決策從最早受影響的 Stage 重做並記入 learned_overrides', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  decide(root, {task: 'T-001', level: 'D2', category: '狀態語意', question: 'D 的意思', decision: '停用', options: '刪除', evidence: 'A.java:1', stages: 'specification'});
  decide(root, {task: 'T-001', level: 'D1', question: '格式', decision: 'YYYY/MM/DD', evidence: 'B.jsp:2', stages: 'specification'});
  finish(root, 'T-001');
  handoff(root, 'T-002'); finish(root, 'T-002');
  handoff(root, 'T-003'); assert.equal(finish(root, 'T-003').status, 'PROVISIONAL'); // 非 Gate，但上游先行
  assert.ok(next(root).stop);                                       // design 超過先行深度 2
  const pk = packet(root);
  assert.deepEqual(pk.counts, {stuck: 0, d4: 0, deferred: 0, gates: 2, d2: 1, d1: 1});
  assert.throws(() => handoff(root, 'T-004'), /審查包等待 Human 回覆/);
  // 只核准下游、不核准上游：不套用
  let a = answer(root, {'T-002': 'APPROVE'});
  assert.match(a.problems[0], /上游 T-001 尚未核准/);
  packet(root);
  a = answer(root, {'T-001': 'APPROVE', 'T-002': 'APPROVE', D1_ALL: 'ACCEPT', 'DEC-001': 'ACCEPT'});
  assert.deepEqual(plan(root).tasks.map(x => x.status), ['DONE', 'DONE', 'DONE', 'TODO']);
  assert.equal(stageOf(root, 'alpha', 'standards'), 'done');
  assert.deepEqual(parseDecisions(read(root, 'modules/alpha/decisions/alpha.md')).rows.map(r => r.v.status), ['CONFIRMED', 'CONFIRMED']);
  assert.equal(a.state, 'ACTIVE');
  // design 完成後推翻一個新的 D2：從受影響的 specification 起重做
  handoff(root, 'T-004');
  decide(root, {task: 'T-004', level: 'D2', category: '排序', question: '預設排序', decision: '日期', options: '編號', evidence: 'C.java:3', stages: 'specification,design'});
  finish(root, 'T-004');
  packet(root);
  a = answer(root, {'T-004': 'APPROVE', 'DEC-003': 'OVERRIDE: 編號'});
  assert.deepEqual(plan(root).tasks.map(x => x.status), ['DONE', 'TODO', 'TODO', 'TODO']);
  assert.match(plan(root).tasks[1].note, /DEC-003 被 Human 推翻，改為：編號/);
  assert.equal(stageOf(root, 'alpha', 'specification'), 'pending');
  const row = parseDecisions(read(root, 'modules/alpha/decisions/alpha.md')).rows.at(-1).v;
  assert.deepEqual([row.status, row.decision, row.original, row.decider], ['OVERRIDDEN', '編號', '日期', 'HUMAN']);
  assert.deepEqual(loadPolicy(root).policy.learned_overrides, ['排序']);
  assert.equal(next(root).stop, false);                              // policy 由 apply-review 更新，不視為被竄改
  assert.ok(fs.readdirSync(path.join(root, AP_DIR, 'runs', plan(root).run)).some(f => f.endsWith('.applied.md')));
});

test('apply-review：CHANGES 退回 Gate 並重做下游；D3 由 Human 決定後任務恢復', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  decide(root, {task: 'T-001', level: 'D3', question: '金額進位', options: '四捨五入；無條件捨去', evidence: 'Fee.java:9', stages: 'analysis'});
  assert.equal(finish(root, 'T-001').status, 'DEFERRED');
  assert.equal(stageOf(root, 'alpha', 'analysis'), 'pending');
  assert.ok(next(root).stop);
  packet(root);
  answer(root, {'DEC-001': '四捨五入'});
  assert.equal(plan(root).tasks[0].status, 'TODO');
  assert.match(plan(root).tasks[0].note, /DEC-001＝四捨五入/);
  handoff(root, 'T-001');
  assert.match(read(root, `${AP_DIR}/runs/${plan(root).run}/handoff/T-001.md`), /DEC-001/);
  finish(root, 'T-001');
  handoff(root, 'T-002'); finish(root, 'T-002');
  packet(root);
  answer(root, {'T-001': 'CHANGES: 補上退款情境'});
  assert.deepEqual(plan(root).tasks.map(x => x.status).slice(0, 2), ['TODO', 'TODO']);
  assert.equal(plan(root).tasks[0].note, 'Human 要求修改：補上退款情境');
  handoff(root, 'T-001');
  assert.match(read(root, `${AP_DIR}/runs/${plan(root).run}/handoff/T-001.md`), /本次重做原因（Human 回覆）\*\*：Human 要求修改：補上退款情境/);
});

test('policy.yaml 在執行中被修改時停止', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  write(root, `${AP_DIR}/policy.yaml`, STAGE_POLICY.replace('provisional_depth: 2', 'provisional_depth: 9'));
  assert.match(next(root).reason, /policy\.yaml 在執行中被修改/);
  assert.throws(() => handoff(root, 'T-001'), /policy\.yaml/);
});

test('全部任務完成時 run 結束，下一步交 Human 驗收與結案', t => {
  const root = project(t, {alpha: {short: true, edits: [['analysis: pending', 'analysis: done'], ['specification: pending', 'specification: done'], ['design: pending', 'design: done']]}});
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  assert.equal(finish(root, 'T-001').status, 'DONE');               // standards 不是 Gate、上游都已完成
  const n = next(root);
  assert.ok(n.done);
  assert.match(n.reason, /adf-acceptance-checklist/);
  assert.match(n.progress_text, /狀態：DONE/);
  assert.ok(n.cleaned);
  assert.deepEqual([status(root).run, fs.readdirSync(path.join(root, AP_DIR, 'runs'))], [null, []]);
  assert.throws(() => next(root), /全部完成的 run 會自動刪除/);
  assert.deepEqual([start(root, {goal: '沒有待辦', modules: ['alpha']}).state, status(root).run], ['DONE', null]);
  assert.doesNotThrow(() => start(root, {goal: '下一輪', modules: ['alpha']}));
});

test('setYamlScalar：只改指定欄位並保留註解；parseReport 檢查回報格式', () => {
  const y = 'status:\n  analysis: pending   # 註解\n  prototype:\n    status: pending\n    reason: null\nreview:\n  status: IN_PROGRESS\n';
  const out = setYamlScalar(setYamlScalar(y, 'status.analysis', 'done'), 'status.prototype.status', 'provisional');
  assert.equal(out, y.replace('analysis: pending', 'analysis: done').replace('    status: pending', '    status: provisional'));
  assert.throws(() => setYamlScalar(y, 'status.nothing', 'x'), /找不到/);
  assert.match(parseReport('沒有').error, /回報標記/);
  assert.match(parseReport(`${REPORT_MARKER}\n\`\`\`yaml\nresult: OK\n\`\`\``).error, /result 必須是/);
  assert.equal(parseReport(`${REPORT_MARKER}\n\`\`\`yaml\nresult: DONE\nnote: x\n\`\`\``).report.result, 'DONE');
});

test('module-check：P-01～P-05 與 G-15（未使用、先行、AUTO、全部確認）', t => {
  const root = project(t);
  const dir = path.join(root, 'modules/alpha');
  const gate = () => checkModule(dir, {project: root, git: false, gate: true});
  const g15 = r => r.gate.gates.find(g => g.id === 'G-15');
  assert.equal(g15(gate()).state, 'NOT_APPLICABLE');
  write(root, 'modules/alpha/spec/requirements.md', '# R\n\n| ID | 名稱 | Status |\n|---|---|---|\n| REQ-001 | 依 DEC-001、DEC-009 | DRAFT |\n| REQ-002 | x | REMOVED |\n');
  const row = (o = {}) => ({level: 'D2', question: 'q', decision: 'A', evidence: 'e', stages: 'specification', decider: 'AI', status: 'AUTO', task: 'T-001', ...o});
  appendDecision(dir, 'alpha', row({ids: 'REQ-001'}));
  let r = gate();
  assert.deepEqual([g15(r).state, r.findings.filter(f => f.code.startsWith('P-')).map(f => `${f.code}:${f.id}`)], ['HUMAN', ['P-02:DEC-009']]);
  appendDecision(dir, 'alpha', row({level: 'D3', decider: 'AI', status: 'CONFIRMED', ids: 'REQ-002, REQ-404'}));   // P-04、P-03×2
  appendDecision(dir, 'alpha', row({status: 'OVERRIDDEN', decider: 'HUMAN'}));                                      // P-05：缺原決定
  appendDecision(dir, 'alpha', row({status: 'DEFERRED', decider: '', level: 'D3'}));                                // P-05：DEFERRED 有決定
  appendDecision(dir, 'alpha', row({level: 'D9', id: 'DEC-001'}));                                                  // P-01：重複
  r = gate();
  const codes = r.findings.filter(f => f.code.startsWith('P-')).map(f => f.code).sort();
  assert.deepEqual(codes, ['P-01', 'P-02', 'P-03', 'P-03', 'P-04', 'P-05', 'P-05']);
  assert.equal(g15(r).state, 'BLOCKED');                                 // DEFERRED
  assert.equal(r.gate.gates.find(g => g.id === 'G-01').state, 'BLOCKED');  // P-* ERROR 併入 G-01
  assert.equal(nextDecisionId(dir), 'DEC-005');
  // 全部確認：G-15 PASS；provisional Stage：BLOCKED
  fs.rmSync(path.join(dir, 'decisions'), {recursive: true});
  appendDecision(dir, 'alpha', row({status: 'CONFIRMED'}));
  write(root, 'modules/alpha/spec/requirements.md', '# R\n');
  assert.equal(g15(gate()).state, 'PASS');
  const f = path.join(dir, 'manifest.yaml');
  fs.writeFileSync(f, setYamlScalar(fs.readFileSync(f, 'utf8'), 'status.design', 'provisional'));
  r = gate();
  assert.equal(g15(r).state, 'BLOCKED');
  assert.match(g15(r).reasons.join(), /status\.design/);
  assert.ok(!r.findings.some(x => x.code === 'M-05'));                 // provisional 是允許的 Stage 狀態
});

test('P_CODES 與欄位定義：表頭由 DEC_FIELDS 產生，必要欄位都有說明', () => {
  assert.deepEqual(Object.keys(P_CODES), ['P-01', 'P-02', 'P-03', 'P-04', 'P-05']);
  assert.ok(DEC_FIELDS.every(f => f.desc));
  const p = parseDecisions(`| ${DEC_FIELDS.map(f => f.name).join(' | ')} |\n|${DEC_FIELDS.map(() => '---').join('|')}|\n`);
  assert.deepEqual(p.problems, []);
});

test('CLI：exit code 0／3／2 與 --json', t => {
  const root = project(t);
  const run = (...a) => spawnSync(process.execPath, [cli, ...a], {encoding: 'utf8', windowsHide: true});
  assert.equal(run('start', root, '--goal', 'g', '--module', 'alpha', '--json').status, 0);
  const n = run('next', root, '--json');
  assert.equal(n.status, 0);
  assert.equal(JSON.parse(n.stdout).tasks[0].id, 'T-001');
  assert.equal(run('handoff', root, 'T-001').status, 0);
  const d = run('decide', root, '--task', 'T-001', '--level', 'D4', '--question', '部署', '--evidence', 'x', '--stages', 'analysis', '--json');
  assert.equal(d.status, 3);
  assert.equal(JSON.parse(d.stdout).status, 'DEFERRED');
  assert.equal(run('next', path.join(root, 'nope')).status, 2);
  assert.equal(run('bogus', root).status, 2);
  assert.match(run('status', root).stdout, /自動駕駛進度/);
});

test('多個 Module 的 DEC-* 同號：審查包都列出，answers 以任務編號區分，只改到指定的 Module', t => {
  const root = project(t, {alpha: {}, beta: {}});
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  handoff(root, 'T-001'); handoff(root, 'T-005');
  decide(root, {task: 'T-001', level: 'D3', question: 'alpha 金額進位', evidence: 'A:1', stages: 'analysis'});
  decide(root, {task: 'T-005', level: 'D3', question: 'beta 權限', evidence: 'B:1', stages: 'analysis'});
  decide(root, {task: 'T-001', level: 'D1', question: 'alpha 格式', decision: 'x', evidence: 'A:2', stages: 'analysis'});
  decide(root, {task: 'T-005', level: 'D1', question: 'beta 格式', decision: 'y', evidence: 'B:2', stages: 'analysis'});
  assert.equal(finish(root, 'T-001').status, 'DEFERRED');
  assert.deepEqual(finish(root, 'T-005').decisions, ['DEC-001', 'DEC-002']);
  const pk = packet(root);
  assert.equal(pk.counts.deferred, 2);
  assert.equal(pk.counts.d1, 2);
  const text = read(root, pk.packet);
  for (const x of ['alpha 金額進位', 'beta 權限', 'T-001_DEC-001:', 'T-005_DEC-001:']) assert.ok(text.includes(x), x);
  const rows = m => parseDecisions(read(root, `modules/${m}/decisions/${m}.md`)).rows.map(r => r.v);
  // 沒有寫任務編號時無法判斷是哪一個：不套用，也不被 D1_ALL 一併接受
  let a = answer(root, {'DEC-002': 'OVERRIDE: z', D1_ALL: 'ACCEPT'});
  assert.match(a.problems[0], /T-001_DEC-002 或 T-005_DEC-002/);
  assert.deepEqual([rows('alpha')[1].status, rows('beta')[1].status], ['AUTO', 'AUTO']);
  packet(root);
  a = answer(root, {'T-005_DEC-001': '僅主管', D1_ALL: 'ACCEPT'});
  assert.deepEqual(a.problems, []);
  assert.deepEqual([rows('alpha')[0].status, rows('beta')[0].status, rows('beta')[0].decision], ['DEFERRED', 'CONFIRMED', '僅主管']);
  assert.deepEqual([rows('alpha')[1].status, rows('beta')[1].status], ['CONFIRMED', 'CONFIRMED']);
  assert.deepEqual(plan(root).tasks.filter(x => ['T-001', 'T-005'].includes(x.id)).map(x => x.status), ['DEFERRED', 'TODO']);
});

test('前一個 Work Item 的決策有相同任務編號時，不算到這次 run', t => {
  const root = project(t);
  appendDecision(path.join(root, 'modules/alpha'), 'OLD-1', {level: 'D3', question: '舊問題', evidence: 'x', stages: 'analysis', status: 'DEFERRED', task: 'T-001'});
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  const r = finish(root, 'T-001');
  assert.equal(r.status, 'PROVISIONAL');
  assert.deepEqual(r.decisions, []);
  assert.equal(packet(root).counts.deferred, 0);
});

test('並行：多個子代理同時 decide，決策檔與 plan.json 都不遺失', async t => {
  const root = project(t, {alpha: {}, beta: {}, gamma: {}});
  start(root, {goal: 'g', modules: ['alpha', 'beta', 'gamma']});
  const tasks = next(root).tasks;
  for (const x of tasks) handoff(root, x.id);
  const per = 5;
  const codes = await Promise.all(tasks.flatMap(x => Array.from({length: per}, (_, i) => new Promise(done =>
    spawn(process.execPath, [cli, 'decide', root, '--task', x.id, '--level', 'D1', '--question', `q${i}`, '--decision', 'd', '--evidence', 'e', '--stages', 'analysis'], {stdio: 'ignore', windowsHide: true}).on('exit', done)))));
  assert.ok(codes.every(c => c === 0));
  const expected = Array.from({length: per}, (_, i) => `DEC-00${i + 1}`);
  for (const x of tasks) {
    assert.deepEqual([...plan(root).tasks.find(y => y.id === x.id).decisions].sort(), expected);
    assert.deepEqual(parseDecisions(read(root, `modules/${x.module}/decisions/${x.module}.md`)).rows.map(r => r.v.id), expected);
  }
  assert.deepEqual(fs.readdirSync(path.join(root, AP_DIR)).sort(), ['.gitignore', 'policy.yaml', 'runs']);   // 沒有留下鎖定檔
});

test('檔案鎖：可重入、出錯也釋放、接手已結束程序的鎖、對方仍在執行時逾時且不刪除', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-lock-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const f = path.join(dir, '.lock');
  assert.equal(withFileLock(f, () => withFileLock(f, () => 1)), 1);
  assert.throws(() => withFileLock(f, () => { throw new Error('x'); }), /^Error: x$/);
  assert.deepEqual(fs.readdirSync(dir), []);
  const dead = spawnSync(process.execPath, ['-e', ''], {windowsHide: true}).pid;
  fs.writeFileSync(f, JSON.stringify({token: 'a', pid: dead, host: os.hostname()}));
  assert.equal(withFileLock(f, () => 2), 2);
  assert.deepEqual(fs.readdirSync(dir), []);
  for (const lock of [{token: 'b', pid: process.pid, host: os.hostname()}, {token: 'c', pid: dead, host: 'other-host'}]) {
    fs.writeFileSync(f, JSON.stringify(lock));
    assert.throws(() => withFileLock(f, () => 3, {timeout: 100}), /等待 \.lock 超過/);
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).token, lock.token);
  }
});

const LIVE = {ctx: {interactive: true}};

test('統籌：問題在任務結束後立刻可答，其他 Module 繼續；有未答問題或 Gate 的 Module 不派工', t => {
  const root = project(t, {alpha: {}, beta: {}});
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  assert.deepEqual(nextInteractive(root).tasks.map(x => x.id), ['T-001', 'T-005']);
  handoff(root, 'T-001'); handoff(root, 'T-005');
  assert.equal(nextInteractive(root).action, 'WAIT');
  decide(root, {task: 'T-001', level: 'D4', question: '刪除舊檔', evidence: 'x', stages: 'analysis'});
  assert.deepEqual([questions(root).question, questions(root).waiting], [null, 1]);       // 任務還在執行，先不問
  assert.throws(() => reply(root, ['T-001_DEC-001'], '不刪除'), /還有執行中的任務/);
  const rec = finish(root, 'T-001', {result: 'BLOCKED', ...LIVE});
  assert.deepEqual([rec.status, rec.stop], ['BLOCKED', false]);                            // D4 不停整個 run
  // beta 仍在執行，alpha 的問題已可回答（自動駕駛的 packet 此時會拒絕）
  assert.throws(() => packet(root), /仍有執行中的任務/);
  assert.equal(nextInteractive(root).action, 'ASK');
  const q = questions(root).question;
  assert.deepEqual([q.kind, q.level, q.keys], ['DECISION', 'D4', ['T-001_DEC-001']]);
  assert.equal(questions(root).remaining, 0);                                              // BLOCKED 與它的決策只問一次
  assert.throws(() => reply(root, q.keys, 'ACCEPT'), /需要寫出決定的內容/);
  reply(root, q.keys, '不刪除，改為停用');
  assert.match(plan(root).tasks[0].note, /不刪除，改為停用/);
  assert.deepEqual(nextInteractive(root).tasks.map(x => x.id), ['T-001']);
  // beta 的 Gate：未核准前不派下一個 Stage，alpha 可繼續
  finish(root, 'T-005', LIVE);
  const n = nextInteractive(root);
  assert.deepEqual([n.action, n.tasks.map(x => x.id), n.questions], ['DISPATCH', ['T-001'], 1]);
  assert.deepEqual([questions(root).question.kind, questions(root).question.task], ['GATE', 'T-005']);
  assert.throws(() => reply(root, ['T-002'], 'APPROVE'), /不在目前待回答/);
  assert.deepEqual(reply(root, ['T-005'], 'maybe').problems.length, 1);
  assert.equal(plan(root).tasks[4].status, 'PROVISIONAL');
  reply(root, ['T-005'], 'APPROVE');
  assert.equal(stageOf(root, 'beta', 'analysis'), 'done');
  assert.deepEqual(nextInteractive(root).tasks.map(x => x.id), ['T-001', 'T-006']);
});

test('統籌：D2 逐題、D1 整批，在核准 Gate 前詢問；推翻後重做', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  decide(root, {task: 'T-001', level: 'D2', category: '排序', question: '排序', decision: '日期', options: '編號', evidence: 'x', stages: 'analysis'});
  for (const q of ['格式', '文字']) decide(root, {task: 'T-001', level: 'D1', question: q, decision: 'a', evidence: 'x', stages: 'analysis'});
  finish(root, 'T-001', LIVE);
  assert.deepEqual([questions(root).question.kind, questions(root).remaining], ['CONFIRM', 2]);
  assert.throws(() => reply(root, ['DEC-001', 'T-001'], 'ACCEPT'), /一次只能回答一項/);
  reply(root, ['DEC-001'], 'ACCEPT');
  const batch = questions(root).question;
  assert.deepEqual([batch.kind, batch.keys], ['CONFIRM_BATCH', ['DEC-002', 'DEC-003']]);
  assert.throws(() => reply(root, batch.keys, 'OVERRIDE: b'), /一次只能回答一項/);
  reply(root, batch.keys, 'ACCEPT');
  assert.equal(questions(root).question.kind, 'GATE');
  reply(root, ['T-001'], 'CHANGES: 補上退款');
  assert.deepEqual([plan(root).tasks[0].status, nextInteractive(root).action], ['TODO', 'DISPATCH']);
});

test('統籌：最後一個任務完成後先確認剩下的決策，再結束', t => {
  const root = project(t, {alpha: {edits: [['analysis: pending', 'analysis: done'], ['specification: pending', 'specification: done'], ['design: pending', 'design: done']]}});
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  decide(root, {task: 'T-001', level: 'D2', question: 'q', decision: 'd', evidence: 'x', stages: 'standards'});
  assert.equal(finish(root, 'T-001', LIVE).status, 'DONE');
  assert.equal(nextInteractive(root).action, 'ASK');
  reply(root, ['DEC-001'], 'ACCEPT');
  const n = nextInteractive(root);
  assert.deepEqual([n.action, n.cleaned, status(root).run], ['DONE', true, null]);
  assert.equal(parseDecisions(read(root, 'modules/alpha/decisions/alpha.md')).rows[0].v.status, 'CONFIRMED');  // 正式紀錄不受影響
});

test('暫存清理：交接檔登記成功後刪除、失敗保留；apply-review 完成全部任務時刪除 run，保留 policy.yaml', t => {
  const root = project(t, {alpha: {edits: [['analysis: pending', 'analysis: done'], ['specification: pending', 'specification: done'], ['standards: pending', 'standards: done']]}});
  write(root, `${AP_DIR}/policy.yaml`, POLICY_TEMPLATE);
  start(root, {goal: 'g', modules: ['alpha']});
  const dir = path.join(root, AP_DIR, 'runs', plan(root).run), h = path.join(dir, 'handoff/T-001.md');
  handoff(root, 'T-001');
  assert.equal(finish(root, 'T-001', {result: 'FAILED'}).status, 'TODO');
  assert.ok(fs.existsSync(h));                                       // 失敗：保留供查原因
  handoff(root, 'T-001');
  assert.equal(finish(root, 'T-001', {changed: 'modules/alpha/design/design.md'}).status, 'PROVISIONAL');
  assert.ok(!fs.existsSync(h));
  assert.match(read(root, packet(root).packet), /T-001：`modules\/alpha\/design\/design\.md`/);
  const a = answer(root, {'T-001': 'APPROVE'});
  assert.deepEqual([a.state, a.cleaned, fs.existsSync(dir)], ['DONE', true, false]);
  assert.equal(stageOf(root, 'alpha', 'design'), 'done');
  assert.equal(read(root, `${AP_DIR}/policy.yaml`), POLICY_TEMPLATE);
  assert.match(read(root, `${AP_DIR}/.gitignore`), /^\/runs\/$/m);
});

test('統籌與自動駕駛共用 run：接手未填寫的審查包，已填寫的必須先套用', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001'); finish(root, 'T-001');
  const p = path.join(root, packet(root).packet), text = fs.readFileSync(p, 'utf8');
  fs.writeFileSync(p, text.replace('  T-001:', '  T-001: APPROVE'));
  assert.throws(() => nextInteractive(root), /請先執行 apply-review/);
  assert.throws(() => reply(root, ['T-001'], 'APPROVE'), /請先執行 apply-review/);
  fs.writeFileSync(p, text);
  assert.equal(nextInteractive(root).action, 'ASK');
  assert.ok(fs.readdirSync(path.dirname(p)).some(f => f.endsWith('.superseded.md')));
  assert.deepEqual(next(root).tasks.map(x => x.id), ['T-002']);                           // 自動駕駛接續：可先行
  packet(root);
  assert.equal(answer(root, {'T-001': 'APPROVE'}).applied.length, 1);
});

test('開不了子代理：退回任務不算失敗，使用者選擇前不能派工，也不修改 Module', t => {
  const root = project(t, {alpha: {}, beta: {}});
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  const before = read(root, 'modules/alpha/manifest.yaml');
  handoff(root, 'T-001'); handoff(root, 'T-005');
  assert.throws(() => setExecution(root, 'inline', 'Andy'), /先執行 undispatch/);
  assert.throws(() => undispatch(root, ['T-001'], ''), /--reason/);
  const u = undispatch(root, ['T-001'], 'Agent 被停用');
  assert.deepEqual([u.state, u.running], ['NO_AGENT', ['T-005']]);
  assert.deepEqual([plan(root).tasks[0].status, plan(root).tasks[0].attempts], ['TODO', 0]);
  assert.equal(nextInteractive(root).action, 'NO_AGENT');
  assert.match(next(root).reason, /Agent 被停用/);
  assert.throws(() => handoff(root, 'T-001'), /無法開啟子代理/);
  assert.throws(() => setExecution(root, 'inline'), /--by/);
  assert.throws(() => setExecution(root, 'inline', 'Andy'), /T-005 仍在執行/);
  assert.equal(read(root, 'modules/alpha/manifest.yaml'), before);
  // 已完成的任務照常登記，不會被退回，也不解除 NO_AGENT
  const h = path.join(root, AP_DIR, 'runs', plan(root).run, 'handoff/T-005.md');
  const text = fs.readFileSync(h, 'utf8');
  fs.writeFileSync(h, text.replace(/result: {2,}#.*/, 'result: FAILED'));
  assert.throws(() => undispatch(root, ['T-005'], 'x'), /已有回報/);
  fs.writeFileSync(h, text);
  finish(root, 'T-005', LIVE);
  assert.equal(nextInteractive(root).action, 'NO_AGENT');
  // 再試一次
  setExecution(root, 'agent');
  assert.deepEqual(nextInteractive(root).tasks.map(x => x.id), ['T-001']);
  // 派工前就知道開不了：不需要任務編號
  assert.equal(undispatch(root, [], '沒有工具').state, 'NO_AGENT');
});

test('在同一個 session 繼續：需使用者同意，一次一個任務、每個任務後停下，並標示未隔離執行', t => {
  const root = project(t, {alpha: {}, beta: {}});
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  undispatch(root, [], '沒有工具');
  assert.equal(setExecution(root, 'inline', 'Andy').execution, 'INLINE');
  assert.match(status(root).progress_text, /未隔離（Andy 同意/);
  assert.deepEqual(nextInteractive(root).tasks.map(x => x.id), ['T-001']);
  for (const n of [nextInteractive(root), next(root)]) assert.match(n.execution_hint, /execution agent/);
  handoff(root, 'T-001');
  assert.throws(() => handoff(root, 'T-005'), /一次只能有一個任務/);
  assert.throws(() => setExecution(root, 'agent'), /仍在執行/);
  assert.match(read(root, `${AP_DIR}/runs/${plan(root).run}/handoff/T-001.md`), /未隔離執行/);
  assert.match(finish(root, 'T-001', LIVE).checkpoint, /清空對話/);
  assert.equal(questions(root).question.isolated, false);
  assert.equal(setExecution(root, 'agent').execution, 'AGENT');
  assert.equal(nextInteractive(root).execution_hint, undefined);
  handoff(root, 'T-005');
  assert.equal(finish(root, 'T-005', LIVE).checkpoint, undefined);
  assert.match(read(root, packet(root).packet), /未隔離執行\*\*：T-001 由主對話/);
});

test('CLI：統籌與開不了子代理的指令', t => {
  const root = project(t);
  const run = (...a) => { const r = spawnSync(process.execPath, [cli, ...a, '--json'], {encoding: 'utf8', windowsHide: true}); return [r.status, r.stdout ? JSON.parse(r.stdout) : r.stderr]; };
  run('start', root, '--goal', 'g', '--module', 'alpha');
  assert.equal(run('next', root, '--interactive')[1].action, 'DISPATCH');
  run('handoff', root, 'T-001');
  assert.equal(run('undispatch', root, 'T-001', '--reason', '停用')[0], 3);
  assert.equal(run('next', root, '--interactive')[0], 3);
  assert.equal(run('execution', root, 'inline')[0], 2);
  assert.equal(run('execution', root, 'inline', '--by', 'Andy')[1].execution, 'INLINE');
  run('handoff', root, 'T-001'); finish(root, 'T-001', LIVE);
  assert.equal(run('questions', root)[1].question.kind, 'GATE');
  assert.equal(run('answer', root, 'T-001')[0], 2);
  assert.deepEqual(run('answer', root, 'T-001', '--value', 'APPROVE')[0], 0);
});

test('統籌：核准前列出該任務文件中仍未確認的位置', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  assert.match(read(root, `${AP_DIR}/runs/${plan(root).run}/handoff/T-001.md`), /都要有對應的 DEC/);
  write(root, 'modules/alpha/spec/requirements.md', '# R\n\n- 狀態欄位：UNKNOWN\n- 已確認\n');
  write(root, 'outside.md', 'UNKNOWN');
  finish(root, 'T-001', {changed: 'modules/alpha/spec/requirements.md, modules/alpha/../../outside.md', ...LIVE});
  assert.deepEqual(questions(root).question.unresolved, {count: 1, items: [{at: 'modules/alpha/spec/requirements.md:3', text: '- 狀態欄位：UNKNOWN'}]});
});

test('交接檔 Preflight：每個 Stage 都列出 8.2 對應插入點的 Hook 與導引，沒有對應的才標示可略過', t => {
  // 期望值直接寫出，不由程式的對照表推導
  const expected = {analysis: ['analysis'], specification: ['specification'], standards: ['standards'], prototype: ['prototype'], design: ['design'],
    'development.backend': ['development', 'development.backend'], 'development.frontend': ['development', 'development.frontend'],
    'verification.test_generation': ['test_generation'], 'verification.execution': ['execution'], 'verification.security': ['security'],
    'verification.legacy_baseline': ['legacy_baseline'], 'verification.normalization': ['normalization'], 'verification.comparison': ['comparison'],
    'verification.traceability': ['traceability']};
  assert.deepEqual(Object.keys(expected).sort(), [...PIPELINE].sort());
  const hooksFile = positions => `---\nstatus: APPROVED\n---\n\n## Hook 清單\n\n| Hook | 位置 | 啟用 | 必要 | 適用 | 說明 | 流程 | 指令 |\n|---|---|---|---|---|---|---|---|\n${positions.map((p, i) => `| HK-T-${i} | ${p} | Y | Y | 全部 | t | hooks/t.md | — |`).join('\n')}\n`;
  const guideFile = positions => `---\nstatus: APPROVED\n---\n\n## 導引清單\n\n| 導引 | 位置 | 啟用 | 逐項回應 | 適用 Skill | 適用 | 內容 | 說明 |\n|---|---|---|---|---|---|---|---|\n${positions.map((p, i) => `| GD-T-${i} | ${p} | Y | N | — | 全部 | guidance/t.md | t |`).join('\n')}\n`;
  const befores = POSITIONS.filter(p => p.startsWith('before:') && p !== 'before:completion');
  for (const [stage, names] of Object.entries(expected)) {
    const root = project(t, {alpha: {type: 'MIGRATION', short: false}});
    const f = path.join(root, 'modules/alpha/manifest.yaml');
    let m = fs.readFileSync(f, 'utf8');
    for (const s of PIPELINE) m = setYamlScalar(m, s === 'prototype' ? 'status.prototype.status' : `status.${s}`, s === stage ? 'pending' : 'done');
    fs.writeFileSync(f, m);
    write(root, 'standards/hooks/t.md', '# t\n');
    write(root, 'standards/guidance/t.md', '# t\n');
    const own = names.flatMap(n => [`before:${n}`, `after:${n}`]);
    const lines = () => { const text = read(root, handoff(root, 'T-001').handoff).split('\n'); return ['- Hook：', '- 導引：'].map(k => text.find(l => l.startsWith(k))); };
    const listed = l => [...l.matchAll(/`((?:before|after):[\w.]+)`/g)].map(x => x[1]).sort();
    write(root, 'standards/hooks.md', hooksFile(POSITIONS));
    write(root, 'standards/guidance.md', guideFile(befores));
    start(root, {goal: 'g', modules: ['alpha']});
    let [h, g] = lines();
    assert.deepEqual(listed(h), [...own].sort(), stage);
    assert.deepEqual(listed(g), names.map(n => `before:${n}`).sort(), stage);
    write(root, 'standards/hooks.md', hooksFile(POSITIONS.filter(p => !own.includes(p))));
    write(root, 'standards/guidance.md', guideFile(befores.filter(p => !own.includes(p))));
    [h, g] = lines();
    assert.match(h, /無適用 Hook/, stage);
    assert.match(g, /無適用導引/, stage);
  }
});

// ---------- 核准寫回、退回前面的 Stage、必要 Hook（v5.19.0-beta.4） ----------
const RULES = '# Rules\r\n\r\n## Business Rules\r\n\r\n| ID | Source Requirement | Rule | Status |\r\n|---|---|---|---|\r\n| BR-001 | REQ-001 | 狀態 A\\|B，說明寫 DRAFT | DRAFT |\r\n| BR-002 | REQ-001 | 待查 | REVIEW_REQUIRED |\r\n| BR-003 | REQ-001 | 已核准 | APPROVED |\r\n';
const TCS = '# TC\n\n| ID | 名稱 | Status |\n|---|---|---|\n| TC-001 | 查詢 | DRAFT |\n';
const DEV = [['backend: not_applicable', 'backend: pending'], ['test_generation: not_applicable', 'test_generation: pending']];
/** 一路核准到指定任務之前 */
function advance(root, until) {
  for (const x of plan(root).tasks) {
    if (x.id === until) return;
    handoff(root, x.id);
    if (finish(root, x.id, LIVE).status === 'PROVISIONAL') reply(root, [x.id], 'APPROVE');
  }
}

test('核准 Gate：先列出會核准的列，再把 DRAFT 改為 APPROVED；其他狀態、說明文字與換行不變', t => {
  const root = project(t);
  write(root, 'modules/alpha/spec/rules.md', RULES);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001'); finish(root, 'T-001', LIVE);
  assert.equal(questions(root).question.approves.count, 0);          // analysis 不核准 Rules
  reply(root, ['T-001'], 'APPROVE');
  assert.equal(read(root, 'modules/alpha/spec/rules.md'), RULES);
  handoff(root, 'T-002');
  const mf = path.join(root, 'modules/alpha/manifest.yaml');
  fs.writeFileSync(mf, setYamlScalar(fs.readFileSync(mf, 'utf8'), 'review.status', 'READY_FOR_REVIEW'));
  finish(root, 'T-002', LIVE);
  assert.deepEqual(questions(root).question.approves, {count: 1, files: [{file: 'spec/rules.md', ids: ['BR-001']}]});
  assert.equal(read(root, 'modules/alpha/spec/rules.md'), RULES);    // 只詢問，不寫入
  assert.match(reply(root, ['T-002'], 'APPROVE').applied[0], /1 列由 DRAFT 改為 APPROVED/);
  assert.equal(read(root, 'modules/alpha/spec/rules.md'), RULES.replace('DRAFT |\r\n', 'APPROVED |\r\n'));
  assert.equal(parseYaml(fs.readFileSync(mf, 'utf8')).review.status, 'APPROVED');
});

test('核准 Gate：CHANGES 不改 Status；審查包列出並在套用時寫回', t => {
  const root = project(t);
  write(root, 'modules/alpha/spec/rules.md', RULES);
  start(root, {goal: 'g', modules: ['alpha']});
  for (const id of ['T-001', 'T-002']) { handoff(root, id); finish(root, id); }
  packet(root);
  assert.match(read(root, `${AP_DIR}/runs/${plan(root).run}/review-packet.md`), /T-002：`modules\/alpha\/spec\/rules\.md`（BR-001）/);
  answer(root, {'T-001': 'APPROVE', 'T-002': 'CHANGES: 補 BR-004'});
  assert.equal(read(root, 'modules/alpha/spec/rules.md'), RULES);
  handoff(root, 'T-002'); finish(root, 'T-002'); packet(root);
  answer(root, {'T-002': 'APPROVE'});
  assert.match(read(root, 'modules/alpha/spec/rules.md'), /DRAFT \| APPROVED \|\r\n\| BR-002 .* REVIEW_REQUIRED/);
});

test('測試案例仍為 DRAFT 時，test_generation 成為 Gate；已核准時不多問', t => {
  for (const [text, expected] of [[TCS, 'PROVISIONAL'], [TCS.replace('DRAFT', 'APPROVED'), 'DONE']]) {
    const root = project(t, {alpha: {edits: DEV}});
    write(root, 'modules/alpha/verification/test-cases.md', text);
    start(root, {goal: 'g', modules: ['alpha']});
    advance(root, 'T-006');
    assert.equal(read(root, 'modules/alpha/verification/test-cases.md'), text); // 較早的 Gate 不核准測試案例
    handoff(root, 'T-006');
    assert.equal(finish(root, 'T-006', LIVE).status, expected);
    if (expected === 'PROVISIONAL') reply(root, ['T-006'], 'APPROVE');
    assert.match(read(root, 'modules/alpha/verification/test-cases.md'), /TC-001 \| 查詢 \| APPROVED/);
    assert.equal(stageOf(root, 'alpha', 'verification.test_generation'), 'done');
  }
});

test('RETURN：高風險問題、阻擋與 Gate 都能退回前面的 Stage，指示帶到被點名的任務，之後的任務一併重做', t => {
  const root = project(t, {alpha: {edits: DEV}});
  start(root, {goal: 'g', modules: ['alpha']});
  advance(root, 'T-006');
  handoff(root, 'T-006');
  decide(root, {task: 'T-006', level: 'D3', question: '審查不通過', evidence: 'x', stages: 'development.backend', category: '程式碼審查'});
  finish(root, 'T-006', {result: 'BLOCKED', ...LIVE});
  const q = questions(root).question;
  assert.deepEqual(q.returnable, ['analysis', 'specification', 'standards', 'design', 'development.backend']);
  assert.match(q.answer, /RETURN <Stage>/);
  // 格式錯誤、不存在或不是更早的 Stage：不套用，問題仍在
  for (const v of ['RETURN', 'RETURN development.backend', 'RETURN development.frontend: x', 'RETURN verification.test_generation: x']) {
    const r = reply(root, q.keys, v);
    assert.deepEqual([r.applied.length, r.problems.length], [0, 1], v);
  }
  assert.equal(questions(root).question.kind, 'DECISION');
  const r = reply(root, q.keys, 'RETURN design, development.backend: 修正 CR-1：迄日當天要列出');
  assert.match(r.applied[0], /T-004（design）起重做/);
  const by = Object.fromEntries(plan(root).tasks.map(x => [x.id, x]));
  assert.deepEqual(['T-003', 'T-004', 'T-005', 'T-006'].map(id => by[id].status), ['DONE', 'TODO', 'TODO', 'TODO']);
  assert.match(by['T-004'].note, /修正 CR-1：迄日當天要列出/);
  assert.match(by['T-005'].note, /修正 CR-1：迄日當天要列出/);
  assert.deepEqual(['design', 'development.backend', 'verification.test_generation'].map(s => stageOf(root, 'alpha', s)), ['pending', 'pending', 'pending']);
  assert.match(read(root, 'modules/alpha/decisions/alpha.md'), /退回 design、development\.backend：修正 CR-1/);
  assert.deepEqual(loadPolicy(root).policy.learned_overrides, []);   // 退回不是推翻，不影響之後的分級
  assert.deepEqual(nextInteractive(root).tasks.map(x => x.id), ['T-004']);
  // Gate
  handoff(root, 'T-004'); finish(root, 'T-004', LIVE);
  assert.match(reply(root, ['T-004'], 'RETURN specification：規則要補').applied[0], /T-002（specification）起重做/);
  assert.equal(nextInteractive(root).tasks[0].id, 'T-002');
  // 阻擋（沒有登記決策）
  handoff(root, 'T-002'); finish(root, 'T-002', {result: 'BLOCKED', ...LIVE});
  assert.equal(questions(root).question.kind, 'STUCK');
  reply(root, ['T-002'], 'RETURN analysis: 重新分析');
  assert.equal(nextInteractive(root).tasks[0].id, 'T-001');
});

test('RETURN：自動駕駛的審查包也能使用；第一個 Stage 沒有可退回的對象', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  for (const id of ['T-001', 'T-002']) { handoff(root, id); finish(root, id); }
  packet(root);
  assert.match(read(root, `${AP_DIR}/runs/${plan(root).run}/review-packet.md`), /T-001: {3}# APPROVE \| CHANGES: <要修改的地方>\n {2}T-002: .*RETURN <Stage>/);
  const r = answer(root, {'T-001': 'RETURN design: x', 'T-002': 'RETURN analysis: 重新分析'});
  assert.match(r.problems[0], /沒有更早的 Stage/);
  assert.match(r.applied[0], /T-001（analysis）起重做/);
});

const HOOK_FILE = rows => `---\nstatus: APPROVED\n---\n\n## Hook 清單\n\n| Hook | 位置 | 啟用 | 必要 | 適用 | 說明 | 流程 | 指令 |\n|---|---|---|---|---|---|---|---|\n${rows.map(([id, pos, cmd, req = 'Y']) => `| ${id} | ${pos} | Y | ${req} | 全部 | t | ${cmd ? '—' : 'hooks/t.md'} | ${cmd || '—'} |`).join('\n')}\n`;

test('record：必要 Hook 沒有這次有效的通過紀錄時判失敗；等待 Human 決定時不檢查', t => {
  const root = project(t, {alpha: {edits: [...DEV, ['frontend: not_applicable', 'frontend: pending']]}});
  write(root, 'standards/hooks/t.md', '# t\n');
  write(root, 'tools/ok.mjs', 'process.exit(0)\n');
  write(root, 'standards/hooks.md', HOOK_FILE([['HK-CMD-01', 'after:development.backend', 'tools/ok.mjs'], ['HK-ALL-01', 'after:development'],
    ['HK-REVIEW-01', 'before:test_generation'], ['HK-OPT-01', 'after:test_generation', null, 'N']]));
  const hook = at => runHooks({project: root, module: 'modules/alpha', at});
  const rec = (id, result) => recordHook({project: root, module: 'modules/alpha', hook: id, result, evidence: 'e'});
  start(root, {goal: 'g', modules: ['alpha']});
  advance(root, 'T-005');
  handoff(root, 'T-005');
  assert.match(finish(root, 'T-005', LIVE).failure, /HK-CMD-01（after:development\.backend，沒有執行紀錄）$/); // 前端還沒完成，不要求 after:development
  handoff(root, 'T-005'); hook('after:development.backend');
  assert.equal(finish(root, 'T-005', LIVE).status, 'DONE');
  handoff(root, 'T-006');
  assert.match(finish(root, 'T-006', LIVE).failure, /HK-ALL-01/);
  handoff(root, 'T-006'); rec('HK-ALL-01', 'PASS');
  assert.equal(finish(root, 'T-006', LIVE).status, 'DONE');
  // 流程型：FAIL 不能回報完成；登記 D3 等待決定時不算失敗
  handoff(root, 'T-007'); rec('HK-REVIEW-01', 'FAIL');
  assert.match(finish(root, 'T-007', LIVE).failure, /HK-REVIEW-01.*最後結果是 FAIL|ERROR 由/);
  handoff(root, 'T-007');
  decide(root, {task: 'T-007', level: 'D3', question: '審查不通過', evidence: 'x', stages: 'development.backend'});
  assert.equal(finish(root, 'T-007', {result: 'BLOCKED', ...LIVE}).status, 'BLOCKED');
  reply(root, ['DEC-001'], 'RETURN development.backend: 修正');
  // 退回後指令型 Hook 要重新執行，不能沿用前一次的 PASS
  handoff(root, 'T-005');
  assert.match(finish(root, 'T-005', LIVE).failure, /HK-CMD-01（after:development\.backend，這次派工後沒有重新執行）/);
});

test('使用者約定：存在 plan.json，寫入之後每份交接檔；DISPATCH 只給調度者；可移除', t => {
  const root = project(t, {alpha: {}, beta: {}});
  assert.throws(() => start(root, {goal: 'g', modules: ['alpha'], constraints: [' ']}), /不可空白/);
  start(root, {goal: 'g', modules: ['alpha', 'beta'], constraints: ['不要讀\n docs/x.md']});
  const doc = id => read(root, `${AP_DIR}/runs/${plan(root).run}/handoff/${id}.md`);
  handoff(root, 'T-001');
  assert.match(doc('T-001'), /## 使用者約定[\s\S]*- C-1：不要讀 docs\/x\.md[\s\S]*約定不等於 Human 核准/);
  const add = constraint(root, {action: 'add', value: '不要 commit'});
  assert.deepEqual([add.changed.id, add.not_applied_to], ['C-2', ['T-001']]);
  assert.equal(constraint(root, {action: 'add', value: '不要 commit'}).constraints.length, 2);   // 重複不新增
  assert.deepEqual(constraint(root, {action: 'add', value: '核准後 commit', scope: 'dispatch'}).not_applied_to, []);
  assert.throws(() => constraint(root, {action: 'add', value: 'x', scope: 'all'}), /--scope/);
  assert.throws(() => constraint(root, {action: 'remove', value: 'C-9'}), /沒有約定 C-9/);
  constraint(root, {action: 'remove', value: 'C-1'});
  handoff(root, 'T-005');
  assert.match(doc('T-005'), /C-2：不要 commit/);
  assert.doesNotMatch(doc('T-005'), /docs\/x\.md|核准後 commit/);
  assert.deepEqual(status(root).constraints.map(c => c.id), ['C-2', 'C-3']);
  assert.match(status(root).progress_text, /使用者約定：2 條/);
  assert.equal(finish(root, 'T-005', LIVE).status, 'PROVISIONAL');                              // 回報仍可解析
});

test('使用者約定：沒有約定與舊版 plan.json 時交接檔不變、不出錯', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  const f = path.join(root, AP_DIR, 'runs', plan(root).run, 'plan.json'), old = plan(root);
  delete old.constraints;
  fs.writeFileSync(f, JSON.stringify(old));
  assert.deepEqual([status(root).constraints, constraint(root).constraints], [[], []]);
  handoff(root, 'T-001');
  assert.doesNotMatch(read(root, `${AP_DIR}/runs/${old.run}/handoff/T-001.md`), /使用者約定/);
  assert.equal(constraint(root, {action: 'add', value: 'x'}).changed.id, 'C-1');
});

const every = (root, n) => write(root, `${AP_DIR}/policy.yaml`, STAGE_POLICY.replace('checkpoint_every: 6', `checkpoint_every: ${n}`));
const round = (root, id) => { handoff(root, id); finish(root, id, LIVE); };

test('交接點：累積派工達次數且沒有執行中的任務時提醒一次，之後重新累計；0 不提醒', t => {
  const root = project(t);
  every(root, 2);
  start(root, {goal: 'g', modules: ['alpha']});
  round(root, 'T-001');
  assert.equal(nextInteractive(root).checkpoint, undefined);
  reply(root, ['T-001'], 'APPROVE');
  round(root, 'T-002');
  const n = nextInteractive(root);
  assert.deepEqual([n.action, n.questions], ['ASK', 1]);
  assert.match(n.checkpoint, /adf-coordinator/);
  assert.equal(nextInteractive(root).checkpoint, undefined);
  assert.equal(questions(root).question.task, 'T-002');                                          // 清空後題目仍在
  const off = project(t);
  every(off, 0);
  start(off, {goal: 'g', modules: ['alpha']});
  round(off, 'T-001');
  assert.equal(nextInteractive(off).checkpoint, undefined);
});

test('交接點：有任務執行中不提醒；一直沒有空檔時先不派新任務；退回的派工不計', t => {
  const root = project(t, {alpha: {}, beta: {}});
  every(root, 1);
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  handoff(root, 'T-005');
  handoff(root, 'T-001');
  undispatch(root, ['T-001'], 'x');
  setExecution(root, 'agent');
  let n = nextInteractive(root);
  assert.deepEqual([n.action, n.tasks.map(x => x.id), n.checkpoint], ['DISPATCH', ['T-001'], undefined]);
  round(root, 'T-001');
  reply(root, ['T-001'], 'APPROVE');
  n = nextInteractive(root);
  assert.deepEqual([n.action, n.tasks, n.checkpoint], ['WAIT', [], undefined]);
  assert.match(n.reason, /先交接/);
  finish(root, 'T-005', LIVE);
  n = nextInteractive(root);
  assert.deepEqual([n.action, n.tasks.map(x => x.id)], ['DISPATCH', ['T-002']]);
  assert.match(n.checkpoint, /清空對話/);
});

test('交接點：審查包回傳提醒；清空後重跑 packet 不會蓋掉已填寫的回覆', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001'); finish(root, 'T-001');
  const r = packet(root), p = path.join(root, r.packet);
  assert.match(r.checkpoint, /adf-autopilot/);
  packet(root);                                                                                  // 沒有填寫時可以重新產生
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('  T-001:', '  T-001: APPROVE'));
  assert.throws(() => packet(root), /已有填寫的回覆/);
  assert.equal(applyReview(root).applied.length, 1);
});

test('CLI：constraint 與 start --constraint', t => {
  const root = project(t);
  const run = (...a) => { const r = spawnSync(process.execPath, [cli, ...a, '--json'], {encoding: 'utf8', windowsHide: true}); return [r.status, r.stdout ? JSON.parse(r.stdout) : r.stderr]; };
  run('start', root, '--goal', 'g', '--module', 'alpha', '--constraint', 'a', '--constraint', 'b');
  assert.equal(run('constraint', root, 'add', 'c', '--scope', 'dispatch')[1].changed.id, 'C-3');
  run('constraint', root, 'remove', 'C-1');
  assert.deepEqual(run('constraint', root)[1].constraints.map(c => [c.scope, c.text]), [['TASK', 'b'], ['DISPATCH', 'c']]);
  assert.equal(run('constraint', root, 'edit', 'x')[0], 2);
});

const D3 = (root, task, question, more = {}) => decide(root, {task, level: 'D3', question, evidence: 'x', stages: 'analysis', ...more});
const D2 = (root, task, question) => decide(root, {task, level: 'D2', question, decision: 'a', options: 'b', evidence: 'x', stages: 'analysis'});
const decRows = (root, m = 'alpha') => Object.fromEntries(parseDecisions(read(root, `modules/${m}/decisions/${m}.md`)).rows.map(r => [r.v.id, [r.v.status, r.v.decision]]));

test('合併提問：同一個任務的 D3 最多 4 題一起列出，D4 單獨問，不同任務不合併', t => {
  const root = project(t, {alpha: {}, beta: {}});
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  handoff(root, 'T-001'); handoff(root, 'T-005');
  for (let i = 1; i <= 5; i++) D3(root, 'T-001', `q${i}`);
  D3(root, 'T-001', '刪除', {level: 'D4'});
  D3(root, 'T-005', 'b1');
  finish(root, 'T-001', {result: 'BLOCKED', ...LIVE}); finish(root, 'T-005', LIVE);
  let q = questions(root);
  assert.deepEqual([q.question.level, q.question.items.length, q.remaining, q.waiting], ['D4', 1, 3, 0]);
  reply(root, q.question.keys, '不刪除');
  q = questions(root).question;
  assert.deepEqual([q.kind, q.task, q.items.map(x => x.question)], ['DECISION', 'T-001', ['q1', 'q2', 'q3', 'q4']]);
  assert.deepEqual(q.keys, q.items.map(x => x.key));
  // 只答一部分：其他維持 DEFERRED，任務不重新派工；beta 的同號 DEC-001 不受影響
  reply(root, [], undefined, [['T-001_DEC-001', '只限主管'], ['T-001_DEC-002', 'a=b']]);
  assert.deepEqual([decRows(root)['DEC-001'], decRows(root)['DEC-002'], decRows(root)['DEC-003'][0]], [['CONFIRMED', '只限主管'], ['CONFIRMED', 'a=b'], 'DEFERRED']);
  assert.equal(decRows(root, 'beta')['DEC-001'][0], 'DEFERRED');
  assert.deepEqual(questions(root).question.items.map(x => x.question), ['q3', 'q4', 'q5']);
  assert.throws(() => reply(root, [], undefined, [['T-001_DEC-003', 'x'], ['T-005_DEC-001', 'y']]), /同一個 Module/);
  reply(root, [], undefined, ['003', '004', '005'].map(n => [`T-001_DEC-${n}`, `答${n}`]));
  const t1 = plan(root).tasks[0];
  assert.equal(t1.status, 'TODO');
  for (const s of ['DEC-001＝只限主管', 'DEC-004＝答004', 'DEC-006＝不刪除']) assert.ok(t1.note.includes(s), s);
});

test('合併回答：任一項有錯就全部不寫入；高風險不能共用同一個答案', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  D3(root, 'T-001', 'q1'); D3(root, 'T-001', 'q2'); D2(root, 'T-001', 'q3');
  D3(root, 'T-001', 'q4', {level: 'D4'});
  finish(root, 'T-001', LIVE);
  const files = () => ['decisions/alpha.md', 'manifest.yaml'].map(f => read(root, `modules/alpha/${f}`)).concat(JSON.stringify(plan(root)));
  const before = files(), ok = ['DEC-001', '甲'];
  assert.throws(() => reply(root, ['DEC-001', 'DEC-002'], 'ACCEPT'), /一次只能回答一項/);
  assert.throws(() => reply(root, ['DEC-001', 'DEC-002'], '甲'), /一次只能回答一項/);
  for (const [bad, why] of [[['DEC-002', 'ACCEPT'], /需要寫出決定的內容/], [['DEC-002', 'RETURN design: x'], /全部未套用.*DEC-002/], [['DEC-002', ' '], /不可空白/], [['DEC-001', '乙'], /重複回答/],
    [['DEC-009', 'x'], /不在目前待回答/], [['DEC-004', '不執行'], /要單獨回答/]])
    assert.throws(() => reply(root, [], undefined, [ok, bad]), why);
  assert.throws(() => reply(root, ['DEC-001'], undefined), /--value/);
  assert.deepEqual(files(), before);
});

test('合併確認：D2 可全部接受但改其中幾項，與 D1 分開列；Gate 不能一起回答', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  for (const q of ['q1', 'q2', 'q3']) D2(root, 'T-001', q);
  decide(root, {task: 'T-001', level: 'D1', question: 'q4', decision: 'a', evidence: 'x', stages: 'analysis'});
  finish(root, 'T-001', LIVE);
  const q = questions(root);
  assert.deepEqual([q.question.kind, q.question.keys, q.remaining], ['CONFIRM', ['DEC-001', 'DEC-002', 'DEC-003'], 2]);
  assert.throws(() => reply(root, ['DEC-001'], 'ACCEPT', [['T-001', 'APPROVE']]), /T-001 要單獨回答/);
  assert.throws(() => reply(root, ['DEC-001'], 'ACCEPT', [['DEC-002', '改成 b']]), /ACCEPT 或 OVERRIDE/);
  reply(root, ['DEC-001', 'DEC-003'], 'ACCEPT', [['DEC-002', 'OVERRIDE: b']]);
  assert.deepEqual([decRows(root)['DEC-001'][0], decRows(root)['DEC-002'], decRows(root)['DEC-003'][0], decRows(root)['DEC-004'][0]], ['CONFIRMED', ['OVERRIDDEN', 'b'], 'CONFIRMED', 'AUTO']);
  assert.match(plan(root).tasks[0].note, /改為：b/);
  assert.equal(read(root, `${AP_DIR}/policy.yaml`), STAGE_POLICY);                              // 沒有填類別，不寫入 learned_overrides
});

test('合併回答：兩題退回同一個 Stage 時指示都保留，派工後不帶到下一次', t => {
  const root = project(t, {alpha: {edits: DEV}});
  start(root, {goal: 'g', modules: ['alpha']});
  advance(root, 'T-006');
  handoff(root, 'T-006');
  D3(root, 'T-006', 'CR-1'); D3(root, 'T-006', 'CR-2');
  finish(root, 'T-006', {result: 'BLOCKED', ...LIVE});
  reply(root, [], undefined, [['DEC-001', 'RETURN development.backend: 修正甲'], ['DEC-002', 'RETURN design, development.backend: 修正乙']]);
  const by = id => plan(root).tasks.find(x => x.id === id);
  assert.match(by('T-005').note, /修正甲；.*修正乙/);
  assert.match(by('T-004').note, /修正乙/);
  assert.doesNotMatch(by('T-004').note, /修正甲/);
  handoff(root, 'T-004'); finish(root, 'T-004', LIVE);
  reply(root, ['T-004'], 'CHANGES: 補索引');
  assert.equal(by('T-004').note, 'Human 要求修改：補索引');
  handoff(root, 'T-004'); finish(root, 'T-004', LIVE); reply(root, ['T-004'], 'APPROVE');
  handoff(root, 'T-005');
  assert.match(read(root, `${AP_DIR}/runs/${plan(root).run}/handoff/T-005.md`), /修正甲；.*修正乙/);
});

test('CLI：answer --set 只以第一個等號分隔', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001'); D3(root, 'T-001', 'q1'); D3(root, 'T-001', 'q2'); finish(root, 'T-001', LIVE);
  const run = (...a) => spawnSync(process.execPath, [cli, ...a], {encoding: 'utf8', windowsHide: true});
  assert.match(run('questions', root).stdout, /DEC-001（D3）q1\n- DEC-002（D3）q2/);
  assert.equal(run('answer', root, '--set', 'DEC-001').status, 2);
  assert.equal(run('answer', root, '--set', 'DEC-001=A=1', '--set', 'DEC-002=乙').status, 0);
  assert.equal(decRows(root)['DEC-001'][1], 'A=1');
});

test('晚點再回答：--skip 取得其他 Module 的題目，不改變狀態也不讓該 Module 派工', t => {
  const root = project(t, {alpha: {}, beta: {}});
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  for (const id of ['T-001', 'T-005']) { handoff(root, id); D3(root, id, `${id} q1`); D3(root, id, `${id} q2`); finish(root, id, LIVE); }
  const before = JSON.stringify(plan(root));
  let q = questions(root, ['T-001_DEC-001']);
  assert.deepEqual([q.question.keys, q.remaining, q.skipped], [['T-001_DEC-002'], 1, 1]);
  q = questions(root, ['T-001_DEC-001', 'T-001_DEC-002']);
  assert.deepEqual([q.question.keys, q.remaining, q.waiting, q.skipped], [['T-005_DEC-001', 'T-005_DEC-002'], 0, 0, 2]);
  assert.equal(JSON.stringify(plan(root)), before);
  reply(root, [], undefined, [['T-005_DEC-001', '甲'], ['T-005_DEC-002', '乙']]);
  assert.deepEqual(nextInteractive(root).tasks.map(x => x.id), ['T-005']);
  const r = spawnSync(process.execPath, [cli, 'questions', root, '--skip', 'T-001_DEC-001', '--skip', 'T-001_DEC-002', '--json'], {encoding: 'utf8', windowsHide: true});
  assert.deepEqual([JSON.parse(r.stdout).question, questions(root).question.keys.length], [null, 2]);
});

test('回報：多行原因的內容不受縮排與 --- 限制，BLOCKED 不會變成失敗；進度表維持一行', t => {
  const root = project(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  const h = path.join(root, AP_DIR, 'runs', plan(root).run, 'handoff/T-001.md'), text = fs.readFileSync(h, 'utf8');
  const reason = ['1) 指令被拒絕：', '   - BR-001（D1）# 不是註解', '', '---', '\t縮排', '  ```', '2) 待決定'];
  fs.writeFileSync(h, text.slice(0, text.lastIndexOf(REPORT_MARKER)) + `${REPORT_MARKER}\n\`\`\`yaml\nresult: BLOCKED\nchanged:\n  - a.md\nblocked_reason: |\n${reason.map(l => (l ? `  ${l}` : l)).join('\n')}\nnote: 摘要\n\`\`\`\n`);
  const r = record(root, 'T-001', LIVE.ctx);
  assert.deepEqual([r.status, r.failure], ['BLOCKED', null]);
  const t1 = plan(root).tasks[0];
  assert.deepEqual([t1.attempts, t1.note, t1.summary, t1.changed], [0, reason.join('\n'), '摘要', ['a.md']]);
  assert.match(status(root).progress_text, /\| T-001 \|.*1\) 指令被拒絕： - BR-001.* \|\n/);
});

test('parseYaml：區塊字串只放寬文字內容，之後的欄位照常解析，區塊外的檢查不變', () => {
  assert.deepEqual(parseYaml('a:\n  b: |\n\n     x\n   y\n  c: 1 # 註解\nd: >\n   m\n\n   n\ne: 2\n'), {a: {b: '\nx\ny', c: 1}, d: 'm n', e: 2});
  assert.deepEqual(parseYaml('list:\n  - k: |\n       x\n         z\n    v: 3\n  - w\n'), {list: [{k: 'x\n  z', v: 3}, 'w']});
  assert.deepEqual(parseYaml('a: |\nb: 1\n'), {a: '', b: 1});
  assert.throws(() => parseYaml('a: |\n  x\nb:\n   c: 1\n'), /第 4 行：縮排/);
  assert.throws(() => parseYaml('a: |\n  x\nb:\n\tc: 1\n'), /Tab/);
});

const TIERS = 'models:\n  tiers:\n    claude-code: {strong: opus, light: sonnet}\n';
const withEnv = (vars, fn) => {
  const old = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]));
  const set = o => { for (const [k, v] of Object.entries(o)) if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  set(vars);
  try { return fn(); } finally { set(old); }
};

test('子代理模型：依 Stage 的等級回傳、執行中可修改、錯誤設定停止；沒有設定時不指定', t => {
  const root = project(t, {alpha: {}, beta: {}}), P = `${AP_DIR}/policy.yaml`;
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  assert.deepEqual(handoff(root, 'T-001').models, {});
  assert.doesNotMatch(status(root).progress_text, /指定模型/);
  // 執行中新增只有 models 的檔案：不停止，下一次派工生效
  write(root, P, STAGE_POLICY.replace('models: {}', `${TIERS}  stages:\n    default: light\n    analysis: strong\n    verification:\n      security: strong`));
  assert.deepEqual(handoff(root, 'T-005').models, {'claude-code': 'opus'});
  assert.match(status(root).progress_text, /\| T-005 \|.*（指定模型：opus）/);
  const {policy} = loadPolicy(root), of = s => modelsFor(policy, s);
  assert.deepEqual([of('verification.security'), of('verification.execution'), of('development.backend')], [{'claude-code': 'opus'}, {'claude-code': 'sonnet'}, {'claude-code': 'sonnet'}]);
  const both = stages => ({models: {tiers: {'claude-code': {a: 'opus', b: 'inherit'}, codex: {a: 'x', b: 'y'}}, stages}});
  assert.deepEqual(modelsFor(both({design: 'a'}), 'design'), {'claude-code': 'opus', codex: 'x'});
  assert.deepEqual(modelsFor(both({design: 'b'}), 'design'), {codex: 'y'});
  assert.deepEqual(modelsFor(both({design: 'b'}), 'analysis'), {});
  assert.deepEqual(modelsFor(both({default: 'a', verification: {default: 'b', security: 'inherit'}}), 'verification.security'), {});
  assert.deepEqual(modelsFor(both({default: 'a', verification: {default: 'b'}}), 'verification.execution'), {codex: 'y'});
  // 其他欄位仍不可在執行中修改
  write(root, P, `version: 1\nparallel: 5\n${TIERS}`);
  assert.match(next(root).reason, /policy\.yaml 在執行中被修改/);
  for (const [y, re] of [
    ['  tiers:\n    claude-code: {strong: claude-opus-5}', /只能用別名/], ['  tiers:\n    gemini: {strong: x}', /只能有 claude-code、codex/], ['  tiers:\n    codex: {strong: 5}', /名稱不正確/],
    ['  claude-code:\n    default: sonnet', /beta\.2 的寫法已改為/], ['  stages:\n    design: strong', /沒有定義任何等級/],
    ['  tiers:\n    claude-code: {strong: opus}\n  stages:\n    design: opus', /等級「opus」沒有定義.*不寫模型名稱/], ['  tiers:\n    claude-code: {strong: opus}\n    codex: {light: x}\n  stages:\n    design: strong', /tiers\.codex/],
    ['  tiers:\n    claude-code: {strong: opus}\n  stages:\n    desing: strong', /沒有 Stage「desing」/], ['  tiers:\n    claude-code: {strong: opus}\n  stages:\n    verification:\n      nope: strong', /verification\.nope/]]) {
    write(root, P, `version: 1\nmodels:\n${y}\n`);
    assert.throws(() => loadPolicy(root), re);
  }
});

test('子代理模型：範本檔改 models 不影響雜湊，與沒有 models 的舊檔相同', t => {
  const root = project(t), P = `${AP_DIR}/policy.yaml`, old = 'version: 1\nparallel: 2\n';
  const hash = x => { write(root, P, x); return loadPolicy(root).hash; };
  assert.equal(hash(old + TIERS), hash(old));
  assert.equal(hash(STAGE_POLICY.replace('models: {}', TIERS.trimEnd())), hash(STAGE_POLICY.replace('models: {}', TIERS + '  stages:\n    design: strong')));
  assert.notEqual(hash(POLICY_TEMPLATE), hash(STAGE_POLICY.replace('parallel: 3', 'parallel: 4')));
  // 範本註解中的範例可以直接取消註解使用
  const sample = POLICY_TEMPLATE.slice(POLICY_TEMPLATE.indexOf('# models:'), POLICY_TEMPLATE.indexOf('models: {}')).replace(/^# /gm, '');
  write(root, P, STAGE_POLICY.replace('models: {}\n', sample));
  assert.deepEqual([modelsFor(loadPolicy(root).policy, 'verification.security'), modelsFor(loadPolicy(root).policy, 'standards')], [{'claude-code': 'opus'}, {'claude-code': 'sonnet'}]);
  write(root, P, old); start(root, {goal: 'g', modules: ['alpha']});
  undispatch(root, [], '沒有工具');
  setExecution(root, 'inline', '王');
  write(root, P, old + TIERS + '  stages:\n    default: strong\n');
  assert.deepEqual(handoff(root, 'T-001').models, {});   // 同一個 session 執行時沒有子代理可指定
});

test('子代理模型：record 核對實際模型，只提醒不影響結果；讀不到時為 UNKNOWN', t => {
  const root = project(t, {alpha: {}, beta: {}}), home = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-claude-'));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  write(root, `${AP_DIR}/policy.yaml`, `version: 1\n${TIERS}  stages:\n    default: strong\n`);
  start(root, {goal: 'g', modules: ['alpha', 'beta']});
  const log = (file, id, at, models) => write(home, `projects/p/s1/subagents/${file}.jsonl`, [
    {type: 'user', timestamp: at, message: {content: `讀取 C:\\proj\\runs\\${plan(root).run}\\handoff\\${id}.md`}}, ...models.map(m => ({type: 'assistant', message: {model: m}}))].map(x => JSON.stringify(x)).join('\n') + '\n{壞掉的一行');
  const env = {CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_CONFIG_DIR: home, ANTHROPIC_DEFAULT_OPUS_MODEL: undefined}, later = new Date(Date.now() + 60000).toISOString();
  withEnv(env, () => {
    handoff(root, 'T-001'); handoff(root, 'T-005');
    log('old', 'T-001', '2020-01-01T00:00:00Z', ['claude-opus-5-6']);       // 之前的派工不採用
    log('a', 'T-001', later, ['claude-haiku-5-5', '<synthetic>']);
    const r = finish(root, 'T-001', LIVE);
    assert.deepEqual([r.failure, r.model_check], [null, {requested: 'opus', actual: ['claude-haiku-5-5'], state: 'MISMATCH'}]);
    assert.match(r.notice, /T-001 指定模型 opus，實際使用 claude-haiku-5-5/);
    assert.match(status(root).progress_text, /\| T-001 \|.*指定模型：opus；實際 claude-haiku-5-5，不一致/);
    log('b', 'T-005', later, ['claude-opus-5-6']);
    const ok = finish(root, 'T-005', LIVE);
    assert.deepEqual([ok.model_check.state, ok.notice], ['MATCH', undefined]);
  });
  const q = {requested: 'opus', run: plan(root).run, task: 'T-005', since: '2020-01-01T00:00:00Z'};
  assert.equal(actualModel({...q, env: {...env, CLAUDE_CODE_SESSION_ID: undefined}}).state, 'UNKNOWN');
  assert.equal(actualModel({...q, env: {...env, CLAUDE_CODE_SESSION_ID: '../s1'}}).state, 'UNKNOWN');
  assert.equal(actualModel({...q, task: 'T-009', env}).state, 'UNKNOWN');
  assert.equal(actualModel({...q, env: {...env, CLAUDE_CONFIG_DIR: path.join(home, 'none')}}).state, 'UNKNOWN');
  assert.deepEqual([sameModel('opus', 'claude-opus-5-6', {}), sameModel('sonnet[1m]', 'claude-sonnet-5', {}), sameModel('opus', 'qwen3:30b', {}), sameModel('opus', 'qwen3:30b', {ANTHROPIC_DEFAULT_OPUS_MODEL: 'qwen3:30b'}), sameModel('best', 'claude-opus-5-6', {})],
    [true, true, false, true, null]);
});

test('章節讀取：只輸出指定章節與子節，找不到時列出目錄', () => {
  const doc = '# T\n\n## 1. 甲\na\n\n### 1.1 甲一\n```\n## 9. 不是標題\n```\n\n## 2. 乙\nb\n';
  assert.match(markdownSections(doc, ['1']), /甲一[\s\S]*不是標題/);
  assert.doesNotMatch(markdownSections(doc, ['1']), /乙/);
  assert.doesNotMatch(markdownSections(doc, ['1.1']), /甲\na/);
  assert.equal(markdownSections(doc, []), '## 1. 甲\n### 1.1 甲一\n## 2. 乙');
  assert.throws(() => markdownSections(doc, ['3']), /Unknown section: 3/);
});

// ---------- 依工作段派工（dispatch_unit: phase，預設） ----------
function phased(t, modules = {alpha: {}}) {
  const root = project(t, modules);
  fs.rmSync(path.join(root, AP_DIR), {recursive: true});
  return root;
}
/** 模擬子代理完成目前的 Stage：把 manifest 標 done */
function work(root, mod, stage) {
  const f = path.join(root, `modules/${mod}/manifest.yaml`);
  fs.writeFileSync(f, setYamlScalar(fs.readFileSync(f, 'utf8'), `status.${stage}`, 'done'));
}
const report = (root, lead, result = 'DONE') => {
  const h = path.join(root, AP_DIR, 'runs', plan(root).run, 'handoff', `${lead}.md`);
  const text = fs.readFileSync(h, 'utf8');
  fs.writeFileSync(h, text.slice(0, text.lastIndexOf(REPORT_MARKER)) + `${REPORT_MARKER}\n\`\`\`yaml\nresult: ${result}\nchanged: []\nnote: 完成\n\`\`\`\n`);
};
const statuses = root => plan(root).tasks.map(x => x.status);

test('工作段：一份交接檔涵蓋整段，stage-done 逐 Stage 登記，段末 Gate 一次核准', t => {
  const root = phased(t);
  start(root, {goal: 'g', modules: ['alpha']});
  assert.deepEqual(next(root).tasks.map(x => [x.id, x.segment, x.stages]), [['T-001', 'design', ['analysis', 'specification', 'standards', 'design']]]);
  const h = handoff(root, 'T-001');
  const brief = read(root, h.handoff);
  for (const s of ['analysis', 'specification', 'standards', 'design']) assert.match(brief, new RegExp(`### \\d\\. ${s}（`));
  assert.match(brief, /stage-done <project> T-001/);
  assert.match(brief, /--section 1,2,3,4,11/);
  assert.deepEqual(statuses(root), ['RUNNING', 'TODO', 'TODO', 'TODO']);
  // manifest 沒更新：不通過、不算失敗次數
  assert.match(stageDone(root, 'T-001').failure, /manifest status\.analysis/);
  assert.equal(plan(root).tasks[0].attempts, 0);
  for (const [s, after] of [['analysis', 'specification'], ['specification', 'standards'], ['standards', 'design']]) {
    work(root, 'alpha', s);
    assert.equal(stageDone(root, 'T-001').continue, after);
  }
  assert.equal(stageOf(root, 'alpha', 'analysis'), 'provisional');
  work(root, 'alpha', 'design');
  report(root, 'T-001');
  const r = record(root, 'T-001', {interactive: true});
  assert.deepEqual(r.stages.map(x => x.status), ['PROVISIONAL', 'PROVISIONAL', 'PROVISIONAL', 'PROVISIONAL']);
  assert.equal(fs.existsSync(path.join(root, h.handoff)), false);
  const q = questions(root).question;
  assert.deepEqual([q.kind, q.keys], ['GATE', ['T-001', 'T-002', 'T-004']]);
  reply(root, q.keys, 'APPROVE');
  assert.deepEqual(statuses(root), ['DONE', 'DONE', 'DONE', 'DONE']);
});

test('工作段：D3 讓段提前結束，回答後由該 Stage 起重新派工，期間不先問 Gate', t => {
  const root = phased(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  work(root, 'alpha', 'analysis');
  stageDone(root, 'T-001');
  const d = decide(root, {task: 'T-001', level: 'D3', question: 'q', decision: 'a', evidence: 'x', stages: 'design'});
  work(root, 'alpha', 'specification');
  const stop = stageDone(root, 'T-001');
  assert.match(stop.stop, /T-002 為 DEFERRED/);
  assert.equal(plan(root).tasks.find(x => x.id === 'T-002').decisions[0], d.id);
  record(root, 'T-001', {interactive: true});
  assert.equal(questions(root).question.kind, 'DECISION');
  reply(root, [d.id], '採用 a');
  assert.deepEqual(statuses(root), ['PROVISIONAL', 'TODO', 'TODO', 'TODO']);
  const n = nextInteractive(root);
  assert.deepEqual([n.action, n.tasks[0].id, n.tasks[0].stages], ['DISPATCH', 'T-002', ['specification', 'standards', 'design']]);
});

test('工作段：設計未核准不往下開發，核准後開發與測試各是一個工作段', t => {
  const root = phased(t, {alpha: {short: false, edits: [['prototype:\n    status: pending', 'prototype:\n    status: not_applicable']]}});
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  for (const s of ['analysis', 'specification', 'standards']) { work(root, 'alpha', s); stageDone(root, 'T-001'); }
  work(root, 'alpha', 'design');
  report(root, 'T-001');
  record(root, 'T-001');
  assert.equal(next(root).stop, true);
  assert.equal(nextInteractive(root).action, 'ASK');
  reply(root, questions(root).question.keys, 'APPROVE');
  assert.deepEqual(next(root).tasks[0].stages, ['development.backend', 'development.frontend']);
});

test('工作段：子代理沒用 stage-done 就做完整段時，record 一併登記', t => {
  const root = phased(t);
  start(root, {goal: 'g', modules: ['alpha']});
  handoff(root, 'T-001');
  for (const s of ['analysis', 'specification', 'standards', 'design']) work(root, 'alpha', s);
  report(root, 'T-001');
  const r = record(root, 'T-001');
  assert.deepEqual(r.stages.map(x => x.status), ['PROVISIONAL', 'PROVISIONAL', 'PROVISIONAL', 'PROVISIONAL']);
  assert.equal(stageOf(root, 'alpha', 'design'), 'provisional');
});

test('CLI：next --dispatch 直接產生交接檔，record --then-next 回傳下一步', t => {
  const root = phased(t);
  const run = (...a) => spawnSync(process.execPath, [cli, ...a, '--json'], {encoding: 'utf8', windowsHide: true});
  start(root, {goal: 'g', modules: ['alpha']});
  const n = JSON.parse(run('next', root, '--dispatch').stdout);
  assert.ok(fs.existsSync(path.join(root, n.tasks[0].handoff)));
  work(root, 'alpha', 'analysis');
  assert.equal(JSON.parse(run('stage-done', root, 'T-001', '--note', 'ok').stdout).continue, 'specification');
  report(root, 'T-001', 'FAILED');
  const r = JSON.parse(run('record', root, 'T-001', '--then-next').stdout);
  assert.equal(r.records[0].stages.at(-1).status, 'TODO');
  assert.equal(r.next.tasks[0].id, 'T-002');
  assert.ok(fs.existsSync(path.join(root, r.next.tasks[0].handoff)));
});
