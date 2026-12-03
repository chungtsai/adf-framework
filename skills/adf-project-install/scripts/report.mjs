#!/usr/bin/env node
// ADF 進度報表：彙整專案所有 Module 的 Stage 進度、Review、Blocker、覆蓋率、結案預檢與檔案連結。
// 資料與畫面分開：資料（format 2）由 buildReport 計算，快照依時間存在專案 .adf/reports/snapshots/<id>.json；
// 畫面是固定的 assets/report/viewer.html，由本機伺服器（只綁 127.0.0.1）提供，可在網頁上「更新資料」建立快照、
// 切換歷次版本、比較兩個版本與查看趨勢；--out 匯出內嵌快照的離線單檔。
// 數字一律來自 module-check.mjs（core/module-format.md 第 10 節）與 manifest.yaml；不修改任何 Artifact，
// 只寫入 .adf/reports/（快照）與匯出檔；結案預檢不重新執行專案 Hook（G-13 依既有紀錄判斷）。
// 用法：node report.mjs <project> [open|serve|snapshot|list|prune] [--module <id>] [--next <module>=<skill>]...
//       [--label <文字>] [--keep <n>] [--out <file.html>] [--json] [--no-git] [--no-open] [--port <n>] [--idle <分鐘>]
// exit code：0 完成；2 工具無法執行（找不到專案、modules/ 或 Module，參數錯誤）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkModule, parseYaml, YamlError, GATE_STATES} from './module-check.mjs';

export const REPORT_FORMAT = 2;

// Stage 顯示名稱與對應 Skill（順序即 manifest 範本順序）；工具建議只是提示，下一步以 adf-ask 判斷為準
export const STAGES = [
  ['analysis', '分析', null],
  ['specification', '規格', 'adf-business-rule'],
  ['standards', '規範適用性', 'adf-standards-applicability'],
  ['prototype', '畫面原型', 'adf-frontend-prototype'],
  ['design', '設計', 'adf-development-design'],
  ['development.backend', '後端開發', 'adf-backend-development'],
  ['development.frontend', '前端開發', 'adf-frontend-development'],
  ['verification.test_generation', '測試產生', 'adf-test-generation'],
  ['verification.execution', '測試執行', 'adf-develop'],
  ['verification.security', '安全驗證', 'adf-security-verification'],
  ['verification.legacy_baseline', 'Legacy 基準', 'adf-legacy-baseline'],
  ['verification.normalization', '結果正規化', 'adf-result-normalization'],
  ['verification.comparison', '結果比對', 'adf-result-comparison'],
  ['verification.traceability', '追溯檢查', 'adf-traceability-check'],
  ['verification.acceptance', '驗收', 'adf-acceptance-checklist'],
];
const DONE = ['done', 'passed'];
const ARTIFACT_FILES = [
  ['manifest.yaml', 'Manifest'], ['specification.md', '規格書（Read Model）'],
  ['spec/requirements.md', 'Requirement'], ['spec/rules.md', 'Rules'], ['spec/standards.md', 'Standards 適用性'],
  ['analysis/legacy-behavior.md', 'Legacy 行為清單'], ['design/design.md', 'Design'],
  ['verification/functional-scenarios.md', 'Functional Scenario'], ['verification/test-cases.md', 'Test Case'],
  ['verification/comparison.md', '結果比對'], ['verification/traceability.md', 'Traceability'],
];

const get = (o, p) => p.split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o);
const toPosix = p => p.split(path.sep).join('/');
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

export function stageState(v) {
  if (DONE.includes(v)) return 'done';
  if (v === 'not_applicable') return 'na';
  if (v === 'in_review') return 'review';
  if (v === 'failed') return 'failed';
  return 'pending';
}

export function stageProgress(manifest) {
  const stages = STAGES.map(([key, label, skill]) => {
    let raw = get(manifest?.status, key);
    if (raw && typeof raw === 'object') raw = raw.status; // prototype: {status, reason}
    return {key, label, skill, raw: raw ?? null, state: raw === undefined || raw === null ? 'pending' : stageState(raw)};
  });
  const applicable = stages.filter(s => s.state !== 'na');
  const done = applicable.filter(s => s.state === 'done').length;
  return {stages, done, total: applicable.length, percent: applicable.length ? Math.floor(done / applicable.length * 100) : 100,
    current: stages.find(s => s.state !== 'done' && s.state !== 'na')?.key ?? null};
}

// 工具建議（不取代 adf-ask）：未解決問題 → Human Review；第一個未完成 Stage → 對應 Skill；全部完成 → 結案預檢
export function nextHint({manifest, progress, gate}) {
  const wi = manifest?.work_item || {}, intents = Array.isArray(wi.intents) ? wi.intents : [];
  const q = manifest?.review?.questions || {};
  if (Number(q.unresolved) > 0 || manifest?.review?.status === 'QUESTIONS_PENDING')
    return {skill: 'Human Review', reason: `仍有 ${q.unresolved ?? '未知數量的'} 個未解決的 REV-Q 問題`};
  if (intents.some(i => ['SECURITY_FIX', 'REFACTOR'].includes(i)) && progress.current)
    return {skill: 'adf-develop', reason: `${intents.join('＋')} 依 Intent Routing 由 Orchestrator 決定下一個 Stage`};
  const cur = progress.stages.find(s => s.key === progress.current);
  if (cur) {
    let skill = cur.skill;
    if (cur.key === 'analysis') skill = intents.includes('BASELINE_ADOPTION') ? 'adf-baseline-adoption'
      : intents.includes('RETROFIT_VERIFY') ? 'adf-retrofit-verification'
      : wi.type === 'MIGRATION' ? 'adf-legacy-analysis' : 'adf-requirement-analysis';
    if (cur.state === 'review') return {skill: 'Human Review', reason: `${cur.label}等待 Human 簽核`};
    return {skill, reason: `第一個未完成的 Stage：${cur.label}（${cur.raw ?? '未填'}）`};
  }
  if (gate?.verdict === 'READY' || gate?.verdict === 'HUMAN_REQUIRED')
    return {skill: 'adf-development-complete', reason: gate.verdict === 'READY' ? '各 Stage 完成且結案預檢沒有阻擋項目' : '各 Stage 完成，結案預檢有待 Human 確認的 Gate'};
  const first = gate?.gates?.find(g => g.state === 'BLOCKED');
  return {skill: 'adf-develop', reason: first ? `結案預檢 ${first.id} ${first.name} 阻擋` : '依實際 Artifact 判斷下一個合法 Stage'};
}

// ---------- 資料表與功能（design/design.md 的「Table Usage」表；core/module-format.md 10.5） ----------
// 每列一個「資料表 × 功能」：來源 EXISTING（現行）／NEW（本次額外新增）、操作 C／R／U／D、功能 ID、用途、限制。
// 只讀設計文件中寫明的內容，不掃描程式或 SQL；格式不符的列記在 issues，不中斷報表。
export const TABLE_OPS = ['C', 'R', 'U', 'D'];
const TABLE_COLS = {
  table: /^(資料表|table)$/i, source: /^(來源|source)$/i, ops: /^(操作|crud|operations?)$/i,
  features: /^(功能|feature|features)$/i, purpose: /^(用途|purpose)$/i, limits: /^(限制|limits?|constraints?)$/i,
};
const SOURCE_WORDS = {EXISTING: 'EXISTING', '現行': 'EXISTING', NEW: 'NEW', '新增': 'NEW', '額外': 'NEW'};
const OP_WORDS = {'新增': 'C', '查詢': 'R', '讀取': 'R', '修改': 'U', '更新': 'U', '刪除': 'D'};
const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim().replace(/^`(.*)`$/, '$1'));

export function parseTableUsage(md) {
  const lines = String(md).replace(/^\uFEFF/, '').replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, '')).split(/\r?\n/);
  const start = lines.findIndex(l => /^#{2,4}\s*(Table Usage|資料表使用)(?![A-Za-z])/i.test(l.trim()));
  const rows = [], issues = [];
  if (start < 0) return {found: false, rows, issues};
  let header = null;
  for (let i = start + 1; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (/^#{1,4}\s/.test(raw)) break;
    if (!raw.startsWith('|')) { if (header && raw) break; continue; }
    const c = cells(raw);
    if (!header) {
      header = {};
      c.forEach((h, k) => { for (const [key, re] of Object.entries(TABLE_COLS)) if (re.test(h) && header[key] === undefined) header[key] = k; });
      if (header.table === undefined || header.ops === undefined) { issues.push({line: i + 1, message: 'Table Usage 表頭缺少「資料表」或「操作」欄'}); return {found: true, rows, issues}; }
      continue;
    }
    if (c.every(x => /^:?-{2,}:?$/.test(x) || x === '')) continue;
    const v = key => header[key] === undefined ? '' : (c[header[key]] ?? '');
    const table = v('table');
    if (!table || /^(CHANGE_ME|<.*>)$/.test(table)) continue;
    const srcRaw = v('source'), source = SOURCE_WORDS[srcRaw.toUpperCase()] || SOURCE_WORDS[srcRaw] || null;
    const opsRaw = v('ops'), ops = [];
    for (const tok of opsRaw.split(/[\s,、／/+]+/).filter(Boolean)) {
      if (OP_WORDS[tok]) ops.push(OP_WORDS[tok]);
      else if (/^[CRUD]+$/i.test(tok)) ops.push(...tok.toUpperCase());
      else issues.push({line: i + 1, message: `${table}：無法辨識的操作「${tok}」（只接受 C、R、U、D）`});
    }
    const uniq = TABLE_OPS.filter(o => ops.includes(o));
    if (!uniq.length) issues.push({line: i + 1, message: `${table}：未填操作（C／R／U／D）`});
    if (!source) issues.push({line: i + 1, message: `${table}：來源「${srcRaw || '（未填）'}」不是 EXISTING（現行）或 NEW（額外新增）`});
    const purpose = v('purpose');
    if (!purpose) issues.push({line: i + 1, message: `${table}：未填用途`});
    rows.push({table, source, ops: uniq, features: v('features').split(/[\s,、]+/).filter(Boolean), purpose, limits: v('limits'), line: i + 1});
  }
  return {found: true, rows, issues};
}

function moduleTables(dir) {
  const p = path.join(dir, 'design', 'design.md');
  if (!fs.existsSync(p)) return {file: null, found: false, rows: [], issues: []};
  return {file: 'design/design.md', ...parseTableUsage(fs.readFileSync(p, 'utf8'))};
}

function idBreakdown(defs) {
  const out = {};
  for (const [id, d] of defs || []) {
    const p = id.startsWith('REV-Q-') ? 'REV-Q' : id.split('-')[0];
    const s = d.status || '（未填）';
    (out[p] ||= {})[s] = (out[p][s] || 0) + 1;
  }
  return out;
}

function moduleReport(project, dir, opts) {
  const rel = toPosix(path.relative(project, dir));
  const files = ARTIFACT_FILES.map(([file, label]) => ({file: `${rel}/${file}`, label, exists: fs.existsSync(path.join(dir, file))}));
  const ver = path.join(dir, 'verification');
  if (fs.existsSync(ver)) for (const f of fs.readdirSync(ver).filter(f => /^acceptance-.+\.md$/.test(f)).sort())
    files.push({file: `${rel}/verification/${f}`, label: `驗收清單 ${f.slice(11, -3)}`, exists: true});
  const base = {id: path.basename(dir), path: rel, files, tables: moduleTables(dir)};
  let r;
  try { r = checkModule(dir, {project, git: opts.git, gate: true, rerunHooks: false}); }
  catch (e) { return {...base, fatal: e instanceof YamlError ? `manifest.yaml 超出支援的 YAML 範圍：${e.message}` : e.message}; }
  let manifest = null;
  try { manifest = parseYaml(fs.readFileSync(path.join(dir, 'manifest.yaml'), 'utf8').replace(/^﻿/, '')); } catch { /* 已由 findings 回報 */ }
  const progress = stageProgress(manifest);
  const m = manifest || {}, wi = m.work_item || {};
  const override = opts.next?.[base.id];
  return {
    ...base,
    name: m.module?.name ?? null, origin: m.module?.origin ?? null,
    work_item: {id: wi.id ?? null, type: wi.type ?? null, intents: Array.isArray(wi.intents) ? wi.intents : [], title: wi.title ?? null,
      changes: {added: wi.changes?.added?.length ?? 0, modified: wi.changes?.modified?.length ?? 0, removed: wi.changes?.removed?.length ?? 0}},
    review: {status: m.review?.status ?? null, questions: m.review?.questions ?? null, approval: m.review?.approval ?? null},
    blockers: [...(Array.isArray(m.blockers) ? m.blockers : []), ...(Array.isArray(m.review?.blockers) ? m.review.blockers : [])].map(b => typeof b === 'object' ? JSON.stringify(b) : String(b)),
    progress, summary: r.summary, findings: r.findings, coverage: r.coverage, gate: r.gate, ids: idBreakdown(r.defs),
    next: override ? {skill: override, reason: 'adf-ask 依實際 Artifact 判斷', source: 'adf-ask'} : {...nextHint({manifest, progress, gate: r.gate}), source: 'tool'},
  };
}

export function tree(project) {
  const skip = new Set(['.git', 'node_modules', '.claude', '.agents']);
  const walk = (abs, rel, depth) => {
    const out = [];
    for (const name of fs.readdirSync(abs).sort()) {
      if (skip.has(name)) continue;
      const a = path.join(abs, name), r = rel ? `${rel}/${name}` : name;
      const st = fs.lstatSync(a);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) out.push({name, path: r, children: depth < 6 ? walk(a, r, depth + 1) : []});
      else out.push({name, path: r});
    }
    return out;
  };
  return ['modules', 'standards', '.adf'].filter(d => fs.existsSync(path.join(project, d)))
    .map(d => ({name: d, path: d, children: walk(path.join(project, d), d, 1)}));
}

export function buildReport(projectDir, opts = {}) {
  const project = path.resolve(projectDir);
  const modulesDir = path.join(project, 'modules');
  if (!fs.existsSync(project) || !fs.statSync(project).isDirectory()) throw new Error(`找不到專案資料夾：${projectDir}`);
  if (!fs.existsSync(modulesDir)) throw new Error(`專案沒有 modules/：${projectDir}`);
  let ids = fs.readdirSync(modulesDir).filter(n => fs.existsSync(path.join(modulesDir, n, 'manifest.yaml'))).sort();
  if (opts.modules?.length) {
    const missing = opts.modules.filter(m => !ids.includes(m));
    if (missing.length) throw new Error(`找不到 Module：${missing.join('、')}`);
    ids = opts.modules;
  }
  const modules = ids.map(id => moduleReport(project, path.join(modulesDir, id), opts));
  let toolVersion = null;
  try { toolVersion = parseYaml(fs.readFileSync(path.join(project, '.adf/project.yaml'), 'utf8')).tool_version ?? null; } catch { /* 沒有或格式不符 */ }
  const lock = readJson(path.join(project, 'skills-lock.json'));
  const refs = lock?.skills ? [...new Set(Object.values(lock.skills).map(s => s?.ref).filter(Boolean))] : [];
  const ok = modules.filter(m => !m.fatal);
  const verdicts = {READY: 0, HUMAN_REQUIRED: 0, BLOCKED: 0, FATAL: modules.length - ok.length};
  for (const m of ok) verdicts[m.gate.verdict]++;
  const stagesDone = ok.reduce((s, m) => s + m.progress.done, 0), stagesTotal = ok.reduce((s, m) => s + m.progress.total, 0);
  return {
    tool: 'adf-report', format: REPORT_FORMAT, generated_at: (opts.now || new Date()).toISOString(),
    project: {name: path.basename(project), tool_version: toolVersion, skills_ref: refs},
    totals: {
      modules: modules.length, verdicts, stages_done: stagesDone, stages_total: stagesTotal,
      percent: stagesTotal ? Math.floor(stagesDone / stagesTotal * 100) : 0,
      error: ok.reduce((s, m) => s + m.summary.error, 0), warn: ok.reduce((s, m) => s + m.summary.warn, 0),
      blockers: ok.reduce((s, m) => s + m.blockers.length, 0),
    },
    gate_states: GATE_STATES,
    snapshot: null, modules,
  };
}

// ---------- 快照（.adf/reports/snapshots/<id>.json；以時間命名，檔案即目錄，不另存 index 以免多人提交時衝突） ----------
export const SNAPSHOT_KEEP = 10;
export const SNAPSHOT_ID = /^\d{8}T\d{6}Z(-\d{1,3})?$/;
export const reportsDir = project => path.join(path.resolve(project), '.adf', 'reports');
const snapshotsDir = project => path.join(reportsDir(project), 'snapshots');
export const snapshotId = date => date.toISOString().replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '');
const sameContent = (a, b) => JSON.stringify({...a, generated_at: null, snapshot: null}) === JSON.stringify({...b, generated_at: null, snapshot: null});

// 快照清單用的摘要（趨勢圖只讀摘要，不必載入完整快照）
export function summarize(report) {
  return {
    id: report.snapshot?.id ?? null, generated_at: report.generated_at, label: report.snapshot?.label ?? null,
    trigger: report.snapshot?.trigger ?? null, git: report.snapshot?.git ?? null, totals: report.totals,
    modules: (report.modules || []).map(m => m.fatal ? {id: m.id, verdict: 'FATAL', percent: null, error: 0, warn: 0, blockers: 0}
      : {id: m.id, verdict: m.gate.verdict, percent: m.progress.percent, error: m.summary.error, warn: m.summary.warn, blockers: m.blockers.length}),
  };
}

export function readSnapshot(project, id) {
  if (!SNAPSHOT_ID.test(String(id))) return null;
  const r = readJson(path.join(snapshotsDir(project), `${id}.json`));
  return r && r.tool === 'adf-report' ? r : null;
}

// 由舊到新；無法讀取的檔案標示 broken，不中斷
export function listSnapshots(project) {
  const dir = snapshotsDir(project);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.json') && SNAPSHOT_ID.test(f.slice(0, -5))).map(f => f.slice(0, -5))
    .sort((x, y) => x.localeCompare(y, 'en', {numeric: true}))
    .map(id => { const r = readSnapshot(project, id); return r ? {...summarize(r), id} : {id, broken: true}; });
}

export function gitInfo(project) {
  const git = args => { const r = spawnSync('git', ['-C', project, ...args], {encoding: 'utf8', windowsHide: true}); return r.status === 0 ? r.stdout.trim() : null; };
  const commit = git(['rev-parse', 'HEAD']);
  if (!commit) return null;
  const status = git(['status', '--porcelain', '--', '.', ':(exclude).adf/reports']);
  return {commit, branch: git(['rev-parse', '--abbrev-ref', 'HEAD']), dirty: Boolean(status)};
}

// 自動保留最新 keep 份沒有標籤的快照；有標籤（結案等里程碑）與無法讀取的檔案一律保留
export function pruneSnapshots(project, keep = SNAPSHOT_KEEP) {
  const n = Number(keep);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--keep 必須是正整數：${keep}`);
  const plain = listSnapshots(project).filter(s => !s.broken && !s.label);
  const removed = plain.slice(0, Math.max(0, plain.length - n)).map(s => s.id);
  for (const id of removed) fs.rmSync(path.join(snapshotsDir(project), `${id}.json`), {force: true});
  return removed;
}

// 建立快照：一律涵蓋全部 Module、不含 --next；內容與最新一份相同且沒有標籤時不寫檔
export function createSnapshot(projectDir, {label = null, trigger = 'cli', git = true, now = new Date(), keep = SNAPSHOT_KEEP} = {}) {
  const project = path.resolve(projectDir);
  const report = buildReport(project, {git, now});
  const ok = listSnapshots(project).filter(s => !s.broken);
  const latest = ok.length ? readSnapshot(project, ok.at(-1).id) : null;
  if (latest && !label && sameContent(latest, report)) return {created: false, id: latest.snapshot?.id ?? ok.at(-1).id, report: latest, pruned: []};
  const dir = snapshotsDir(project);
  fs.mkdirSync(dir, {recursive: true});
  const base = snapshotId(now);
  let id = base;
  for (let i = 2; fs.existsSync(path.join(dir, `${id}.json`)); i++) id = `${base}-${i}`;
  report.snapshot = {id, trigger, label: label ? String(label).trim().slice(0, 80) : null, git: git ? gitInfo(project) : null};
  const file = path.join(dir, `${id}.json`), tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(report, null, 1)}\n`);
  fs.renameSync(tmp, file);
  return {created: true, id, report, pruned: pruneSnapshots(project, keep)};
}

// ---------- 比較（自足函式：同時在 Node 測試與注入 viewer 使用，不可引用外部變數） ----------
export function compareReports(a, b) {
  const d = (x, y, dir) => {
    const v = {a: x ?? null, b: y ?? null, delta: x == null || y == null ? null : y - x};
    v.trend = v.delta === null ? 'na' : v.delta === 0 ? 'same' : !dir ? 'changed' : v.delta * dir > 0 ? 'better' : 'worse';
    return v;
  };
  const pct = m => m && m.total ? Math.floor(m.ratio * 100) : null;
  const covMap = c => {
    const out = {};
    if (!c) return out;
    [['requirement', 'Requirement'], ['scenario', 'Functional Scenario'], ['changes', '本次變更'], ['acceptance', '驗收']].forEach(([k, l]) => { out[l] = pct(c[k]); });
    Object.keys(c.rules || {}).forEach(k => { out[`Rule ${k}`] = pct(c.rules[k]); });
    if (c.legacy) [['overall', 'Legacy 整體'], ['high_risk', 'Legacy 高風險'], ['pass', 'Legacy 通過']].forEach(([k, l]) => { out[l] = pct(c.legacy[k]); });
    return out;
  };
  const key = f => [f.level, f.code, f.file || '', f.message].join('|');
  const meta = r => ({id: r.snapshot ? r.snapshot.id : null, generated_at: r.generated_at, label: r.snapshot ? r.snapshot.label : null, git: r.snapshot ? r.snapshot.git : null});
  const ta = a.totals, tb = b.totals, V = x => x.verdicts || {};
  const totals = {
    modules: d(ta.modules, tb.modules, 0), percent: d(ta.percent, tb.percent, 1), stages_done: d(ta.stages_done, tb.stages_done, 1),
    ready: d(V(ta).READY, V(tb).READY, 1), human: d(V(ta).HUMAN_REQUIRED, V(tb).HUMAN_REQUIRED, 0),
    blocked: d(V(ta).BLOCKED, V(tb).BLOCKED, -1), fatal: d(V(ta).FATAL, V(tb).FATAL, -1),
    error: d(ta.error, tb.error, -1), warn: d(ta.warn, tb.warn, -1), blockers: d(ta.blockers, tb.blockers, -1),
  };
  const verdict = m => m ? (m.fatal ? 'FATAL' : m.gate.verdict) : null;
  const ma = {}, mb = {};
  (a.modules || []).forEach(m => { ma[m.id] = m; });
  (b.modules || []).forEach(m => { mb[m.id] = m; });
  const ids = (b.modules || []).map(m => m.id).concat((a.modules || []).map(m => m.id).filter(id => !mb[id]));
  const flow = {}, stageAgg = {}, added = [], resolved = [];
  const agg = (m, side) => { if (!m || m.fatal) return; m.progress.stages.forEach(s => {
    const x = stageAgg[s.key] || (stageAgg[s.key] = {key: s.key, label: s.label, a: {done: 0, total: 0}, b: {done: 0, total: 0}});
    if (s.state !== 'na') { x[side].total++; if (s.state === 'done') x[side].done++; } }); };
  const modules = ids.map(id => {
    const x = ma[id], y = mb[id];
    agg(x, 'a'); agg(y, 'b');
    const ok = m => m && !m.fatal;
    const row = {id, name: (y || x).name || null, status: !x ? 'added' : !y ? 'removed' : 'same', verdict: {a: verdict(x), b: verdict(y)},
      percent: d(ok(x) ? x.progress.percent : null, ok(y) ? y.progress.percent : null, 1),
      error: d(ok(x) ? x.summary.error : null, ok(y) ? y.summary.error : null, -1),
      warn: d(ok(x) ? x.summary.warn : null, ok(y) ? y.summary.warn : null, -1),
      blockers: d(ok(x) ? x.blockers.length : null, ok(y) ? y.blockers.length : null, -1),
      stages: [], gates: [], coverage: [], findings: {added: [], resolved: []}};
    if (x && y) flow[`${row.verdict.a}>${row.verdict.b}`] = (flow[`${row.verdict.a}>${row.verdict.b}`] || 0) + 1;
    if (ok(x) && ok(y)) {
      const sa = {};
      x.progress.stages.forEach(s => { sa[s.key] = s; });
      y.progress.stages.forEach(s => { const p = sa[s.key]; if (p && p.state !== s.state) row.stages.push({key: s.key, label: s.label, a: p.state, b: s.state}); });
      const ga = {};
      x.gate.gates.forEach(g => { ga[g.id] = g; });
      y.gate.gates.forEach(g => { const p = ga[g.id]; if (p && p.state !== g.state) row.gates.push({id: g.id, name: g.name, a: p.state, b: g.state}); });
      const ca = covMap(x.coverage), cb = covMap(y.coverage);
      Object.keys(cb).concat(Object.keys(ca).filter(k => !(k in cb))).forEach(k => {
        if (ca[k] == null && cb[k] == null) return;
        row.coverage.push(Object.assign({label: k}, d(ca[k] ?? null, cb[k] ?? null, 1)));
      });
    }
    const fa = {}, fb = {};
    ((x && x.findings) || []).forEach(f => { fa[key(f)] = f; });
    ((y && y.findings) || []).forEach(f => { fb[key(f)] = f; });
    Object.keys(fb).forEach(k => { if (!fa[k]) row.findings.added.push(fb[k]); });
    Object.keys(fa).forEach(k => { if (!fb[k]) row.findings.resolved.push(fa[k]); });
    row.findings.added.forEach(f => added.push(Object.assign({module: id}, f)));
    row.findings.resolved.forEach(f => resolved.push(Object.assign({module: id}, f)));
    if (row.status === 'same' && (row.verdict.a !== row.verdict.b || row.percent.delta || row.error.delta || row.warn.delta || row.blockers.delta ||
      row.stages.length || row.gates.length || row.findings.added.length || row.findings.resolved.length || row.coverage.some(c => c.trend !== 'same'))) row.status = 'changed';
    return row;
  });
  return {a: meta(a), b: meta(b), totals, flow, stages: Object.keys(stageAgg).map(k => stageAgg[k]).filter(s => s.a.total || s.b.total),
    modules, findings: {added, resolved}};
}

// ---------- 畫面：assets/report/viewer.html（固定檔）＋ 啟動資料 ----------
const VIEWER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'report', 'viewer.html');
export function renderViewer(boot) {
  const html = fs.readFileSync(VIEWER, 'utf8');
  const json = JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return html.split('<script type="application/json" id="adf-boot">null</script>').join(`<script type="application/json" id="adf-boot">${json}</script>`)
    .split('/*ADF:COMPARE*/').join(`var compareReports=${compareReports.toString()};`);
}

// 匯出離線單檔：內嵌所有快照；沒有快照時內嵌一份當下計算、未保存的資料
export function exportHtml(projectDir, out, {git = true, next = {}, module = null, now = new Date()} = {}) {
  const project = path.resolve(projectDir);
  const snapshots = {};
  let list = listSnapshots(project).filter(s => !s.broken);
  for (const s of list) snapshots[s.id] = readSnapshot(project, s.id);
  if (!list.length) {
    const live = buildReport(project, {git, now});
    live.snapshot = {id: 'live', trigger: 'export', label: '未保存（匯出時計算）', git: git ? gitInfo(project) : null};
    snapshots.live = live;
    list = [summarize(live)];
  }
  const rel = toPosix(path.relative(path.dirname(path.resolve(out)), project));
  fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
  fs.writeFileSync(out, renderViewer({mode: 'static', project: path.basename(project), list, snapshots, sitemap: tree(project),
    link_base: rel ? `${rel}/` : '', next, module, exported_at: now.toISOString()}));
  return {out: path.resolve(out), count: list.length};
}

// ---------- 本機伺服器（只綁 127.0.0.1、一次性 token、閒置自動結束） ----------
// 常用服務埠不使用：預設由作業系統配置隨機高位埠；--port 指定時拒絕 1024 以下與這些埠
export const COMMON_PORTS = [1433, 1521, 3000, 3001, 3306, 4200, 5000, 5173, 5432, 5500, 6379, 8000, 8008, 8080, 8081, 8443, 8888, 9000, 9090, 9200, 27017];
export function checkPort(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) throw new Error(`--port 必須是 1024～65535 的整數：${v}`);
  if (COMMON_PORTS.includes(n)) throw new Error(`--port ${n} 是常用服務埠，請改用其他埠或不指定（自動選擇）`);
  return n;
}
export const IDLE_MINUTES = 30;
const FILE_ROOTS = ['modules', 'standards', '.adf'];
const SEC = {'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store'};
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";
export const stateFile = project => path.join(os.tmpdir(), `adf-report-${crypto.createHash('sha1').update(path.resolve(project)).digest('hex').slice(0, 12)}.json`);

export function startServer(projectDir, {port = 0, idleMinutes = IDLE_MINUTES, git = true, next = {}, module = null, writeState = false, onClose, checkMs = 30000} = {}) {
  const project = path.resolve(projectDir);
  if (!fs.existsSync(path.join(project, 'modules'))) return Promise.reject(new Error(`專案沒有 modules/：${projectDir}`));
  const realProject = fs.realpathSync(project);
  const token = crypto.randomBytes(18).toString('hex');
  const tokenBuf = Buffer.from(token);
  const state = {next: {...next}, module, lastSeen: Date.now()};
  const idleMs = Math.max(1, Number(idleMinutes)) * 60000;
  let actualPort = 0, closed = false, timer;
  const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => {
    res.writeHead(code, {'Content-Type': type, ...SEC, ...extra});
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const tokenOk = t => typeof t === 'string' && t.length === token.length && crypto.timingSafeEqual(Buffer.from(t), tokenBuf);
  const readBody = req => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 65536) { reject(new Error('內容過大')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('JSON 格式錯誤')); } });
    req.on('error', reject);
  });
  const handler = async (req, res) => {
    const hosts = [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`];
    if (!hosts.includes(req.headers.host)) return send(res, 403, {error: 'Host 不符'});
    const url = new URL(req.url, `http://${req.headers.host}`);
    const p = url.pathname;
    const post = req.method === 'POST';
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) return send(res, 405, {error: '不支援的方法'});
    // POST 只接受 header 帶 token（跨站無法自訂 header），並檢查 Origin
    if (post) {
      if (req.headers.origin && !hosts.map(h => `http://${h}`).includes(req.headers.origin)) return send(res, 403, {error: 'Origin 不符'});
      if (!tokenOk(req.headers['x-adf-token'])) return send(res, 403, {error: 'token 不符'});
    } else if (!tokenOk(url.searchParams.get('t') ?? req.headers['x-adf-token'])) {
      return send(res, 403, p === '/' ? '<!doctype html><meta charset="utf-8"><title>ADF 進度報表</title><p>連結已失效，請重新執行 adf-ask 或 report.mjs 開啟報表。</p>' : {error: 'token 不符'},
        p === '/' ? 'text/html; charset=utf-8' : undefined);
    }
    state.lastSeen = Date.now();
    try {
      if (!post && p === '/') return send(res, 200, renderViewer({mode: 'serve', project: path.basename(project)}), 'text/html; charset=utf-8', {'Content-Security-Policy': CSP});
      if (!post && p === '/api/info') return send(res, 200, {project: path.basename(project), next: state.next, module: state.module, idle_minutes: idleMs / 60000, keep: SNAPSHOT_KEEP});
      if (!post && p === '/api/snapshots') return send(res, 200, {snapshots: listSnapshots(project)});
      if (!post && p.startsWith('/api/snapshots/')) {
        const r = readSnapshot(project, decodeURIComponent(p.slice(15)));
        return r ? send(res, 200, r) : send(res, 404, {error: '找不到快照'});
      }
      if (!post && p === '/api/sitemap') return send(res, 200, {sitemap: tree(project)});
      if (!post && p.startsWith('/files/')) return sendFile(res, decodeURIComponent(p.slice(7)));
      if (post && p === '/api/ping') return send(res, 200, {ok: true});
      if (post && p === '/api/refresh') {
        const body = await readBody(req);
        const r = createSnapshot(project, {trigger: 'web', git, label: typeof body.label === 'string' && body.label.trim() ? body.label : null});
        return send(res, 200, {created: r.created, id: r.id, pruned: r.pruned, snapshot: {...summarize(r.report), id: r.id}});
      }
      if (post && p === '/api/next') {
        const body = await readBody(req);
        state.next = Object.fromEntries(Object.entries(body.next || {}).filter(([k, v]) => typeof k === 'string' && typeof v === 'string').slice(0, 500));
        if (typeof body.module === 'string' || body.module === null) state.module = body.module;
        return send(res, 200, {ok: true});
      }
      return send(res, 404, {error: '找不到'});
    } catch (e) {
      return send(res, 500, {error: e.message});
    }
  };
  // 專案檔案以純文字顯示（http 頁面不能開 file://）；限 modules/、standards/、.adf/，拒絕 .. 與 symlink 逃逸
  const sendFile = (res, rel) => {
    if (!rel || rel.includes('\0') || rel.split('/').some(x => x === '..' || x === '') || !FILE_ROOTS.includes(rel.split('/')[0])) return send(res, 404, {error: '找不到檔案'});
    let real;
    try { real = fs.realpathSync(path.join(project, ...rel.split('/'))); } catch { return send(res, 404, {error: '找不到檔案'}); }
    if (!real.startsWith(realProject + path.sep)) return send(res, 403, {error: '不允許的路徑'});
    const st = fs.statSync(real);
    if (!st.isFile()) return send(res, 404, {error: '找不到檔案'});
    if (st.size > 5 * 1024 * 1024) return send(res, 413, {error: '檔案超過 5MB，請直接開啟專案檔案'});
    const ext = path.extname(real).toLowerCase();
    const img = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp'}[ext];
    return send(res, 200, fs.readFileSync(real), img || 'text/plain; charset=utf-8', {'Content-Security-Policy': "default-src 'none'"});
  };
  const server = http.createServer((req, res) => { handler(req, res).catch(e => { try { send(res, 500, {error: e.message}); } catch { /* 已送出 */ } }); });
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    server.close();
    server.closeAllConnections?.();
    if (writeState) { try { const st = readJson(stateFile(project)); if (st?.pid === process.pid) fs.rmSync(stateFile(project), {force: true}); } catch { /* 略過 */ } }
    onClose?.();
  };
  const listen = p => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(p, '127.0.0.1', () => { server.off('error', reject); resolve(server.address().port); });
  });
  return (async () => {
    actualPort = await listen(port);
    // 作業系統配置的隨機埠剛好是常用服務埠時重新配置
    for (let i = 0; !port && COMMON_PORTS.includes(actualPort) && i < 5; i++) { await new Promise(r => server.close(r)); actualPort = await listen(0); }
    timer = setInterval(() => { if (Date.now() - state.lastSeen > idleMs) close(); }, Math.min(checkMs, idleMs / 2));
    const url = `http://127.0.0.1:${actualPort}/?t=${token}`;
    if (writeState) fs.writeFileSync(stateFile(project), JSON.stringify({pid: process.pid, port: actualPort, token, project, started_at: new Date().toISOString()}), {mode: 0o600});
    return {server, port: actualPort, token, url, close, state};
  })();
}

// 同一專案已有伺服器在跑時沿用（PID 存活且 token 有效）
export async function findServer(projectDir) {
  const file = stateFile(projectDir), st = readJson(file);
  if (!st?.pid || !st.port || !st.token) return null;
  try { process.kill(st.pid, 0); } catch { fs.rmSync(file, {force: true}); return null; }
  try {
    const r = await fetch(`http://127.0.0.1:${st.port}/api/info?t=${st.token}`, {signal: AbortSignal.timeout(2000)});
    if (r.ok) return {...st, url: `http://127.0.0.1:${st.port}/?t=${st.token}`};
  } catch { /* 無回應 */ }
  return null;
}

// 以系統預設瀏覽器開啟報表；不經 shell 字串，失敗時只提示手動開啟
export function openCommand(file, platform = process.platform) {
  if (platform === 'win32') return ['explorer.exe', [file]];
  if (platform === 'darwin') return ['open', [file]];
  return ['xdg-open', [file]];
}
export function openInBrowser(file, {platform = process.platform, spawnImpl = spawn} = {}) {
  const [cmd, args] = openCommand(file, platform);
  return new Promise(resolve => {
    let child;
    try { child = spawnImpl(cmd, args, {detached: true, stdio: 'ignore', windowsHide: true}); }
    catch { resolve(false); return; }
    child.once('error', () => resolve(false));
    child.once('spawn', () => { child.unref(); resolve(true); });
  });
}

const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
const COMMANDS = ['open', 'serve', 'snapshot', 'list', 'prune'];
const USAGE = '用法：node report.mjs <project> [open|serve|snapshot|list|prune] [--module <id>] [--next <module>=<skill>]... [--label <文字>] [--keep <n>] [--out <file.html>] [--json] [--no-git] [--no-open] [--port <n>] [--idle <分鐘>]';
const fmtTime = iso => { const t = new Date(iso); return Number.isNaN(t.getTime()) ? String(iso) : t.toLocaleString(); };
const ageHours = iso => (Date.now() - new Date(iso).getTime()) / 3600000;

function latestLine(project) {
  const list = listSnapshots(project).filter(s => !s.broken);
  if (!list.length) return '目前沒有報表資料：請在網頁上按「建立第一份資料」，或執行 report.mjs <project> snapshot。';
  const s = list.at(-1), t = s.totals;
  return `報表資料 ${list.length} 份；最新 ${fmtTime(s.generated_at)}${s.label ? `（${s.label}）` : ''}：Stage 完成 ${t.percent}%、可進結案 Gate ${t.verdicts.READY}、待 Human 確認 ${t.verdicts.HUMAN_REQUIRED}、阻擋 ${t.verdicts.BLOCKED}、無法檢查 ${t.verdicts.FATAL}` +
    (ageHours(s.generated_at) > 24 ? '\n最新資料已超過 24 小時，請在網頁上按「更新資料」。' : '');
}
const maybeOpen = async (target, argv) => {
  if (argv.includes('--no-open') || process.env.CI || process.env.ADF_NO_OPEN === '1') return;
  console.log(await openInBrowser(target) ? '已用預設瀏覽器開啟報表。' : '無法自動開啟瀏覽器，請手動開啟上面的網址或檔案。');
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

if (process.argv[1] && isMain()) {
  const argv = process.argv.slice(2);
  const takes = new Set(['--module', '--out', '--next', '--label', '--keep', '--port', '--idle']);
  const opt = k => argv.flatMap((a, i) => a === k ? [argv[i + 1]] : []).filter(v => v !== undefined);
  const pos = argv.filter((a, i) => !a.startsWith('--') && !takes.has(argv[i - 1]));
  const [target, command = 'open'] = pos;
  if (!target || !COMMANDS.includes(command)) { console.error(USAGE); process.exit(2); }
  try {
    const git = !argv.includes('--no-git');
    const next = Object.fromEntries(opt('--next').map(s => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)]).filter(([k, v]) => k && v));
    const modules = opt('--module'), module = modules[0] ?? null;
    const project = path.resolve(target);
    // 驗證專案與 Module（找不到時 exit 2）
    if (!fs.existsSync(project) || !fs.statSync(project).isDirectory()) throw new Error(`找不到專案資料夾：${target}`);
    if (!fs.existsSync(path.join(project, 'modules'))) throw new Error(`專案沒有 modules/：${target}`);
    const missing = modules.filter(m => !fs.existsSync(path.join(project, 'modules', m, 'manifest.yaml')));
    if (missing.length) throw new Error(`找不到 Module：${missing.join('、')}`);
    if (argv.includes('--json')) {
      console.log(JSON.stringify(buildReport(project, {modules, git, next}), null, 2));
    } else if (opt('--out').length) {
      const r = exportHtml(project, opt('--out')[0], {git, next, module});
      console.log(`已匯出 ADF 進度報表（內嵌 ${r.count} 份資料，離線可開、無法更新）：${r.out}`);
      await maybeOpen(r.out, argv);
    } else if (command === 'snapshot') {
      const r = createSnapshot(project, {label: opt('--label')[0] ?? null, git, trigger: 'cli'});
      const t = r.report.totals;
      console.log(r.created ? `已建立報表資料 ${r.id}：.adf/reports/snapshots/${r.id}.json` : `資料沒有變化，沿用 ${r.id}（未新增檔案）`);
      console.log(`Module ${t.modules} 個；Stage 完成 ${t.percent}%（${t.stages_done}／${t.stages_total}）；可進結案 Gate ${t.verdicts.READY}、待 Human 確認 ${t.verdicts.HUMAN_REQUIRED}、阻擋 ${t.verdicts.BLOCKED}、無法檢查 ${t.verdicts.FATAL}`);
      if (r.pruned.length) console.log(`已移除較舊的 ${r.pruned.length} 份（自動保留最新 ${SNAPSHOT_KEEP} 份沒有標籤的資料）：${r.pruned.join('、')}`);
    } else if (command === 'list') {
      const list = listSnapshots(project);
      if (!list.length) console.log('沒有報表資料（.adf/reports/snapshots/）。');
      for (const s of list) console.log(s.broken ? `${s.id}  （無法讀取）` : `${s.id}  ${fmtTime(s.generated_at)}  ${s.trigger || ''}  完成 ${s.totals.percent}%  阻擋 ${s.totals.verdicts.BLOCKED}${s.label ? `  標籤：${s.label}` : ''}`);
    } else if (command === 'prune') {
      const removed = pruneSnapshots(project, opt('--keep')[0] ?? SNAPSHOT_KEEP);
      console.log(removed.length ? `已移除 ${removed.length} 份：${removed.join('、')}` : '沒有需要移除的資料。');
    } else {
      const port = opt('--port').length ? checkPort(opt('--port')[0]) : 0;
      const idle = opt('--idle').length ? Number(opt('--idle')[0]) : IDLE_MINUTES;
      if (!Number.isFinite(idle) || idle < 1 || idle > 1440) throw new Error(`--idle 必須是 1～1440 分鐘：${opt('--idle')[0]}`);
      const hash = module ? `#m/${encodeURIComponent(module)}` : '';
      if (command === 'serve') {
        const s = await startServer(project, {port, idleMinutes: idle, git, next, module, writeState: true, onClose: () => process.exit(0)});
        console.log(`ADF 進度報表：${s.url}${hash}`);
        console.log(`本機伺服器只接受本機連線；閒置 ${idle} 分鐘或按 Ctrl+C 結束。`);
        console.log(latestLine(project));
        await maybeOpen(s.url + hash, argv);
        for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => s.close());
      } else {
        if (process.env.CI) throw new Error('CI 環境不啟動本機伺服器；請改用 snapshot、--out 或 --json');
        let s = await findServer(project);
        if (s) {
          await fetch(`http://127.0.0.1:${s.port}/api/next`, {method: 'POST', headers: {'X-ADF-Token': s.token, 'Content-Type': 'application/json'}, body: JSON.stringify({next, module})});
          console.log('沿用已在執行的報表伺服器。');
        } else {
          const args = [fileURLToPath(import.meta.url), project, 'serve', '--no-open', '--idle', String(idle), ...(port ? ['--port', String(port)] : []), ...(git ? [] : ['--no-git']),
            ...(module ? ['--module', module] : []), ...Object.entries(next).flatMap(([k, v]) => ['--next', `${k}=${v}`])];
          fs.rmSync(stateFile(project), {force: true});
          const child = spawn(process.execPath, args, {detached: true, stdio: 'ignore', windowsHide: true});
          child.unref();
          for (let i = 0; i < 100 && !s; i++) { await sleep(150); const st = readJson(stateFile(project)); if (st?.pid === child.pid) s = {...st, url: `http://127.0.0.1:${st.port}/?t=${st.token}`}; }
          if (!s) throw new Error('報表伺服器沒有啟動，請改執行 report.mjs <project> serve 查看錯誤');
        }
        console.log(`ADF 進度報表：${s.url}${hash}`);
        console.log(`在網頁上按「更新資料」會重新計算並存到 .adf/reports/snapshots/；閒置 ${idle} 分鐘後伺服器自動結束。`);
        console.log(latestLine(project));
        await maybeOpen(s.url + hash, argv);
      }
    }
  } catch (e) {
    console.error(`無法執行：${e.message}`);
    process.exit(2);
  }
}
