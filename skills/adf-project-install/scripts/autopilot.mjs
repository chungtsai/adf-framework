#!/usr/bin/env node
// ADF 自動駕駛（adf-autopilot）與統籌（adf-coordinator）共用的狀態機：把 Module 的待辦 Stage 拆成任務、依相依與先行深度排出可執行任務、
// 產生交接檔、登記 DEC-* 決策（依決策分級與 policy 自動升級）、解析子代理回報、產生批次審查包並套用 Human 的回覆。
// 規格見 core/module-format.md 第 14 節。調度者只讀本工具輸出的 progress.md 與 --json，不讀 Artifact 與子代理完整輸出。
// 用法：
//   node autopilot.mjs start   <project> --goal <目標> --module <id>... [--json]
//   node autopilot.mjs status  <project> [--json]
//   node autopilot.mjs next    <project> [--json]
//   node autopilot.mjs handoff <project> <T-id> [--json]
//   node autopilot.mjs decide  <project> --task <T-id> --level <D1|D2|D3|D4> --question <q> --decision <d> --evidence <e> --stages <s,...>
//                              [--options <o>] [--ids <ID,...>] [--category <c>] [--conflict] [--changes-behavior] [--json]
//   node autopilot.mjs record  <project> <T-id> [--json]
//   node autopilot.mjs stage-done <project> <T-id> [--note <摘要>] [--changed <檔,...>] [--needs-approval] [--json]  工作段內完成一個 Stage（子代理執行）
//   node autopilot.mjs next    <project> --dispatch        取得任務並直接產生交接檔
//   node autopilot.mjs record  <project> <T-id> --then-next  登記後直接回傳下一步與交接檔
//   node autopilot.mjs packet  <project> [--json]
//   node autopilot.mjs apply-review <project> [--json]
//   使用者約定（跨對話保留，自動寫入交接檔）：
//   node autopilot.mjs constraint <project> [add <內容> [--scope task|dispatch] | remove <C-id>] [--json]
//   統籌（即時問答）：
//   node autopilot.mjs next      <project> --interactive [--json]
//   node autopilot.mjs record    <project> <T-id> --interactive [--json]
//   node autopilot.mjs questions <project> [--skip <代號>]... [--json]
//   node autopilot.mjs answer    <project> [<T-id|DEC-id>... --value <答案>] [--set <DEC-id>=<答案>]... [--json]
//   開不了子代理：
//   node autopilot.mjs undispatch <project> [T-id...] --reason <原因> [--json]
//   node autopilot.mjs execution  <project> agent | inline --by <同意的使用者> [--json]
// exit code：0 完成；3 需要 Human（停止條件成立、沒有可執行任務、D4）；2 工具無法執行（參數、找不到專案或 run、格式錯誤）
// 寫入範圍：.adf/autopilot/（plan.json、progress.md、journal.jsonl、handoff/、review-packet.md；都是暫存：交接檔登記成功後刪除，全部任務完成時刪除整個 run）、
//           Module 的 decisions/<work_item.id>.md 與 manifest.yaml 的 status.*（provisional／done／pending）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {checkModule, parseYaml, tables} from './module-check.mjs';
import {STAGES} from './report.mjs';
import {readDecisionFiles, appendDecision, updateDecisions, decisionFile, splitList, LEVELS} from './decisions.mjs';
import {GLOSSARY_FILE, readGlossary, termsFor} from './glossary.mjs';
import {loadHooks, HOOKS_FILE, STAGES as HOOK_STAGES, missingHooks, validFlowHooks} from './hooks.mjs';
import {loadGuidance, GUIDANCE_FILE, appliesTo as guideAppliesTo, live as guideLive} from './guidance.mjs';
import {createRunCache} from './run-cache.mjs';
import {withFileLock, writeFileAtomic} from './file-lock.mjs';
import {checkModels, modelsFor, actualModel} from './subagent-model.mjs';

export const FORMAT = 1;
export const AP_DIR = '.adf/autopilot';
export const TASK_STATUS = ['TODO', 'RUNNING', 'DONE', 'PROVISIONAL', 'BLOCKED', 'DEFERRED', 'FAILED'];
export const RESULTS = ['DONE', 'PROVISIONAL', 'BLOCKED', 'FAILED'];
export const REPORT_MARKER = '<!-- ADF-AUTOPILOT-REPORT -->';
// 驗收（Human 簽核）與結案不由自動駕駛執行：任務只到 traceability
export const PIPELINE = STAGES.map(([key]) => key).filter(k => k !== 'verification.acceptance');
// review/approval-gate.md 的高價值 Human Gate（Standards 有衝突、Test Generation 的 Expected 不確定時由子代理回報 needs_approval）
export const GATE_STAGES = ['analysis', 'specification', 'prototype', 'design', 'verification.comparison', 'verification.traceability'];
// policy 範本與預設值的唯一來源是 owner Skill 的 assets/policy.yaml（repo 與安裝後的 Skill 目錄結構相同）
export const POLICY_FILE = fileURLToPath(new URL('../../adf-autopilot/assets/policy.yaml', import.meta.url));
export const POLICY_TEMPLATE = fs.readFileSync(POLICY_FILE, 'utf8');
export const DEFAULT_POLICY = Object.freeze(parseYaml(POLICY_TEMPLATE));

const DONE_RAW = ['done', 'passed', 'not_applicable'];
// 工作段（policy dispatch_unit: phase）：同一個 Module 同一段的任務交給同一個子代理，任務與狀態仍是一個 Stage 一筆
export const DISPATCH_UNITS = ['phase', 'stage'];
export const SEGMENTS = ['design', 'develop', 'test'];
const SEGMENT_LABEL = {design: '設計', develop: '開發', test: '測試'};
export const segmentOf = stage => (stage.startsWith('development') ? 'develop' : stage.startsWith('verification') ? 'test' : 'design');
const byPhase = plan => plan.dispatch_unit === 'phase';
// 多個子代理會同時執行 decide：所有會寫入狀態的子指令都在同一個專案鎖內「讀取 → 修改 → 寫回」，否則後寫的會蓋掉先寫的
const LOCK_FILE = '.lock';
function locked(project, fn, create = false) {
  const dir = path.join(project, AP_DIR);
  if (create) fs.mkdirSync(dir, {recursive: true});
  if (!fs.existsSync(dir)) return fn(); // 還沒有任何 run，由 fn 回報錯誤
  return withFileLock(path.join(dir, LOCK_FILE), fn);
}
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const get = (o, p) => p.split('.').reduce((x, k) => (isObj(x) ? x[k] : undefined), o);
const now = () => new Date().toISOString();
const sha = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const readText = p => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const posix = p => p.split(path.sep).join('/');

export class ToolError extends Error {}
const fail = msg => { throw new ToolError(msg); };

// ---------- policy ----------
/** 模型不影響決策與核准，執行中可以調整：雜湊不含 models 區塊；只設定 models 的檔案視同預設 policy */
function policyHash(text, y) {
  if ('models' in y && Object.keys(y).every(k => ['version', 'models'].includes(k))) return 'default';
  const lines = text.split('\n'), at = lines.findIndex(l => /^models:/.test(l));
  if (at >= 0) { let end = at + 1; while (end < lines.length && /^\s+\S/.test(lines[end])) end++; lines.splice(at, end - at); }
  return sha(lines.join('\n'));
}
export function loadPolicy(project) {
  const p = path.join(project, AP_DIR, 'policy.yaml');
  const text = readText(p);
  if (text === null) return {policy: structuredClone(DEFAULT_POLICY), hash: 'default'};
  let y;
  try { y = parseYaml(text) || {}; } catch (e) { fail(`policy.yaml 無法解析：${e.message}`); }
  const policy = {...structuredClone(DEFAULT_POLICY), ...y, auto_decide: {...DEFAULT_POLICY.auto_decide, ...(isObj(y.auto_decide) ? y.auto_decide : {})}};
  if (!['batch', 'stage'].includes(policy.gate_mode)) fail(`policy.yaml 的 gate_mode 必須是 batch 或 stage（目前：${policy.gate_mode}）`);
  for (const k of ['max_affected_ids', 'provisional_depth', 'parallel', 'retry', 'compact_every', 'checkpoint_every'])
    if (!Number.isInteger(policy[k]) || policy[k] < 0) fail(`policy.yaml 的 ${k} 必須是 0 以上的整數`);
  if (policy.parallel < 1 || policy.retry < 1) fail('policy.yaml 的 parallel 與 retry 至少為 1');
  if (!DISPATCH_UNITS.includes(policy.dispatch_unit)) fail(`policy.yaml 的 dispatch_unit 必須是 ${DISPATCH_UNITS.join(' 或 ')}（目前：${policy.dispatch_unit}）`);
  // 每個 Gate 都要停下時不可能整段交給同一個子代理
  if (policy.gate_mode === 'stage') { policy.provisional_depth = 0; policy.dispatch_unit = 'stage'; }
  policy.models = checkModels(y.models, PIPELINE, fail);
  policy.stop_on = Array.isArray(policy.stop_on) ? policy.stop_on : [];
  policy.learned_overrides = Array.isArray(policy.learned_overrides) ? policy.learned_overrides.map(String) : [];
  return {policy, hash: policyHash(text, y)};
}

function addLearnedOverrides(project, categories) {
  const uniq = [...new Set(categories.filter(c => c && !['—', '-'].includes(c)))]; // 決策檔以「—」表示沒有填類別
  if (!uniq.length) return;
  const p = path.join(project, AP_DIR, 'policy.yaml');
  fs.mkdirSync(path.dirname(p), {recursive: true});
  const text0 = readText(p) ?? POLICY_TEMPLATE;
  const {policy} = loadPolicy(project);
  const added = uniq.filter(c => !policy.learned_overrides.includes(c));
  if (!added.length) return;
  const list = [...policy.learned_overrides, ...added];
  const lines = text0.split('\n');
  const at = lines.findIndex(l => /^learned_overrides:/.test(l));
  const flow = `learned_overrides: [${list.map(x => JSON.stringify(x)).join(', ')}]`;
  if (at < 0) lines.push(flow);
  else { let end = at + 1; while (end < lines.length && /^\s+-\s/.test(lines[end])) end++; lines.splice(at, end - at, flow); }
  const text = lines.join('\n');
  fs.writeFileSync(p, text.endsWith('\n') ? text : text + '\n');
}

// ---------- manifest ----------
const manifestKey = stage => (stage === 'prototype' ? 'status.prototype.status' : `status.${stage}`);
export function stageRaw(manifest, stage) {
  const v = get(manifest?.status, stage);
  return isObj(v) ? v.status : v;
}

/** 只改一個純量欄位，保留其他內容與註解；找不到路徑時丟出錯誤 */
export function setYamlScalar(text, keyPath, value) {
  const keys = keyPath.split('.'), lines = text.split('\n'), stack = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)([A-Za-z0-9_.-]+):(.*)$/);
    if (!m || lines[i].trim().startsWith('#')) continue;
    const ind = m[1].length;
    while (stack.length && stack.at(-1).ind >= ind) stack.pop();
    stack.push({ind, key: m[2]});
    if (stack.length === keys.length && stack.every((s, j) => s.key === keys[j])) {
      const comment = (m[3].match(/\s+#.*$/) || [''])[0];
      lines[i] = `${m[1]}${m[2]}: ${value}${comment}`;
      return lines.join('\n');
    }
  }
  fail(`manifest.yaml 找不到 ${keyPath}`);
}

const moduleDir = (project, id) => path.join(project, 'modules', id);
function readManifest(project, id) {
  const p = path.join(moduleDir(project, id), 'manifest.yaml');
  const text = readText(p);
  if (text === null) fail(`找不到 modules/${id}/manifest.yaml`);
  return {text, manifest: parseYaml(text), file: p};
}
function setStages(project, id, updates) {
  if (!updates.length) return;
  const {text, file} = readManifest(project, id);
  let nextText = text;
  for (const [stage, value] of updates) nextText = setYamlScalar(nextText, manifestKey(stage), value);
  if (nextText !== text) fs.writeFileSync(file, nextText);
}
function setStage(project, id, stage, value) { setStages(project, id, [[stage, value]]); }

// ---------- 核准寫回 Artifact ----------
// Stage → 該階段產出、以 Status 欄表示核准的檔案
const STATUS_FILES = [['analysis', 'spec/requirements.md'], ['specification', 'spec/requirements.md'], ['specification', 'spec/rules.md'], ['design', 'design/design.md'],
  ['verification.test_generation', 'verification/functional-scenarios.md'], ['verification.test_generation', 'verification/test-cases.md']];
/** 一行表格第 n 格（0 起）在字串中的範圍；`\|` 不是分隔 */
function cellRange(line, n) {
  const bars = [...line.matchAll(/(?<!\\)\|/g)].map(m => m.index);
  return n + 1 < bars.length ? [bars[n] + 1, bars[n + 1]] : null;
}
/** Module 中 Status 為 DRAFT 的列：[{file, line, id, from, to}]；REVIEW_REQUIRED、UNKNOWN、CONFLICT 不算，須先處理 */
function draftRows(project, moduleId, files) {
  const out = [];
  for (const file of files) {
    const text = readText(path.join(moduleDir(project, moduleId), file));
    if (text === null) continue;
    const lines = text.split('\n');
    for (const t of tables(text)) {
      const col = t.head.findIndex(h => /^(status|狀態)$/i.test(h.trim()));
      if (col < 0) continue;
      for (const r of t.rows) {
        const range = r.cells.length === t.head.length && r.cells[col] === 'DRAFT' ? cellRange(lines[r.line - 1], col) : null;
        if (range) out.push({file, line: r.line, id: r.cells[0], from: range[0], to: range[1]});
      }
    }
  }
  return out;
}
const filesUpTo = stage => [...new Set(STATUS_FILES.filter(([s]) => PIPELINE.indexOf(s) <= PIPELINE.indexOf(stage)).map(([, f]) => f))];
const filesOf = stage => STATUS_FILES.filter(([s]) => s === stage).map(([, f]) => f);
/** 核准這個 Gate 時會改為 APPROVED 的列，供 Human 核准前查看 */
function approvals(rows) {
  const by = new Map();
  for (const r of rows) by.set(r.file, [...(by.get(r.file) || []), r.id]);
  return {count: rows.length, files: [...by].map(([file, ids]) => ({file, ids}))};
}
/** Human 核准 Gate：該階段（含）以前仍為 DRAFT 的列改為 APPROVED，review.status 由 READY_FOR_REVIEW 改為 APPROVED。回傳改了幾列 */
function writeApproval(project, t) {
  const rows = draftRows(project, t.module, filesUpTo(t.stage));
  for (const file of new Set(rows.map(r => r.file))) {
    const p = path.join(moduleDir(project, t.module), file), lines = readText(p).split('\n');
    for (const r of rows.filter(x => x.file === file)) {
      const l = lines[r.line - 1];
      lines[r.line - 1] = l.slice(0, r.from) + l.slice(r.from, r.to).replace('DRAFT', 'APPROVED') + l.slice(r.to);
    }
    writeFileAtomic(p, lines.join('\n'));
  }
  const {text, manifest, file} = readManifest(project, t.module), rv = manifest?.review;
  if (rv?.status === 'READY_FOR_REVIEW' && !(rv.questions?.unresolved > 0)) fs.writeFileSync(file, setYamlScalar(text, 'review.status', 'APPROVED'));
  return rows.length;
}

export function skillFor(manifest, stage) {
  const intents = Array.isArray(manifest?.work_item?.intents) ? manifest.work_item.intents : [];
  if (stage === 'analysis') {
    if (intents.includes('BASELINE_ADOPTION')) return 'adf-baseline-adoption';
    if (intents.includes('RETROFIT_VERIFY')) return 'adf-retrofit-verification';
    if (intents.includes('SECURITY_FIX')) return 'adf-security-analysis';
    if (intents.includes('REFACTOR')) return 'adf-refactor-analysis';
    return manifest?.work_item?.type === 'MIGRATION' ? 'adf-legacy-analysis' : 'adf-requirement-analysis';
  }
  if (stage === 'verification.execution') return 'adf-new-test';
  return STAGES.find(([k]) => k === stage)?.[2] || 'adf-develop';
}

// ---------- run ----------
const runsDir = project => path.join(project, AP_DIR, 'runs');
const runDir = (project, run) => path.join(runsDir(project), run);
export function listRuns(project) {
  const d = runsDir(project);
  return fs.existsSync(d) ? fs.readdirSync(d).filter(r => fs.existsSync(path.join(d, r, 'plan.json'))).sort() : [];
}
export function loadPlan(project, run) {
  const p = path.join(runDir(project, run), 'plan.json');
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { fail(`無法讀取 ${posix(path.relative(project, p))}：${e.message}`); }
}
/** 進行中的 run（ACTIVE、WAITING_REVIEW、STOPPED）；沒有時回傳 null */
export function activeRun(project) {
  for (const r of listRuns(project).reverse()) { const plan = loadPlan(project, r); if (plan.state !== 'DONE') return plan; }
  return null;
}
function requireRun(project) { return activeRun(project) || fail('沒有進行中的自動駕駛（全部完成的 run 會自動刪除；要開始新的先執行 start）'); }

// 執行紀錄是本機暫存，不提交；policy.yaml 由 Human 維護，仍可提交
function ignoreTemp(project) {
  const p = path.join(project, AP_DIR, '.gitignore');
  if (!fs.existsSync(p)) fs.writeFileSync(p, '# ADF 自動駕駛與統籌的暫存（完成後自動刪除），不提交\n/runs/\n/.lock*\n/.gitignore\n');
}
const handoffPath = (project, plan, id) => path.join(runDir(project, plan.run), 'handoff', `${id}.md`);
/** 刪除暫存；刪不掉（例如 Windows 上檔案被開啟）不影響流程，也不影響已寫入的狀態 */
function removeTemp(p) {
  try { fs.rmSync(p, {recursive: true, force: true, maxRetries: 5, retryDelay: 20}); } catch { /* 留給使用者手動刪除 */ }
  return !fs.existsSync(p);
}
/** 登記成功的任務不再需要交接檔（回報已寫入 plan.json）；失敗的保留到重新派發，供查原因。須在 savePlan 之後呼叫 */
function dropHandoffs(project, plan, ids) {
  for (const id of ids) if (!['TODO', 'RUNNING', 'FAILED'].includes(taskOf(plan, id).status) && !taskOf(plan, id).lead) removeTemp(handoffPath(project, plan, id));
}
/** 全部任務完成：正式結果已在 manifest、decisions/ 與 Artifact，刪除整個 run。先存 DONE，沒刪成時也不會被當成進行中 */
function finishRun(project, plan, ctx = {}) {
  plan.state = 'DONE';
  plan.stop_reason = null;
  const progress_text = savePlan(project, plan, ctx);
  journal(project, plan, 'done');
  return {cleaned: removeTemp(runDir(project, plan.run)), progress_text};
}

function journal(project, plan, event, data = {}) {
  fs.appendFileSync(path.join(runDir(project, plan.run), 'journal.jsonl'), JSON.stringify({at: now(), event, ...data}) + '\n');
}
function savePlan(project, plan, ctx = {}) {
  const d = runDir(project, plan.run);
  fs.mkdirSync(d, {recursive: true});
  const prog = renderProgress(project, plan, ctx);
  writeFileAtomic(path.join(d, 'plan.json'), JSON.stringify(plan, null, 2) + '\n');
  writeFileAtomic(path.join(d, 'progress.md'), prog);
  return prog;
}

const taskMapOf = plan => new Map(plan.tasks.map(t => [t.id, t]));
const taskOf = (plan, id, map = null) => (map ? map.get(id) : plan.tasks.find(t => t.id === id)) || fail(`run ${plan.run} 沒有任務 ${id}`);
const depsOf = (plan, t, map = null) => t.depends_on.map(d => taskOf(plan, d, map));
function upstream(plan, t, map = null) {
  const m = map || taskMapOf(plan);
  const out = [], seen = new Set();
  const walk = x => { for (const d of depsOf(plan, x, m)) if (!seen.has(d.id)) { seen.add(d.id); out.push(d); walk(d); } };
  walk(t);
  return out;
}
function downstream(plan, t) {
  const children = new Map();
  for (const x of plan.tasks) for (const d of x.depends_on) {
    let arr = children.get(d);
    if (!arr) { arr = []; children.set(d, arr); }
    arr.push(x);
  }
  const out = [], seen = new Set(), stack = [...(children.get(t.id) || [])];
  while (stack.length) {
    const x = stack.pop();
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    out.push(x);
    for (const c of children.get(x.id) || []) stack.push(c);
  }
  return out;
}

export function runId(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

export function start(project, a = {}) { return locked(project, () => startRun(project, a), true); }
function startRun(project, {goal, modules, constraints = [], date} = {}) {
  if (!goal) fail('start 需要 --goal');
  if (!modules?.length) fail('start 需要至少一個 --module');
  const cur = activeRun(project);
  if (cur) fail(`已有進行中的自動駕駛 ${cur.run}（${cur.state}）；續跑請執行 status／next，或先處理其審查包`);
  const {policy, hash} = loadPolicy(project);
  const agreed = [];
  for (const text of constraints) addConstraint(agreed, text);
  const tasks = [];
  for (const id of modules) {
    const {manifest} = readManifest(project, id);
    if (!manifest?.work_item?.id || manifest.work_item.id === 'CHANGE_ME') fail(`modules/${id} 的 work_item.id 尚未填寫（先以 adf-feature-init 建立 Work Item）`);
    let prev = null;
    for (const stage of PIPELINE) {
      const raw = stageRaw(manifest, stage);
      if (DONE_RAW.includes(raw)) continue;
      const t = {id: `T-${String(tasks.length + 1).padStart(3, '0')}`, module: id, work_item: manifest.work_item.id, stage,
        skill: skillFor(manifest, stage), gate: GATE_STAGES.includes(stage), depends_on: prev ? [prev] : [],
        status: raw === 'provisional' ? 'PROVISIONAL' : 'TODO', attempts: 0, summary: null, decisions: [], note: null};
      tasks.push(t);
      prev = t.id;
    }
  }
  let run = runId(date);
  while (fs.existsSync(runDir(project, run))) run = `${run}-${crypto.randomBytes(2).toString('hex')}`;
  const plan = {tool: 'adf-autopilot', format: FORMAT, run, goal, created: now(), policy_hash: hash, dispatch_unit: policy.dispatch_unit, state: tasks.length ? 'ACTIVE' : 'DONE', stop_reason: null, modules, constraints: agreed, tasks};
  if (!tasks.length) return plan; // 沒有待辦任務，不留下空的 run
  ignoreTemp(project);
  savePlan(project, plan);
  journal(project, plan, 'start', {goal, modules, tasks: tasks.length});
  return plan;
}

// ---------- 使用者約定 ----------
/**
 * 使用者在對話中交代、適用整個 run 的限制。存在 plan.json，清空對話後仍有效。
 * TASK：寫入之後產生的每份交接檔；DISPATCH：只給調度者（例如每個 Stage 完成後 commit），不寫入交接檔。
 */
export const CONSTRAINT_SCOPES = ['TASK', 'DISPATCH'];
function addConstraint(list, text, scope = 'TASK') {
  const v = String(text ?? '').replace(/\s+/g, ' ').trim(), s = String(scope).toUpperCase();
  if (!v) fail('約定的內容不可空白');
  if (!CONSTRAINT_SCOPES.includes(s)) fail(`--scope 必須是 task 或 dispatch（目前：${scope}）`);
  const same = list.find(c => c.text === v && c.scope === s);
  if (same) return same;
  const c = {id: `C-${Math.max(0, ...list.map(x => Number(x.id.slice(2)))) + 1}`, scope: s, text: v};
  list.push(c);
  return c;
}
const constraintsOf = plan => plan.constraints || [];
export function constraint(project, {action, value, scope} = {}) {
  if (!action) { const plan = requireRun(project); return {run: plan.run, constraints: constraintsOf(plan)}; }
  return locked(project, () => {
    const plan = requireRun(project);
    plan.constraints = constraintsOf(plan);
    let changed;
    if (action === 'add') changed = addConstraint(plan.constraints, value, scope);
    else if (action === 'remove') {
      changed = plan.constraints.find(c => c.id === value) || fail(`沒有約定 ${value ?? '（空白）'}`);
      plan.constraints = plan.constraints.filter(c => c !== changed);
    } else fail('constraint 的動作必須是 add 或 remove');
    savePlan(project, plan);
    journal(project, plan, 'constraint', {action, ...changed});
    // 執行中的任務已拿到舊的交接檔，由調度者告知使用者
    return {run: plan.run, action, changed, constraints: plan.constraints, not_applied_to: changed.scope === 'TASK' ? plan.tasks.filter(t => t.status === 'RUNNING').map(t => t.id) : []};
  });
}

// ---------- 交接點 ----------
const CHECKPOINT = cmd => `進度都已存檔，適合交接：請使用者選擇清空對話後輸入 ${cmd} 續跑，或直接繼續。清空前先確認使用者交代的限制都已用 constraint add 記錄`;

// ---------- next ----------
/**
 * 本次 run 的決策：Map('<module>/<DEC>' → 決策)。DEC-* 只在 Module 內唯一，不可單獨當鍵；
 * 任務編號每次 run 都從 T-001 起，所以要連同 Module 與 Work Item 一起比對，才不會算到前一次 run 的決策。
 */
function runDecisions(project, plan) {
  const tasks = taskMapOf(plan), out = new Map();
  for (const id of plan.modules) for (const {workItem, parsed} of readDecisionFiles(moduleDir(project, id)))
    for (const r of parsed.rows) {
      const t = tasks.get(r.v.task);
      if (t && t.module === id && t.work_item === workItem) out.set(`${id}/${r.v.id}`, {...r.v, module: id, workItem});
    }
  return out;
}
/** 審查包與 answers 使用的決策代號：一個 Module 時為 DEC-001，多個 Module 時加任務編號 T-011_DEC-001 */
const decRef = (plan, d) => (plan.modules.length > 1 ? `${d.task}_${d.id}` : d.id);

// 執行方式：AGENT（預設，每個任務一個子代理）或 INLINE（開不了子代理，使用者同意在同一個 session 執行）
const isInline = plan => plan.execution === 'INLINE';
const INLINE_HINT = '目前是未隔離執行。派工前先確認：現在有開子代理的工具時，執行 execution agent 恢復派工並告知使用者，不要沿用同一個 session 執行';
const hintOf = plan => (isInline(plan) ? {execution_hint: INLINE_HINT} : {});
const NO_AGENT_REASON = plan => `無法開啟子代理（${plan.stop_reason}）；依 core/runtime-compat.md「子代理」詢問使用者：停止、在同一個 session 繼續（execution inline）或再試一次（execution agent）`;

/** 相依與先行深度是否允許執行（不看並行上限） */
export function ready(plan, t, policy, map = null) {
  const m = map || taskMapOf(plan);
  if (!depsOf(plan, t, m).every(d => ['DONE', 'PROVISIONAL'].includes(d.status))) return false;
  // 依工作段派工時：段內的先行不限深度，前面的工作段要核准後才往下做
  if (byPhase(plan)) return upstream(plan, t, m).every(d => d.status !== 'PROVISIONAL' || segmentOf(d.stage) === segmentOf(t.stage));
  return upstream(plan, t, m).filter(d => d.status === 'PROVISIONAL').length <= policy.provisional_depth;
}

export function runnable(plan, policy, hold = []) {
  const m = taskMapOf(plan);
  const running = plan.tasks.filter(t => t.status === 'RUNNING');
  const busy = new Set([...hold, ...running.map(t => t.module)]);
  const parallel = isInline(plan) ? 1 : policy.parallel;
  const out = [];
  for (const t of plan.tasks) {
    if (t.status !== 'TODO' || busy.has(t.module) || !ready(plan, t, policy, m)) continue;
    out.push(t);
    busy.add(t.module);
  }
  return out.slice(0, Math.max(0, parallel - running.length));
}

function checkPolicy(project, plan) {
  const {policy, hash} = loadPolicy(project);
  if (hash !== plan.policy_hash) return {policy, stop: 'policy.yaml 在執行中被修改；請 Human 確認後以 apply-review 或重新 start 繼續'};
  return {policy, stop: null};
}

function stopState(project, plan, policy, preDecs = null) {
  const allDecs = preDecs || runDecisions(project, plan);
  const d4 = [...allDecs.values()].filter(d => d.level === 'D4' && d.status === 'DEFERRED');
  if (policy.stop_on.includes('D4') && (d4.length || plan.tasks.some(t => t.status === 'BLOCKED')))
    return 'D4：有不可回復的動作或阻擋事項待 Human 確認';
  const pending = plan.tasks.filter(t => ['TODO', 'RUNNING'].includes(t.status));
  if (!pending.length) return plan.tasks.every(t => t.status === 'DONE') ? null : '沒有可執行的任務：等待 Human 審查';
  if (!pending.some(t => t.status === 'RUNNING') && !runnable(plan, policy).length) return '沒有可執行的任務：剩餘任務等待上游核准或 Human 決定';
  return null;
}

/** 從 t 起、同一個子代理要做的任務：同 Module、同工作段、依序仍為 TODO 或 t 本身 */
function bundleOf(plan, t) {
  if (!byPhase(plan) || isInline(plan)) return [t];
  const out = [t];
  for (const x of plan.tasks.slice(plan.tasks.indexOf(t) + 1)) {
    if (x.module !== t.module) continue;
    if (x.status !== 'TODO' || segmentOf(x.stage) !== segmentOf(t.stage)) break;
    out.push(x);
  }
  return out;
}
/** 目前在做的任務：工作段的代號是第一個任務（lead），段內往下做之後 RUNNING 的是後面的任務 */
function currentOf(plan, id) {
  const t = taskOf(plan, id);
  return t.lead ? plan.tasks.find(x => x.lead === t.lead && x.status === 'RUNNING') || t : t;
}
const taskInfo = (plan, t) => {
  const bundle = bundleOf(plan, t);
  return {id: t.id, module: t.module, stage: t.stage, skill: t.skill,
    ...(bundle.length > 1 ? {segment: segmentOf(t.stage), stages: bundle.map(x => x.stage)} : {}),
    handoff: posix(path.join(AP_DIR, 'runs', plan.run, 'handoff', `${t.id}.md`))};
};

export function next(project) { return locked(project, () => nextTasks(project)); }
function nextTasks(project) {
  const plan = requireRun(project);
  const {policy, stop} = checkPolicy(project, plan);
  if (stop) return {run: plan.run, tasks: [], stop: true, reason: stop};
  if (plan.state === 'WAITING_REVIEW') return {run: plan.run, tasks: [], stop: true, reason: '審查包等待 Human 回覆（review-packet.md），回覆後執行 apply-review'};
  if (plan.tasks.length && plan.tasks.every(t => t.status === 'DONE')) {
    return {run: plan.run, tasks: [], stop: false, done: true, reason: '全部任務完成；接著由 Human 執行 adf-acceptance-checklist 與 adf-development-complete', ...finishRun(project, plan, {policy})};
  }
  if (plan.state === 'NO_AGENT') return {run: plan.run, tasks: [], stop: true, reason: NO_AGENT_REASON(plan)};
  const reason = stopState(project, plan, policy);
  if (reason) return {run: plan.run, tasks: [], stop: true, reason};
  return {run: plan.run, stop: false, tasks: runnable(plan, policy).map(t => taskInfo(plan, t)), ...hintOf(plan)};
}

// ---------- handoff ----------
const ARTIFACTS = ['manifest.yaml', 'specification.md', 'srs.md', 'spec/requirements.md', 'analysis/legacy-behavior.md', 'spec/rules.md', 'spec/standards.md',
  'design/design.md', 'verification/functional-scenarios.md', 'verification/test-cases.md', 'verification/comparison.md', 'verification/traceability.md'];

// 依 Stage 標示本階段必讀檔案，讓冷啟動子代理不必盲讀全部 11 份文件
const STAGE_MUST_READ = {
  analysis: ['manifest.yaml', 'spec/requirements.md', 'analysis/legacy-behavior.md'],
  specification: ['manifest.yaml', 'spec/requirements.md', 'analysis/legacy-behavior.md', 'spec/rules.md'],
  standards: ['manifest.yaml', 'spec/rules.md', 'spec/standards.md'],
  prototype: ['manifest.yaml', 'spec/rules.md', 'specification.md', 'srs.md'],
  design: ['manifest.yaml', 'spec/rules.md', 'spec/standards.md', 'design/design.md'],
  'development.backend': ['manifest.yaml', 'spec/rules.md', 'spec/standards.md', 'design/design.md'],
  'development.frontend': ['manifest.yaml', 'spec/rules.md', 'spec/standards.md', 'design/design.md'],
  'verification.test_generation': ['manifest.yaml', 'spec/requirements.md', 'analysis/legacy-behavior.md', 'spec/rules.md', 'verification/functional-scenarios.md', 'verification/test-cases.md'],
  'verification.execution': ['manifest.yaml', 'verification/test-cases.md', 'verification/traceability.md'],
  'verification.security': ['manifest.yaml', 'spec/standards.md', 'design/design.md'],
  'verification.legacy_baseline': ['manifest.yaml', 'analysis/legacy-behavior.md', 'verification/test-cases.md'],
  'verification.normalization': ['manifest.yaml', 'spec/standards.md', 'verification/comparison.md'],
  'verification.comparison': ['manifest.yaml', 'analysis/legacy-behavior.md', 'spec/standards.md', 'verification/comparison.md'],
  'verification.traceability': ['manifest.yaml', 'spec/requirements.md', 'analysis/legacy-behavior.md', 'spec/rules.md', 'verification/functional-scenarios.md', 'verification/test-cases.md', 'verification/traceability.md'],
};

// 各 Stage 會用到的 core/module-format.md 章節（避免子代理整份讀入）
const STAGE_SECTIONS = {analysis: '4', specification: '4', standards: '9.5', prototype: '4', design: '4,11', development: '3.3',
  'verification.test_generation': '4,12', 'verification.execution': '12', 'verification.traceability': '4,6.2'};
const sectionsFor = stage => `1,2,3,${STAGE_SECTIONS[stage] || STAGE_SECTIONS[stage.split('.')[0]] || '4'}`;

function resolveSkillRoot(project) {
  try {
    const skillsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const rel = posix(path.relative(project, skillsDir));
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel;
  } catch { /* 沿用佔位 */ }
  return '<Skill 目錄>';
}

/** manifest 的 Stage 對應的插入點階段（core/module-format.md 8.2），例如 verification.execution → execution；development.backend 另含 development */
const hookStagesOf = stage => Object.keys(HOOK_STAGES).filter(k => HOOK_STAGES[k].includes(stage));
const positionList = list => [...new Set(list.map(x => x.position))].map(p => `\`${p}\``).join('、');

function preflightSummary(project, moduleId, stage, skill, workType) {
  const lines = [];
  const before = hookStagesOf(stage).map(s => `before:${s}`), around = [...before, ...hookStagesOf(stage).map(s => `after:${s}`)];
  try {
    const h = loadHooks(project);
    if (!h.exists || !h.active) lines.push('- Hook：無（未啟用 `standards/hooks.md`），可略過 `hooks.mjs`');
    else {
      const hit = h.hooks.filter(x => x.enabled && (!workType || x.applies.has(workType)) && around.includes(x.position));
      lines.push(hit.length ? `- Hook：本階段有 ${hit.length} 個適用 Hook（${positionList(hit)}），進入／完成前依規範執行 \`hooks.mjs run\`` : '- Hook：本階段無適用 Hook，可略過 `hooks.mjs`');
    }
  } catch { lines.push('- Hook：請自行確認 `standards/hooks.md`'); }
  try {
    const g = loadGuidance(project);
    if (!g.exists || !g.active) lines.push('- 導引：無（未啟用 `standards/guidance.md`），可略過 `guidance.mjs`');
    else {
      const hit = g.guides.filter(x => guideLive(x) && before.includes(x.position) && guideAppliesTo(x, workType, skill));
      lines.push(hit.length ? `- 導引：本階段有 ${hit.length} 條適用導引（${positionList(hit)}），開始前執行 \`guidance.mjs list\`` : '- 導引：本階段無適用導引，可略過 `guidance.mjs`');
    }
  } catch { lines.push('- 導引：請自行確認 `standards/guidance.md`'); }
  try {
    const gl = readGlossary(project);
    if (!gl) lines.push('- 術語：無 `glossary.md`，可略過 `glossary.mjs`');
    else {
      const n = termsFor(gl, moduleId).length;
      lines.push(n ? `- 術語：適用 ${n} 個術語，執行 \`glossary.mjs <project> --module ${moduleId}\`` : '- 術語：本 Module 無適用術語，無須讀整份 `glossary.md`');
    }
  } catch { lines.push('- 術語：請自行確認 `glossary.md`'); }
  return lines;
}

export function handoff(project, taskId, ctx = null) { return locked(project, () => handoffTask(project, taskId, ctx)); }
function handoffTask(project, taskId, ctx) {
  const plan = ctx?.plan || requireRun(project);
  const t = taskOf(plan, taskId);
  if (!['TODO', 'RUNNING'].includes(t.status)) fail(`${t.id} 的狀態是 ${t.status}，不能派發`);
  const {policy, stop} = ctx?.policyInfo || checkPolicy(project, plan);
  if (stop) fail(stop);
  if (plan.state === 'WAITING_REVIEW') fail('審查包等待 Human 回覆，回覆並執行 apply-review 後才能派發');
  if (plan.state === 'NO_AGENT') fail(NO_AGENT_REASON(plan));
  const inline = isInline(plan);
  if (inline && plan.tasks.some(x => x !== t && x.status === 'RUNNING')) fail('在同一個 session 執行時一次只能有一個任務，先 record 執行中的任務');
  if (!ready(plan, t, policy)) fail(`${t.id} 的上游尚未完成或超過先行深度（provisional_depth: ${policy.provisional_depth}），不能派發`);
  if (t.status === 'TODO' && plan.tasks.some(x => x.status === 'RUNNING' && x.module === t.module)) fail(`${t.module} 已有執行中的任務，同一個 Module 一次只跑一個任務`);
  const bundle = bundleOf(plan, t);
  const dir = moduleDir(project, t.module);
  const hasGlossary = fs.existsSync(path.join(project, GLOSSARY_FILE));
  const dec = decisionFile(t.work_item);
  const skillRoot = resolveSkillRoot(project);
  const cli = `node ${skillRoot}/adf-project-install/scripts/autopilot.mjs`;
  const runCache = ctx?.runCache || createRunCache();
  let errs = null, workType = null;
  try {
    const ck = checkModule(dir, {project, git: false, cache: runCache});
    errs = ck.summary.error;
    workType = ck.manifest?.work_item?.type ?? null;
  } catch { errs = null; }
  const agreed = constraintsOf(plan).filter(c => c.scope === 'TASK');
  const provisional = upstream(plan, t).filter(d => d.status === 'PROVISIONAL').map(d => `${d.id}（${d.stage}）`);
  activate(project, plan, t, errs);
  const listed = new Set();
  const inputsOf = x => {
    const mustSet = new Set(STAGE_MUST_READ[x.stage] || ['manifest.yaml']);
    const must = [], other = [];
    for (const f of ARTIFACTS) {
      if (!fs.existsSync(path.join(dir, f)) || listed.has(f)) continue;
      if (mustSet.has(f)) { must.push(`- modules/${t.module}/${f}`); listed.add(f); }
      else if (bundle.length === 1) other.push(`- modules/${t.module}/${f}`);
    }
    if (x === t) {
      if (hasGlossary) must.unshift(`- ${GLOSSARY_FILE}（專案通用語言：優先以 \`glossary.mjs\` 查詢適用本 Module 的術語，產出與決策一律使用標準術語）`);
      if (fs.existsSync(path.join(dir, dec))) must.push(`- modules/${t.module}/${dec}（本 Work Item 已有的決策，沿用不重複決定）`);
    }
    return {must, other};
  };
  const specLine = x => `規格章節（需要時才讀）：\`node ${skillRoot}/adf-project-install/scripts/project.mjs resolve <project> core/module-format.md --section ${sectionsFor(x.stage)}\``;
  const stageBlock = (x, n) => {
    const {must} = inputsOf(x);
    return `### ${n + 1}. ${x.stage}（${x.skill}）${x.note ? `\n\n**本次重做原因（Human 回覆）**：${x.note}` : ''}

Preflight（工具已預查，標示「無」者可略過）：
${preflightSummary(project, x.module, x.stage, x.skill, workType).join('\n')}

必讀${n ? '（前面 Stage 已讀過的不重讀）' : ''}：
${must.join('\n') || '- （沒有新增的既有檔案）'}
${specLine(x)}`;
  };
  let intro;
  if (bundle.length === 1) {
    const {must, other} = inputsOf(t);
    intro = `本任務：依 \`${t.skill}\` 的 SKILL.md 完成 Module \`${t.module}\`（Work Item \`${t.work_item}\`）的 \`${t.stage}\` Stage。${t.note ? `\n\n**本次重做原因（Human 回覆）**：${t.note}` : ''}

## Preflight（工具已預查，標示「無」者可略過）
${preflightSummary(project, t.module, t.stage, t.skill, workType).join('\n')}

## 本階段必讀
${must.join('\n') || '- （Module 尚無 Artifact）'}
${other.length ? `\n### 其他既有檔案（按需再讀）\n${other.join('\n')}\n` : ''}${specLine(t)}
`;
  } else {
    intro = `本任務：Module \`${t.module}\`（Work Item \`${t.work_item}\`）的${SEGMENT_LABEL[segmentOf(t.stage)]}工作段，依序完成下列 ${bundle.length} 個 Stage，各依所列 Skill 的 SKILL.md。共用規範（core/invariants.md、core/runtime-compat.md）整段只讀一次。

## 各 Stage（依序）
${bundle.map(stageBlock).join('\n\n')}

## 段內進度
- 每完成一個 Stage（最後一個除外）立刻執行 \`${cli} stage-done <project> ${t.id} --note "<一句話摘要>" --changed "<檔案,...>"\`（需要 Human 核准時加 \`--needs-approval\`）。
- 回傳 \`continue\` 才做下一個 Stage；回傳 \`stop\` 就直接結束，不必填回報。
- 回傳 \`failure\`：修正後重跑；無法修正時填回報 \`FAILED\`。
- 最後一個 Stage 完成、或目前的 Stage 需要回報 \`BLOCKED\`／\`FAILED\` 時填文末回報；回報只描述目前這個 Stage。
- \`decide --task\` 一律填 \`${t.id}\`。
`;
  }
  const body = `# ${t.id} ${t.module}／${bundle.length > 1 ? `${SEGMENT_LABEL[segmentOf(t.stage)]}工作段` : `${t.stage}（${t.skill}）`}

> run ${plan.run}。只依本檔工作，不假設任何對話上下文；產出寫入 Module 檔案，結果只寫在文末的回報區塊。${inline ? '\n> 未隔離執行：使用者同意由主對話直接執行本任務。不要引用先前對話的內容當作依據。' : ''}

## 目標
${plan.goal}

${intro}${agreed.length ? `\n## 使用者約定（本次執行都適用）\n${agreed.map(c => `- ${c.id}：${c.text}`).join('\n')}\n\n約定只能讓限制更嚴格：與 core/invariants.md、Skill 禁止事項或已核准規範衝突時，以後者為準並登記決策；約定不等於 Human 核准。\n` : ''}${provisional.length ? `\n上游尚未經 Human 核准（先行）：${provisional.join('、')}。以其內容為準繼續，不得把上游標為 APPROVED。\n` : ''}
## 決策規則（policy：${AP_DIR}/policy.yaml）
遇到 \`UNKNOWN\`、\`REVIEW_REQUIRED\`、\`CONFLICT\` 或缺資料時，**不要問 Human**（由調度者轉達），依 Risk 分級後登記決策：

\`\`\`bash
${cli} decide <project> --task ${t.id} --level <D1|D2|D3|D4> --question "<問題>" --decision "<推薦答案>" \\
  --options "<其他選項>" --evidence "<檔案:行號>" --ids "<受影響 ID>" --stages "<受影響 Stage>" [--category "<類別>"] [--conflict]
\`\`\`

- \`D1\`（LOW）、\`D2\`（MEDIUM）：工具回覆 \`AUTO\` 時採用該決定繼續，在受影響的 Artifact 列說明「依 DEC-xxx」。回覆 \`DEFERRED\` 時視同 D3。
- \`D3\`（HIGH：Security、Permission、金額、交易、刪除資料、關鍵 Business Rule、Migration Semantic Mismatch）：不決定，相關列標 \`REVIEW_REQUIRED\` 並引用 DEC，其他部分照常完成。
- \`D4\`（不可回復：刪除檔案或資料、推送、部署、寄送、修改 standards／hooks.md、WAIVED、E2E 豁免）：**不執行**，登記後立刻以 \`result: BLOCKED\` 回報。
- Evidence 互相衝突時加 \`--conflict\`（工具會升級）。\`D0\`（工具輸出就是答案，例如 module-check 指出的格式錯誤）直接處理，不登記。
- 能由 Evidence 證明的事不需要登記決策。
- 產出中留下的每個 \`UNKNOWN\`／\`REVIEW_REQUIRED\`／\`CONFLICT\` 都要有對應的 DEC 並在該列引用；沒有登記，Human 就不會被問到。

## 限制
- 自己完成本任務，**不得再開子代理**。
- 只修改 \`modules/${t.module}/\`（與 Skill 明確要求的程式碼範圍）；遵守 core/invariants.md 與 Skill 的禁止事項。
- 專案 \`${GLOSSARY_FILE}\` 只新增或修改本 Module 使用的術語（一律 \`DRAFT\`）並記錄 \`${t.work_item}\` 的變更紀錄；不改其他 Module 的術語定義，有衝突時登記決策。
- Human Gate 不得標 \`APPROVED\`；需要 Human 核准的 Stage 完成時 Review 狀態標 \`READY_FOR_REVIEW\`。Artifact 列的 \`DRAFT\` 由工具在 Human 核准 Gate 時改為 \`APPROVED\`，不要自行修改；唯一例外：決策檔中決定者為 \`HUMAN\` 的 DEC 已明確核准該列時，改為 \`APPROVED\` 並註明依該 DEC。
- 依 core/invariants.md 執行專案 Hook；exit 1 修正後重跑，仍失敗則 \`result: FAILED\`。exit 3 是流程型 Hook 待執行：依流程檔執行後以 \`hooks.mjs record\` 記錄，流程本身需要 Human 時登記為 D3。必要 Hook 沒有這次有效的通過紀錄時，回報 \`DONE\` 會被判定失敗。
- 審查類 Hook 不通過、要由前面 Stage 修正時：記錄 \`FAIL\`，登記 D3（\`--stages\` 填要退回的 Stage），以 \`result: BLOCKED\` 回報，不自行修改前面 Stage 的產出。
- manifest ${bundle.map(x => `\`${manifestKey(x.stage)}\``).join('、')} 完成時設為 \`done\`（工具會依核准狀態改為 \`provisional\`）。

## 完成標準
- ${bundle.length > 1 ? '每個' : '本'} Stage 依 Skill 的完成條件完成；\`module-check.mjs modules/${t.module} --json\` 的 ERROR 不比開始時多（開始時：${t.errors_before ?? '未知'} 個）。
- 所有自行決定的事項都已登記 DEC。

## 回報（完成後把下方 YAML 填好，保留標記；只寫回報，不貼完整產出）
${REPORT_MARKER}
\`\`\`yaml
result:            # DONE | BLOCKED | FAILED
needs_approval:    # true：本 Stage 需要 Human 核准（例如 Standards 有衝突、Expected 不確定）；其他留空
changed: []        # 修改的檔案（相對專案根目錄）
blocked_reason:    # BLOCKED／FAILED 時的原因與需要的決定；多行時寫 |，內容從下一行起縮排 2 個空白
note:              # 一句話摘要（≤ 80 字）
\`\`\`
`;
  const p = handoffPath(project, plan, t.id);
  fs.mkdirSync(path.dirname(p), {recursive: true});
  fs.writeFileSync(p, body);
  t.models = inline ? {} : modelsFor(policy, t.stage, bundle.length > 1 ? segmentOf(t.stage) : null);
  delete t.model_check;
  if (bundle.length > 1) {
    t.bundle = bundle.map(x => x.id);
    for (const x of bundle) { x.lead = t.id; delete x.note_pending; }
  } else { delete t.bundle; delete t.lead; }
  plan.since_checkpoint = (plan.since_checkpoint || 0) + 1;
  if (!ctx?.deferSave) savePlan(project, plan, {policy});
  journal(project, plan, 'handoff', {task: t.id, errors_before: errs, ...(bundle.length > 1 ? {bundle: t.bundle} : {})});
  return {run: plan.run, task: t.id, handoff: posix(path.relative(project, p)), models: t.models, ...(bundle.length > 1 ? {stages: bundle.map(x => x.stage)} : {}), policy: {provisional_depth: policy.provisional_depth}};
}

/** 開始做一個任務：記錄開始時的狀態，供登記時比較 */
function activate(project, plan, t, errorsBefore) {
  t.errors_before = errorsBefore;
  t.started_at = now();
  try { t.valid_hooks = validFlowHooks(project, moduleDir(project, t.module), readManifest(project, t.module).manifest); } catch { t.valid_hooks = []; }
  t.status = 'RUNNING';
  t.executed = isInline(plan) ? 'INLINE' : 'AGENT';
  delete t.note_pending;
  t.attempts_started = (t.attempts_started || 0) + 1;
}

// ---------- decide ----------
const bump = (level, steps = 1) => LEVELS[Math.min(LEVELS.indexOf(level) + steps, LEVELS.length - 1)];
export function decide(project, a) { return locked(project, () => decideTask(project, a)); }
function decideTask(project, a) {
  const plan = requireRun(project);
  const t = currentOf(plan, a.task || fail('decide 需要 --task'));
  if (!['D1', 'D2', 'D3', 'D4'].includes(a.level)) fail('--level 必須是 D1、D2、D3 或 D4');
  for (const k of ['question', 'evidence', 'stages']) if (!a[k]) fail(`decide 需要 --${k}`);
  if (['D1', 'D2'].includes(a.level) && !a.decision) fail('D1／D2 需要 --decision（推薦答案）');
  const {policy} = loadPolicy(project);
  const {manifest} = readManifest(project, t.module);
  const ids = splitList(a.ids), reasons = [];
  let level = a.level;
  const up = (to, why) => { if (LEVELS.indexOf(to) > LEVELS.indexOf(level)) { level = to; reasons.push(why); } };
  if (a.conflict) up(bump(level), 'Evidence 互相衝突');
  if (a.category && policy.learned_overrides.includes(a.category)) up(bump(a.level), `「${a.category}」類決策曾被 Human 推翻`);
  if (ids.length > policy.max_affected_ids) up('D3', `影響 ${ids.length} 個 ID，超過 ${policy.max_affected_ids}`);
  const preserve = (Array.isArray(manifest?.behavior?.preserve) ? manifest.behavior.preserve : []).map(String);
  if (ids.some(id => preserve.includes(id))) up('D3', '影響 behavior.preserve 列出的行為');
  if (a.changesBehavior && manifest?.behavior?.change_allowed === false) up('D3', 'behavior.change_allowed 為 false 卻需要改變行為');
  const auto = (level === 'D1' && policy.auto_decide.LOW !== false) || (level === 'D2' && policy.auto_decide.MEDIUM !== false);
  if (!auto && ['D1', 'D2'].includes(level)) reasons.push(`policy auto_decide 不允許自動決定 ${level}`);
  const options = auto ? a.options : [a.decision ? `建議：${a.decision}` : '', a.options].filter(Boolean).join('；');
  const row = {level, category: a.category, question: a.question, decision: auto ? a.decision : '', original: '', options,
    evidence: a.evidence, ids: ids.join(', '), stages: splitList(a.stages).join(', '), decider: auto ? 'AI' : '', status: auto ? 'AUTO' : 'DEFERRED', task: t.id};
  const {id, file} = appendDecision(moduleDir(project, t.module), t.work_item, row);
  if (!t.decisions.includes(id)) t.decisions.push(id);
  savePlan(project, plan);
  journal(project, plan, 'decide', {task: t.id, id, requested: a.level, level, status: row.status, reasons});
  const instruction = row.status === 'AUTO' ? `採用「${a.decision}」繼續，受影響的 Artifact 列說明「依 ${id}」`
    : level === 'D4' ? '不要執行該動作；以 result: BLOCKED 回報並結束'
    : `不要自行決定：受影響的列標 REVIEW_REQUIRED 並引用 ${id}，其他部分照常完成`;
  return {id, file: `modules/${t.module}/${file}`, level, status: row.status, upgraded: reasons, instruction};
}

// ---------- record ----------
export function parseReport(text) {
  const at = String(text ?? '').lastIndexOf(REPORT_MARKER);
  if (at < 0) return {error: '交接檔沒有回報標記'};
  const m = text.slice(at).match(/^```ya?ml\s*\n([\s\S]*?)^```/m);
  if (!m) return {error: '回報標記後沒有 YAML 區塊'};
  let y;
  try { y = parseYaml(m[1]) || {}; } catch (e) { return {error: `回報 YAML 無法解析：${e.message}`}; }
  if (!['DONE', 'BLOCKED', 'FAILED'].includes(y.result)) return {error: `result 必須是 DONE、BLOCKED 或 FAILED（目前：${y.result ?? '空白'}）`};
  return {report: y};
}

export function record(project, taskId, ctx = null) {
  return locked(project, () => {
    const plan = ctx?.plan || requireRun(project), t = taskOf(plan, taskId);
    const lead = t.lead ? taskOf(plan, t.lead) : null;
    return lead?.bundle ? recordSegment(project, plan, lead, ctx) : recordTask(project, taskId, ctx);
  });
}

/** 段內依序下一個任務；沒有或不能做時回傳 null 與原因 */
function advance(project, plan, t, policy) {
  const lead = taskOf(plan, t.lead), at = lead.bundle.indexOf(t.id), next1 = lead.bundle[at + 1];
  if (!['DONE', 'PROVISIONAL'].includes(t.status)) return {stop: `${t.id} 為 ${t.status}：${t.note || ''}`};
  if (!next1) return {stop: '本工作段的 Stage 都已完成'};
  const x = taskOf(plan, next1);
  return x.status === 'TODO' && ready(plan, x, policy) ? {task: x} : {stop: `${x.id}（${x.stage}）目前不能做`};
}

/** 子代理在工作段內完成一個 Stage：檢查通過才登記並往下做；沒通過時不算失敗次數，修正後重跑 */
export function stageDone(project, taskId, {note, changed, needsApproval} = {}) {
  return locked(project, () => {
    const plan = requireRun(project), t = currentOf(plan, taskId);
    if (t.status !== 'RUNNING' || !t.lead) fail(`${taskId} 目前不在工作段執行中`);
    const {policy} = loadPolicy(project);
    const report = {result: 'DONE', note, needs_approval: !!needsApproval, changed: splitList(changed)};
    const r = recordTask(project, t.id, {plan, policy, report, interactive: true, deferSave: true, check: true});
    if (r.failure) return {run: plan.run, task: t.id, stage: t.stage, failure: r.failure};
    const step = advance(project, plan, t, policy);
    if (step.task) {
      let errs = null;
      try { errs = checkModule(moduleDir(project, step.task.module), {project, git: false, cache: createRunCache()}).summary.error; } catch { errs = null; }
      activate(project, plan, step.task, errs);
    }
    savePlan(project, plan, {policy});
    return {run: plan.run, task: t.id, stage: t.stage, status: t.status, ...(step.task ? {continue: step.task.stage} : {stop: step.stop})};
  });
}

/** 工作段結束：登記目前的 Stage（子代理沒用 stage-done 就做完後面的也一併登記），其餘退回待辦 */
function recordSegment(project, plan, lead, ctx) {
  const policy = ctx?.policy || loadPolicy(project).policy, allDecs = ctx?.allDecs || runDecisions(project, plan);
  const members = lead.bundle.map(id => taskOf(plan, id));
  let cur = members.find(x => x.status === 'RUNNING'), failure = null;
  const {report} = parseReport(readText(handoffPath(project, plan, lead.id)));
  while (cur) {
    const {started_at, errors_before, valid_hooks} = cur;
    const r = recordTask(project, cur.id, {...ctx, plan, policy, allDecs, interactive: true, deferSave: true});
    failure = r.failure;
    if (failure || report?.result !== 'DONE') break;
    const step = advance(project, plan, cur, policy);
    const raw = step.task && stageRaw(readManifest(project, step.task.module).manifest, step.task.stage);
    if (!step.task || !DONE_RAW.includes(raw)) break;
    Object.assign(step.task, {status: 'RUNNING', started_at, errors_before, valid_hooks, executed: cur.executed});
    cur = step.task;
  }
  if (lead.models && Object.keys(lead.models).length) lead.model_check = checkModel(plan, lead, lead.started_at);
  const ran = members.filter(x => x.status !== 'TODO' || x === cur);
  for (const x of members) delete x.lead;
  delete lead.bundle;
  const stop = ctx?.interactive ? null : stopState(project, plan, policy, allDecs);
  if (stop && plan.state === 'ACTIVE' && !plan.tasks.some(x => x.status === 'RUNNING')) { plan.state = 'STOPPED'; plan.stop_reason = stop; }
  if (!ctx?.deferSave) { savePlan(project, plan, {policy, decs: allDecs}); if (!failure) removeTemp(handoffPath(project, plan, lead.id)); }
  const last = cur || ran.at(-1) || lead;
  return {run: plan.run, task: lead.id, status: last.status, failure, decisions: [...new Set(members.flatMap(x => x.decisions))],
    stages: ran.map(x => ({task: x.id, stage: x.stage, status: x.status})), stop: !!stop, reason: stop, ...modelReport(lead)};
}
const checkModel = (plan, t, since) => (t.models['claude-code'] ? actualModel({requested: t.models['claude-code'], run: plan.run, task: t.id, since}) : {requested: t.models.codex, actual: [], state: 'UNKNOWN', reason: 'Codex 尚不支援核對'});
const modelReport = t => (Object.keys(t.models || {}).length ? {model_check: t.model_check,
  ...(t.model_check?.state === 'MISMATCH' ? {notice: `告訴使用者：${t.id} 指定模型 ${t.model_check.requested}，實際使用 ${t.model_check.actual.join('、')}；任務結果照常採用，要不要重做由使用者決定`} : {})} : {});
function recordTask(project, taskId, ctx) {
  const plan = ctx?.plan || requireRun(project);
  const t = taskOf(plan, taskId);
  if (t.status !== 'RUNNING') fail(`${t.id} 的狀態是 ${t.status}，只能登記 RUNNING 的任務（先執行 handoff）`);
  const policy = ctx?.policy || loadPolicy(project).policy;
  const {report, error} = ctx?.report ? {report: ctx.report} : parseReport(readText(handoffPath(project, plan, t.lead || t.id)));
  const allDecs = ctx?.allDecs || runDecisions(project, plan);
  const decs = [...allDecs.values()].filter(d => d.task === t.id);
  t.decisions = [...new Set([...t.decisions, ...decs.map(d => d.id)])];
  let failure = error || null;
  let errorsAfter = null;
  const runCache = ctx?.runCache || createRunCache();
  let curManifest = null;
  const getManifest = () => { if (!curManifest) curManifest = readManifest(project, t.module).manifest; return curManifest; };
  if (!failure && report.result === 'DONE') {
    const raw = stageRaw(getManifest(), t.stage);
    if (!DONE_RAW.includes(raw) && raw !== 'provisional') failure = `回報 DONE，但 manifest ${manifestKey(t.stage)} 是 ${raw ?? '未填'}`;
    try {
      const ck = checkModule(moduleDir(project, t.module), {project, git: false, cache: runCache});
      errorsAfter = ck.summary.error;
      if (ck.manifest) curManifest = ck.manifest;
    } catch (e) { failure = failure || `module-check 無法執行：${e.message}`; }
    if (!failure && t.errors_before !== null && t.errors_before !== undefined && errorsAfter > t.errors_before)
      failure = `module-check 的 ERROR 由 ${t.errors_before} 增加為 ${errorsAfter}`;
  }
  // 必要 Hook 沒有這次有效的通過紀錄（等待 Human 決定時會重新派發，屆時再檢查）
  if (!failure && report.result === 'DONE' && !decs.some(d => d.status === 'DEFERRED') && stageRaw(getManifest(), t.stage) !== 'not_applicable') {
    const miss = missingHooks({root: project, moduleDir: moduleDir(project, t.module), manifest: getManifest(), stage: t.stage, since: t.started_at, valid: t.valid_hooks});
    if (miss.length) failure = `必要 Hook 沒有有效的通過紀錄：${miss.map(h => `${h.hook}（${h.position}，${h.reason}）`).join('、')}`;
  }
  if (!failure && report.result === 'FAILED') failure = report.blocked_reason || '子代理回報 FAILED';
  if (failure && ctx?.check) return {failure};
  if (report && report.needs_approval === true) t.gate = true;
  // 這個 Stage 的產出仍是 DRAFT（例如測試案例）：需要 Human 核准，否則之後不計入覆蓋率也不能結案
  if (report?.result === 'DONE' && !t.gate && draftRows(project, t.module, filesOf(t.stage)).length) t.gate = true;
  t.summary = String(report?.note ?? '').slice(0, 120) || t.summary;
  t.changed = Array.isArray(report?.changed) ? report.changed.map(String) : [];
  if (failure) {
    t.attempts += 1;
    t.note = failure;
    t.status = t.attempts >= policy.retry ? 'FAILED' : 'TODO';
  } else if (report.result === 'BLOCKED') {
    t.status = 'BLOCKED';
    t.note = report.blocked_reason || '子代理回報 BLOCKED';
  } else {
    const deferred = decs.filter(d => d.status === 'DEFERRED');
    const provisional = t.gate || depsOf(plan, t).some(d => d.status === 'PROVISIONAL');
    if (deferred.length) { t.status = 'DEFERRED'; t.note = `等待 Human 決定：${deferred.map(d => d.id).join('、')}`; }
    else t.status = provisional ? 'PROVISIONAL' : 'DONE';
    const raw = stageRaw(getManifest(), t.stage);
    if (raw !== 'not_applicable') setStage(project, t.module, t.stage, t.status === 'DONE' ? 'done' : t.status === 'PROVISIONAL' ? 'provisional' : 'pending');
    if (t.status !== 'DEFERRED') t.note = null;
  }
  // 只供提醒：核對結果不影響任務成敗
  const asked = !t.lead && Object.keys(t.models || {}).length > 0;
  if (asked) t.model_check = checkModel(plan, t, t.started_at);
  const stop = ctx?.interactive ? null : stopState(project, plan, policy, allDecs);
  if (stop && plan.state === 'ACTIVE' && !plan.tasks.some(x => x.status === 'RUNNING')) { plan.state = 'STOPPED'; plan.stop_reason = stop; }
  if (!ctx?.deferSave) { savePlan(project, plan, {policy, decs: allDecs}); dropHandoffs(project, plan, [t.id]); }
  journal(project, plan, 'record', {task: t.id, status: t.status, attempts: t.attempts, failure, errors_after: errorsAfter, decisions: t.decisions, ...(asked ? {model_check: t.model_check} : {})});
  return {run: plan.run, task: t.id, status: t.status, failure, decisions: t.decisions, stop: !!stop, reason: stop, ...(asked ? modelReport(t) : {}),
    ...(isInline(plan) ? {checkpoint: '未隔離執行：先停下來，請使用者選擇清空對話後續跑，或直接繼續下一個任務'} : {})};
}

// ---------- progress ----------
const STATUS_LABEL = {TODO: '待辦', RUNNING: '執行中', DONE: '完成', PROVISIONAL: '先行（待核准）', BLOCKED: '阻擋', DEFERRED: '等待 Human 決定', FAILED: '失敗'};
const modelText = t => { const m = Object.entries(t.models || {}); return m.length ? `（指定模型：${m.map(([a, v]) => (m.length > 1 ? `${a} ${v}` : v)).join('、')}${checkText(t.model_check)}）` : ''; };
const checkText = c => (!c ? '' : c.state === 'MISMATCH' ? `；實際 ${c.actual.join('、')}，不一致` : c.state === 'MATCH' ? '，已核對' : '；實際使用無法確認');
export function renderProgress(project, plan, ctx = {}) {
  let compact = 5;
  if (ctx.policy) compact = ctx.policy.compact_every;
  else try { compact = loadPolicy(project).policy.compact_every; } catch { /* policy 錯誤時用預設 */ }
  const allDecs = ctx.decs || runDecisions(project, plan);
  const decs = [...allDecs.values()];
  const count = f => decs.filter(f).length;
  const lines = [`# 自動駕駛進度：${plan.run}`, '', `- 目標：${plan.goal}`, `- 狀態：${plan.state}${plan.stop_reason ? `（${plan.stop_reason}）` : ''}`,
    ...(isInline(plan) ? [`- 執行方式：未隔離（${plan.inline?.by} 同意在同一個 session 執行）`] : []),
    ...(constraintsOf(plan).length ? [`- 使用者約定：${constraintsOf(plan).length} 條（內容見 status 的 constraints）`] : []), ''];
  const done = plan.tasks.filter(t => t.status === 'DONE');
  const rows = plan.tasks.filter(t => !(done.length > compact && t.status === 'DONE'));
  lines.push('| 任務 | Module | Stage | 狀態 | 摘要 |', '|---|---|---|---|---|');
  if (done.length > compact) lines.push(`| ${done[0].id}～${done.at(-1).id} | — | — | 完成 ${done.length} 個 | 細節見 plan.json |`);
  const max = 25;
  for (const t of rows.slice(0, max)) lines.push(`| ${t.id} | ${t.module} | ${t.stage} | ${STATUS_LABEL[t.status]}${t.attempts ? `（失敗 ${t.attempts} 次）` : ''}${modelText(t)} | ${String(t.note || t.summary || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').slice(0, 60)} |`);
  if (rows.length > max) lines.push(`| … | | | 另有 ${rows.length - max} 個 | |`);
  lines.push('', `- 決策：AUTO ${count(d => d.status === 'AUTO')}（D1 ${count(d => d.status === 'AUTO' && d.level === 'D1')}、D2 ${count(d => d.status === 'AUTO' && d.level === 'D2')}）、DEFERRED ${count(d => d.status === 'DEFERRED')}、CONFIRMED ${count(d => d.status === 'CONFIRMED')}、OVERRIDDEN ${count(d => d.status === 'OVERRIDDEN')}`);
  lines.push(`- 待核准 Gate：${plan.tasks.filter(t => t.status === 'PROVISIONAL' && t.gate).length}`);
  return lines.slice(0, 40).join('\n') + '\n';
}

export function status(project) {
  const plan = activeRun(project) || (listRuns(project).length ? loadPlan(project, listRuns(project).at(-1)) : null);
  if (!plan) return {run: null};
  const counts = Object.fromEntries(TASK_STATUS.map(s => [s, plan.tasks.filter(t => t.status === s).length]));
  return {run: plan.run, state: plan.state, goal: plan.goal, stop_reason: plan.stop_reason, execution: plan.execution || 'AGENT', counts, constraints: constraintsOf(plan),
    progress: posix(path.join(AP_DIR, 'runs', plan.run, 'progress.md')), progress_text: renderProgress(project, plan)};
}

// ---------- packet ----------
const cell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ') || '—';
export function packet(project) { return locked(project, () => buildPacket(project)); }
function buildPacket(project) {
  const plan = requireRun(project);
  if (plan.tasks.some(t => t.status === 'RUNNING')) fail('仍有執行中的任務，先 record 後再產生審查包');
  // 清空對話後續跑時可能重複執行：不可蓋掉使用者已填寫的回覆
  const old = plan.state === 'WAITING_REVIEW' ? readText(path.join(runDir(project, plan.run), 'review-packet.md')) : null;
  if (old !== null && Object.keys(readAnswers(old)).length) fail('review-packet.md 已有填寫的回覆，請先執行 apply-review');
  const allDecs = runDecisions(project, plan);
  const decs = [...allDecs.values()];
  const stuck = plan.tasks.filter(t => ['BLOCKED', 'FAILED'].includes(t.status));
  const d4 = decs.filter(d => d.status === 'DEFERRED' && d.level === 'D4');
  const deferred = decs.filter(d => d.status === 'DEFERRED' && d.level !== 'D4');
  const gates = plan.tasks.filter(t => t.status === 'PROVISIONAL' && t.gate);
  const d2 = decs.filter(d => d.status === 'AUTO' && d.level === 'D2');
  const d1 = decs.filter(d => d.status === 'AUTO' && d.level === 'D1');
  const answers = [];
  const out = [`# 批次審查包：${plan.run}`, '', `目標：${plan.goal}`, '',
    '請依序閱讀各區，在文末 `answers` 填寫回覆（留空表示這次不處理），或直接在對話中回覆編號與決定，由 AI 代填後執行 `apply-review`。', ''];
  const inlineTasks = plan.tasks.filter(t => t.executed === 'INLINE').map(t => t.id);
  if (inlineTasks.length) out.push(`**未隔離執行**：${inlineTasks.join('、')} 由主對話直接執行，沒有獨立驗收，請特別留意這些任務的決策與產出。`, '');
  out.push('## 1. 必須先處理（不可回復的動作、阻擋與失敗）', '');
  if (!stuck.length && !d4.length) out.push('沒有。', '');
  for (const t of stuck) { out.push(`- **${t.id}** ${t.module}／${t.stage}（${STATUS_LABEL[t.status]}）：${t.note || '—'}`); answers.push([t.id, `RETRY | RETRY: <指示>${returnHint(plan, t)}`]); }
  for (const d of d4) { out.push(`- **${decRef(plan, d)}**（D4，${d.task}）${d.question}｜${d.options || ''}｜Evidence：${d.evidence}`); answers.push([decRef(plan, d), `你的決定（例如：同意執行／不執行，改為…）${returnHint(plan, taskOf(plan, d.task))}`]); }
  if (stuck.length || d4.length) out.push('');
  out.push('## 2. 高風險與等待決定的問題（逐題）', '');
  if (!deferred.length) out.push('沒有。', '');
  for (const d of deferred) {
    out.push(`### ${decRef(plan, d)}（${d.level}，${d.module}，${d.task}）${d.question}`, '', `- 候選：${d.options || '—'}`, `- Evidence：${d.evidence}`, `- 影響：${d.ids || '—'}（Stage：${d.stages}）`, '');
    answers.push([decRef(plan, d), `你的決定${returnHint(plan, taskOf(plan, d.task))}`]);
  }
  out.push('## 3. 待核准的 Human Gate（依 Stage 順序；上游不核准時下游不需回覆）', '');
  if (!gates.length) out.push('沒有。', '');
  else {
    out.push('| 任務 | Module | Stage | Skill | 摘要 | 相關決策 |', '|---|---|---|---|---|---|');
    for (const t of gates) { out.push(`| ${t.id} | ${t.module} | ${t.stage} | ${t.skill} | ${cell(t.summary)} | ${t.decisions.map(id => decRef(plan, {id, task: t.id})).join('、') || '—'} |`); answers.push([t.id, `APPROVE | CHANGES: <要修改的地方>${returnHint(plan, t)}`]); }
    const seen = new Set(), will = [];
    for (const t of gates) {
      const rows = draftRows(project, t.module, filesUpTo(t.stage)).filter(r => !seen.has(`${t.module}/${r.file}:${r.line}`));
      rows.forEach(r => seen.add(`${t.module}/${r.file}:${r.line}`));
      if (rows.length) will.push(`- ${t.id}：${approvals(rows).files.map(f => `\`modules/${t.module}/${f.file}\`（${f.ids.join('、')}）`).join('；')}`);
    }
    if (will.length) out.push('', '核准時，下列仍為 `DRAFT` 的列會一併改為 `APPROVED`：', '', ...will);
    out.push('', '核准前請閱讀各 Module 的 `specification.md`（或 `srs.md`）與本次修改的檔案：', '', ...gates.map(t => `- ${t.id}：${(t.changed || []).map(f => `\`${f}\``).join('、') || '（沒有回報修改的檔案）'}`), '');
  }
  out.push('## 4. AI 自動決定的中風險決策（D2，逐條確認）', '');
  if (!d2.length) out.push('沒有。', '');
  else {
    out.push('| ID | Module | 問題 | 決定 | 其他選項 | Evidence | 影響 ID |', '|---|---|---|---|---|---|---|');
    for (const d of d2) { out.push(`| ${decRef(plan, d)} | ${d.module} | ${cell(d.question)} | ${cell(d.decision)} | ${cell(d.options)} | ${cell(d.evidence)} | ${cell(d.ids)} |`); answers.push([decRef(plan, d), 'ACCEPT | OVERRIDE: <新決定>']); }
    out.push('');
  }
  out.push('## 5. AI 自動決定的低風險決策（D1，可整批確認）', '');
  if (!d1.length) out.push('沒有。', '');
  else {
    out.push('| ID | Module | 問題 | 決定 | Evidence |', '|---|---|---|---|---|');
    for (const d of d1) out.push(`| ${decRef(plan, d)} | ${d.module} | ${cell(d.question)} | ${cell(d.decision)} | ${cell(d.evidence)} |`);
    out.push('', `要推翻其中一項時，在 answers 另加一行，例如 \`${decRef(plan, d1[0])}: "OVERRIDE: <新決定>"\`。`, '');
    answers.push(['D1_ALL', 'ACCEPT']);
  }
  out.push('## 回覆', '', '```yaml', 'answers:');
  for (const [k, hint] of answers) out.push(`  ${k}:   # ${hint}`);
  if (!answers.length) out.push('  {}');
  out.push('```', '');
  const p = path.join(runDir(project, plan.run), 'review-packet.md');
  fs.writeFileSync(p, out.join('\n'));
  plan.state = 'WAITING_REVIEW';
  plan.since_checkpoint = 0;
  savePlan(project, plan, {decs: allDecs});
  journal(project, plan, 'packet', {stuck: stuck.length, d4: d4.length, deferred: deferred.length, gates: gates.length, d2: d2.length, d1: d1.length});
  return {run: plan.run, packet: posix(path.relative(project, p)), checkpoint: CHECKPOINT('/adf-autopilot'), counts: {stuck: stuck.length, d4: d4.length, deferred: deferred.length, gates: gates.length, d2: d2.length, d1: d1.length}};
}

// ---------- apply-review ----------
/** Human 對任務的指示；還沒派工前收到多個（例如兩題都退回同一個 Stage）時全部保留，handoff 寫入交接檔後才重新計 */
function instruct(t, note) {
  t.note = t.note_pending && t.note ? (t.note.includes(note) ? t.note : `${t.note}；${note}`) : note;
  t.note_pending = true;
}
function reset(project, plan, t, note, stageQueue = null) {
  const manifestCache = new Map();
  for (const x of [t, ...downstream(plan, t)]) {
    if (x.status === 'TODO' && x !== t) continue;
    x.status = 'TODO'; x.attempts = 0; delete x.lead; delete x.bundle;
    if (x === t) instruct(x, note); else { x.note = `上游 ${t.id} 重做`; delete x.note_pending; }
    if (!manifestCache.has(x.module)) manifestCache.set(x.module, readManifest(project, x.module).manifest);
    const raw = stageRaw(manifestCache.get(x.module), x.stage);
    if (raw !== 'not_applicable') {
      if (stageQueue) { let arr = stageQueue.get(x.module); if (!arr) { arr = []; stageQueue.set(x.module, arr); } arr.push([x.stage, 'pending']); }
      else setStage(project, x.module, x.stage, 'pending');
    }
  }
}

// Human 要求退回前面的 Stage：RETURN <Stage>[, <Stage>]: <指示>
const isReturn = a => /^RETURN\b/.test(a);
/** 可退回的 Stage：同一個 Module 在這次 run 中較早的任務，依順序 */
const returnable = (plan, t) => plan.tasks.slice(0, plan.tasks.indexOf(t)).filter(x => x.module === t.module);
const returnHint = (plan, t) => (returnable(plan, t).length ? ' | RETURN <Stage>[, <Stage>]: <指示>' : '');
/** 解析並檢查 RETURN；不套用。成功回傳 {tasks, note}，否則 {error} */
function parseReturn(plan, t, a) {
  const m = /^RETURN\s+([\w.,、\s]+?)\s*[:：]\s*(\S[\s\S]*)$/.exec(a), can = returnable(plan, t);
  const list = can.length ? `可退回：${can.map(x => x.stage).join('、')}` : '這次執行沒有更早的 Stage';
  if (!m) return {error: `退回的格式是 RETURN <Stage>[, <Stage>]: <指示>（${list}）`};
  const names = m[1].split(/[,、\s]+/).filter(Boolean), bad = names.filter(n => !can.some(x => x.stage === n));
  if (!names.length || bad.length) return {error: `不能退回 ${bad.join('、') || '（空白）'}；${list}。不在這次執行內的 Stage，須先把 manifest 該 Stage 改為 pending 並重新 start`};
  return {tasks: can.filter(x => names.includes(x.stage)), note: m[2].trim()};
}
/** 從最早的 Stage 起重做；每個被點名的 Stage 都帶上 Human 的指示 */
function applyReturn(project, plan, r, stageQueue) {
  reset(project, plan, r.tasks[0], `Human 要求退回修改：${r.note}`, stageQueue);
  for (const x of r.tasks.slice(1)) { if (!x.note_pending) x.note = null; instruct(x, `Human 要求退回修改：${r.note}`); }
}

export function applyReview(project) { return locked(project, () => applyAnswers(project)); }
/** 讀審查包文末的 answers，只留有填寫的項目 */
function readAnswers(text) {
  const m = text.match(/```ya?ml\s*\n([\s\S]*?)```\s*$/);
  if (!m) fail('review-packet.md 結尾沒有 answers 區塊');
  let y;
  try { y = parseYaml(m[1]) || {}; } catch (e) { fail(`answers 無法解析：${e.message}`); }
  return Object.fromEntries(Object.entries(isObj(y.answers) ? y.answers : {}).filter(([, v]) => v !== null && String(v).trim() !== '').map(([k, v]) => [k, String(v).trim()]));
}
function applyAnswers(project) {
  const plan = requireRun(project);
  const p = path.join(runDir(project, plan.run), 'review-packet.md');
  const ans = readAnswers(readText(p) ?? fail('沒有 review-packet.md（先執行 packet）'));
  const {applied, problems, policy, decs} = applyMap(project, plan, ans);
  fs.renameSync(p, path.join(runDir(project, plan.run), `review-packet-${runId()}.applied.md`));
  plan.stop_reason = null;
  plan.state = 'ACTIVE';
  journal(project, plan, 'apply-review', {answers: ans, applied, problems});
  let finished = {};
  if (plan.tasks.every(t => t.status === 'DONE')) finished = finishRun(project, plan, {policy, decs});
  else savePlan(project, plan, {policy, decs});
  const todo = plan.tasks.filter(t => t.status === 'TODO').length;
  return {run: plan.run, state: plan.state, applied, problems, ...finished,
    next: plan.state === 'DONE' ? '全部任務完成；由 Human 執行 adf-acceptance-checklist，再執行 adf-development-complete'
      : todo ? `有 ${todo} 個任務可以繼續，請再執行 /adf-autopilot 續跑` : '仍有待 Human 處理的項目，請執行 packet 產生新的審查包'};
}

/** 套用 Human 的回覆（{代號: 答案}）：審查包與統籌的即時回答共用。會修改 plan，由呼叫端 savePlan */
function applyMap(project, plan, ans) {
  const decs = runDecisions(project, plan);
  const taskIds = new Set(plan.tasks.map(t => t.id));
  const taskIndex = new Map(plan.tasks.map((t, i) => [t.id, i]));
  const taskMap = new Map(plan.tasks.map(t => [t.id, t]));
  const applied = [], problems = [];
  const stageQueue = new Map();
  const queueStage = (mod, stage, val) => { let arr = stageQueue.get(mod); if (!arr) { arr = []; stageQueue.set(mod, arr); } arr.push([stage, val]); };
  const decQueue = new Map();
  const queueDec = (mod, id, patch) => { let arr = decQueue.get(mod); if (!arr) { arr = []; decQueue.set(mod, arr); } arr.push({id, patch}); };
  const newOverrides = [];
  const order = id => taskIndex.get(id) ?? -1;
  // 1. Gate 核准（依任務順序，讓同一批核准可以一路往下）與重做
  for (const t of [...plan.tasks]) {
    const a = ans[t.id];
    if (!a) continue;
    if (isReturn(a) && ((t.status === 'PROVISIONAL' && t.gate) || ['FAILED', 'BLOCKED'].includes(t.status))) {
      const r = parseReturn(plan, t, a);
      if (r.error) { problems.push(`${t.id}：${r.error}`); continue; }
      applyReturn(project, plan, r, stageQueue);
      applied.push(`${t.id} 退回，${r.tasks[0].id}（${r.tasks[0].stage}）起重做`);
    } else if (t.status === 'PROVISIONAL' && t.gate) {
      if (a === 'APPROVE') {
        const pending = depsOf(plan, t, taskMap).filter(d => d.status !== 'DONE');
        if (pending.length) { problems.push(`${t.id}：上游 ${pending.map(d => d.id).join('、')} 尚未核准，這次不核准`); continue; }
        t.status = 'DONE'; queueStage(t.module, t.stage, 'done'); const n = writeApproval(project, t); applied.push(`${t.id} 核准${n ? `（${n} 列由 DRAFT 改為 APPROVED）` : ''}`);
        // 依賴本任務的非 Gate 先行任務，上游都核准後一併完成
        let changed = true;
        while (changed) {
          changed = false;
          for (const x of plan.tasks) if (x.status === 'PROVISIONAL' && !x.gate && depsOf(plan, x, taskMap).every(d => d.status === 'DONE')) {
            x.status = 'DONE'; queueStage(x.module, x.stage, 'done'); applied.push(`${x.id} 隨上游核准完成`); changed = true;
          }
        }
      } else if (/^CHANGES\s*:/.test(a)) { reset(project, plan, t, `Human 要求修改：${a.replace(/^CHANGES\s*:\s*/, '')}`, stageQueue); applied.push(`${t.id} 退回修改`); }
      else problems.push(`${t.id}：回覆必須是 APPROVE 或 CHANGES: <說明>`);
    } else if (['FAILED', 'BLOCKED'].includes(t.status)) {
      if (/^RETRY\b/.test(a)) { t.status = 'TODO'; t.attempts = 0; t.note = a.replace(/^RETRY\s*:?\s*/, '') || `Human 要求重試（原因：${t.note}）`; applied.push(`${t.id} 重試`); }
      else problems.push(`${t.id}：回覆必須是 RETRY 或 RETRY: <指示>`);
    } else problems.push(`${t.id}：目前狀態 ${t.status}，不需要回覆`);
  }
  // 2. 決策（在記憶體更新狀態，最後批次寫回決策檔、manifest 與 policy）
  const decide1 = (d, a) => {
    const id = d.id, ref = decRef(plan, d);
    const t = taskMap.get(d.task);
    if (d.status === 'AUTO') {
      if (a === 'ACCEPT') { d.status = 'CONFIRMED'; queueDec(d.module, id, {status: 'CONFIRMED'}); applied.push(`${ref} 確認`); return; }
      if (!/^OVERRIDE\s*:/.test(a)) { problems.push(`${ref}：回覆必須是 ACCEPT 或 OVERRIDE: <新決定>`); return; }
      const nd = a.replace(/^OVERRIDE\s*:\s*/, '');
      const patch = {status: 'OVERRIDDEN', original: d.decision, decision: nd, decider: 'HUMAN'};
      Object.assign(d, patch); queueDec(d.module, id, patch);
      if (d.category) newOverrides.push(d.category);
      const stages = splitList(d.stages);
      const cands = plan.tasks.filter(x => x.module === d.module && (stages.includes(x.stage) || x === t));
      const first = cands.sort((a1, b1) => order(a1.id) - order(b1.id))[0];
      if (first) reset(project, plan, first, `${id} 被 Human 推翻，改為：${nd}`, stageQueue);
      applied.push(`${ref} 推翻${first ? `，${first.id} 起重做` : ''}`);
      return;
    }
    if (d.status === 'DEFERRED' && isReturn(a) && t) {
      const r = parseReturn(plan, t, a);
      if (r.error) { problems.push(`${ref}：${r.error}`); return; }
      const patch = {status: 'CONFIRMED', decision: `退回 ${r.tasks.map(x => x.stage).join('、')}：${r.note}`, decider: 'HUMAN'};
      Object.assign(d, patch); queueDec(d.module, id, patch);
      applyReturn(project, plan, r, stageQueue);
      applied.push(`${ref} 由 Human 決定退回，${r.tasks[0].id}（${r.tasks[0].stage}）起重做`);
      return;
    }
    if (d.status === 'DEFERRED') {
      const patch = {status: 'CONFIRMED', decision: a, decider: 'HUMAN'};
      Object.assign(d, patch); queueDec(d.module, id, patch);
      if (t && ['DEFERRED', 'BLOCKED'].includes(t.status)) {
        const still = [...decs.values()].some(x => x.task === t.id && x.status === 'DEFERRED');
        if (!still) { t.status = 'TODO'; t.attempts = 0; t.note = `Human 已決定：${[...decs.values()].filter(x => x.task === t.id && x.decider === 'HUMAN').map(x => `${x.id}＝${x.decision}`).join('；')}`; }
      }
      applied.push(`${ref} 由 Human 決定`);
      return;
    }
    problems.push(`${ref}：目前狀態 ${d.status}，不需要回覆`);
  };
  const DEC_KEY = /^(?:(T-\d+)_)?(DEC-\d+)$/;
  const answered = new Set();
  for (const [k, a] of Object.entries(ans)) {
    const [, task, id] = DEC_KEY.exec(k) || [];
    if (!id) continue;
    const found = [...decs.values()].filter(d => d.id === id && (!task || d.task === task));
    if (!found.length) { problems.push(`${k}：不是本次自動駕駛的決策`); continue; }
    if (found.length > 1) { found.forEach(d => answered.add(d)); problems.push(`${k}：多個 Module 都有這個編號，請改用 ${found.map(d => decRef(plan, d)).join(' 或 ')}`); continue; }
    if (answered.has(found[0])) { problems.push(`${k}：同一個決策重複回覆，只採用第一個`); continue; }
    answered.add(found[0]);
    decide1(found[0], a);
  }
  if (ans.D1_ALL === 'ACCEPT')
    for (const d of decs.values()) if (d.level === 'D1' && d.status === 'AUTO' && !answered.has(d)) decide1(d, 'ACCEPT');
  for (const k of Object.keys(ans)) if (!DEC_KEY.test(k) && k !== 'D1_ALL' && !taskIds.has(k)) problems.push(`${k}：不認得的項目`);

  for (const [mod, updates] of stageQueue) setStages(project, mod, updates);
  for (const [mod, updates] of decQueue) updateDecisions(moduleDir(project, mod), updates);
  if (newOverrides.length) addLearnedOverrides(project, newOverrides);

  const pol = loadPolicy(project);
  plan.policy_hash = pol.hash;
  return {applied, problems, policy: pol.policy, decs};
}

// ---------- 統籌：即時問答 ----------
/**
 * 等待使用者回答的項目，依詢問順序排列。D1／D2 是 AI 已先行的決定，等到該 Module 要核准 Gate 或已無任務時才一起問。
 * waiting：該 Module 還有執行中的任務，現在回答會與子代理同時修改 manifest，等它結束再問。
 */
function openItems(plan, decs) {
  const map = taskMapOf(plan), all = [...decs.values()], items = [];
  const running = new Set(plan.tasks.filter(t => t.status === 'RUNNING').map(t => t.module));
  const ref = d => decRef(plan, d);
  const push = (kind, module, keys, data) => items.push({kind, module, keys, waiting: running.has(module), ...data});
  const decData = d => ({task: d.task, level: d.level, question: d.question, decision: d.decision === '—' ? '' : d.decision, options: d.options, evidence: d.evidence, ids: d.ids, stages: d.stages});
  const back = id => { const t = map.get(id); return {hint: returnHint(plan, t), returnable: returnable(plan, t).map(x => x.stage)}; };
  const deferred = all.filter(d => d.status === 'DEFERRED').sort((a, b) => b.level.localeCompare(a.level));
  for (const d of deferred) { const b = back(d.task); push('DECISION', d.module, [ref(d)], {...decData(d), returnable: b.returnable, answer: `決定的內容${b.hint}`}); }
  for (const t of plan.tasks) if (['BLOCKED', 'FAILED'].includes(t.status) && !deferred.some(d => d.task === t.id))
    push('STUCK', t.module, [t.id], {task: t.id, stage: t.stage, status: t.status, question: t.note, returnable: back(t.id).returnable, answer: `RETRY | RETRY: <指示>${back(t.id).hint}`});
  const gates = plan.tasks.filter(t => t.status === 'PROVISIONAL' && t.gate);
  for (const m of plan.modules) {
    if (!gates.some(t => t.module === m) && plan.tasks.some(t => t.module === m && ['TODO', 'RUNNING'].includes(t.status))) continue;
    const auto = all.filter(d => d.module === m && d.status === 'AUTO');
    for (const d of auto.filter(d => d.level === 'D2')) push('CONFIRM', m, [ref(d)], {...decData(d), answer: 'ACCEPT | OVERRIDE: <新決定>'});
    const d1 = auto.filter(d => d.level === 'D1');
    if (d1.length) push('CONFIRM_BATCH', m, d1.map(ref), {decisions: d1.map(d => ({key: ref(d), ...decData(d)})), answer: 'ACCEPT（全部 keys）；要推翻的另以 OVERRIDE: <新決定> 回答'});
  }
  const gateData = t => ({task: t.id, stage: t.stage, skill: t.skill, summary: t.summary, changed: t.changed || [], isolated: t.executed !== 'INLINE', returnable: back(t.id).returnable, answer: `APPROVE | CHANGES: <要修改的地方>${back(t.id).hint}`});
  if (!byPhase(plan)) {
    for (const t of gates) if (depsOf(plan, t, map).every(d => d.status === 'DONE')) push('GATE', t.module, [t.id], gateData(t));
    return items;
  }
  // 依工作段派工：整段做完才問，同一段的 Gate 一次核准
  for (const m of plan.modules) for (const s of SEGMENTS) {
    const seg = plan.tasks.filter(t => t.module === m && segmentOf(t.stage) === s), mine = gates.filter(t => seg.includes(t));
    if (!mine.length || seg.some(t => ['TODO', 'RUNNING'].includes(t.status))) continue;
    if (!upstream(plan, mine[0], map).every(d => d.status === 'DONE' || seg.includes(d))) continue;
    const last = mine.at(-1), data = gateData(last);
    push('GATE', m, mine.map(t => t.id), mine.length === 1 ? data : {...data, segment: s, summary: mine.map(t => `${t.stage}：${t.summary || '—'}`).join('；'),
      changed: [...new Set(seg.flatMap(t => t.changed || []))], isolated: seg.every(t => t.executed !== 'INLINE'),
      gates: mine.map(t => ({key: t.id, stage: t.stage, skill: t.skill, summary: t.summary})),
      answer: `全部核准：answer ${mine.map(t => t.id).join(' ')} --value APPROVE；要修改時只回答該任務 CHANGES: <說明>，或 RETURN <Stage>: <指示>`});
  }
  return items;
}
/** 還有問題或 Gate 沒有回答的 Module：統籌不再往下派工 */
const gateHolds = (plan, t) => t.status === 'PROVISIONAL' && t.gate
  && !(byPhase(plan) && plan.tasks.some(x => x.module === t.module && x.status === 'TODO' && segmentOf(x.stage) === segmentOf(t.stage)));
const heldModules = (plan, decs) => new Set([...plan.tasks.filter(t => ['BLOCKED', 'FAILED', 'DEFERRED'].includes(t.status) || gateHolds(plan, t)).map(t => t.module),
  ...[...decs.values()].filter(d => d.status === 'DEFERRED').map(d => d.module)]);

/** 自動駕駛留下的審查包：沒有填寫時改名保留並由統籌接手；已填寫的要先套用，不可丟掉 */
function takeOverPacket(project, plan) {
  if (plan.state === 'STOPPED') { plan.state = 'ACTIVE'; plan.stop_reason = null; savePlan(project, plan); return; }
  if (plan.state !== 'WAITING_REVIEW') return;
  const p = path.join(runDir(project, plan.run), 'review-packet.md'), text = readText(p);
  if (text !== null) {
    if (Object.keys(readAnswers(text)).length) fail('review-packet.md 已有填寫的回覆，請先執行 apply-review');
    fs.renameSync(p, path.join(runDir(project, plan.run), `review-packet-${runId()}.superseded.md`));
  }
  plan.state = 'ACTIVE';
  plan.stop_reason = null;
  savePlan(project, plan);
  journal(project, plan, 'take-over');
}

/** 任務修改過的 Module 文件中仍未確認的位置（只回報位置，不判斷）；讓使用者核准前知道還有什麼沒確認 */
const UNRESOLVED = /\b(?:UNKNOWN|REVIEW_REQUIRED|CONFLICT)\b/;
function unresolvedIn(project, t) {
  const root = path.join('modules', t.module) + path.sep, out = [];
  for (const f of new Set((t.changed || []).map(x => path.normalize(x)))) {
    if (!f.startsWith(root) || !f.endsWith('.md') || f.startsWith(path.join(root, 'decisions'))) continue;
    (readText(path.join(project, f)) || '').split(/\r?\n/).forEach((l, i) => { if (UNRESOLVED.test(l)) out.push({at: `${posix(f)}:${i + 1}`, text: l.trim().slice(0, 160)}); });
  }
  return {count: out.length, items: out.slice(0, 8)};
}

export const GROUP_MAX = {DECISION: 4, CONFIRM: 8};
/** 合併成一次詢問的題組：同一個任務的 DECISION（D4 永遠單獨問）、同一個 Module 的 CONFIRM；其他種類一項一組 */
function groupItems(list) {
  const groups = [];
  for (const it of list) {
    const max = it.level === 'D4' ? 1 : GROUP_MAX[it.kind];
    if (!max) { groups.push(it); continue; }
    const {kind, module, keys, waiting, returnable: back, answer: how, ...data} = it, entry = {key: keys[0], ...data};
    const g = max > 1 && groups.find(x => x.kind === kind && x.module === module && x.level !== 'D4' && x.items.length < max && (kind !== 'DECISION' || x.task === it.task));
    if (g) { g.items.push(entry); g.keys.push(keys[0]); continue; }
    groups.push({kind, module, ...(kind === 'DECISION' ? {task: it.task, level: it.level, returnable: back} : {}), keys: [...keys], waiting, items: [entry], answer: how});
  }
  for (const g of groups) if (g.items?.length > 1)
    g.answer = g.kind === 'DECISION' ? `每題各自回答，可以只答一部分：--set "<代號>=<${g.answer}>"` : '接受的列出代號並用 --value ACCEPT；要推翻的用 --set "<代號>=OVERRIDE: <新決定>"';
  return groups;
}
/** skip：使用者說晚點再回答的代號，這次先跳過以取得下一組；唯讀，不改變它們的狀態，也不會讓該 Module 往下派工 */
export function questions(project, skip = []) {
  const plan = requireRun(project);
  const items = openItems(plan, runDecisions(project, plan)), ready1 = items.filter(x => !x.waiting);
  const open = ready1.filter(x => !x.keys.some(k => skip.includes(k))), now1 = groupItems(open);
  if (now1[0]?.kind === 'GATE') {
    const t = taskOf(plan, now1[0].task);
    now1[0].unresolved = unresolvedIn(project, {module: t.module, changed: now1[0].changed});
    now1[0].approves = approvals(draftRows(project, t.module, filesUpTo(t.stage)));
  }
  return {run: plan.run, question: now1[0] || null, remaining: Math.max(0, now1.length - 1), waiting: items.length - ready1.length, ...(skip.length ? {skipped: ready1.length - open.length} : {})};
}

/** 統籌的下一步：action 為 DISPATCH、ASK、WAIT、DONE、NO_AGENT 或 STOP */
export function nextInteractive(project) {
  return locked(project, () => {
    const plan = requireRun(project);
    const {policy, stop} = checkPolicy(project, plan);
    const out = (action, extra = {}) => ({run: plan.run, action, execution: plan.execution || 'AGENT', tasks: [], questions: 0, running: plan.tasks.filter(t => t.status === 'RUNNING').map(t => t.id), ...extra});
    if (stop) return out('STOP', {reason: stop});
    if (plan.state === 'NO_AGENT') return out('NO_AGENT', {reason: NO_AGENT_REASON(plan)});
    takeOverPacket(project, plan);
    const decs = runDecisions(project, plan), items = openItems(plan, decs), ask = items.filter(x => !x.waiting).length;
    // 交接點：累積派工達 checkpoint_every 且沒有執行中的任務時提醒一次；一直等不到空檔（達兩倍）時先不派新的
    const every = isInline(plan) ? 0 : policy.checkpoint_every, count = plan.since_checkpoint || 0, busy = plan.tasks.some(t => t.status === 'RUNNING');
    const drain = every > 0 && busy && count >= every * 2;
    const tasks = drain ? [] : runnable(plan, policy, heldModules(plan, decs)).map(t => taskInfo(plan, t));
    const pause = () => {
      if (!every || busy || count < every) return {};
      plan.since_checkpoint = 0;
      savePlan(project, plan, {policy, decs});
      journal(project, plan, 'checkpoint', {dispatched: count});
      return {checkpoint: CHECKPOINT('/adf-coordinator')};
    };
    if (tasks.length) return out('DISPATCH', {tasks, questions: ask, ...hintOf(plan), ...pause()});
    if (ask) return out('ASK', {questions: ask, ...pause()});
    if (busy) return out('WAIT', drain ? {reason: `已連續派工 ${count} 次，等執行中的任務結束後先交接，再派新任務`} : {});
    if (plan.tasks.every(t => t.status === 'DONE')) {
      return out('DONE', {reason: '全部任務完成；接著由 Human 執行 adf-acceptance-checklist 與 adf-development-complete', ...finishRun(project, plan, {policy, decs})});
    }
    return out('STOP', {reason: '沒有可執行的任務，也沒有待回答的問題；請以 status 檢查'});
  });
}

/** 一次回答多項時，寫入前先檢查每一項；有錯就回傳原因，全部不套用 */
function answerError(plan, it, key, v) {
  if (!['DECISION', 'CONFIRM', 'CONFIRM_BATCH'].includes(it.kind) || it.level === 'D4') return `${key} 要單獨回答（Gate、阻擋、失敗與 D4 一次只能回答一項）`;
  if (it.kind !== 'DECISION') return v === 'ACCEPT' || /^OVERRIDE\s*:\s*\S/.test(v) ? null : `${key} 的回覆必須是 ACCEPT 或 OVERRIDE: <新決定>`;
  return isReturn(v) ? parseReturn(plan, taskOf(plan, it.task), v).error && `${key}：${parseReturn(plan, taskOf(plan, it.task), v).error}` : null;
}
/**
 * 即時寫回使用者的答案，規則與 apply-review 相同。keys 共用 value；sets 為 [代號, 答案] 各自回答，兩者可並用（「全部接受，除了…」）。
 * 一次多項只限同一個 Module 的決策；高風險決策必須各自回答，不能共用 value。
 */
export function answer(project, keys, value, sets = []) {
  return locked(project, () => {
    const plan = requireRun(project), shared = String(value ?? '').trim();
    if ((!keys?.length && !sets.length) || !!keys?.length !== !!shared) fail('answer 需要代號與 --value，或 --set "<代號>=<答案>"');
    const entries = [...(keys || []).map(k => [k, shared]), ...sets.map(([k, x]) => [String(k).trim(), String(x ?? '').trim()])];
    const dup = entries.find(([k], i) => entries.findIndex(([x]) => x === k) !== i);
    if (dup) fail(`${dup[0]} 重複回答`);
    if (entries.some(([k, x]) => !k || !x)) fail('--set 的格式是 "<代號>=<答案>"，兩邊都不可空白');
    const {stop} = checkPolicy(project, plan);
    if (stop) fail(stop);
    takeOverPacket(project, plan);
    const items = openItems(plan, runDecisions(project, plan));
    const found = new Map(entries.map(([k]) => [k, items.find(x => x.keys.includes(k))]));
    const oneGate = shared === 'APPROVE' && !sets.length && found.get(keys?.[0])?.kind === 'GATE' && keys.every(k => found.get(keys[0]).keys.includes(k));
    if (keys?.length > 1 && !oneGate && !(shared === 'ACCEPT' && keys.every(k => !found.get(k) || ['CONFIRM', 'CONFIRM_BATCH'].includes(found.get(k).kind))))
      fail('共用同一個 --value 時一次只能回答一項；只有 D1、D2 決策可以整批 ACCEPT，其他用 --set 各自回答');
    for (const [k, v] of entries) {
      const it = found.get(k);
      if (!it) fail(`${k} 不在目前待回答的項目中（以 questions 查看）`);
      if (it.waiting) fail(`${it.module} 還有執行中的任務，等它 record 後再回答 ${k}`);
      if (it.kind === 'DECISION' && /^(ACCEPT|APPROVE|RETRY|OK)$/i.test(v)) fail(`${k} 需要寫出決定的內容，不能只寫 ${v}`);
    }
    if (entries.length > 1 && !oneGate) {
      if (new Set([...found.values()].map(x => x.module)).size > 1) fail('一次只能回答同一個 Module 的決策');
      const errors = entries.map(([k, v]) => answerError(plan, found.get(k), k, v)).filter(Boolean);
      if (errors.length) fail(`全部未套用：${errors.join('；')}`);
    }
    const {applied, problems, policy, decs} = applyMap(project, plan, Object.fromEntries(entries));
    if (plan.state !== 'NO_AGENT') { plan.state = 'ACTIVE'; plan.stop_reason = null; }
    savePlan(project, plan, {policy, decs});
    journal(project, plan, 'answer', {answers: Object.fromEntries(entries), applied, problems});
    return {run: plan.run, applied, problems};
  });
}

// ---------- 開不了子代理 ----------
/** 子代理沒有開成：任務退回待辦且不算失敗，run 停在 NO_AGENT 等使用者選擇 */
export function undispatch(project, ids, reason) {
  return locked(project, () => {
    const plan = requireRun(project);
    if (!reason) fail('undispatch 需要 --reason');
    if (isInline(plan)) fail('目前已是在同一個 session 執行，沒有派發中的子代理');
    if (plan.state === 'WAITING_REVIEW') fail('審查包等待 Human 回覆，目前沒有派發中的任務');
    const tasks = ids.map(id => currentOf(plan, id));
    for (const t of tasks) {
      if (t.status !== 'RUNNING') fail(`${t.id} 的狀態是 ${t.status}，只能退回 RUNNING 的任務`);
      if (parseReport(readText(handoffPath(project, plan, t.lead || t.id))).report) fail(`${t.id} 已有回報，請執行 record`);
    }
    for (const t of tasks) {
      t.status = 'TODO'; t.attempts_started = Math.max(0, (t.attempts_started || 1) - 1); delete t.executed;
      if (t.lead) { const lead = t.lead; for (const x of plan.tasks) if (x.lead === lead) { delete x.lead; delete x.bundle; } }
    }
    plan.since_checkpoint = Math.max(0, (plan.since_checkpoint || 0) - tasks.length);
    plan.state = 'NO_AGENT';
    plan.stop_reason = String(reason);
    savePlan(project, plan);
    journal(project, plan, 'undispatch', {tasks: ids, reason});
    return {run: plan.run, state: plan.state, tasks: ids, running: plan.tasks.filter(t => t.status === 'RUNNING').map(t => t.id), reason: NO_AGENT_REASON(plan)};
  });
}
/** 使用者的選擇：agent（再試一次／恢復派工）或 inline（同意在同一個 session 執行，只對這個 run 有效） */
export function setExecution(project, mode, by) {
  return locked(project, () => {
    const plan = requireRun(project);
    if (!['agent', 'inline'].includes(mode)) fail('execution 必須是 agent 或 inline');
    const running = plan.tasks.filter(t => t.status === 'RUNNING').map(t => t.id);
    if (mode === 'inline') {
      if (!by) fail('execution inline 需要 --by（同意的使用者）；不可自行決定');
      if (plan.state !== 'NO_AGENT') fail('只有開不了子代理時（先執行 undispatch）才能改為在同一個 session 執行');
    }
    if (running.length && (mode === 'inline' || isInline(plan))) fail(`${running.join('、')} 仍在執行，結束並 record 後才能切換，避免兩邊同時修改`);
    plan.execution = mode === 'inline' ? 'INLINE' : 'AGENT';
    if (mode === 'inline') plan.inline = {by: String(by), at: now()};
    if (plan.state === 'NO_AGENT') { plan.state = 'ACTIVE'; plan.stop_reason = null; }
    savePlan(project, plan);
    journal(project, plan, 'execution', {mode: plan.execution, by: by || null});
    return {run: plan.run, execution: plan.execution, state: plan.state};
  });
}

// ---------- CLI ----------
function parseArgs(argv) {
  const out = {_: [], module: [], constraint: [], set: [], skip: []};
  const flags = new Set(['json', 'conflict', 'changes-behavior', 'interactive', 'dispatch', 'then-next', 'needs-approval']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const k = a.slice(2);
    if (flags.has(k)) { out[k.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = true; continue; }
    const v = argv[++i];
    if (v === undefined) fail(`${a} 需要值`);
    if (['module', 'constraint', 'set', 'skip'].includes(k)) out[k].push(v); else out[k] = v;
  }
  return out;
}

/** 直接為可執行的任務產生交接檔，調度者少一次往返 */
function dispatch(project, result) {
  if (result.checkpoint) return result; // 先讓使用者決定是否交接；選擇繼續後再取一次才派工
  for (const t of result.tasks) t.models = handoff(project, t.id).models;
  return result;
}
function nextStep(project, interactive) {
  return dispatch(project, interactive ? nextInteractive(project) : next(project));
}
const stepText = n => [n.action || (n.stop ? '停止' : n.done ? '完成' : '可派工'), n.reason || '', ...n.tasks.map(t => `${t.id} ${t.module}／${(t.stages || [t.stage]).join('、')} ${t.handoff}`),
  n.questions ? `待回答 ${n.questions} 項` : '', n.checkpoint || ''].filter(Boolean).join('\n');
const stepCode = n => (n.stop || ['STOP', 'NO_AGENT'].includes(n.action) ? 3 : 0);

function print(result, json, text) {
  if (json) console.log(JSON.stringify(result, null, 2));
  else console.log(text(result));
}

export function main(argv) {
  const [cmd, projectArg, ...rest] = argv;
  const usage = 'usage: autopilot.mjs <start|status|next|handoff|decide|stage-done|record|packet|apply-review|questions|answer|constraint|undispatch|execution> <project> [...]';
  if (!cmd || !projectArg) fail(usage);
  const a = parseArgs(rest);
  const project = path.resolve(projectArg);
  if (!fs.existsSync(path.join(project, 'modules'))) fail(`找不到 ${projectArg}/modules`);
  switch (cmd) {
    case 'start': { const plan = start(project, {goal: a.goal, modules: a.module, constraints: a.constraint}); print(plan, a.json, r => (r.tasks.length ? `已建立 ${r.run}：${r.tasks.length} 個任務\n${readText(path.join(runDir(project, r.run), 'progress.md')) ?? ''}` : '沒有待辦的 Stage，未建立 run')); return 0; }
    case 'status': { const s = status(project); print(s, a.json, r => (r.run ? r.progress_text : '沒有自動駕駛紀錄')); return 0; }
    case 'stage-done': { if (!a._.length) fail('stage-done 需要任務 ID'); const r = stageDone(project, a._[0], a); print(r, a.json, x => (x.failure ? `未通過：${x.failure}` : x.continue ? `繼續 ${x.continue}` : `停止：${x.stop}`)); return r.failure ? 3 : 0; }
    case 'next': if (a.dispatch) { const n = nextStep(project, a.interactive); print(n, a.json, stepText); return stepCode(n); } else if (a.interactive) {
      const n = nextInteractive(project);
      print(n, a.json, r => `${r.action}${r.reason ? `：${r.reason}` : ''}${r.tasks.map(t => `\n${t.id} ${t.module}／${t.stage}（${t.skill}）`).join('')}${r.questions ? `\n待回答 ${r.questions} 項` : ''}${r.checkpoint ? `\n${r.checkpoint}` : ''}`);
      return ['STOP', 'NO_AGENT'].includes(n.action) ? 3 : 0;
    } else { const n = next(project); print(n, a.json, r => (r.stop ? `停止：${r.reason}` : r.done ? r.reason : r.tasks.map(t => `${t.id} ${t.module}／${t.stage}（${t.skill}）`).join('\n'))); return n.stop ? 3 : 0; }
    case 'handoff': {
      if (!a._.length) fail('handoff 需要任務 ID');
      if (a._.length === 1) { const h = handoff(project, a._[0]); print(h, a.json, r => r.handoff); return 0; }
      const {run, list} = locked(project, () => {
        const plan = requireRun(project), policyInfo = checkPolicy(project, plan), runCache = createRunCache();
        const list = a._.map(id => handoff(project, id, {plan, policyInfo, runCache, deferSave: true}));
        savePlan(project, plan, {policy: policyInfo.policy});
        return {run: plan.run, list};
      });
      print({run, handoffs: list}, a.json, r => r.handoffs.map(x => x.handoff).join('\n'));
      return 0;
    }
    case 'decide': { const d = decide(project, a); print(d, a.json, r => `${r.id} ${r.level} ${r.status}${r.upgraded.length ? `（升級：${r.upgraded.join('；')}）` : ''}\n${r.instruction}`); return d.level === 'D4' ? 3 : 0; }
    case 'record': {
      if (!a._.length) fail('record 需要任務 ID');
      if (a.thenNext) {
        const records = a._.map(id => record(project, id, a.interactive ? {interactive: true} : null));
        const n = nextStep(project, a.interactive);
        print({run: n.run, records, next: n}, a.json, r => [...r.records.map(x => `${x.task} → ${x.status}${x.failure ? `（${x.failure}）` : ''}${x.notice ? `\n${x.notice}` : ''}`), stepText(r.next)].join('\n'));
        return stepCode(n);
      }
      if (a._.length === 1) { const r = record(project, a._[0], a.interactive ? {interactive: true} : null); print(r, a.json, x => `${x.task} → ${x.status}${x.failure ? `（${x.failure}）` : ''}${x.stop ? `\n停止：${x.reason}` : ''}`); return r.stop ? 3 : 0; }
      const {run, list} = locked(project, () => {
        const plan = requireRun(project), {policy} = loadPolicy(project), allDecs = runDecisions(project, plan), runCache = createRunCache();
        const list = a._.map(id => record(project, id, {plan, policy, allDecs, runCache, interactive: a.interactive, deferSave: true}));
        savePlan(project, plan, {policy, decs: allDecs});
        dropHandoffs(project, plan, list.filter(x => !x.failure).map(x => x.task));
        return {run: plan.run, list};
      });
      const anyStop = list.some(x => x.stop);
      print({run, records: list, stop: anyStop}, a.json, r => r.records.map(x => `${x.task} → ${x.status}${x.failure ? `（${x.failure}）` : ''}${x.stop ? `\n停止：${x.reason}` : ''}`).join('\n'));
      return anyStop ? 3 : 0;
    }
    case 'packet': { const r = packet(project); print(r, a.json, x => `${x.packet}\n${x.checkpoint}`); return 3; }
    case 'apply-review': { const r = applyReview(project); print(r, a.json, x => [...x.applied, ...x.problems.map(p => `未套用：${p}`), x.next].join('\n')); return 0; }
    case 'questions': { const q = questions(project, a.skip); print(q, a.json, x => (x.question ? `${x.question.kind} ${x.question.items ? x.question.items.map(i => `\n- ${i.key}（${i.level}）${i.question}`).join('') : `${x.question.keys.join('、')}：${x.question.question || x.question.summary || ''}`}\n回答：${x.question.answer}\n之後還有 ${x.remaining} 組` : `目前沒有${x.skipped ? '其他' : ''}待回答的問題`) + (x.waiting ? `（另有 ${x.waiting} 項等執行中的任務結束）` : '')); return 0; }
    case 'answer': { const r = answer(project, a._, a.value, a.set.map(s => { const i = s.indexOf('='); return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)]; })); print(r, a.json, x => [...x.applied, ...x.problems.map(p => `未套用：${p}`)].join('\n')); return r.problems.length ? 3 : 0; }
    case 'constraint': { const r = constraint(project, {action: a._[0], value: a._[1], scope: a.scope}); print(r, a.json, x => x.constraints.map(c => `${c.id}（${c.scope}）${c.text}`).join('\n') || '沒有使用者約定'); return 0; }
    case 'undispatch': { const r = undispatch(project, a._, a.reason); print(r, a.json, x => x.reason); return 3; }
    case 'execution': { const r = setExecution(project, a._[0], a.by); print(r, a.json, x => `執行方式：${x.execution}`); return 0; }
    default: fail(usage);
  }
}

const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && isMain()) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) { console.error(e instanceof ToolError ? e.message : e.stack); process.exitCode = 2; }
}
