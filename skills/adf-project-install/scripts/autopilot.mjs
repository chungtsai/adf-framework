#!/usr/bin/env node
// ADF 自動駕駛（adf-autopilot）的狀態機：把 Module 的待辦 Stage 拆成任務、依相依與先行深度排出可執行任務、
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
//   node autopilot.mjs packet  <project> [--json]
//   node autopilot.mjs apply-review <project> [--json]
// exit code：0 完成；3 需要 Human（停止條件成立、沒有可執行任務、D4）；2 工具無法執行（參數、找不到專案或 run、格式錯誤）
// 寫入範圍：.adf/autopilot/（plan.json、progress.md、journal.jsonl、handoff/、review-packet.md）、
//           Module 的 decisions/<work_item.id>.md 與 manifest.yaml 的 status.*（provisional／done／pending）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {checkModule, parseYaml} from './module-check.mjs';
import {STAGES} from './report.mjs';
import {readDecisionFiles, appendDecision, updateDecision, decisionFile, splitList, LEVELS} from './decisions.mjs';
import {GLOSSARY_FILE} from './glossary.mjs';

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
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const get = (o, p) => p.split('.').reduce((x, k) => (isObj(x) ? x[k] : undefined), o);
const now = () => new Date().toISOString();
const sha = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const readText = p => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const posix = p => p.split(path.sep).join('/');

export class ToolError extends Error {}
const fail = msg => { throw new ToolError(msg); };

// ---------- policy ----------
export function loadPolicy(project) {
  const p = path.join(project, AP_DIR, 'policy.yaml');
  const text = readText(p);
  if (text === null) return {policy: structuredClone(DEFAULT_POLICY), hash: 'default'};
  let y;
  try { y = parseYaml(text) || {}; } catch (e) { fail(`policy.yaml 無法解析：${e.message}`); }
  const policy = {...structuredClone(DEFAULT_POLICY), ...y, auto_decide: {...DEFAULT_POLICY.auto_decide, ...(isObj(y.auto_decide) ? y.auto_decide : {})}};
  if (!['batch', 'stage'].includes(policy.gate_mode)) fail(`policy.yaml 的 gate_mode 必須是 batch 或 stage（目前：${policy.gate_mode}）`);
  for (const k of ['max_affected_ids', 'provisional_depth', 'parallel', 'retry', 'compact_every'])
    if (!Number.isInteger(policy[k]) || policy[k] < 0) fail(`policy.yaml 的 ${k} 必須是 0 以上的整數`);
  if (policy.parallel < 1 || policy.retry < 1) fail('policy.yaml 的 parallel 與 retry 至少為 1');
  if (policy.gate_mode === 'stage') policy.provisional_depth = 0;
  policy.stop_on = Array.isArray(policy.stop_on) ? policy.stop_on : [];
  policy.learned_overrides = Array.isArray(policy.learned_overrides) ? policy.learned_overrides.map(String) : [];
  return {policy, hash: sha(text)};
}

function addLearnedOverride(project, category) {
  const p = path.join(project, AP_DIR, 'policy.yaml');
  fs.mkdirSync(path.dirname(p), {recursive: true});
  let text = readText(p) ?? POLICY_TEMPLATE;
  const {policy} = loadPolicy(project);
  if (policy.learned_overrides.includes(category)) return;
  const list = [...policy.learned_overrides, category];
  const lines = text.split('\n');
  const at = lines.findIndex(l => /^learned_overrides:/.test(l));
  const flow = `learned_overrides: [${list.map(x => JSON.stringify(x)).join(', ')}]`;
  if (at < 0) lines.push(flow);
  else { let end = at + 1; while (end < lines.length && /^\s+-\s/.test(lines[end])) end++; lines.splice(at, end - at, flow); }
  text = lines.join('\n');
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
function setStage(project, id, stage, value) {
  const {text, file} = readManifest(project, id);
  fs.writeFileSync(file, setYamlScalar(text, manifestKey(stage), value));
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
function requireRun(project) { return activeRun(project) || fail('沒有進行中的自動駕駛（先執行 start）'); }

function journal(project, plan, event, data = {}) {
  fs.appendFileSync(path.join(runDir(project, plan.run), 'journal.jsonl'), JSON.stringify({at: now(), event, ...data}) + '\n');
}
function savePlan(project, plan) {
  const d = runDir(project, plan.run);
  fs.mkdirSync(d, {recursive: true});
  fs.writeFileSync(path.join(d, 'plan.json'), JSON.stringify(plan, null, 2) + '\n');
  fs.writeFileSync(path.join(d, 'progress.md'), renderProgress(project, plan));
}

const taskOf = (plan, id) => plan.tasks.find(t => t.id === id) || fail(`run ${plan.run} 沒有任務 ${id}`);
const depsOf = (plan, t) => t.depends_on.map(d => taskOf(plan, d));
function upstream(plan, t) {
  const out = [];
  const walk = x => { for (const d of depsOf(plan, x)) { out.push(d); walk(d); } };
  walk(t);
  return out;
}
const downstream = (plan, t) => plan.tasks.filter(x => upstream(plan, x).includes(t));

export function runId(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

export function start(project, {goal, modules, date} = {}) {
  if (!goal) fail('start 需要 --goal');
  if (!modules?.length) fail('start 需要至少一個 --module');
  const cur = activeRun(project);
  if (cur) fail(`已有進行中的自動駕駛 ${cur.run}（${cur.state}）；續跑請執行 status／next，或先處理其審查包`);
  const {hash} = loadPolicy(project);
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
  const plan = {tool: 'adf-autopilot', format: FORMAT, run, goal, created: now(), policy_hash: hash, state: tasks.length ? 'ACTIVE' : 'DONE', stop_reason: null, modules, tasks};
  savePlan(project, plan);
  journal(project, plan, 'start', {goal, modules, tasks: tasks.length});
  return plan;
}

// ---------- next ----------
function decisionsByTask(project, plan) {
  const out = new Map();
  for (const id of plan.modules) for (const {workItem, parsed} of readDecisionFiles(moduleDir(project, id)))
    for (const r of parsed.rows) out.set(r.v.id, {...r.v, module: id, workItem});
  return out;
}

/** 相依與先行深度是否允許執行（不看並行上限） */
export function ready(plan, t, policy) {
  if (!depsOf(plan, t).every(d => ['DONE', 'PROVISIONAL'].includes(d.status))) return false;
  return upstream(plan, t).filter(d => d.status === 'PROVISIONAL').length <= policy.provisional_depth;
}

export function runnable(plan, policy) {
  const running = plan.tasks.filter(t => t.status === 'RUNNING');
  const busy = new Set(running.map(t => t.module));
  const out = [];
  for (const t of plan.tasks) {
    if (t.status !== 'TODO' || busy.has(t.module) || !ready(plan, t, policy)) continue;
    out.push(t);
    busy.add(t.module);
  }
  return out.slice(0, Math.max(0, policy.parallel - running.length));
}

function checkPolicy(project, plan) {
  const {policy, hash} = loadPolicy(project);
  if (hash !== plan.policy_hash) return {policy, stop: 'policy.yaml 在執行中被修改；請 Human 確認後以 apply-review 或重新 start 繼續'};
  return {policy, stop: null};
}

function stopState(project, plan, policy) {
  const d4 = [...decisionsByTask(project, plan).values()].filter(d => d.level === 'D4' && d.status === 'DEFERRED' && plan.tasks.some(t => t.id === d.task));
  if (policy.stop_on.includes('D4') && (d4.length || plan.tasks.some(t => t.status === 'BLOCKED')))
    return 'D4：有不可回復的動作或阻擋事項待 Human 確認';
  const pending = plan.tasks.filter(t => ['TODO', 'RUNNING'].includes(t.status));
  if (!pending.length) return plan.tasks.every(t => t.status === 'DONE') ? null : '沒有可執行的任務：等待 Human 審查';
  if (!pending.some(t => t.status === 'RUNNING') && !runnable(plan, policy).length) return '沒有可執行的任務：剩餘任務等待上游核准或 Human 決定';
  return null;
}

export function next(project) {
  const plan = requireRun(project);
  const {policy, stop} = checkPolicy(project, plan);
  if (stop) return {run: plan.run, tasks: [], stop: true, reason: stop};
  if (plan.state === 'WAITING_REVIEW') return {run: plan.run, tasks: [], stop: true, reason: '審查包等待 Human 回覆（review-packet.md），回覆後執行 apply-review'};
  if (plan.tasks.length && plan.tasks.every(t => t.status === 'DONE')) {
    if (plan.state !== 'DONE') { plan.state = 'DONE'; savePlan(project, plan); journal(project, plan, 'done'); }
    return {run: plan.run, tasks: [], stop: false, done: true, reason: '全部任務完成；接著由 Human 執行 adf-acceptance-checklist 與 adf-development-complete'};
  }
  const reason = stopState(project, plan, policy);
  if (reason) return {run: plan.run, tasks: [], stop: true, reason};
  return {run: plan.run, stop: false, tasks: runnable(plan, policy).map(t => ({id: t.id, module: t.module, stage: t.stage, skill: t.skill,
    handoff: posix(path.join(AP_DIR, 'runs', plan.run, 'handoff', `${t.id}.md`))}))};
}

// ---------- handoff ----------
const ARTIFACTS = ['manifest.yaml', 'specification.md', 'spec/requirements.md', 'analysis/legacy-behavior.md', 'spec/rules.md', 'spec/standards.md',
  'design/design.md', 'verification/functional-scenarios.md', 'verification/test-cases.md', 'verification/comparison.md', 'verification/traceability.md'];

export function handoff(project, taskId) {
  const plan = requireRun(project);
  const t = taskOf(plan, taskId);
  if (!['TODO', 'RUNNING'].includes(t.status)) fail(`${t.id} 的狀態是 ${t.status}，不能派發`);
  const {policy, stop} = checkPolicy(project, plan);
  if (stop) fail(stop);
  if (plan.state === 'WAITING_REVIEW') fail('審查包等待 Human 回覆，回覆並執行 apply-review 後才能派發');
  if (!ready(plan, t, policy)) fail(`${t.id} 的上游尚未完成或超過先行深度（provisional_depth: ${policy.provisional_depth}），不能派發`);
  if (t.status === 'TODO' && plan.tasks.some(x => x.status === 'RUNNING' && x.module === t.module)) fail(`${t.module} 已有執行中的任務，同一個 Module 一次只跑一個任務`);
  const dir = moduleDir(project, t.module);
  const inputs = ARTIFACTS.filter(f => fs.existsSync(path.join(dir, f))).map(f => `- modules/${t.module}/${f}`);
  if (fs.existsSync(path.join(project, GLOSSARY_FILE))) inputs.unshift(`- ${GLOSSARY_FILE}（專案通用語言：先讀適用本 Module 的術語，產出與決策一律使用標準術語）`);
  const dec = decisionFile(t.work_item);
  if (fs.existsSync(path.join(dir, dec))) inputs.push(`- modules/${t.module}/${dec}（本 Work Item 已有的決策，沿用不重複決定）`);
  const provisional = upstream(plan, t).filter(d => d.status === 'PROVISIONAL').map(d => `${d.id}（${d.stage}）`);
  const cli = 'node <Skill 目錄>/adf-project-install/scripts/autopilot.mjs';
  let errs = null;
  try { errs = checkModule(dir, {project, git: false}).summary.error; } catch { errs = null; }
  t.errors_before = errs;
  const body = `# ${t.id} ${t.module}／${t.stage}（${t.skill}）

> 自動駕駛 run ${plan.run}。只依本檔工作，不假設任何對話上下文；產出寫入 Module 檔案，回覆只給回報區塊。

## 目標
${plan.goal}

本任務：依 \`${t.skill}\` 的 SKILL.md 完成 Module \`${t.module}\`（Work Item \`${t.work_item}\`）的 \`${t.stage}\` Stage。${t.note ? `\n\n**本次重做原因（Human 回覆）**：${t.note}` : ''}

## 輸入（只讀這些與 Skill 指定的資源）
${inputs.join('\n') || '- （Module 尚無 Artifact）'}
${provisional.length ? `\n上游尚未經 Human 核准（先行）：${provisional.join('、')}。以其內容為準繼續，不得把上游標為 APPROVED。\n` : ''}
## 決策規則（policy：${AP_DIR}/policy.yaml）
遇到 \`UNKNOWN\`、\`REVIEW_REQUIRED\`、\`CONFLICT\` 或缺資料時，**不要問 Human**，依 Risk 分級後登記決策：

\`\`\`bash
${cli} decide <project> --task ${t.id} --level <D1|D2|D3|D4> --question "<問題>" --decision "<推薦答案>" \\
  --options "<其他選項>" --evidence "<檔案:行號>" --ids "<受影響 ID>" --stages "<受影響 Stage>" [--category "<類別>"] [--conflict]
\`\`\`

- \`D1\`（LOW）、\`D2\`（MEDIUM）：工具回覆 \`AUTO\` 時採用該決定繼續，在受影響的 Artifact 列說明「依 DEC-xxx」。回覆 \`DEFERRED\` 時視同 D3。
- \`D3\`（HIGH：Security、Permission、金額、交易、刪除資料、關鍵 Business Rule、Migration Semantic Mismatch）：不決定，相關列標 \`REVIEW_REQUIRED\` 並引用 DEC，其他部分照常完成。
- \`D4\`（不可回復：刪除檔案或資料、推送、部署、寄送、修改 standards／hooks.md、WAIVED、E2E 豁免）：**不執行**，登記後立刻以 \`result: BLOCKED\` 回報。
- Evidence 互相衝突時加 \`--conflict\`（工具會升級）。\`D0\`（工具輸出就是答案，例如 module-check 指出的格式錯誤）直接處理，不登記。
- 能由 Evidence 證明的事不需要登記決策。

## 限制
- 只修改 \`modules/${t.module}/\`（與 Skill 明確要求的程式碼範圍）；遵守 core/invariants.md 與 Skill 的禁止事項。
- 專案 \`${GLOSSARY_FILE}\` 只新增或修改本 Module 使用的術語（一律 \`DRAFT\`）並記錄 \`${t.work_item}\` 的變更紀錄；不改其他 Module 的術語定義，有衝突時登記決策。
- Human Gate 不得標 \`APPROVED\`；需要 Human 核准的 Stage 完成時 Review 狀態標 \`READY_FOR_REVIEW\`。
- 依 core/invariants.md 執行專案 Hook；Hook exit 3（需要 Human）登記為 D3，exit 1 修正後重跑，仍失敗則 \`result: FAILED\`。
- manifest \`${manifestKey(t.stage)}\` 完成時設為 \`done\`（工具會依核准狀態改為 \`provisional\`）。

## 完成標準
- 本 Stage 依 Skill 的完成條件完成；\`module-check.mjs modules/${t.module} --json\` 的 ERROR 不比開始時多（開始時：${t.errors_before ?? '未知'} 個）。
- 所有自行決定的事項都已登記 DEC。

## 回報（完成後把下方 YAML 填好，保留標記；只寫回報，不貼完整產出）
${REPORT_MARKER}
\`\`\`yaml
result:            # DONE | BLOCKED | FAILED
needs_approval:    # true：本 Stage 需要 Human 核准（例如 Standards 有衝突、Expected 不確定）；其他留空
changed: []        # 修改的檔案（相對專案根目錄）
blocked_reason:    # BLOCKED／FAILED 時的原因與需要的決定
note:              # 一句話摘要（≤ 80 字）
\`\`\`
`;
  const p = path.join(runDir(project, plan.run), 'handoff', `${t.id}.md`);
  fs.mkdirSync(path.dirname(p), {recursive: true});
  fs.writeFileSync(p, body);
  t.status = 'RUNNING';
  t.attempts_started = (t.attempts_started || 0) + 1;
  savePlan(project, plan);
  journal(project, plan, 'handoff', {task: t.id, errors_before: errs});
  return {run: plan.run, task: t.id, handoff: posix(path.relative(project, p)), policy: {provisional_depth: policy.provisional_depth}};
}

// ---------- decide ----------
const bump = (level, steps = 1) => LEVELS[Math.min(LEVELS.indexOf(level) + steps, LEVELS.length - 1)];
export function decide(project, a) {
  const plan = requireRun(project);
  const t = taskOf(plan, a.task || fail('decide 需要 --task'));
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
  const m = text.slice(at).match(/```ya?ml\s*\n([\s\S]*?)```/);
  if (!m) return {error: '回報標記後沒有 YAML 區塊'};
  let y;
  try { y = parseYaml(m[1]) || {}; } catch (e) { return {error: `回報 YAML 無法解析：${e.message}`}; }
  if (!['DONE', 'BLOCKED', 'FAILED'].includes(y.result)) return {error: `result 必須是 DONE、BLOCKED 或 FAILED（目前：${y.result ?? '空白'}）`};
  return {report: y};
}

export function record(project, taskId) {
  const plan = requireRun(project);
  const t = taskOf(plan, taskId);
  if (t.status !== 'RUNNING') fail(`${t.id} 的狀態是 ${t.status}，只能登記 RUNNING 的任務（先執行 handoff）`);
  const {policy} = loadPolicy(project);
  const p = path.join(runDir(project, plan.run), 'handoff', `${t.id}.md`);
  const {report, error} = parseReport(readText(p));
  const decs = [...decisionsByTask(project, plan).values()].filter(d => d.task === t.id);
  t.decisions = [...new Set([...t.decisions, ...decs.map(d => d.id)])];
  let failure = error || null;
  let errorsAfter = null;
  if (!failure && report.result === 'DONE') {
    const {manifest} = readManifest(project, t.module);
    const raw = stageRaw(manifest, t.stage);
    if (!DONE_RAW.includes(raw) && raw !== 'provisional') failure = `回報 DONE，但 manifest ${manifestKey(t.stage)} 是 ${raw ?? '未填'}`;
    try { errorsAfter = checkModule(moduleDir(project, t.module), {project, git: false}).summary.error; } catch (e) { failure = failure || `module-check 無法執行：${e.message}`; }
    if (!failure && t.errors_before !== null && t.errors_before !== undefined && errorsAfter > t.errors_before)
      failure = `module-check 的 ERROR 由 ${t.errors_before} 增加為 ${errorsAfter}`;
  }
  if (!failure && report.result === 'FAILED') failure = report.blocked_reason || '子代理回報 FAILED';
  if (report && report.needs_approval === true) t.gate = true;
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
    const raw = stageRaw(readManifest(project, t.module).manifest, t.stage);
    if (raw !== 'not_applicable') setStage(project, t.module, t.stage, t.status === 'DONE' ? 'done' : t.status === 'PROVISIONAL' ? 'provisional' : 'pending');
    if (t.status !== 'DEFERRED') t.note = null;
  }
  const stop = stopState(project, plan, policy);
  if (stop && plan.state === 'ACTIVE' && !plan.tasks.some(x => x.status === 'RUNNING')) { plan.state = 'STOPPED'; plan.stop_reason = stop; }
  savePlan(project, plan);
  journal(project, plan, 'record', {task: t.id, status: t.status, attempts: t.attempts, failure, errors_after: errorsAfter, decisions: t.decisions});
  return {run: plan.run, task: t.id, status: t.status, failure, decisions: t.decisions, stop: !!stop, reason: stop};
}

// ---------- progress ----------
const STATUS_LABEL = {TODO: '待辦', RUNNING: '執行中', DONE: '完成', PROVISIONAL: '先行（待核准）', BLOCKED: '阻擋', DEFERRED: '等待 Human 決定', FAILED: '失敗'};
export function renderProgress(project, plan) {
  let compact = 5;
  try { compact = loadPolicy(project).policy.compact_every; } catch { /* policy 錯誤時用預設 */ }
  const decs = [...decisionsByTask(project, plan).values()].filter(d => plan.tasks.some(t => t.id === d.task));
  const count = f => decs.filter(f).length;
  const lines = [`# 自動駕駛進度：${plan.run}`, '', `- 目標：${plan.goal}`, `- 狀態：${plan.state}${plan.stop_reason ? `（${plan.stop_reason}）` : ''}`, ''];
  const done = plan.tasks.filter(t => t.status === 'DONE');
  const rows = plan.tasks.filter(t => !(done.length > compact && t.status === 'DONE'));
  lines.push('| 任務 | Module | Stage | 狀態 | 摘要 |', '|---|---|---|---|---|');
  if (done.length > compact) lines.push(`| ${done[0].id}～${done.at(-1).id} | — | — | 完成 ${done.length} 個 | 細節見 plan.json 與 handoff/ |`);
  const max = 25;
  for (const t of rows.slice(0, max)) lines.push(`| ${t.id} | ${t.module} | ${t.stage} | ${STATUS_LABEL[t.status]}${t.attempts ? `（失敗 ${t.attempts} 次）` : ''} | ${String(t.note || t.summary || '').replace(/\|/g, '\\|').slice(0, 60)} |`);
  if (rows.length > max) lines.push(`| … | | | 另有 ${rows.length - max} 個 | |`);
  lines.push('', `- 決策：AUTO ${count(d => d.status === 'AUTO')}（D1 ${count(d => d.status === 'AUTO' && d.level === 'D1')}、D2 ${count(d => d.status === 'AUTO' && d.level === 'D2')}）、DEFERRED ${count(d => d.status === 'DEFERRED')}、CONFIRMED ${count(d => d.status === 'CONFIRMED')}、OVERRIDDEN ${count(d => d.status === 'OVERRIDDEN')}`);
  lines.push(`- 待核准 Gate：${plan.tasks.filter(t => t.status === 'PROVISIONAL' && t.gate).length}`);
  return lines.slice(0, 40).join('\n') + '\n';
}

export function status(project) {
  const plan = activeRun(project) || (listRuns(project).length ? loadPlan(project, listRuns(project).at(-1)) : null);
  if (!plan) return {run: null};
  const counts = Object.fromEntries(TASK_STATUS.map(s => [s, plan.tasks.filter(t => t.status === s).length]));
  return {run: plan.run, state: plan.state, goal: plan.goal, stop_reason: plan.stop_reason, counts,
    progress: posix(path.join(AP_DIR, 'runs', plan.run, 'progress.md')), progress_text: renderProgress(project, plan)};
}

// ---------- packet ----------
const cell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ') || '—';
export function packet(project) {
  const plan = requireRun(project);
  if (plan.tasks.some(t => t.status === 'RUNNING')) fail('仍有執行中的任務，先 record 後再產生審查包');
  const decs = [...decisionsByTask(project, plan).values()].filter(d => plan.tasks.some(t => t.id === d.task));
  const stuck = plan.tasks.filter(t => ['BLOCKED', 'FAILED'].includes(t.status));
  const d4 = decs.filter(d => d.status === 'DEFERRED' && d.level === 'D4');
  const deferred = decs.filter(d => d.status === 'DEFERRED' && d.level !== 'D4');
  const gates = plan.tasks.filter(t => t.status === 'PROVISIONAL' && t.gate);
  const d2 = decs.filter(d => d.status === 'AUTO' && d.level === 'D2');
  const d1 = decs.filter(d => d.status === 'AUTO' && d.level === 'D1');
  const answers = [];
  const out = [`# 批次審查包：${plan.run}`, '', `目標：${plan.goal}`, '',
    '請依序閱讀各區，在文末 `answers` 填寫回覆（留空表示這次不處理），或直接在對話中回覆編號與決定，由 AI 代填後執行 `apply-review`。', ''];
  out.push('## 1. 必須先處理（不可回復的動作、阻擋與失敗）', '');
  if (!stuck.length && !d4.length) out.push('沒有。', '');
  for (const t of stuck) { out.push(`- **${t.id}** ${t.module}／${t.stage}（${STATUS_LABEL[t.status]}）：${t.note || '—'}`); answers.push([t.id, 'RETRY | RETRY: <指示>']); }
  for (const d of d4) { out.push(`- **${d.id}**（D4，${d.task}）${d.question}｜${d.options || ''}｜Evidence：${d.evidence}`); answers.push([d.id, '你的決定（例如：同意執行／不執行，改為…）']); }
  if (stuck.length || d4.length) out.push('');
  out.push('## 2. 高風險與等待決定的問題（逐題）', '');
  if (!deferred.length) out.push('沒有。', '');
  for (const d of deferred) {
    out.push(`### ${d.id}（${d.level}，${d.module}，${d.task}）${d.question}`, '', `- 候選：${d.options || '—'}`, `- Evidence：${d.evidence}`, `- 影響：${d.ids || '—'}（Stage：${d.stages}）`, '');
    answers.push([d.id, '你的決定']);
  }
  out.push('## 3. 待核准的 Human Gate（依 Stage 順序；上游不核准時下游不需回覆）', '');
  if (!gates.length) out.push('沒有。', '');
  else {
    out.push('| 任務 | Module | Stage | Skill | 摘要 | 相關決策 |', '|---|---|---|---|---|---|');
    for (const t of gates) { out.push(`| ${t.id} | ${t.module} | ${t.stage} | ${t.skill} | ${cell(t.summary)} | ${t.decisions.join('、') || '—'} |`); answers.push([t.id, 'APPROVE | CHANGES: <要修改的地方>']); }
    out.push('', '核准前請閱讀各 Module 的 `specification.md` 與本次修改的檔案（`handoff/<任務>.md` 的回報列出 changed）。', '');
  }
  out.push('## 4. AI 自動決定的中風險決策（D2，逐條確認）', '');
  if (!d2.length) out.push('沒有。', '');
  else {
    out.push('| ID | Module | 問題 | 決定 | 其他選項 | Evidence | 影響 ID |', '|---|---|---|---|---|---|---|');
    for (const d of d2) { out.push(`| ${d.id} | ${d.module} | ${cell(d.question)} | ${cell(d.decision)} | ${cell(d.options)} | ${cell(d.evidence)} | ${cell(d.ids)} |`); answers.push([d.id, 'ACCEPT | OVERRIDE: <新決定>']); }
    out.push('');
  }
  out.push('## 5. AI 自動決定的低風險決策（D1，可整批確認）', '');
  if (!d1.length) out.push('沒有。', '');
  else {
    out.push('| ID | Module | 問題 | 決定 | Evidence |', '|---|---|---|---|---|');
    for (const d of d1) out.push(`| ${d.id} | ${d.module} | ${cell(d.question)} | ${cell(d.decision)} | ${cell(d.evidence)} |`);
    out.push('', '要推翻其中一項時，在 answers 另加一行 `DEC-xxx: "OVERRIDE: <新決定>"`。', '');
    answers.push(['D1_ALL', 'ACCEPT']);
  }
  out.push('## 回覆', '', '```yaml', 'answers:');
  for (const [k, hint] of answers) out.push(`  ${k}:   # ${hint}`);
  if (!answers.length) out.push('  {}');
  out.push('```', '');
  const p = path.join(runDir(project, plan.run), 'review-packet.md');
  fs.writeFileSync(p, out.join('\n'));
  plan.state = 'WAITING_REVIEW';
  savePlan(project, plan);
  journal(project, plan, 'packet', {stuck: stuck.length, d4: d4.length, deferred: deferred.length, gates: gates.length, d2: d2.length, d1: d1.length});
  return {run: plan.run, packet: posix(path.relative(project, p)), counts: {stuck: stuck.length, d4: d4.length, deferred: deferred.length, gates: gates.length, d2: d2.length, d1: d1.length}};
}

// ---------- apply-review ----------
function reset(project, plan, t, note) {
  for (const x of [t, ...downstream(plan, t)]) {
    if (x.status === 'TODO' && x !== t) continue;
    x.status = 'TODO'; x.attempts = 0;
    if (x === t) x.note = note; else x.note = `上游 ${t.id} 重做`;
    const raw = stageRaw(readManifest(project, x.module).manifest, x.stage);
    if (raw !== 'not_applicable') setStage(project, x.module, x.stage, 'pending');
  }
}

export function applyReview(project) {
  const plan = requireRun(project);
  const p = path.join(runDir(project, plan.run), 'review-packet.md');
  const text = readText(p) ?? fail('沒有 review-packet.md（先執行 packet）');
  const m = text.match(/```ya?ml\s*\n([\s\S]*?)```\s*$/);
  if (!m) fail('review-packet.md 結尾沒有 answers 區塊');
  let y;
  try { y = parseYaml(m[1]) || {}; } catch (e) { fail(`answers 無法解析：${e.message}`); }
  const ans = Object.fromEntries(Object.entries(isObj(y.answers) ? y.answers : {}).filter(([, v]) => v !== null && String(v).trim() !== '').map(([k, v]) => [k, String(v).trim()]));
  const decs = decisionsByTask(project, plan);
  const applied = [], problems = [];
  const order = id => plan.tasks.findIndex(t => t.id === id);
  // 1. Gate 核准（依任務順序，讓同一批核准可以一路往下）與重做
  for (const t of [...plan.tasks]) {
    const a = ans[t.id];
    if (!a) continue;
    if (t.status === 'PROVISIONAL' && t.gate) {
      if (a === 'APPROVE') {
        const pending = depsOf(plan, t).filter(d => d.status !== 'DONE');
        if (pending.length) { problems.push(`${t.id}：上游 ${pending.map(d => d.id).join('、')} 尚未核准，這次不核准`); continue; }
        t.status = 'DONE'; setStage(project, t.module, t.stage, 'done'); applied.push(`${t.id} 核准`);
        // 依賴本任務的非 Gate 先行任務，上游都核准後一併完成
        let changed = true;
        while (changed) {
          changed = false;
          for (const x of plan.tasks) if (x.status === 'PROVISIONAL' && !x.gate && depsOf(plan, x).every(d => d.status === 'DONE')) {
            x.status = 'DONE'; setStage(project, x.module, x.stage, 'done'); applied.push(`${x.id} 隨上游核准完成`); changed = true;
          }
        }
      } else if (/^CHANGES\s*:/.test(a)) { reset(project, plan, t, `Human 要求修改：${a.replace(/^CHANGES\s*:\s*/, '')}`); applied.push(`${t.id} 退回修改`); }
      else problems.push(`${t.id}：回覆必須是 APPROVE 或 CHANGES: <說明>`);
    } else if (['FAILED', 'BLOCKED'].includes(t.status)) {
      if (/^RETRY\b/.test(a)) { t.status = 'TODO'; t.attempts = 0; t.note = a.replace(/^RETRY\s*:?\s*/, '') || `Human 要求重試（原因：${t.note}）`; applied.push(`${t.id} 重試`); }
      else problems.push(`${t.id}：回覆必須是 RETRY 或 RETRY: <指示>`);
    } else problems.push(`${t.id}：目前狀態 ${t.status}，不需要回覆`);
  }
  // 2. 決策
  const decide1 = (id, d, a) => {
    const t = plan.tasks.find(x => x.id === d.task);
    const dir = moduleDir(project, d.module);
    if (d.status === 'AUTO') {
      if (a === 'ACCEPT') { updateDecision(dir, id, {status: 'CONFIRMED'}); applied.push(`${id} 確認`); return; }
      if (!/^OVERRIDE\s*:/.test(a)) { problems.push(`${id}：回覆必須是 ACCEPT 或 OVERRIDE: <新決定>`); return; }
      const nd = a.replace(/^OVERRIDE\s*:\s*/, '');
      updateDecision(dir, id, {status: 'OVERRIDDEN', original: d.decision, decision: nd, decider: 'HUMAN'});
      if (d.category) addLearnedOverride(project, d.category);
      const stages = splitList(d.stages);
      const cands = plan.tasks.filter(x => x.module === d.module && (stages.includes(x.stage) || x === t));
      const first = cands.sort((a1, b1) => order(a1.id) - order(b1.id))[0];
      if (first) reset(project, plan, first, `${id} 被 Human 推翻，改為：${nd}`);
      applied.push(`${id} 推翻${first ? `，${first.id} 起重做` : ''}`);
      return;
    }
    if (d.status === 'DEFERRED') {
      updateDecision(dir, id, {status: 'CONFIRMED', decision: a, decider: 'HUMAN'});
      if (t && ['DEFERRED', 'BLOCKED'].includes(t.status)) {
        const still = [...decisionsByTask(project, plan).values()].filter(x => x.task === t.id && x.status === 'DEFERRED');
        if (!still.length) { t.status = 'TODO'; t.attempts = 0; t.note = `Human 已決定：${t.decisions.map(x => x === id ? `${id}＝${a}` : x).join('；')}`; }
      }
      applied.push(`${id} 由 Human 決定`);
      return;
    }
    problems.push(`${id}：目前狀態 ${d.status}，不需要回覆`);
  };
  for (const [k, a] of Object.entries(ans)) {
    if (!/^DEC-\d+$/.test(k)) continue;
    const d = decs.get(k);
    if (!d) { problems.push(`${k}：不是本次自動駕駛的決策`); continue; }
    decide1(k, d, a);
  }
  if (ans.D1_ALL === 'ACCEPT')
    for (const [id, d] of decs) if (d.level === 'D1' && d.status === 'AUTO' && !ans[id] && plan.tasks.some(t => t.id === d.task)) { updateDecision(moduleDir(project, d.module), id, {status: 'CONFIRMED'}); applied.push(`${id} 確認`); }
  for (const k of Object.keys(ans)) if (!/^DEC-\d+$/.test(k) && k !== 'D1_ALL' && !plan.tasks.some(t => t.id === k)) problems.push(`${k}：不認得的項目`);

  fs.renameSync(p, path.join(runDir(project, plan.run), `review-packet-${runId()}.applied.md`));
  plan.policy_hash = loadPolicy(project).hash;
  plan.stop_reason = null;
  plan.state = plan.tasks.every(t => t.status === 'DONE') ? 'DONE' : 'ACTIVE';
  savePlan(project, plan);
  journal(project, plan, 'apply-review', {answers: ans, applied, problems});
  const todo = plan.tasks.filter(t => t.status === 'TODO').length;
  return {run: plan.run, state: plan.state, applied, problems,
    next: plan.state === 'DONE' ? '全部任務完成；由 Human 執行 adf-acceptance-checklist，再執行 adf-development-complete'
      : todo ? `有 ${todo} 個任務可以繼續，請再執行 /adf-autopilot 續跑` : '仍有待 Human 處理的項目，請執行 packet 產生新的審查包'};
}

// ---------- CLI ----------
function parseArgs(argv) {
  const out = {_: [], module: []};
  const flags = new Set(['json', 'conflict', 'changes-behavior']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const k = a.slice(2);
    if (flags.has(k)) { out[k.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = true; continue; }
    const v = argv[++i];
    if (v === undefined) fail(`${a} 需要值`);
    if (k === 'module') out.module.push(v); else out[k] = v;
  }
  return out;
}

function print(result, json, text) {
  if (json) console.log(JSON.stringify(result, null, 2));
  else console.log(text(result));
}

export function main(argv) {
  const [cmd, projectArg, ...rest] = argv;
  const usage = 'usage: autopilot.mjs <start|status|next|handoff|decide|record|packet|apply-review> <project> [...]';
  if (!cmd || !projectArg) fail(usage);
  const a = parseArgs(rest);
  const project = path.resolve(projectArg);
  if (!fs.existsSync(path.join(project, 'modules'))) fail(`找不到 ${projectArg}/modules`);
  switch (cmd) {
    case 'start': { const plan = start(project, {goal: a.goal, modules: a.module}); print(plan, a.json, r => `已建立 ${r.run}：${r.tasks.length} 個任務\n${renderProgress(project, r)}`); return 0; }
    case 'status': { const s = status(project); print(s, a.json, r => (r.run ? r.progress_text : '沒有自動駕駛紀錄')); return 0; }
    case 'next': { const n = next(project); print(n, a.json, r => (r.stop ? `停止：${r.reason}` : r.done ? r.reason : r.tasks.map(t => `${t.id} ${t.module}／${t.stage}（${t.skill}）`).join('\n'))); return n.stop ? 3 : 0; }
    case 'handoff': { const h = handoff(project, a._[0] || fail('handoff 需要任務 ID')); print(h, a.json, r => r.handoff); return 0; }
    case 'decide': { const d = decide(project, a); print(d, a.json, r => `${r.id} ${r.level} ${r.status}${r.upgraded.length ? `（升級：${r.upgraded.join('；')}）` : ''}\n${r.instruction}`); return d.level === 'D4' ? 3 : 0; }
    case 'record': { const r = record(project, a._[0] || fail('record 需要任務 ID')); print(r, a.json, x => `${x.task} → ${x.status}${x.failure ? `（${x.failure}）` : ''}${x.stop ? `\n停止：${x.reason}` : ''}`); return r.stop ? 3 : 0; }
    case 'packet': { const r = packet(project); print(r, a.json, x => x.packet); return 3; }
    case 'apply-review': { const r = applyReview(project); print(r, a.json, x => [...x.applied, ...x.problems.map(p => `未套用：${p}`), x.next].join('\n')); return 0; }
    default: fail(usage);
  }
}

const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && isMain()) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) { console.error(e instanceof ToolError ? e.message : e.stack); process.exitCode = 2; }
}
