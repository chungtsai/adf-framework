#!/usr/bin/env node
// ADF 進度報表：彙整專案所有 Module 的 Stage 進度、Review、Blocker、覆蓋率、結案預檢與檔案連結。
// 資料與畫面分開：資料（format 2）由 buildReport 計算，快照依時間存在專案 .adf/reports/snapshots/<id>.json；
// 畫面是固定的 assets/report/viewer.html，由本機伺服器（只綁 127.0.0.1）提供，可在網頁上「更新資料」建立快照、
// 切換歷次版本、比較兩個版本與查看趨勢；--out 匯出內嵌快照的離線單檔。
// 數字一律來自 module-check.mjs（core/module-format.md 第 10 節）與 manifest.yaml；不修改任何 Artifact，
// 只寫入 .adf/reports/（快照）與匯出檔；結案預檢不重新執行專案 Hook（G-13 依既有紀錄判斷）。
// 用法：node report.mjs <project> [open|serve|snapshot|list|prune] [--module <id>] [--next <module>=<skill>]...
//       [--label <文字>] [--keep <n>] [--out <file.html>] [--xlsx <file.xlsx>] [--json] [--no-git] [--full] [--no-open] [--port <n>] [--idle <分鐘>]
// exit code：0 完成；2 工具無法執行（找不到專案、modules/ 或 Module，參數錯誤）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkModule, parseYaml, YamlError, GATE_STATES, SPEC_FILES} from './module-check.mjs';
import {readModuleLinks, DESIGN_FILE} from './module-links.mjs';
import {readMap} from './module-map.mjs';
import {createRunCache, git as runGit, memo, prefetchManifestLogs, prefetchExists, prefetchShow, realpath} from './run-cache.mjs';
import {openReportCache, CACHE_DIR} from './report-cache.mjs';
import {revisionsOf, revisionTotals} from './revisions.mjs';
import {createDocStore, renderMarkdown, ROOT_DOCS, DOC_EXT} from './doc-view.mjs';
import {createItemStore} from './spec-items.mjs';
import {createFileRefs, decodeText, REF_PATTERN, CODE_PATTERN} from './file-refs.mjs';
import {knowledge, createSearch, KNOWLEDGE_PARTS} from './knowledge.mjs';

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

// Work Type 不需要的 Artifact 與覆蓋率（core/module-format.md 10.3）：檔案不存在、分母為 0 時標示「<Work Type> 不需要」，不寫「尚未建立」。
// MIGRATION 以 LB-* → BR-*／VAL-*／Q-*／UI-* 為 Source，不產生 REQ-*（adf-requirement-analysis 只用於 NEW／CHANGE）；
// NEW／CHANGE 沒有 Legacy，不需要 Legacy 行為清單與結果比對。檔案已存在時照常列出。
export const NOT_NEEDED = {
  MIGRATION: {files: ['spec/requirements.md'], coverage: ['requirement']},
  NEW: {files: ['analysis/legacy-behavior.md', 'verification/comparison.md'], coverage: []},
  CHANGE: {files: ['analysis/legacy-behavior.md', 'verification/comparison.md'], coverage: []},
};

const get = (o, p) => p.split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o);
const toPosix = p => p.split(path.sep).join('/');
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

export function stageState(v) {
  if (DONE.includes(v)) return 'done';
  if (v === 'not_applicable') return 'na';
  if (v === 'in_review' || v === 'provisional') return 'review'; // provisional：自動駕駛先行、等待上游核准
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

// ---------- 需求與測試的追溯圖（core/module-format.md 10.6） ----------
// 節點：需求（REQ／LB）、規則（BR／VAL／Q／UI／MIG）、情境（FS）、測試（TC）；連結由各表的 Source、Scenario、Related Test
// 與 traceability.md 的同一列取得（上游 → 下游）。只讀 module-check 已解析的表格，不另訂規則；REMOVED 的列不列入。
export const TRACE_COLS = [['REQ', '需求／Legacy'], ['RULE', '規則'], ['FS', '情境'], ['TC', '測試']];
const TRACE_COL_MAP = {REQ: 'REQ', LB: 'REQ', FS: 'FS', TC: 'TC', BR: 'RULE', VAL: 'RULE', Q: 'RULE', UI: 'RULE', MIG: 'RULE'};
const traceCol = id => { const i = id.indexOf('-'); return i > 0 ? TRACE_COL_MAP[id.slice(0, i)] || null : null; };
const TRACE_ORDER = {REQ: 0, RULE: 1, FS: 2, TC: 3};
const COLLATOR_NUM = new Intl.Collator('en', {numeric: true});
const clip = (v, n = 80) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

export function traceGraph(rowsBy = {}) {
  const nodes = new Map(), edges = new Set(), removed = new Set();
  const TITLE = {'Requirement': 'name', 'Legacy 行為清單': 'behavior', 'Rule': 'rule', 'Migration Rule': 'rule', 'Functional Scenario': 'flow', 'Test Case': 'expected'};
  for (const [table, key] of Object.entries(TITLE)) for (const r of rowsBy[table] || []) {
    if (!r.id) continue;
    const col = traceCol(r.id);
    if (!col) continue;
    if (r.removed) { removed.add(r.id); continue; }
    if (!nodes.has(r.id)) nodes.set(r.id, {id: r.id, col, status: r.status || null, title: clip(r.vals?.[key]) || null, file: r.file, line: r.line});
  }
  const link = (a, b) => {
    if (!a || !b || a === b || removed.has(a) || removed.has(b)) return;
    const ca = traceCol(a), cb = traceCol(b);
    if (!ca || !cb || TRACE_ORDER[ca] >= TRACE_ORDER[cb]) return;
    if (!nodes.has(a)) nodes.set(a, {id: a, col: ca, status: null, title: null, missing: true});
    if (!nodes.has(b)) nodes.set(b, {id: b, col: cb, status: null, title: null, missing: true});
    edges.add(`${a}\u0001${b}`);
  };
  const ids = v => (Array.isArray(v) ? v : []);
  for (const t of ['Rule', 'Migration Rule', 'Functional Scenario', 'Test Case']) for (const r of rowsBy[t] || []) {
    if (!r.id || r.removed) continue;
    for (const s of ids(r.vals?.source)) link(s, r.id);
    for (const f of ids(r.vals?.scenario)) link(f, r.id);
    for (const tc of ids(r.vals?.tests)) link(r.id, tc);
  }
  for (const r of rowsBy['Traceability'] || []) {
    const layers = [ids(r.vals?.source), ids(r.vals?.rule), ids(r.vals?.fs), ids(r.vals?.test)].filter(l => l.length);
    for (let i = 1; i < layers.length; i++) for (const a of layers[i - 1]) for (const b of layers[i]) link(a, b);
    const res = r.vals?.result;
    if (res) for (const tc of ids(r.vals?.test)) if (nodes.has(tc)) nodes.get(tc).result = res;
  }
  const byId = (a, b) => COLLATOR_NUM.compare(a, b);
  return {
    nodes: [...nodes.values()].sort((a, b) => TRACE_ORDER[a.col] - TRACE_ORDER[b.col] || byId(a.id, b.id)),
    edges: [...edges].map(k => k.split('\u0001')).sort((a, b) => byId(a[0], b[0]) || byId(a[1], b[1])),
  };
}

// 追溯圖的索引：上下游與相關測試。畫面與 Excel 共用（由 renderViewer 注入，不可引用外部變數）
export function traceIndex(trace) {
  const by = Object.create(null), up = Object.create(null), down = Object.create(null);
  for (const n of (trace && trace.nodes) || []) { by[n.id] = n; up[n.id] = []; down[n.id] = []; }
  for (const [a, b] of (trace && trace.edges) || []) if (by[a] && by[b]) { down[a].push(b); up[b].push(a); }
  // 關聯上千條時同一節點會被反覆查詢（缺口、清單、Excel），以 DAG 記憶化展開將 O(V*(V+E)) 降為 O(V+E)
  const makeReach = next => {
    const m = Object.create(null), visiting = Object.create(null);
    const calc = id => {
      if (id in m) return m[id];
      if (visiting[id]) return [];
      visiting[id] = 1;
      const seen = Object.create(null), out = [];
      for (const y of next[id] || []) {
        if (!seen[y]) { seen[y] = 1; out.push(y); }
        for (const z of calc(y)) if (!seen[z]) { seen[z] = 1; out.push(z); }
      }
      delete visiting[id];
      m[id] = out;
      return out;
    };
    return calc;
  };
  const memo = fn => { const m = Object.create(null); return id => (id in m ? m[id] : (m[id] = fn(id))); };
  const anc = makeReach(up), des = makeReach(down);
  const reach = memo(id => [id].concat(anc(id), des(id)));
  const api = {
    by, up, down,
    ancestors: anc, descendants: des,
    reach,
    tests: memo(id => (by[id] && by[id].col === 'TC' ? [id] : des(id).filter(x => by[x].col === 'TC'))),
  };
  // 沒有已核准測試（TC 本身：沒有任何上游）
  api.uncovered = memo(id => {
    const n = by[id];
    if (!n) return false;
    if (n.col === 'TC') return !up[id].length;
    return !api.tests(id).some(t => { const st = by[t].status; return st === 'APPROVED' || st === 'VERIFIED'; });
  });
  return api;
}

function moduleTables(dir) {
  const p = path.join(dir, 'design', 'design.md');
  if (!fs.existsSync(p)) return {file: null, found: false, rows: [], issues: []};
  return {file: 'design/design.md', ...parseTableUsage(fs.readFileSync(p, 'utf8'))};
}

// 模組關聯（core/module-format.md 10.8、第 11 節）：design/design.md 的 Module Links／Entry Points；
// 每列附上 module-check 對該列的 X-* 發現（issues），目標 Module 本次修改或刪除了目標功能時由 buildReport 補上 affected。
function moduleLinks(dir, findings = [], cache = undefined) {
  const r = memo(cache, 'links', dir, () => readModuleLinks(dir));
  if (!r) return {file: null, found: false, links: [], entries: []};
  const xFindings = findings.filter(f => f.code.startsWith('X-') && f.file === DESIGN_FILE);
  const byLine = new Map();
  for (const f of xFindings) {
    let a = byLine.get(f.line);
    if (!a) { a = []; byLine.set(f.line, a); }
    a.push({level: f.level, code: f.code, message: f.message});
  }
  const usedLines = new Set();
  const links = r.links.map(l => { usedLines.add(l.line); return {...l, issues: byLine.get(l.line) || []}; });
  const entries = r.entries.map(en => { usedLines.add(en.line); return {...en, issues: byLine.get(en.line) || []}; });
  return {
    file: DESIGN_FILE, found: r.found, links, entries,
    problems: xFindings.filter(f => !usedLines.has(f.line)).map(f => ({level: f.level, code: f.code, line: f.line, message: f.message})),
  };
}

// 模組關聯圖的索引（畫面與 Excel 共用，由 renderViewer 注入，不可引用外部變數）：
// 宣告的關聯（Module Links，REMOVED 不列入）與共用資料表（Table Usage：一方 C／U／D、另一方 R 同一張表）
export function moduleGraph(R) {
  var mods = ((R && R.modules) || []), ids = Object.create(null), edges = Object.create(null), list = [];
  mods.forEach(function (m) { ids[m.id] = m; });
  var edge = function (from, to, kind) {
    var k = from + '\u0001' + to + '\u0001' + kind;
    if (!edges[k]) { edges[k] = {from: from, to: to, kind: kind, links: [], tables: [], missing: !ids[to]}; list.push(edges[k]); }
    return edges[k];
  };
  mods.forEach(function (m) {
    ((m.links && m.links.links) || []).forEach(function (l) {
      if (l.status === 'REMOVED' || !l.target) return;
      edge(m.id, l.target, 'LINK').links.push(l);
    });
  });
  var T = Object.create(null);
  mods.forEach(function (m) {
    ((m.tables && m.tables.rows) || []).forEach(function (r) {
      var t = T[r.table] || (T[r.table] = {w: Object.create(null), r: Object.create(null)});
      r.ops.forEach(function (o) { if (o === 'R') t.r[m.id] = 1; else t.w[m.id] = 1; });
    });
  });
  // 逐對展開的連線數是寫入數 × 讀取數；超過 100 對的資料表改列為 hub（只記名單，O(寫入＋讀取)），不逐對展開
  var hubs = [], hubsOf = Object.create(null);
  Object.keys(T).sort().forEach(function (name) {
    var ws = Object.keys(T[name].w), rs = Object.keys(T[name].r);
    if (ws.length * rs.length > 100) {
      var hub = {table: name, writers: ws, readers: rs}, seen = Object.create(null);
      hubs.push(hub);
      ws.concat(rs).forEach(function (id) { if (!seen[id]) { seen[id] = 1; (hubsOf[id] || (hubsOf[id] = [])).push(hub); } });
      return;
    }
    for (var i = 0; i < ws.length; i++) {
      var a = ws[i];
      for (var j = 0; j < rs.length; j++) {
        var b = rs[j];
        if (a !== b) edge(a, b, 'DATA').tables.push(name);
      }
    }
  });
  var out = Object.create(null), inc = Object.create(null);
  mods.forEach(function (m) { out[m.id] = []; inc[m.id] = []; });
  var plannedSeen = Object.create(null), planned = [];
  for (var ei = 0; ei < list.length; ei++) {
    var e = list[ei];
    (out[e.from] || (out[e.from] = [])).push(e);
    (inc[e.to] || (inc[e.to] = [])).push(e);
    if (e.missing && !plannedSeen[e.to]) { plannedSeen[e.to] = 1; planned.push(e.to); }
  }
  // 等待移轉（PENDING）：只有 PENDING 的連結；目標尚未建立時不算斷鏈
  var pend = function (e) { return e.kind === 'LINK' && e.links.length > 0 && e.links.every(function (l) { return l.status === 'PENDING'; }); };
  var bad = function (e) { return (e.missing && !pend(e)) || e.links.some(function (l) { return (l.issues || []).some(function (i) { return i.level === 'ERROR'; }); }); };
  return {
    modules: mods.map(function (m) { return m.id; }), edges: list, out: out, inc: inc, hubs: hubs, hubsOf: hubsOf,
    broken: function (e) { return bad(e); }, pending: function (e) { return pend(e); },
    planned: planned,
    affected: function (e) { return e.links.some(function (l) { return !!l.affected; }); },
    declared: mods.some(function (m) { return !!(m.links && m.links.found); }),
  };
}

// ---------- 移轉進度（core/module-format.md 10.10） ----------
// 數字沿用 module-check 的 Legacy 覆蓋率（adf-result-comparison 步驟 5）與 comparison.md 的差異清單，不另訂規則。
export const MIGRATION_TYPES = ['MIGRATION', 'RETROFIT_VERIFY'];
// 分類統計：每個比對過的 TC 取最嚴重的一個分類（同一 TC 可能有多筆差異），所以各分類加總等於比對 TC 數
export const COMPARE_ORDER = ['MIGRATION_DEFECT', 'REVIEW_REQUIRED', 'TEST_DATA_PROBLEM', 'SPEC_GAP', 'LEGACY_UNKNOWN', 'APPROVED_BEHAVIOR_CHANGE', 'EQUIVALENT', 'PASS'];
// Module 的移轉狀態：DONE＝適用 Stage 全部完成；COMPARED＝結果比對 Stage 完成；COMPARING＝已有比對結果；NOT_STARTED＝還沒有比對結果
export const MIGRATION_STATES = ['DONE', 'COMPARED', 'COMPARING', 'NOT_STARTED'];

// 基準切換（core/module-format.md 第 18 節）：manifest 的 module.baseline；沒有（舊 Module）為 null
export function cutoverOf(manifest) {
  const b = manifest?.module?.baseline;
  if (!b || typeof b !== 'object') return null;
  const c = b.cutover && typeof b.cutover === 'object' ? b.cutover : {};
  return {authority: b.authority ?? null, status: c.status ?? null, work_item: c.work_item ?? null, decided_by: c.decided_by ?? null, decided_at: c.decided_at ?? null,
    legacy_ref: c.legacy_ref ?? null, legacy_disposition: c.legacy_disposition ?? null};
}

export function migrationOf({type, coverage, rowsBy = {}, progress, cutover = null}) {
  const legacy = coverage?.legacy || null;
  if (!MIGRATION_TYPES.includes(type) && !legacy) return null;
  const worst = {};
  for (const r of rowsBy['差異清單'] || []) {
    const c = r.vals?.cls, at = COMPARE_ORDER.indexOf(c);
    if (at < 0) continue;
    for (const tc of r.vals.tc || []) if (!(tc in worst) || at < COMPARE_ORDER.indexOf(worst[tc])) worst[tc] = c;
  }
  const classes = Object.fromEntries(COMPARE_ORDER.map(c => [c, 0]));
  for (const c of Object.values(worst)) classes[c]++;
  const byId = (a, b) => a.localeCompare(b, 'en', {numeric: true});
  const tcOf = c => Object.keys(worst).filter(tc => worst[tc] === c).sort(byId);
  const cmp = progress?.stages?.find(s => s.key === 'verification.comparison');
  const tc = Object.keys(worst).length;
  const state = progress?.total && progress.done === progress.total ? 'DONE' : cmp?.state === 'done' ? 'COMPARED' : tc ? 'COMPARING' : 'NOT_STARTED';
  return {
    type: type ?? null, state, comparison_stage: cmp ? cmp.raw : null, cutover,
    lb: legacy ? {total: legacy.overall.total, compared: legacy.overall.covered, high: legacy.high_risk.total, high_compared: legacy.high_risk.covered,
      passed: legacy.pass.covered, unknown: legacy.unknown} : null,
    uncovered: legacy ? legacy.overall.uncovered : [], high_uncovered: legacy ? legacy.high_risk.uncovered : [],
    tc, classes, defects: tcOf('MIGRATION_DEFECT'), review: tcOf('REVIEW_REQUIRED'),
  };
}

// 專案的移轉進度：移轉類 Module 的狀態、LB-* 與分類加總；有 module-map.md 時另列地圖中移轉類作業的建立與完成情形
export function migrationTotals(modules, map = null) {
  const list = modules.filter(m => !m.fatal && m.migration);
  const states = Object.fromEntries(MIGRATION_STATES.map(s => [s, 0]));
  const lb = {total: 0, compared: 0, high: 0, high_compared: 0, passed: 0, unknown: 0};
  const classes = Object.fromEntries(COMPARE_ORDER.map(c => [c, 0]));
  let tc = 0;
  const cutover = {total: 0, done: 0, pending: 0};
  for (const m of list) {
    const g = m.migration;
    states[g.state]++;
    if (g.cutover && ['PENDING', 'CUTOVER_DONE'].includes(g.cutover.status)) { cutover.total++; cutover[g.cutover.status === 'PENDING' ? 'pending' : 'done']++; }
    if (g.lb) for (const k of Object.keys(lb)) lb[k] += g.lb[k] || 0;
    for (const c of COMPARE_ORDER) classes[c] += g.classes?.[c] || 0;
    tc += g.tc || 0;
  }
  let mapOut = null;
  if (map) {
    const byId = new Map(modules.map(m => [m.id, m]));
    const rows = map.rows.filter(r => MIGRATION_TYPES.includes(r.scenario)).map(r => {
      const m = byId.get(r.module);
      const state = r.status === 'DROPPED' ? 'DROPPED' : !m ? 'PLANNED' : m.fatal ? 'FATAL' : m.migration?.state ?? 'NOT_STARTED';
      return {module: r.module, name: r.name || null, scenario: r.scenario, priority: /^\d+$/.test(String(r.priority ?? '')) ? Number(r.priority) : null, state, line: r.line};
    });
    const live = rows.filter(r => r.state !== 'DROPPED');
    mapOut = {file: map.file, status: map.status, rows, total: live.length, dropped: rows.length - live.length,
      planned: live.filter(r => r.state === 'PLANNED').length, created: live.filter(r => r.state !== 'PLANNED').length, done: live.filter(r => r.state === 'DONE').length};
  }
  return {modules: list.length, states, lb, tc, classes, cutover, map: mapOut};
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
  // 規格書可放 specification.md 或 srs.md（SPEC_FILES）：列出實際存在的，都沒有時列 specification.md
  const specFile = SPEC_FILES.find(f => fs.existsSync(path.join(dir, f))) ?? SPEC_FILES[0];
  const files = ARTIFACT_FILES.map(([file, label]) => [file === SPEC_FILES[0] ? specFile : file, label]).map(([file, label]) => ({file: `${rel}/${file}`, label, exists: fs.existsSync(path.join(dir, file))}));
  const ver = path.join(dir, 'verification');
  if (fs.existsSync(ver)) {
    const names = fs.readdirSync(ver).sort();
    for (const f of names) if (/^test-report-.+\.md$/.test(f)) files.push({file: `${rel}/verification/${f}`, label: `測試報告 ${f.slice(12, -3)}`, exists: true});
    for (const f of names) if (/^acceptance-.+\.md$/.test(f)) files.push({file: `${rel}/verification/${f}`, label: `驗收清單 ${f.slice(11, -3)}`, exists: true});
  }
  const base = {id: path.basename(dir), path: rel, files, tables: moduleTables(dir)};
  let r;
  try { r = checkModule(dir, {project, git: opts.git, gate: true, rerunHooks: false, cache: opts.cache, track: opts.track}); }
  catch (e) { return {...base, links: moduleLinks(dir, [], opts.cache), fatal: e instanceof YamlError ? `manifest.yaml 超出支援的 YAML 範圍：${e.message}` : e.message}; }
  const manifest = r.manifest ?? null;
  const progress = stageProgress(manifest);
  const m = manifest || {}, wi = m.work_item || {};
  const nn = NOT_NEEDED[wi.type] || {files: [], coverage: []};
  for (const f of files) if (!f.exists && nn.files.some(x => f.file === `${rel}/${x}`)) f.not_needed = true;
  const coverage = {...r.coverage};
  for (const k of nn.coverage) if (coverage[k] && !coverage[k].total) coverage[k] = {...coverage[k], not_needed: true};
  const changed = {};
  for (const kind of ['modified', 'removed']) for (const id of Array.isArray(wi.changes?.[kind]) ? wi.changes[kind] : []) changed[String(id)] = kind;
  const trace = traceGraph(r.rowsBy);
  const out = {
    ...base, links: moduleLinks(dir, r.findings, opts.cache),
    name: m.module?.name ?? null, origin: m.module?.origin ?? null,
    work_item: {id: wi.id ?? null, type: wi.type ?? null, intents: Array.isArray(wi.intents) ? wi.intents : [], title: wi.title ?? null,
      changes: {added: wi.changes?.added?.length ?? 0, modified: wi.changes?.modified?.length ?? 0, removed: wi.changes?.removed?.length ?? 0}},
    review: {status: m.review?.status ?? null, questions: m.review?.questions ?? null, approval: m.review?.approval ?? null},
    blockers: [...(Array.isArray(m.blockers) ? m.blockers : []), ...(Array.isArray(m.review?.blockers) ? m.review.blockers : [])].map(b => typeof b === 'object' ? JSON.stringify(b) : String(b)),
    progress, summary: r.summary, findings: r.findings, coverage, gate: r.gate, ids: idBreakdown(r.defs),
    trace,
    revisions: revisionsOf(dir, {manifest, progressOf: stageProgress, gitEnabled: opts.git !== false, cache: opts.cache, titles: new Map(trace.nodes.map(n => [n.id, n.title]))}),
    migration: migrationOf({type: wi.type, coverage, rowsBy: r.rowsBy, progress, cutover: cutoverOf(m)}),
    next: {...nextHint({manifest, progress, gate: r.gate}), source: 'tool'}, // adf-ask 的判斷（--next）由 buildReport 套用
  };
  Object.defineProperty(out, 'changed', {value: changed, enumerable: false}); // 供 buildReport 標示受影響的關聯，不輸出
  return out;
}

export function tree(project) {
  const skip = new Set(['.git', 'node_modules', '.claude', '.agents']);
  const walk = (abs, rel, depth) => {
    const out = [];
    const ents = fs.readdirSync(abs, {withFileTypes: true}).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of ents) {
      const name = e.name, r = rel ? `${rel}/${name}` : name;
      if (skip.has(name) || r === CACHE_DIR || e.isSymbolicLink()) continue; // 報表的本機快取不列入網站地圖
      if (e.isDirectory()) out.push({name, path: r, children: depth < 6 ? walk(path.join(abs, name), r, depth + 1) : []});
      else out.push({name, path: r});
    }
    return out;
  };
  return ['modules', 'standards', '.adf'].filter(d => fs.existsSync(path.join(project, d)))
    .map(d => ({name: d, path: d, children: walk(path.join(project, d), d, 1)}))
    .concat(ROOT_DOCS.filter(f => { try { return fs.lstatSync(path.join(project, f)).isFile(); } catch { return false; } }).map(f => ({name: f, path: f})));
}

export function buildReport(projectDir, opts = {}) {
  const project = path.resolve(projectDir);
  const modulesDir = path.join(project, 'modules');
  if (!fs.existsSync(project) || !fs.statSync(project).isDirectory()) throw new Error(`找不到專案資料夾：${projectDir}`);
  if (!fs.existsSync(modulesDir)) throw new Error(`專案沒有 modules/：${projectDir}`);
  const allIds = fs.readdirSync(modulesDir).filter(n => fs.existsSync(path.join(modulesDir, n, 'manifest.yaml'))).sort();
  let ids = allIds;
  if (opts.modules?.length) {
    const missing = opts.modules.filter(m => !ids.includes(m));
    if (missing.length) throw new Error(`找不到 Module：${missing.join('、')}`);
    ids = opts.modules;
  }
  // 同一份報表共用 git 查詢與專案檔案的解析結果（不重新執行 Hook，執行期間不寫入專案）
  const cache = opts.cache || createRunCache();
  // reuse：輸入沒變的 Module 沿用上一次的結果（report-cache.mjs，core/module-format.md 10.9）；'read' 只讀快取、不寫回（匯出與 --json 不寫入專案）；
  // 'refresh' 全部重算並寫回快取（完整重算、有標籤的資料）
  const inc = opts.reuse ? openReportCache(project, {codeId: CODE_ID, git: opts.git !== false, allIds, runCache: cache}) : null;
  let manifestLogsPrefetched = false;
  const ensureManifestLogs = pendingIds => {
    if (manifestLogsPrefetched || opts.git === false || pendingIds.length <= 1) return;
    manifestLogsPrefetched = true;
    const top = runGit(project, ['rev-parse', '--show-toplevel'], cache)?.trim();
    if (!top) return;
    const realTop = realpath(top, cache);
    const mRel = toPosix(path.relative(realTop, realpath(modulesDir, cache)));
    if (mRel.startsWith('..')) return;
    prefetchManifestLogs(top, mRel, cache, allIds.map(n => `${mRel ? `${mRel}/` : ''}${n}/manifest.yaml`));
    // 跨 Module 唯一一次批次 prefetchExists + prefetchShow：把所有待計算 Module 的 manifest 歷史與 base 檔案一次讀回
    const specs = [];
    const baseRefs = new Set();
    const pendingRels = new Map();
    for (const id of pendingIds) {
      const rel = mRel ? `${mRel}/${id}` : id;
      pendingRels.set(rel, true);
      const mfRel = `${rel}/manifest.yaml`;
      const logKey = `${top}\0log\0--format=%H\0--\0${mfRel}`;
      const logOut = cache.git.get(logKey);
      if (logOut) {
        const commits = logOut.split('\n').filter(Boolean);
        for (const c of commits) specs.push(`${c}:${mfRel}`);
      }
      try {
        const m = parseYaml(fs.readFileSync(path.join(modulesDir, id, 'manifest.yaml'), 'utf8').replace(/^\uFEFF/, ''));
        const b = m?.work_item?.base_ref;
        if (b !== null && b !== undefined && b !== '') baseRefs.add(String(b));
      } catch { /* 略過 */ }
    }
    if (baseRefs.size) {
      const bases = [...baseRefs];
      prefetchExists(top, bases.map(b => `${b}^{commit}`), cache);
      const pr = toPosix(path.relative(realTop, realpath(project, cache)));
      const pfx = pr ? `${pr}/` : '';
      for (const base of bases) {
        if (runGit(top, ['cat-file', '-e', `${base}^{commit}`], cache) === null) continue;
        const listed = (runGit(top, ['ls-tree', '-r', '--name-only', base, '--', mRel || '.'], cache) || '').split('\n').filter(Boolean);
        const mPrefix = mRel ? `${mRel}/` : '';
        for (const f of listed) {
          if (!/\.(md|ya?ml)$/i.test(f)) continue;
          const rest = mPrefix && f.startsWith(mPrefix) ? f.slice(mPrefix.length) : f;
          const slash = rest.indexOf('/');
          if (slash < 0) continue;
          const modRel = mPrefix + rest.slice(0, slash);
          if (pendingRels.has(modRel)) specs.push(`${base}:${f}`);
        }
        specs.push(`${base}:${pfx}standards/hooks.md`, `${base}:${pfx}standards/guidance.md`);
      }
    }
    if (specs.length) prefetchShow(top, specs, cache);
  };
  const modules = new Array(ids.length);
  const pending = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const hit = opts.reuse === 'refresh' ? inc.skip(id) : inc?.get(id);
    if (hit) modules[i] = hit;
    else pending.push([i, id]);
  }
  if (pending.length) {
    ensureManifestLogs(pending.map(([, id]) => id));
    for (const [i, id] of pending) {
      const touched = new Set();
      const m = moduleReport(project, path.join(modulesDir, id), {...opts, cache, track: p => touched.add(p)});
      inc?.put(id, m, touched);
      modules[i] = m;
    }
  }
  if (inc && opts.reuse !== 'read') inc.save();
  for (const m of modules) {
    const override = !m.fatal && opts.next?.[m.id];
    if (override) m.next = {skill: override, reason: 'adf-ask 依實際 Artifact 判斷', source: 'adf-ask'};
  }
  // 目標 Module 本次修改或刪除了關聯指向的功能（與 module-check 的 X-10 相同認定）
  const byId = new Map(modules.map(m => [m.id, m]));
  for (const m of modules) for (const l of m.links?.links || []) {
    const kind = l.feature && byId.get(l.target)?.changed?.[l.feature];
    if (kind && l.status !== 'REMOVED') l.affected = kind;
  }
  let toolVersion = null;
  try { toolVersion = parseYaml(fs.readFileSync(path.join(project, '.adf/project.yaml'), 'utf8')).tool_version ?? null; } catch { /* 沒有或格式不符 */ }
  const lock = readJson(path.join(project, 'skills-lock.json'));
  const refs = lock?.skills ? [...new Set(Object.values(lock.skills).map(s => s?.ref).filter(Boolean))] : [];
  const ok = modules.filter(m => !m.fatal);
  const verdicts = {READY: 0, HUMAN_REQUIRED: 0, BLOCKED: 0, FATAL: modules.length - ok.length};
  for (const m of ok) verdicts[m.gate.verdict]++;
  const stagesDone = ok.reduce((s, m) => s + m.progress.done, 0), stagesTotal = ok.reduce((s, m) => s + m.progress.total, 0);
  let map = null;
  // 只看部分 Module（--module）時不比對模組地圖，避免沒列入的 Module 被當成尚未建立
  if (!opts.modules?.length) try { map = readMap(project); } catch { /* 模組地圖無法讀取時不列入，K-01 由 module-map.mjs check 報告 */ }
  const migration = migrationTotals(modules, map);
  const report = {
    tool: 'adf-report', format: REPORT_FORMAT, generated_at: (opts.now || new Date()).toISOString(),
    project: {name: path.basename(project), tool_version: toolVersion, skills_ref: refs},
    totals: {
      modules: modules.length, verdicts, stages_done: stagesDone, stages_total: stagesTotal,
      percent: stagesTotal ? Math.floor(stagesDone / stagesTotal * 100) : 0,
      error: ok.reduce((s, m) => s + m.summary.error, 0), warn: ok.reduce((s, m) => s + m.summary.warn, 0),
      blockers: ok.reduce((s, m) => s + m.blockers.length, 0),
    },
    migration,
    revisions: revisionTotals(modules),
    gate_states: GATE_STATES,
    snapshot: null, modules,
  };
  // 這次重算與沿用的 Module 數（不輸出到資料）
  Object.defineProperty(report, 'build', {value: {reused: inc?.stats.reused ?? 0, computed: inc ? inc.stats.computed : modules.length, reasons: inc?.stats.reasons ?? {}}, enumerable: false});
  return report;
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
      : {id: m.id, verdict: m.gate.verdict, percent: m.progress.percent, error: m.summary.error, warn: m.summary.warn, blockers: m.blockers.length,
        work_item: m.work_item?.id ?? null, version: m.revisions?.current ?? null}),
  };
}

export function readSnapshot(project, id) {
  if (!SNAPSHOT_ID.test(String(id))) return null;
  const r = readJson(path.join(snapshotsDir(project), `${id}.json`));
  return r && r.tool === 'adf-report' ? r : null;
}

function snapshotIds(project) {
  const dir = snapshotsDir(project);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.json') && SNAPSHOT_ID.test(f.slice(0, -5))).map(f => f.slice(0, -5))
    .sort((x, y) => COLLATOR_NUM.compare(x, y));
}

// 由舊到新；無法讀取的檔案標示 broken，不中斷
export function listSnapshots(project) {
  return snapshotIds(project).map(id => { const r = readSnapshot(project, id); return r ? {...summarize(r), id} : {id, broken: true}; });
}

export function gitInfo(project, runCache) {
  const g = args => { const out = runGit(project, args, runCache); return out === null ? null : out.trim(); };
  const commit = g(['rev-parse', 'HEAD']);
  if (!commit) return null;
  const status = g(['status', '--porcelain', '--', '.', ':(exclude).adf/reports']);
  return {commit, branch: g(['rev-parse', '--abbrev-ref', 'HEAD']), dirty: Boolean(status)};
}

// 自動保留最新 keep 份沒有標籤的快照；有標籤（結案等里程碑）與無法讀取的檔案一律保留
export function pruneSnapshots(project, keep = SNAPSHOT_KEEP, preloaded = null) {
  const n = Number(keep);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--keep 必須是正整數：${keep}`);
  const plain = (preloaded || listSnapshots(project)).filter(s => !s.broken && !s.label);
  const removed = plain.slice(0, Math.max(0, plain.length - n)).map(s => s.id);
  for (const id of removed) fs.rmSync(path.join(snapshotsDir(project), `${id}.json`), {force: true});
  return removed;
}

// 建立快照：一律涵蓋全部 Module、不含 --next；內容與最新一份相同且沒有標籤時不寫檔
// 輸入沒變的 Module 沿用上一次的結果（reuse）；有標籤的資料（例如「結案」）一律完整重算
export function createSnapshot(projectDir, {label = null, trigger = 'cli', git = true, now = new Date(), keep = SNAPSHOT_KEEP, reuse = !label} = {}) {
  const project = path.resolve(projectDir);
  const runCache = createRunCache();
  const report = buildReport(project, {git, now, cache: runCache, reuse: reuse && !label ? true : 'refresh'});
  const existingIds = snapshotIds(project);
  let latest = null, latestId = null;
  for (let i = existingIds.length - 1; i >= 0; i--) {
    const r = readSnapshot(project, existingIds[i]);
    if (r) { latest = r; latestId = existingIds[i]; break; }
  }
  if (latest && !label && sameContent(latest, report)) return {created: false, id: latest.snapshot?.id ?? latestId, report: latest, pruned: [], build: report.build};
  const dir = snapshotsDir(project);
  fs.mkdirSync(dir, {recursive: true});
  const base = snapshotId(now);
  let id = base;
  for (let i = 2; fs.existsSync(path.join(dir, `${id}.json`)); i++) id = `${base}-${i}`;
  report.snapshot = {id, trigger, label: label ? String(label).trim().slice(0, 80) : null, git: git ? gitInfo(project, runCache) : null};
  const file = path.join(dir, `${id}.json`), tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(report, null, 1)}\n`);
  fs.renameSync(tmp, file);
  return {created: true, id, report, pruned: pruneSnapshots(project, keep), build: report.build};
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
  const key = f => f.level + '|' + f.code + '|' + (f.file || '') + '|' + f.message;
  const meta = r => ({id: r.snapshot ? r.snapshot.id : null, generated_at: r.generated_at, label: r.snapshot ? r.snapshot.label : null, git: r.snapshot ? r.snapshot.git : null});
  const ta = a.totals, tb = b.totals, V = x => x.verdicts || {};
  const totals = {
    modules: d(ta.modules, tb.modules, 0), percent: d(ta.percent, tb.percent, 1), stages_done: d(ta.stages_done, tb.stages_done, 1),
    ready: d(V(ta).READY, V(tb).READY, 1), human: d(V(ta).HUMAN_REQUIRED, V(tb).HUMAN_REQUIRED, 0),
    blocked: d(V(ta).BLOCKED, V(tb).BLOCKED, -1), fatal: d(V(ta).FATAL, V(tb).FATAL, -1),
    error: d(ta.error, tb.error, -1), warn: d(ta.warn, tb.warn, -1), blockers: d(ta.blockers, tb.blockers, -1),
  };
  const verdict = m => m ? (m.fatal ? 'FATAL' : m.gate.verdict) : null;
  const ma = Object.create(null), mb = Object.create(null);
  (a.modules || []).forEach(m => { ma[m.id] = m; });
  (b.modules || []).forEach(m => { mb[m.id] = m; });
  const ids = (b.modules || []).map(m => m.id).concat((a.modules || []).map(m => m.id).filter(id => !mb[id]));
  const flow = Object.create(null), stageAgg = Object.create(null), added = [], resolved = [];
  const agg = (m, side) => { if (!m || m.fatal) return; m.progress.stages.forEach(s => {
    const x = stageAgg[s.key] || (stageAgg[s.key] = {key: s.key, label: s.label, a: {done: 0, total: 0}, b: {done: 0, total: 0}});
    if (s.state !== 'na') { x[side].total++; if (s.state === 'done') x[side].done++; } }); };
  const modules = ids.map(id => {
    const x = ma[id], y = mb[id];
    agg(x, 'a'); agg(y, 'b');
    const ok = m => m && !m.fatal;
    // Work Item 不同＝開始了新的一版：Stage 重新計算，完成 % 下降不是退步
    const wa = ok(x) ? x.work_item.id : null, wb = ok(y) ? y.work_item.id : null;
    const cur = m => (m && m.revisions && m.revisions.versions.filter(v => v.current)[0]) || null;
    const row = {id, name: (y || x).name || null, status: !x ? 'added' : !y ? 'removed' : 'same', verdict: {a: verdict(x), b: verdict(y)},
      percent: d(ok(x) ? x.progress.percent : null, ok(y) ? y.progress.percent : null, 1),
      error: d(ok(x) ? x.summary.error : null, ok(y) ? y.summary.error : null, -1),
      warn: d(ok(x) ? x.summary.warn : null, ok(y) ? y.summary.warn : null, -1),
      blockers: d(ok(x) ? x.blockers.length : null, ok(y) ? y.blockers.length : null, -1),
      stages: [], gates: [], coverage: [], findings: {added: [], resolved: []},
      work_item: {a: wa, b: wb, changed: ok(x) && ok(y) && wa !== wb, version_a: (cur(x) || {}).version || null, version_b: (cur(y) || {}).version || null, phase: (cur(y) || {}).phase || null}};
    if (row.work_item.changed && row.percent.delta) row.percent.trend = 'changed';
    if (x && y) flow[`${row.verdict.a}>${row.verdict.b}`] = (flow[`${row.verdict.a}>${row.verdict.b}`] || 0) + 1;
    if (ok(x) && ok(y)) {
      const sa = Object.create(null);
      x.progress.stages.forEach(s => { sa[s.key] = s; });
      y.progress.stages.forEach(s => { const p = sa[s.key]; if (p && p.state !== s.state) row.stages.push({key: s.key, label: s.label, a: p.state, b: s.state}); });
      const ga = Object.create(null);
      x.gate.gates.forEach(g => { ga[g.id] = g; });
      y.gate.gates.forEach(g => { const p = ga[g.id]; if (p && p.state !== g.state) row.gates.push({id: g.id, name: g.name, a: p.state, b: g.state}); });
      const ca = covMap(x.coverage), cb = covMap(y.coverage);
      Object.keys(cb).concat(Object.keys(ca).filter(k => !(k in cb))).forEach(k => {
        if (ca[k] == null && cb[k] == null) return;
        row.coverage.push(Object.assign({label: k}, d(ca[k] ?? null, cb[k] ?? null, 1)));
      });
    }
    const fa = Object.create(null), fb = Object.create(null);
    ((x && x.findings) || []).forEach(f => { fa[key(f)] = f; });
    ((y && y.findings) || []).forEach(f => { fb[key(f)] = f; });
    Object.keys(fb).forEach(k => { if (!fa[k]) row.findings.added.push(fb[k]); });
    Object.keys(fa).forEach(k => { if (!fb[k]) row.findings.resolved.push(fa[k]); });
    row.findings.added.forEach(f => added.push(Object.assign({module: id}, f)));
    row.findings.resolved.forEach(f => resolved.push(Object.assign({module: id}, f)));
    if (row.status === 'same' && (row.work_item.changed || row.verdict.a !== row.verdict.b || row.percent.delta || row.error.delta || row.warn.delta || row.blockers.delta ||
      row.stages.length || row.gates.length || row.findings.added.length || row.findings.resolved.length || row.coverage.some(c => c.trend !== 'same'))) row.status = 'changed';
    return row;
  });
  return {a: meta(a), b: meta(b), totals, flow, stages: Object.keys(stageAgg).map(k => stageAgg[k]).filter(s => s.a.total || s.b.total),
    modules, findings: {added, resolved}};
}

// ---------- 匯出 Excel（core/module-format.md 10.7） ----------
// reportSheets 把一份報表資料轉成工作表（只用資料內容，舊版資料缺少的欄位留空）；xlsxBytes 產生 .xlsx（Office Open XML，
// 不壓縮的 ZIP，不需外部套件）。兩者由 renderViewer 注入畫面，在瀏覽器產生檔案，不經伺服器、不寫入專案。
export function reportSheets(R) {
  const STATE = {done: '完成', pending: '未完成', review: '待簽核', failed: '不通過', na: '不適用'};
  const VERDICT = {READY: '可進結案 Gate', HUMAN_REQUIRED: '待 Human 確認', BLOCKED: '阻擋', FATAL: '無法檢查'};
  const GS = (R && R.gate_states) || {PASS: '通過', BLOCKED: '阻擋', HUMAN: '待確認', NOT_APPLICABLE: '不適用'};
  const COL = {REQ: '需求／Legacy', RULE: '規則', FS: '情境', TC: '測試'};
  const SRC = {EXISTING: '現行', NEW: '額外新增'};
  const mods = (R && R.modules) || [], ok = mods.filter(m => !m.fatal), t = (R && R.totals) || {}, v = t.verdicts || {}, snap = (R && R.snapshot) || {};
  const pct = m => (!m || m.ratio == null ? null : Math.floor(m.ratio * 100));
  const join = a => (a || []).join('、');
  // 版本性質與狀態（10.11；本函式注入畫面，不可引用外部常數）
  const PH = {INITIAL: '首次開發', POST_CLOSE: '結案後異動', OVERLAP: '前版未完成又異動', UNKNOWN: '異動（無前版紀錄）'};
  const VS = {CLOSED: '已完成', IN_PROGRESS: '進行中', SUPERSEDED: '未完成即被取代'};
  const curV = m => (m.revisions && m.revisions.versions.filter(x => x.current)[0]) || null;
  const sheets = [];
  sheets.push({name: '總覽', widths: [20, 50], rows: [['項目', '內容'],
    ['專案', (R && R.project && R.project.name) || ''], ['資料時間', (R && R.generated_at) || ''], ['標籤', snap.label || ''],
    ['commit', snap.git ? String(snap.git.commit || '') + (snap.git.dirty ? '（有未提交變更）' : '') : ''], ['branch', (snap.git && snap.git.branch) || ''],
    ['ADF 版本', (R && R.project && R.project.tool_version) || ''], ['Module', t.modules ?? mods.length], ['整體 Stage 完成 %', t.percent ?? ''],
    ['完成 Stage／適用 Stage', `${t.stages_done ?? ''}／${t.stages_total ?? ''}`], ['可進結案 Gate', v.READY ?? ''], ['待 Human 確認', v.HUMAN_REQUIRED ?? ''],
    ['阻擋', v.BLOCKED ?? ''], ['無法檢查', v.FATAL ?? ''], ['錯誤', t.error ?? ''], ['警告', t.warn ?? ''], ['Blockers', t.blockers ?? ''],
    ...(R && R.migration && (R.migration.modules || R.migration.map) ? (() => {
      const M = R.migration, l = M.lb, f = (a, b) => (b ? `${a}／${b}（${Math.floor(a / b * 100)}%）` : '不適用');
      return [['移轉類 Module（MIGRATION／RETROFIT_VERIFY）', M.modules], ['移轉完成 Module', M.states.DONE], ['LB 整體涵蓋（已比對／總數）', f(l.compared, l.total)],
        ['LB 高風險涵蓋', f(l.high_compared, l.high)], ['LB 通過率（通過／已比對）', f(l.passed, l.compared)], ['LB 確定度 UNKNOWN', l.unknown],
        ['比對 TC', M.tc], ['MIGRATION_DEFECT（TC）', M.classes.MIGRATION_DEFECT], ['REVIEW_REQUIRED（TC）', M.classes.REVIEW_REQUIRED],
        ['已切換基準（已切換／有 Legacy 基準的 Module）', M.cutover ? f(M.cutover.done, M.cutover.total) : '不適用']]
        .concat(M.map ? [['模組地圖移轉作業（不含不做）', M.map.total], ['已建立 Module', M.map.created], ['尚未建立', M.map.planned], ['移轉完成', f(M.map.done, M.map.total)]] : []);
    })() : []),
    ...(R && R.revisions ? [['首次開發 Module', R.revisions.phases.INITIAL], ['結案後異動 Module', R.revisions.phases.POST_CLOSE], ['前版未完成又異動 Module', R.revisions.phases.OVERLAP],
      ['曾完成至少一版的 Module', R.revisions.delivered], ['重複異動的功能', R.revisions.repeated]] : []),
    ['說明', '工具結論不等於核准；結案預檢 G-13 依既有 Hook 紀錄，正式結案以 module-check --gate 為準。']]});
  sheets.push({name: 'Module', widths: [16, 24, 12, 12, 18, 10, 12, 14, 16, 8, 8, 10, 24, 40, 8, 18, 12], rows: [['Module', '名稱', 'Work Item', 'Type', 'Intents', '本版完成 %', '完成／適用', '目前 Stage', '結案預檢', '錯誤', '警告', 'Blockers', '下一步', '理由', '版本', '版本性質', '已完成版本數']]
    .concat(mods.map(m => m.fatal ? [m.id, '', '', '', '', null, '', '', VERDICT.FATAL, null, null, null, '', m.fatal]
      : [m.id, m.name || '', m.work_item.id || '', m.work_item.type || '', join(m.work_item.intents), m.progress.percent, `${m.progress.done}／${m.progress.total}`,
        ((m.progress.stages.filter(x => x.key === m.progress.current)[0]) || {}).label || '', VERDICT[m.gate.verdict] || m.gate.verdict,
        m.summary.error, m.summary.warn, m.blockers.length, (m.next && m.next.skill) || '', (m.next && m.next.reason) || '',
        curV(m) ? `V${curV(m).version}` : '', curV(m) ? PH[curV(m).phase] : '', m.revisions ? m.revisions.closed : null]))});
  const stages = ok.length ? ok[0].progress.stages : [];
  sheets.push({name: 'Stage', widths: [16].concat(stages.map(() => 11)), rows: [['Module'].concat(stages.map(x => x.label))]
    .concat(ok.map(m => [m.id].concat(m.progress.stages.map(x => STATE[x.state] || x.state))))});
  const gates = [['Module', 'Gate', '名稱', '狀態', '說明']];
  for (const m of ok) for (const g of m.gate.gates || []) gates.push([m.id, g.id, g.name, GS[g.state] || g.state, (g.reasons || []).join('\n')]);
  sheets.push({name: '結案預檢', widths: [16, 8, 24, 10, 80], rows: gates});
  const cov = [['Module', '項目', '已涵蓋', '總數', '%', '未涵蓋', '只有未核准測試']];
  const covRow = (m, label, c) => { if (c && c.total) cov.push([m.id, label, c.covered, c.total, pct(c), join(c.uncovered), join(c.draft_only)]); };
  for (const m of ok) {
    const c = m.coverage || {};
    covRow(m, 'Requirement', c.requirement);
    for (const k of Object.keys(c.rules || {})) covRow(m, `Rule ${k}`, c.rules[k]);
    covRow(m, 'Functional Scenario', c.scenario); covRow(m, '本次變更', c.changes);
    if (c.legacy) { covRow(m, 'Legacy 整體', c.legacy.overall); covRow(m, 'Legacy 高風險', c.legacy.high_risk); covRow(m, 'Legacy 通過', c.legacy.pass); }
    covRow(m, '驗收', c.acceptance);
  }
  sheets.push({name: '覆蓋率', widths: [16, 20, 8, 8, 6, 50, 40], rows: cov});
  // 移轉進度（10.10）：分類順序與 COMPARE_ORDER 相同（本函式注入畫面，不可引用外部常數）
  const CLS = ['MIGRATION_DEFECT', 'REVIEW_REQUIRED', 'TEST_DATA_PROBLEM', 'SPEC_GAP', 'LEGACY_UNKNOWN', 'APPROVED_BEHAVIOR_CHANGE', 'EQUIVALENT', 'PASS'];
  const MST = {DONE: '完成', COMPARED: '比對完成', COMPARING: '比對中', NOT_STARTED: '尚未比對', PLANNED: '尚未建立', DROPPED: '不做', FATAL: '無法檢查'};
  const frac = (a, b) => (b ? `${a}／${b}（${Math.floor(a / b * 100)}%）` : '不適用');
  const mg = [['Module', '名稱', 'Work Type', '移轉狀態', 'Stage 完成 %', 'LB 總數', '整體涵蓋（已比對／總數）', '高風險涵蓋', '通過率（通過／已比對）', 'UNKNOWN', '比對 TC'].concat(CLS, ['MIGRATION_DEFECT 的 TC', '未涵蓋的高風險 LB', '未涵蓋的 LB', '基準權威', '基準切換', '切換時間', '舊程式 legacy_ref', '舊程式處置'])];
  for (const m of ok) {
    const g = m.migration;
    if (!g) continue;
    const l = g.lb;
    mg.push([m.id, m.name || '', g.type || '', MST[g.state] || g.state, m.progress.percent, l ? l.total : null, l ? frac(l.compared, l.total) : '不適用', l ? frac(l.high_compared, l.high) : '不適用',
      l ? frac(l.passed, l.compared) : '不適用', l ? l.unknown : null, g.tc].concat(CLS.map(c => (g.classes && g.classes[c]) || 0), [join(g.defects), join(g.high_uncovered), join(g.uncovered)], g.cutover ? [g.cutover.authority || '', g.cutover.status || '', g.cutover.decided_at || '', g.cutover.legacy_ref || '', g.cutover.legacy_disposition || ''] : ['', '', '', '', '']));
  }
  const MT = R && R.migration;
  if (MT && MT.map) for (const r of MT.map.rows) if (r.state === 'PLANNED' || r.state === 'DROPPED') mg.push([r.module, r.name || '', r.scenario, MST[r.state], null, null, '', '', '', null, null].concat(CLS.map(() => null), ['', '', '', '', '', '', '', '']));
  sheets.push({name: '移轉進度', widths: [16, 24, 14, 10, 10, 8, 18, 14, 18, 9, 8].concat(CLS.map(() => 10), [30, 30, 40, 18, 16, 20, 20, 12]), rows: mg});
  const rv = [['Module', '名稱', '版本', 'Work Item', '標題', 'Type', 'Intents', '版本性質', '狀態', '完成 %', '完成後重新開啟', '開始', '完成', '新增', '修改', '刪除']];
  const rp = [['Module', 'ID', '說明', '異動次數', '異動版本']];
  const KD = {added: '新增', modified: '修改', removed: '刪除'};
  for (const m of ok) if (m.revisions) {
    for (const x of m.revisions.versions) rv.push([m.id, m.name || '', `V${x.version}`, x.id, x.title || '', x.type || '', join(x.intents), PH[x.phase], VS[x.state], x.percent, x.reopened,
      x.started_at || '', x.closed_at || '', join(x.changes.added), join(x.changes.modified), join(x.changes.removed)]);
    for (const x of m.revisions.repeated) rp.push([m.id, x.id, x.title || '', x.times, x.history.map(h => `V${h.version} ${KD[h.kind]}（${h.work_item}）`).join('、')]);
  }
  const tr = [['Module', 'ID', '類型', '說明', '狀態', '上游', '下游', '相關測試', '已核准測試', '沒有已核准測試', '執行結果', '檔案']];
  const links = [['Module', '上游 ID', '上游類型', '下游 ID', '下游類型']];
  for (const m of ok) {
    if (!m.trace) continue;
    const x = traceIndex(m.trace);
    for (const n of m.trace.nodes) {
      if (n.col === 'TC') {
        tr.push([m.id, n.id, COL[n.col] || n.col, n.missing ? '（未定義）' : n.title || '', n.status || '', join(x.up[n.id]), join(x.down[n.id]),
          '', null, x.up[n.id].length ? '' : '沒有上游',
          n.result || '', n.file ? `${m.path}/${n.file}${n.line ? ':' + n.line : ''}` : '']);
      } else {
        const tests = x.tests(n.id);
        let good = 0;
        for (let i = 0; i < tests.length; i++) { const st = x.by[tests[i]].status; if (st === 'APPROVED' || st === 'VERIFIED') good++; }
        tr.push([m.id, n.id, COL[n.col] || n.col, n.missing ? '（未定義）' : n.title || '', n.status || '', join(x.up[n.id]), join(x.down[n.id]),
          join(tests), good, good ? '' : 'Y',
          n.result || '', n.file ? `${m.path}/${n.file}${n.line ? ':' + n.line : ''}` : '']);
      }
    }
    for (const [a, b] of m.trace.edges) links.push([m.id, a, COL[x.by[a].col], b, COL[x.by[b].col]]);
  }
  sheets.push({name: '需求追溯', widths: [16, 12, 12, 40, 14, 24, 24, 30, 10, 14, 10, 40], rows: tr});
  sheets.push({name: '追溯連結', widths: [16, 12, 12, 12, 12], rows: links});
  const tb = [['資料表', '來源', 'Module', 'C 新增', 'R 查詢', 'U 修改', 'D 刪除', '功能', '用途', '限制', '檔案']];
  const tRows = [];
  for (const m of mods) for (const r of (m.tables && m.tables.rows) || []) {
    const ops = r.ops;
    tRows.push([r.table, SRC[r.source] || r.source || '（未填）', m.id,
      ops.indexOf('C') >= 0 ? 'Y' : '', ops.indexOf('R') >= 0 ? 'Y' : '', ops.indexOf('U') >= 0 ? 'Y' : '', ops.indexOf('D') >= 0 ? 'Y' : '',
      join(r.features), r.purpose || '', r.limits || '', `${m.path}/${m.tables.file}:${r.line}`]);
  }
  const coll = new Intl.Collator();
  tRows.sort((a, b) => coll.compare(String(a[0]), String(b[0])) || coll.compare(String(a[2]), String(b[2])));
  sheets.push({name: '資料表', widths: [24, 10, 16, 7, 7, 7, 7, 24, 40, 30, 40], rows: tb.concat(tRows)});
  const LT = {NAVIGATE: '畫面跳轉', EMBED: '嵌入／彈出', API: 'API', EVENT: '事件'};
  const IT = {HIDE: '隱藏入口', DISABLE: '停用並提示', LEGACY: '開啟 Legacy 畫面'};
  const ml = [['來源 Module', '類型', '觸發', '目標 Module', '目標功能', '參數', '說明', '過渡處理', 'Status', '目標本次變更', '問題', '檔案']];
  for (const m of mods) for (const l of (m.links && m.links.links) || []) ml.push([m.id, LT[l.type] ? `${l.type} ${LT[l.type]}` : l.type || '', join(l.triggers), l.target || '', l.feature || (l.tbd ? '待定' : ''), join(l.params),
    l.desc || '', l.interim ? `${l.interim} ${IT[l.interim] || ''}`.trim() : '', l.status || '', l.affected === 'removed' ? '刪除' : l.affected === 'modified' ? '修改' : '', (l.issues || []).map(i => `${i.code} ${i.message}`).join('\n'), `${m.path}/${m.links.file}:${l.line}`]);
  const g = moduleGraph(R);
  for (const e of g.edges) if (e.kind === 'DATA') ml.push([e.from, 'DATA 共用資料表', '', e.to, '', '', `${e.from} 寫入、${e.to} 讀取：${join(e.tables)}`, '', '', '', '', '']);
  for (const h of g.hubs) ml.push([`${h.writers.length} 個 Module`, 'DATA 大量共用資料表', '', `${h.readers.length} 個 Module`, '', '', `${h.table}：使用的 Module 見「資料表」工作表`, '', '', '', '', '']);
  sheets.push({name: '模組關聯', widths: [16, 16, 18, 16, 12, 18, 36, 16, 10, 12, 50, 36], rows: ml});
  const ep = [['Module', '開放功能', '類型', '參數（? 為選填）', '說明', 'Status', '使用的 Module']];
  for (const m of mods) {
    const ents = (m.links && m.links.entries) || [];
    if (!ents.length) continue;
    const callersByFeat = Object.create(null);
    for (const e of g.inc[m.id] || []) {
      if (e.kind !== 'LINK') continue;
      for (const l of e.links) {
        if (!l.feature) continue;
        const arr = callersByFeat[l.feature] || (callersByFeat[l.feature] = []);
        if (arr[arr.length - 1] !== e.from) arr.push(e.from);
      }
    }
    for (const en of ents) ep.push([m.id, en.feature || '', join(en.types), join((en.params || []).map(p => p.name + (p.required ? '' : '?'))), en.desc || '', en.status || '', join(callersByFeat[en.feature] || [])]);
  }
  sheets.push({name: '開放入口', widths: [16, 12, 18, 24, 36, 10, 30], rows: ep});
  const fd = [['Module', '等級', '代碼', '檔案', '行', 'ID', '說明']];
  for (const m of mods) {
    if (m.fatal) { fd.push([m.id, 'ERROR', '', 'manifest.yaml', null, '', m.fatal]); continue; }
    for (const f of m.findings || []) fd.push([m.id, f.level, f.code, f.file ? `${m.path}/${f.file}` : '', f.line, f.id || '', f.message]);
  }
  sheets.push({name: '變更紀錄', widths: [16, 24, 8, 14, 36, 12, 18, 18, 14, 8, 12, 26, 26, 30, 30, 20], rows: rv});
  sheets.push({name: '重複異動功能', widths: [16, 12, 40, 10, 60], rows: rp});
  sheets.push({name: '檢查發現', widths: [16, 8, 8, 40, 6, 12, 80], rows: fd});
  return sheets;
}

export function xlsxBytes(sheets) {
  const enc = new TextEncoder();
  const CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;
  const XML_RE = /[&<>"]/g;
  const ESC_MAP = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'};
  const esc = v => {
    let s = typeof v === 'string' ? v : String(v);
    if (CTRL_RE.test(s)) { CTRL_RE.lastIndex = 0; s = s.replace(CTRL_RE, ''); }
    if (XML_RE.test(s)) { XML_RE.lastIndex = 0; s = s.replace(XML_RE, c => ESC_MAP[c]); }
    return s;
  };
  const colCache = [];
  const colName = i => {
    if (colCache[i] !== undefined) return colCache[i];
    let s = '', n = i + 1;
    while (n) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return (colCache[i] = s);
  };
  const used = Object.create(null);
  const names = sheets.map((sh, i) => {
    let n = String(sh.name || `Sheet${i + 1}`).replace(/[[\]:*?/\\]/g, '_').slice(0, 31) || `Sheet${i + 1}`;
    let k = 2; while (used[n.toLowerCase()]) n = `${n.slice(0, 28)}_${k++}`;
    used[n.toLowerCase()] = 1; return n;
  });
  const widths = sheets.map(sh => {
    const rows = sh.rows || [];
    let w = 1;
    for (let i = 0; i < rows.length; i++) if (rows[i].length > w) w = rows[i].length;
    return w;
  });
  const sheetXml = (sh, width) => {
    const rows = sh.rows || [];
    for (let ci = 0; ci < width; ci++) colName(ci);
    const out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'];
    if (rows.length > 1) out.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
    const ws = sh.widths || [];
    if (ws.length) {
      out.push('<cols>');
      for (let i = 0; i < ws.length; i++) out.push(`<col min="${i + 1}" max="${i + 1}" width="${ws[i]}" customWidth="1"/>`);
      out.push('</cols>');
    }
    out.push('<sheetData>');
    for (let ri = 0; ri < rows.length; ri++) {
      const r = rows[ri], rn = ri + 1, isHead = ri === 0;
      out.push(`<row r="${rn}">`);
      for (let ci = 0; ci < r.length; ci++) {
        const v = r[ci];
        if (v === null || v === undefined || v === '') continue;
        if (typeof v === 'number' && isFinite(v)) out.push(`<c r="${colCache[ci]}${rn}"${isHead ? ' s="1"' : ''}><v>${v}</v></c>`);
        else { const t = String(v); out.push(`<c r="${colCache[ci]}${rn}" t="inlineStr" s="${isHead ? 1 : 2}"><is><t xml:space="preserve">${esc(t.length > 32767 ? t.slice(0, 32767) : t)}</t></is></c>`); }
      }
      out.push('</row>');
    }
    out.push('</sheetData>');
    if (rows.length > 1) out.push(`<autoFilter ref="A1:${colCache[width - 1]}${rows.length}"/>`);
    out.push('</worksheet>');
    return out.join('');
  };
  const files = [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets>' +
      (() => { const d = sheets.map((sh, i) => ((sh.rows || []).length > 1 ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(names[i]).replace(/'/g, "''")}'!$A$1:$${colName(widths[i] - 1)}$${sh.rows.length}</definedName>` : '')).join(''); return d ? `<definedNames>${d}</definedNames>` : ''; })() + '</workbook>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDE6F5"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
  ].concat(sheets.map((sh, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sh, widths[i])]));
  // ZIP（STORE，不壓縮）；CRC-32 表以 Uint32Array 快取於函式本身，保持 100% 自足
  let table = xlsxBytes._t;
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
    xlsxBytes._t = table;
  }
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const parts = [], central = []; let offset = 0, csize = 0;
  const u16 = (a, o, v) => { a[o] = v & 255; a[o + 1] = (v >>> 8) & 255; };
  const u32 = (a, o, v) => { a[o] = v & 255; a[o + 1] = (v >>> 8) & 255; a[o + 2] = (v >>> 16) & 255; a[o + 3] = (v >>> 24) & 255; };
  for (const [name, text] of files) {
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const h = new Uint8Array(30 + nb.length);
    u32(h, 0, 0x04034b50); u16(h, 4, 20); u16(h, 6, 0x0800); u16(h, 8, 0); u16(h, 10, 0); u16(h, 12, 0x21); u32(h, 14, crc); u32(h, 18, data.length); u32(h, 22, data.length); u16(h, 26, nb.length); u16(h, 28, 0); h.set(nb, 30);
    const c = new Uint8Array(46 + nb.length);
    u32(c, 0, 0x02014b50); u16(c, 4, 20); u16(c, 6, 20); u16(c, 8, 0x0800); u16(c, 10, 0); u16(c, 12, 0); u16(c, 14, 0x21); u32(c, 16, crc); u32(c, 20, data.length); u32(c, 24, data.length);
    u16(c, 28, nb.length); u16(c, 30, 0); u16(c, 32, 0); u16(c, 34, 0); u16(c, 36, 0); u32(c, 38, 0); u32(c, 42, offset); c.set(nb, 46);
    parts.push(h, data); central.push(c); offset += h.length + data.length; csize += c.length;
  }
  const end = new Uint8Array(22);
  u32(end, 0, 0x06054b50); u16(end, 8, files.length); u16(end, 10, files.length); u32(end, 12, csize); u32(end, 16, offset);
  const out = new Uint8Array(offset + csize + 22); let p = 0;
  for (let i = 0; i < parts.length; i++) { out.set(parts[i], p); p += parts[i].length; }
  for (let i = 0; i < central.length; i++) { out.set(central[i], p); p += central[i].length; }
  out.set(end, p);
  return out;
}

export function exportXlsx(R, out) {
  fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
  fs.writeFileSync(out, xlsxBytes(reportSheets(R)));
  return path.resolve(out);
}

// ---------- 畫面：assets/report/viewer.html（固定檔）＋ 啟動資料 ----------
const VIEWER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'report', 'viewer.html');
// 報表畫 Mermaid 圖用的第三方程式（10.12）：gzip 保存，版本、來源與解壓後的 sha256 在 mermaid.json
const MERMAID = path.join(path.dirname(VIEWER), 'vendor', 'mermaid.min.js.gz');
let viewerParts = null;
export function renderViewer(boot) {
  if (!viewerParts) {
    const html = fs.readFileSync(VIEWER, 'utf8')
      .split('/*ADF:COMPARE*/').join([compareReports, traceIndex, moduleGraph, reportSheets, xlsxBytes, renderMarkdown].map(f => `var ${f.name}=${f.toString()};`).join('\n'));
    const marker = '<script type="application/json" id="adf-boot">null</script>';
    viewerParts = html.split(marker);
  }
  const json = JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return viewerParts.join(`<script type="application/json" id="adf-boot">${json}</script>`);
}

// 匯出離線單檔：內嵌所有快照；沒有快照時內嵌一份當下計算、未保存的資料
export function exportHtml(projectDir, out, {git = true, next = {}, module = null, now = new Date(), reuse = false} = {}) {
  const project = path.resolve(projectDir);
  const snapshots = {};
  let list = listSnapshots(project).filter(s => !s.broken);
  for (const s of list) snapshots[s.id] = readSnapshot(project, s.id);
  if (!list.length) {
    const live = buildReport(project, {git, now, reuse});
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
// 程式識別：本目錄的 .mjs 與畫面檔的雜湊。各測試版的 resources.json version 相同，所以比對內容而不是版號；
// 更新 ADF 後沿用舊伺服器會用舊程式計算資料（例如沒有 trace），findServer 發現不同就換掉舊伺服器。
export const CODE_ID = (() => {
  const h = crypto.createHash('sha1'), dir = path.dirname(fileURLToPath(import.meta.url));
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.mjs')).sort()) h.update(f).update(fs.readFileSync(path.join(dir, f)));
  try { h.update(fs.readFileSync(VIEWER)).update(fs.readFileSync(path.join(path.dirname(MERMAID), 'mermaid.json'))); } catch { /* 畫面檔缺少時由 renderViewer 回報 */ }
  return h.digest('hex').slice(0, 16);
})();

export const stateFile = project => path.join(os.tmpdir(), `adf-report-${crypto.createHash('sha1').update(path.resolve(project)).digest('hex').slice(0, 12)}.json`);

export function startServer(projectDir, {port = 0, idleMinutes = IDLE_MINUTES, git = true, full = false, next = {}, module = null, writeState = false, onClose, checkMs = 30000} = {}) {
  const project = path.resolve(projectDir);
  if (!fs.existsSync(path.join(project, 'modules'))) return Promise.reject(new Error(`專案沒有 modules/：${projectDir}`));
  const realProject = fs.realpathSync(project);
  const token = crypto.randomBytes(18).toString('hex');
  const tokenBuf = Buffer.from(token);
  const state = {next: {...next}, module, lastSeen: Date.now()};
  const docStore = createDocStore(project), items = createItemStore(project, docStore), search = createSearch(project, docStore), fileRefs = createFileRefs(project, docStore), bodies = new Map();
  const idleMs = Math.max(1, Number(idleMinutes)) * 60000;
  let actualPort = 0, closed = false, timer;
  const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => {
    res.writeHead(code, {'Content-Type': type, ...SEC, ...extra});
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  // 文件類 API：全部文件的特徵沒變時回 304，不重新計算；keep 為沿用已產生內容的名稱
  const live = async (req, res, make, {keep = null, none = null} = {}) => {
    await warm.loaded;
    const {docs, sig} = docStore.list(), tag = `"${sig}"`;
    if (req.headers['if-none-match'] === tag) return send(res, 304, '', undefined, {ETag: tag});
    let body = keep && bodies.get(keep)?.sig === sig ? bodies.get(keep).body : null;
    if (body === null) {
      const data = make(docs);
      if (data === null) return send(res, 404, {error: none || '找不到'});
      body = JSON.stringify(data);
      if (keep) bodies.set(keep, {sig, body});
    }
    return send(res, 200, body, undefined, {ETag: tag});
  };
  // 啟動後在背景預讀文件、解析 Module 與建立搜尋索引；分段執行，不擋住其他請求，失敗時用到再讀
  const warm = {loaded: null, parsed: null};
  const startWarm = () => {
    const steps = async gen => { try { for (const x of gen) { if (closed) return; void x; await new Promise(r => setImmediate(r)); } } catch { /* 用到時再讀 */ } };
    warm.loaded = docStore.warm().catch(() => {});
    warm.parsed = warm.loaded.then(() => steps(items.warm()));
    warm.parsed.then(() => steps(search.warm()));
    warm.loaded.then(() => (closed ? null : fileRefs.load())).catch(() => {});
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
      if (!post && p === '/api/info') return send(res, 200, {project: path.basename(project), next: state.next, module: state.module, idle_minutes: idleMs / 60000, keep: SNAPSHOT_KEEP, code: CODE_ID});
      if (!post && p === '/api/snapshots') return send(res, 200, {snapshots: listSnapshots(project)});
      if (!post && p.startsWith('/api/snapshots/')) {
        const r = readSnapshot(project, decodeURIComponent(p.slice(15)));
        return r ? send(res, 200, r) : send(res, 404, {error: '找不到快照'});
      }
      if (!post && p === '/api/sitemap') return send(res, 200, {sitemap: tree(project)});
      if (!post && p === '/api/docs') return live(req, res, docs => ({docs}), {keep: 'docs'});
      if (!post && p === '/api/items') {
        await warm.parsed;
        const q = url.searchParams.get('q');
        return q ? live(req, res, docs => ({match: items.match(q, docs)})) : live(req, res, docs => ({modules: items.summary(docs)}), {keep: 'items'});
      }
      if (!post && p === '/api/knowledge') {
        const part = url.searchParams.get('part');
        if (part !== null && !KNOWLEDGE_PARTS.includes(part)) return send(res, 404, {error: '找不到'});
        if (!part || part === 'std') await warm.parsed;
        return live(req, res, docs => knowledge(project, docs, () => items.all(docs), part), {keep: `knowledge:${part}`});
      }
      if (!post && p === '/api/search') return live(req, res, docs => search(url.searchParams.get('q'), docs));
      if (!post && p === '/api/item') {
        return live(req, res, docs => items.one(url.searchParams.get('module') || '', url.searchParams.get('id') || '', docs), {none: '找不到 Module 或 ID'});
      }
      if (!post && p === '/api/mermaid') return send(res, 200, fs.readFileSync(MERMAID), 'text/javascript; charset=utf-8', {'Content-Encoding': 'gzip'});
      if (!post && p === '/api/doc') return sendDoc(req, res, url.searchParams.get('path'));
      if (!post && p === '/api/refs') {
        await warm.loaded;
        const {sig, refs} = await fileRefs.load(), tag = `"${sig}"`;
        return req.headers['if-none-match'] === tag ? send(res, 304, '', undefined, {ETag: tag}) : send(res, 200, {pattern: REF_PATTERN, code: CODE_PATTERN, refs}, undefined, {ETag: tag});
      }
      if (!post && p === '/api/file') return sendText(res, url.searchParams.get('path'));
      if (!post && p.startsWith('/files/')) return sendFile(res, decodeURIComponent(p.slice(7)));
      if (post && p === '/api/ping') return send(res, 200, {ok: true});
      if (post && p === '/api/shutdown') { send(res, 200, {ok: true}); setImmediate(close); return; }
      if (post && p === '/api/refresh') {
        const body = await readBody(req);
        const label = typeof body.label === 'string' && body.label.trim() ? body.label : null;
        const r = createSnapshot(project, {trigger: 'web', git, label, reuse: !full && body.full !== true && !label});
        return send(res, 200, {created: r.created, id: r.id, pruned: r.pruned, build: r.build, snapshot: {...summarize(r.report), id: r.id}});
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
  // 專案檔案：限 modules/、standards/、.adf/、ROOT_DOCS 與文件提到的檔案（10.15），拒絕 .. 與 symlink 逃逸；回傳 {real, st} 或 {code, error}
  const resolveFile = rel => {
    const none = {code: 404, error: '找不到檔案'};
    if (!rel || rel.includes('\0') || rel.split('/').some(x => x === '..' || x === '')) return none;
    if (!FILE_ROOTS.includes(rel.split('/')[0]) && !ROOT_DOCS.includes(rel) && !fileRefs.allows(rel)) return none;
    let real;
    try { real = fs.realpathSync(path.join(project, ...rel.split('/'))); } catch { return none; }
    if (!real.startsWith(realProject + path.sep)) return {code: 403, error: '不允許的路徑'};
    // 根目錄只開放這兩個檔案本身，不跟隨 symlink 到專案內其他檔案
    if (ROOT_DOCS.includes(rel) && fs.lstatSync(path.join(project, rel)).isSymbolicLink()) return {code: 403, error: '不允許的路徑'};
    const st = fs.statSync(real);
    if (!st.isFile()) return none;
    if (st.size > 5 * 1024 * 1024) return {code: 413, error: '檔案超過 5MB，請直接開啟專案檔案'};
    return {real, st};
  };
  // 文件閱讀（10.12）：回傳目前的檔案內容。不允許的路徑也回 404，畫面以 403 判斷伺服器已失效
  const sendDoc = (req, res, rel) => {
    const f = DOC_EXT.test(rel || '') ? resolveFile(rel) : {code: 404, error: '找不到檔案'};
    if (f.code) return send(res, f.code === 403 ? 404 : f.code, {error: f.error});
    const tag = `"${f.st.size}-${f.st.mtimeMs}-${f.st.ctimeMs}"`;
    if (req.headers['if-none-match'] === tag) return send(res, 304, '', undefined, {ETag: tag});
    return send(res, 200, {path: rel, text: fs.readFileSync(f.real, 'utf8'), size: f.st.size, mtime: f.st.mtime.toISOString()}, undefined, {ETag: tag});
  };
  // 檔案預覽（10.15）：文字檔內容；二進位檔只回傳大小
  const sendText = (res, rel) => {
    const f = resolveFile(rel);
    if (f.code) return send(res, f.code === 403 ? 404 : f.code, {error: f.error});
    const d = decodeText(fs.readFileSync(f.real));
    return send(res, 200, {path: rel, size: f.st.size, mtime: f.st.mtime.toISOString(), ...(d || {binary: true})});
  };
  // 以純文字顯示（http 頁面不能開 file://）
  const sendFile = (res, rel) => {
    const f = resolveFile(rel);
    if (f.code) return send(res, f.code, {error: f.error});
    const {real} = f;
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
    startWarm();
    // 作業系統配置的隨機埠剛好是常用服務埠時重新配置
    for (let i = 0; !port && COMMON_PORTS.includes(actualPort) && i < 5; i++) { await new Promise(r => server.close(r)); actualPort = await listen(0); }
    timer = setInterval(() => { if (Date.now() - state.lastSeen > idleMs) close(); }, Math.min(checkMs, idleMs / 2));
    const url = `http://127.0.0.1:${actualPort}/?t=${token}`;
    if (writeState) fs.writeFileSync(stateFile(project), JSON.stringify({pid: process.pid, port: actualPort, token, project, code: CODE_ID, started_at: new Date().toISOString()}), {mode: 0o600});
    return {server, port: actualPort, token, url, close, state};
  })();
}

// 同一專案已有伺服器在跑時沿用（PID 存活且 token 有效）；程式與目前安裝的不同（含沒有回報 code 的舊版）時 stale 為 true
export async function findServer(projectDir, {code = CODE_ID} = {}) {
  const file = stateFile(projectDir), st = readJson(file);
  if (!st?.pid || !st.port || !st.token) return null;
  try { process.kill(st.pid, 0); } catch { fs.rmSync(file, {force: true}); return null; }
  try {
    const r = await fetch(`http://127.0.0.1:${st.port}/api/info?t=${st.token}`, {signal: AbortSignal.timeout(2000)});
    if (r.ok) {
      const info = await r.json().catch(() => ({}));
      return {...st, url: `http://127.0.0.1:${st.port}/?t=${st.token}`, code: info.code ?? null, stale: info.code !== code};
    }
  } catch { /* 無回應 */ }
  return null;
}

// 結束 findServer 找到的伺服器：先請它自行結束（/api/shutdown），舊版沒有這個 API 時結束其程序。
// 只用在 findServer 以 token 確認過是本專案的報表伺服器之後。
export async function stopServer(projectDir, s, {timeoutMs = 5000} = {}) {
  let asked = false;
  try {
    const r = await fetch(`http://127.0.0.1:${s.port}/api/shutdown`, {method: 'POST', headers: {'X-ADF-Token': s.token}, signal: AbortSignal.timeout(2000)});
    asked = r.ok;
  } catch { /* 無回應 */ }
  if (!asked) { try { process.kill(s.pid); } catch { /* 已結束 */ } }
  const alive = () => { try { process.kill(s.pid, 0); return true; } catch { return false; } };
  for (let t = 0; t < timeoutMs && alive(); t += 20) await sleep(20);
  if (alive()) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* 已結束 */ } }
  const st = readJson(stateFile(projectDir));
  if (st?.pid === s.pid) fs.rmSync(stateFile(projectDir), {force: true});
  return !alive();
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
const USAGE = '用法：node report.mjs <project> [open|serve|snapshot|list|prune] [--module <id>] [--next <module>=<skill>]... [--label <文字>] [--keep <n>] [--out <file.html>] [--xlsx <file.xlsx>] [--json] [--no-git] [--full] [--no-open] [--port <n>] [--idle <分鐘>]';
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
  const takes = new Set(['--module', '--out', '--xlsx', '--next', '--label', '--keep', '--port', '--idle']);
  const opt = k => argv.flatMap((a, i) => a === k ? [argv[i + 1]] : []).filter(v => v !== undefined);
  const pos = argv.filter((a, i) => !a.startsWith('--') && !takes.has(argv[i - 1]));
  const [target, command = 'open'] = pos;
  if (!target || !COMMANDS.includes(command)) { console.error(USAGE); process.exit(2); }
  try {
    const git = !argv.includes('--no-git'), reuse = !argv.includes('--full');
    const readOnly = reuse && 'read'; // 匯出與 --json 不寫入專案：只讀快取
    const next = Object.fromEntries(opt('--next').map(s => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)]).filter(([k, v]) => k && v));
    const modules = opt('--module'), module = modules[0] ?? null;
    const project = path.resolve(target);
    // 驗證專案與 Module（找不到時 exit 2）
    if (!fs.existsSync(project) || !fs.statSync(project).isDirectory()) throw new Error(`找不到專案資料夾：${target}`);
    if (!fs.existsSync(path.join(project, 'modules'))) throw new Error(`專案沒有 modules/：${target}`);
    const missing = modules.filter(m => !fs.existsSync(path.join(project, 'modules', m, 'manifest.yaml')));
    if (missing.length) throw new Error(`找不到 Module：${missing.join('、')}`);
    if (argv.includes('--json')) {
      console.log(JSON.stringify(buildReport(project, {modules, git, next, reuse: readOnly}), null, 2));
    } else if (opt('--xlsx').length) {
      const out = exportXlsx(buildReport(project, {modules, git, next, reuse: readOnly}), opt('--xlsx')[0]);
      console.log(`已匯出 Excel（當下計算，不建立報表資料）：${out}`);
    } else if (opt('--out').length) {
      const r = exportHtml(project, opt('--out')[0], {git, next, module, reuse: readOnly});
      console.log(`已匯出 ADF 進度報表（內嵌 ${r.count} 份資料，離線可開、無法更新）：${r.out}`);
      await maybeOpen(r.out, argv);
    } else if (command === 'snapshot') {
      const label = opt('--label')[0] ?? null;
      const r = createSnapshot(project, {label, git, trigger: 'cli', reuse: reuse && !label});
      const t = r.report.totals;
      console.log(r.created ? `已建立報表資料 ${r.id}：.adf/reports/snapshots/${r.id}.json` : `資料沒有變化，沿用 ${r.id}（未新增檔案）`);
      console.log(r.build.reused ? `重新計算 ${r.build.computed} 個 Module，沿用 ${r.build.reused} 個沒有變化的計算結果（--full 完整重算）` : `重新計算全部 ${r.build.computed} 個 Module`);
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
        const s = await startServer(project, {port, idleMinutes: idle, git, full: !reuse, next, module, writeState: true, onClose: () => process.exit(0)});
        console.log(`ADF 進度報表：${s.url}${hash}`);
        console.log(`本機伺服器只接受本機連線；閒置 ${idle} 分鐘或按 Ctrl+C 結束。`);
        console.log(latestLine(project));
        await maybeOpen(s.url + hash, argv);
        for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => s.close());
      } else {
        if (process.env.CI) throw new Error('CI 環境不啟動本機伺服器；請改用 snapshot、--out 或 --json');
        let s = await findServer(project);
        if (s?.stale) {
          if (!await stopServer(project, s)) throw new Error(`無法結束舊的報表伺服器（PID ${s.pid}），請手動結束後重試`);
          console.log('ADF 已更新：執行中的報表伺服器是更新前的程式，已結束並重新啟動（避免「更新資料」用舊程式計算）。');
          s = null;
        }
        if (s) {
          await fetch(`http://127.0.0.1:${s.port}/api/next`, {method: 'POST', headers: {'X-ADF-Token': s.token, 'Content-Type': 'application/json'}, body: JSON.stringify({next, module})});
          console.log('沿用已在執行的報表伺服器。');
        } else {
          const args = [fileURLToPath(import.meta.url), project, 'serve', '--no-open', '--idle', String(idle), ...(port ? ['--port', String(port)] : []), ...(git ? [] : ['--no-git']), ...(reuse ? [] : ['--full']),
            ...(module ? ['--module', module] : []), ...Object.entries(next).flatMap(([k, v]) => ['--next', `${k}=${v}`])];
          fs.rmSync(stateFile(project), {force: true});
          const child = spawn(process.execPath, args, {detached: true, stdio: 'ignore', windowsHide: true});
          child.unref();
          for (let i = 0; i < 600 && !s; i++) { await sleep(25); const st = readJson(stateFile(project)); if (st?.pid === child.pid) s = {...st, url: `http://127.0.0.1:${st.port}/?t=${st.token}`}; }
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
