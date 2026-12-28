#!/usr/bin/env node
// ADF 規範漂移與影響分析：讀取專案 standards/ 的 DEV-*／MIG-* 規範，檢查 Module 是否依現行版本評估（S-01～S-09），
// 並列出新增或升版的規範對各 Module 的影響。規則依共用規範 core/module-format.md（第 9 節）。
// 用法：
//   node standards-impact.mjs <project> [--standard <ID>[,<ID>...]] [--json]          # 只讀，列出受影響的 Module 與建議處理
//   node standards-impact.mjs <project> --standard <ID>[,<ID>...] --write [--yes]     # 另寫入 standards/impact/<ID>-<version>.md（只新增）
// exit code：0 沒有需要處理的 Module；1 有需要處理的 Module；3 只有需要 Human 決定的項目；2 工具無法執行
// module-check.mjs 匯入 standardsChecks 做 S-* 檢查與結案預檢 G-12／G-08 的規範部分。本工具不修改任何 Module Artifact。
import fs from 'node:fs';
import path from 'node:path';
import {git, memo, prefetchShow, prefetchExists, createRunCache, realpath} from './run-cache.mjs';
import {fileURLToPath} from 'node:url';
import {checkModule, tables, fmValue, parseYaml, YamlError} from './module-check.mjs';

export const POLICIES = ['REQUIRED', 'RECOMMENDED', 'NEW_WORK_ONLY'];
export const WORK_TYPES = ['NEW', 'CHANGE', 'MIGRATION'];
export const IMPACT_DIR = 'standards/impact';
export const STD_ID = /^(?:DEV|MIG)(?:-[A-Z0-9]+)+$/;
/** 檢查代碼（core/module-format.md 9.3 的表格必須與此一致，validate.js 會比對） */
export const S_CODES = {
  'S-01': '規範 ID 重複',
  'S-02': '規範 frontmatter 欄位缺漏或不合法',
  'S-03': '適用的規範沒有評估',
  'S-04': '規範版本落差',
  'S-05': '適用範圍與 Work Type 不符',
  'S-06': '本 Work Item 期間核准或升版的規範沒有影響分析紀錄',
  'S-07': '比對報告套用的 Migration Rule 過期或不完整',
  'S-08': 'APPROVED_BEHAVIOR_CHANGE 沒有引用已核准的 MIG',
  'S-09': '重新驗證或 STANDARD_CHANGE 紀錄不完整',
};
const DONE = ['done', 'passed'];
const APPLIES_YES = ['適用', 'YES', 'PARTIAL'];
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const toPosix = p => p.split(path.sep).join('/');
const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const fail = message => { throw new Error(message); };
const stageOf = (m, p) => { const v = p.split('.').reduce((x, k) => (isObj(x) ? x[k] : undefined), m); return isObj(v) ? v.status : v; };

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.isFile() && e.name.endsWith('.md')) out.push(p);
  }
  return out;
}

// ---------- 版本 ----------
export const normVersion = v => String(v ?? '').trim().replace(/^v(?=\d)/i, '');
/** 比較版本：-1／0／1；不是純數字分段且不相同時為 NaN（只能判斷「不同」） */
export function cmpVersion(a, b) {
  const x = normVersion(a), y = normVersion(b);
  if (x === y) return 0;
  const px = x.split('.'), py = y.split('.');
  if (![...px, ...py].every(s => /^\d+$/.test(s))) return NaN;
  for (let i = 0; i < Math.max(px.length, py.length); i++) {
    const d = Number(px[i] ?? 0) - Number(py[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

// ---------- 規範檔 ----------
/** 沒有寫 applies 時：DEV-* 適用全部 Work Type，MIG-* 只適用 MIGRATION */
export const defaultApplies = id => (String(id).startsWith('MIG-') ? ['MIGRATION'] : [...WORK_TYPES]);
export function parseApplies(raw) {
  if (raw === undefined || raw === null || !String(raw).replace(/[[\]\s]/g, '')) return {applies: null, invalid: []};
  const set = new Set(), invalid = [];
  for (const p of String(raw).replace(/^\s*\[|\]\s*$/g, '').split(/[,、，\s]+/).map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)) {
    const u = p.toUpperCase();
    if (p === '全部' || u === 'ALL') WORK_TYPES.forEach(w => set.add(w));
    else if (WORK_TYPES.includes(u)) set.add(u);
    else invalid.push(p);
  }
  return {applies: set, invalid};
}

/** 解析一份規範：frontmatter 的 id、version、status、change_policy、applies 與子項 <id>-R<n> */
export function parseStandard(text) {
  text = String(text ?? '').replace(/^\uFEFF/, '');
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const body = fm ? text.slice(fm[0].length) : text;
  const guess = /^#\s+((?:DEV|MIG)(?:-[A-Z0-9]+)+)(?![A-Za-z0-9-])/m.exec(body)?.[1] ?? null;
  if (!fm) return {fm: false, id: null, guess};
  const kv = new Map();
  for (const line of fm[1].split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    if (!kv.has(k)) kv.set(k, fmValue(line.slice(i + 1).trim()));
  }
  const get = k => kv.get(k);
  const id = get('id') || null;
  const subs = new Set(id ? (body.match(new RegExp(`(?<![A-Za-z0-9-])${id.replace(/[-]/g, '\\-')}-R\\d+(?![A-Za-z0-9])`, 'g')) || []) : []);
  return {fm: true, id, guess, status: get('status') || '', version: normVersion(get('version')), policyRaw: get('change_policy') || '', appliesRaw: get('applies'), subs};
}

// Hook 與導引的登記檔放在 standards/ 但不是規範，即使 frontmatter 有 id 也不列入（舊版範例帶有 id: HOOKS）
const REGISTRIES = ['standards/hooks.md', 'standards/guidance.md'];

/** 專案 standards/ 的規範：{map: id → 規範, problems: S-01／S-02}；沒有 standards/ 時為 null */
export function readStandards(root) {
  const dir = root && path.join(root, 'standards');
  if (!dir || !fs.existsSync(dir)) return null;
  const map = new Map(), problems = [];
  for (const f of walk(dir)) {
    const rel = toPosix(path.relative(root, f));
    if (REGISTRIES.includes(rel)) continue;
    const p = parseStandard(fs.readFileSync(f, 'utf8'));
    if (!p.id) {
      if (p.guess && !rel.startsWith(`${IMPACT_DIR}/`) && !rel.startsWith('standards/hooks/'))
        problems.push({level: 'WARN', code: 'S-02', file: rel, id: p.guess, message: `看起來是規範 ${p.guess}，但沒有 frontmatter 的 id（另需 version、status、change_policy），工具不會把它當成規範`});
      continue;
    }
    if (map.has(p.id)) { problems.push({level: 'ERROR', code: 'S-01', file: rel, id: p.id, message: `${p.id} 重複定義（另一份在 ${map.get(p.id).file}）；每個規範 ID 只能有一個檔案`}); continue; }
    const {applies, invalid} = parseApplies(p.appliesRaw);
    const s = {
      id: p.id, file: rel, status: p.status, version: p.version,
      policy: POLICIES.includes(p.policyRaw) ? p.policyRaw : 'REQUIRED', policyRaw: p.policyRaw,
      applies: applies && applies.size ? applies : new Set(defaultApplies(p.id)), appliesExplicit: !!(applies && applies.size), subs: p.subs,
    };
    const msgs = [];
    if (!STD_ID.test(p.id)) msgs.push(`id「${p.id}」不是 DEV-* 或 MIG-* 識別碼，Module 無法引用`);
    if (!s.version) msgs.push('沒有 version，無法判斷 Module 是否依現行版本評估');
    if (!POLICIES.includes(p.policyRaw)) msgs.push(`change_policy「${p.policyRaw || '（空白）'}」不在允許值內（${POLICIES.join('、')}），視為 REQUIRED`);
    if (invalid.length) msgs.push(`applies 有不允許的值：${invalid.join('、')}（允許 NEW、CHANGE、MIGRATION 或 全部）`);
    for (const m of msgs) problems.push({level: 'WARN', code: 'S-02', file: rel, id: p.id, message: m});
    map.set(p.id, s);
  }
  return {map, problems};
}

/** base_ref 時的規範（id → {status, version}）；沒有版控、沒有 base_ref 或找不到 commit 時為 undefined */
export function standardsAt(root, base, cache) {
  if (!root || base === null || base === undefined || base === '') return undefined;
  return memo(cache, 'standardsAt', `${root}\0${base}`, () => standardsAtUncached(root, base, cache));
}
function standardsAtUncached(root, base, cache) {
  const top = git(root, ['rev-parse', '--show-toplevel'], cache)?.trim();
  if (!top) return undefined;
  prefetchExists(top, [`${base}^{commit}`], cache);
  if (git(top, ['cat-file', '-e', `${base}^{commit}`], cache) === null) return undefined;
  const rel = toPosix(path.relative(realpath(top, cache), path.join(realpath(root, cache), 'standards')));
  const map = new Map();
  const files = (git(top, ['ls-tree', '-r', '--name-only', base, '--', rel], cache) || '').split('\n').filter(x => x.endsWith('.md') && !REGISTRIES.some(r => x === `${rel}${r.slice('standards'.length)}`));
  prefetchShow(top, files.map(f => `${base}:${f}`), cache);
  for (const f of files) {
    const p = parseStandard(git(top, ['show', `${base}:${f}`], cache) || '');
    if (p.id && !map.has(p.id)) map.set(p.id, {status: p.status, version: p.version});
  }
  return map;
}

const stagesFor = id => (String(id).startsWith('MIG-') ? ['standards', 'normalization', 'comparison'] : ['standards']);
const hint = id => (String(id).startsWith('MIG-')
  ? '退回 adf-standards-applicability 重新評估，並重跑 adf-result-normalization、adf-result-comparison'
  : '退回 adf-standards-applicability 重新評估，再依評估結果重新驗證受影響的設計、開發與測試');
const RELAX = '放寬時 MIGRATION_DEFECT／SPEC_GAP／REVIEW_REQUIRED 可能改判 APPROVED_BEHAVIOR_CHANGE，收緊時 PASS 可能需要修正';

// ---------- Module 檢查（module-check.mjs 呼叫） ----------
/**
 * S-01～S-09。回傳 findings、給影響分析用的 items、結案預檢 G-12／G-08 的阻擋與待確認原因。
 * std：readStandards 的結果；rowsBy：module-check 依表格名稱分組的列；defs：Module 內定義的 ID。
 */
export function standardsChecks({root, manifest, defs, rowsBy, read, std, gitEnabled = true, cache}) {
  const findings = [], items = [];
  const g12 = {blocked: [], human: []}, g08 = {blocked: [], human: []};
  const add = (level, code, file, line, id, message) => findings.push({level, code, file, line: line ?? null, id: id ?? null, message});
  const gateAdd = (g, sev, reason) => { if (sev === 'BLOCK') g.blocked.push(reason); else if (sev === 'HUMAN') g.human.push(reason); };
  const wt = WORK_TYPES.includes(manifest?.work_item?.type) ? manifest.work_item.type : null;
  const context = {loaded: !!std, workType: wt, assessed: new Map(), applicable: []};
  const result = {findings, items, g12, g08, context};
  if (!std) return result;
  const {map} = std;
  const lookup = id => {
    if (map.has(id)) return map.get(id);
    const m = /^(.*)-R\d+$/.exec(id), p = m && map.get(m[1]);
    return p && p.subs.has(id) ? p : null;
  };
  const applicable = s => s.status === 'APPROVED' && (!wt || s.applies.has(wt));
  context.applicable = [...map.values()].filter(applicable).map(s => s.id);

  // 本 Work Item 開始時（base_ref）的規範；用於 NEW_WORK_ONLY 與 S-06
  const base = gitEnabled ? manifest?.work_item?.base_ref : null;
  let atBaseCache;
  const atBase = () => (atBaseCache === undefined ? (atBaseCache = standardsAt(root, base, cache) ?? null) : atBaseCache);
  const severity = (s, kind) => {
    if (s.policy === 'REQUIRED') return {sev: 'BLOCK', why: s.policyRaw === 'REQUIRED' ? '' : 'change_policy 無法判斷，視為 REQUIRED'};
    if (s.policy === 'RECOMMENDED') return {sev: 'HUMAN', why: ''};
    const b = atBase();
    if (!b) return {sev: 'HUMAN', why: 'NEW_WORK_ONLY：沒有版控基準（base_ref），無法判斷是否在本 Work Item 開始後才核准，請 Human 確認'};
    const old = b.get(s.id);
    const before = old && old.status === 'APPROVED' && (kind === 'unassessed' || cmpVersion(old.version, s.version) === 0);
    return before
      ? {sev: 'BLOCK', why: `NEW_WORK_ONLY：本 Work Item 開始時（base_ref）已核准${kind === 'drift' ? `為版本 ${s.version}` : ''}，必須評估`}
      : {sev: 'INFO', why: 'NEW_WORK_ONLY：本 Work Item 開始後才核准或升版，不要求回補'};
  };
  const item = (code, s, kind, sev, message, stages = stagesFor(s.id)) => items.push({code, standard: s.id, version: s.version, policy: s.policy, kind, severity: sev, stages, message});

  // S-01／S-02：規範檔
  const rows = rowsBy['Standards 適用性'] || [];
  const assessed = context.assessed;
  for (const r of rows) for (const id of r.vals.standard || []) {
    if (defs.has(id)) continue;
    const s = lookup(id);
    if (s) (assessed.get(s.id) || assessed.set(s.id, []).get(s.id)).push(typeof r.vals.version === 'string' ? normVersion(r.vals.version) : '');
  }
  for (const p of std.problems) {
    add(p.level, p.code, p.file, null, p.id, p.message);
    const s = map.get(p.id);
    if (p.code === 'S-01') g12.blocked.push(`${p.id} 重複定義（${p.file}）`);
    else if (!s || applicable(s) || assessed.has(p.id)) g12.human.push(`${p.id}：${p.message}`);
  }

  // S-03：適用的 APPROVED 規範沒有評估
  const stdStage = stageOf(manifest, 'status.standards');
  const reached = DONE.includes(stdStage), na = stdStage === 'not_applicable';
  for (const s of map.values()) {
    if (!applicable(s) || assessed.has(s.id)) continue;
    const {sev, why} = severity(s, 'unassessed');
    const head = `${s.id}（版本 ${s.version || '未填'}、${s.policy}）適用於 ${wt || '所有 Work Type'}，但 spec/standards.md 沒有評估`;
    let level = 'WARN', msg, gateSev = sev;
    if (sev === 'INFO') { level = 'INFO'; msg = `${head}；${why}`; }
    else if (na) { msg = `${head}；standards 階段標為不適用，請 Human 確認${why ? `（${why}）` : ''}`; gateSev = 'HUMAN'; }
    else if (reached) msg = `${head}${why ? `；${why}` : ''}；${hint(s.id)}`;
    else { level = 'INFO'; msg = `${head}；standards 階段尚未完成，評估時一併處理`; }
    add(level, 'S-03', 'spec/standards.md', null, s.id, msg);
    gateAdd(g12, gateSev, `${s.id} 尚未評估（${s.policy}${why ? `；${why}` : ''}）`);
    item('S-03', s, 'unassessed', reached || na ? gateSev : 'INFO', msg);
  }

  // S-04 版本落差、S-05 適用範圍
  for (const r of rows) for (const id of r.vals.standard || []) {
    if (defs.has(id)) continue;
    const s = lookup(id);
    if (!s) continue; // R-01
    const rec = typeof r.vals.version === 'string' ? normVersion(r.vals.version) : '';
    if (s.version) {
      if (!rec) {
        const msg = `${id} 沒有記錄評估時的版本，無法確認是否依現行版本 ${s.version} 評估；請確認後補上版本`;
        add('WARN', 'S-04', r.file, r.line, id, msg);
        g12.human.push(`${id} 沒有記錄評估版本（現行 ${s.version}）`);
        item('S-04', s, 'no_version', 'HUMAN', msg);
      } else {
        const c = cmpVersion(rec, s.version);
        if (c > 0) {
          const msg = `${id} 記錄的版本 ${rec} 比規範現行版本 ${s.version} 新（${s.file}）；請確認規範是否退版或版本寫錯`;
          add('ERROR', 'S-04', r.file, r.line, id, msg);
          g12.blocked.push(`${id} 記錄的版本 ${rec} 比現行 ${s.version} 新`);
          item('S-04', s, 'ahead', 'BLOCK', msg);
        } else if (c !== 0) {
          const {sev, why} = severity(s, 'drift');
          const msg = `${id} 依版本 ${rec} 評估，規範現行版本為 ${s.version}（${s.policy}）${why ? `；${why}` : ''}${sev === 'INFO' ? '' : `；${hint(s.id)}`}`;
          add(sev === 'INFO' ? 'INFO' : 'WARN', 'S-04', r.file, r.line, id, msg);
          gateAdd(g12, sev, `${id} 版本落差：${rec} → ${s.version}（${s.policy}）`);
          item('S-04', s, 'drift', sev, msg);
        }
      }
    }
    if (wt && APPLIES_YES.includes(r.vals.applies) && !s.applies.has(wt)) {
      const msg = `${id} 標為適用，但規範的適用範圍是 ${[...s.applies].join('、')}，不含本 Module 的 ${wt}${s.appliesExplicit ? '' : '（MIG-* 未寫 applies 時只適用 MIGRATION）'}；請 Human 確認`;
      add('WARN', 'S-05', r.file, r.line, id, msg);
      g12.human.push(`${id} 適用範圍不含 ${wt}`);
      item('S-05', s, 'scope', 'HUMAN', msg);
    }
  }

  // S-06：本 Work Item 期間核准或升版的規範要有影響分析紀錄
  const b = atBase();
  if (b) for (const s of map.values()) {
    if (!applicable(s) || !s.version) continue;
    const old = b.get(s.id);
    if (old && old.status === 'APPROVED' && cmpVersion(old.version, s.version) === 0) continue;
    const rel = `${IMPACT_DIR}/${s.id}-${s.version}.md`;
    if (fs.existsSync(path.join(root, rel))) continue;
    const what = !old ? '新增並核准' : old.status !== 'APPROVED' ? '改為 APPROVED' : `由 ${old.version || '未填'} 升版`;
    const msg = `${s.id} 在本 Work Item 期間（base_ref 之後）${what}為版本 ${s.version}，但沒有影響分析紀錄 ${rel}；請執行 standards-impact.mjs <project> --standard ${s.id} --write，並由 Human 確認其他 Module 的處理`;
    add('WARN', 'S-06', s.file, null, s.id, msg);
    g12.human.push(`${s.id} ${s.version} 沒有影響分析紀錄`);
    item('S-06', s, 'impact_record', 'HUMAN', msg, []);
  }

  // S-09：重新驗證與 STANDARD_CHANGE
  const rv = isObj(manifest?.revalidation) ? manifest.revalidation : null;
  const trig = isObj(manifest?.work_item?.trigger) ? manifest.work_item.trigger : null;
  if (rv?.required === true) {
    const ids = Array.isArray(rv.standards) ? rv.standards.map(String) : [];
    add('WARN', 'S-09', 'manifest.yaml', null, null, `revalidation.required 為 true：重新驗證尚未完成（${rv.reason ?? '未填原因'}${ids.length ? `；規範：${ids.join('、')}` : ''}）；受影響的 Stage 重新完成後，由 Human 確認再改回 false`);
    g12.blocked.push('重新驗證尚未完成（revalidation.required: true）');
  }
  const checkIds = (ids, where) => {
    if (ids === undefined || ids === null) return;
    if (!Array.isArray(ids)) { add('ERROR', 'S-09', 'manifest.yaml', null, null, `${where} 必須是清單`); g12.blocked.push(`${where} 格式錯誤`); return; }
    for (const x of ids.map(String)) {
      if (!STD_ID.test(x)) { add('ERROR', 'S-09', 'manifest.yaml', null, x, `${where} 的「${x}」不是 DEV-*／MIG-* 識別碼`); g12.blocked.push(`${where} 有無效的 ${x}`); }
      else if (!map.has(x) && !defs.has(x)) { add('ERROR', 'S-09', 'manifest.yaml', null, x, `${where} 的 ${x} 在專案 standards/ 中不存在`); g12.blocked.push(`${where} 的 ${x} 不存在`); }
    }
  };
  checkIds(rv?.standards, 'revalidation.standards');
  checkIds(trig?.standards, 'work_item.trigger.standards');
  if (trig?.type === 'STANDARD_CHANGE' && !(Array.isArray(trig.standards) && trig.standards.length)) {
    add('ERROR', 'S-09', 'manifest.yaml', null, null, 'work_item.trigger.type 為 STANDARD_CHANGE，但 trigger.standards 沒有列出觸發的規範');
    g12.blocked.push('STANDARD_CHANGE 沒有列出觸發的規範');
  }

  // S-07／S-08：比對報告（verification/comparison.md）
  const cmpText = read('verification/comparison.md');
  if (cmpText !== null) {
    const cmpDone = DONE.includes(stageOf(manifest, 'status.verification.comparison'));
    const lvl = cmpDone ? 'WARN' : 'INFO';
    const F = 'verification/comparison.md';
    const hasTable = tables(cmpText).some(t => t.head.some(h => ['mig', 'migrationrule'].includes(norm(h))) && t.head.some(h => ['版本', 'version'].includes(norm(h))));
    const applied = rowsBy['套用的 Migration Rule'] || [];
    const diffs = rowsBy['差異清單'] || [];
    const migApplicable = new Set();
    for (const r of rows) if (APPLIES_YES.includes(r.vals.applies)) for (const id of r.vals.standard || []) {
      if (!id.startsWith('MIG-') || defs.has(id)) continue;
      const s = lookup(id);
      if (s) migApplicable.add(s.id);
    }
    const citesMig = diffs.some(r => (r.vals.basis || []).some(x => x.startsWith('MIG-')));
    if (!hasTable && (migApplicable.size || citesMig)) {
      add(lvl, 'S-07', F, null, null, 'comparison.md 沒有「套用的 Migration Rule」表格（MIG、版本），無法確認正規化與比對依據的 MIG 版本；請列出實際套用的 MIG 與版本');
      if (cmpDone) g08.human.push('比對報告沒有記錄套用的 MIG 與版本');
    }
    const appliedIds = new Set();
    for (const r of applied) {
      const id = (r.vals.mig || [])[0];
      if (!id) continue;
      if (defs.has(id)) {
        appliedIds.add(id);
        const d = defs.get(id);
        if (d.status !== 'APPROVED') { add('ERROR', 'S-07', r.file, r.line, id, `比對套用的模組層 ${id} 狀態是 ${d.status || '（空白）'}，只有 APPROVED 的 Migration Rule 可以參與正規化`); g08.blocked.push(`套用了未核准的 ${id}`); }
        continue;
      }
      const s = lookup(id);
      if (!s) continue; // R-01
      appliedIds.add(s.id);
      if (s.status !== 'APPROVED') { add('ERROR', 'S-07', r.file, r.line, id, `比對套用的 ${id} 狀態是 ${s.status || '（空白）'}，只有 APPROVED 的 Migration Rule 可以參與正規化`); g08.blocked.push(`套用了未核准的 ${id}`); continue; }
      const rec = typeof r.vals.version === 'string' ? normVersion(r.vals.version) : '';
      if (!rec) {
        const msg = `比對套用的 ${id} 沒有記錄版本（現行 ${s.version || '未填'}），無法確認比對是否依現行版本`;
        add(lvl, 'S-07', r.file, r.line, id, msg);
        if (cmpDone) g08.human.push(`${id} 沒有記錄比對時的版本`);
        item('S-07', s, 'comparison_no_version', cmpDone ? 'HUMAN' : 'INFO', msg, ['normalization', 'comparison']);
      } else if (s.version) {
        const c = cmpVersion(rec, s.version);
        if (c > 0) { add('ERROR', 'S-07', r.file, r.line, id, `比對記錄的 ${id} 版本 ${rec} 比規範現行版本 ${s.version} 新；請確認規範是否退版或版本寫錯`); g08.blocked.push(`${id} 記錄的版本比現行新`); }
        else if (c !== 0) {
          const {sev, why} = severity(s, 'drift');
          const msg = `比對依 ${id} 版本 ${rec}，規範現行為 ${s.version}（${s.policy}）${why ? `；${why}` : ''}${sev === 'INFO' ? '' : `；需重跑 adf-result-normalization、adf-result-comparison（${RELAX}）`}`;
          add(sev === 'INFO' ? 'INFO' : lvl, 'S-07', r.file, r.line, id, msg);
          if (cmpDone) gateAdd(g08, sev, `比對依 ${id} ${rec}，現行 ${s.version}（${s.policy}）`);
          item('S-07', s, 'comparison_drift', cmpDone ? sev : 'INFO', msg, ['normalization', 'comparison']);
        }
      }
    }
    if (hasTable) for (const id of migApplicable) {
      if (appliedIds.has(id)) continue;
      const s = map.get(id);
      const msg = `${id} 在 spec/standards.md 標為適用，但沒有列在「套用的 Migration Rule」；請確認正規化與比對已依此規範處理並列入表格，否則重跑 adf-result-normalization、adf-result-comparison（${RELAX}）`;
      add(lvl, 'S-07', F, null, id, msg);
      if (cmpDone) g08.human.push(`${id} 適用但比對沒有套用`);
      item('S-07', s, 'comparison_missing', cmpDone ? 'HUMAN' : 'INFO', msg, ['normalization', 'comparison']);
    }
    let noBasis = false;
    for (const r of diffs) {
      if (r.vals.cls !== 'APPROVED_BEHAVIOR_CHANGE') continue;
      const tc = (r.vals.tc || [])[0] || '（TC 未填）';
      if (!('basis' in r.vals)) {
        if (!noBasis) { add('ERROR', 'S-08', r.file, r.line, tc, '差異清單沒有「依據」欄，無法確認 APPROVED_BEHAVIOR_CHANGE 引用的 MIG-*'); g08.blocked.push('差異清單沒有「依據」欄'); }
        noBasis = true;
        continue;
      }
      const migs = (r.vals.basis || []).filter(x => x.startsWith('MIG-'));
      if (!migs.length) { add('ERROR', 'S-08', r.file, r.line, tc, `${tc} 分類為 APPROVED_BEHAVIOR_CHANGE，但「依據」沒有引用 MIG-*`); g08.blocked.push(`${tc} 的 APPROVED_BEHAVIOR_CHANGE 沒有引用 MIG`); continue; }
      for (const m of migs) {
        if (defs.has(m)) {
          if (defs.get(m).status !== 'APPROVED') { add('ERROR', 'S-08', r.file, r.line, tc, `${tc} 引用的模組層 ${m} 狀態是 ${defs.get(m).status || '（空白）'}，不能作為 APPROVED_BEHAVIOR_CHANGE 的依據`); g08.blocked.push(`${tc} 引用未核准的 ${m}`); }
          continue;
        }
        const s = lookup(m);
        if (!s) continue; // R-01
        if (s.status !== 'APPROVED') { add('ERROR', 'S-08', r.file, r.line, tc, `${tc} 引用的 ${m} 狀態是 ${s.status || '（空白）'}，不能作為 APPROVED_BEHAVIOR_CHANGE 的依據`); g08.blocked.push(`${tc} 引用未核准的 ${m}`); }
        else if (!migApplicable.has(s.id)) { add('WARN', 'S-08', r.file, r.line, tc, `${tc} 引用的 ${m} 沒有在 spec/standards.md 標為適用；請補評估適用性`); g08.human.push(`${m} 被引用但沒有標為適用`); }
      }
    }
  }
  for (const g of [g12, g08]) { g.blocked = [...new Set(g.blocked)]; g.human = [...new Set(g.human)]; }
  return result;
}

// ---------- 影響分析（跨 Module） ----------
function statusLeaves(v, p, out) {
  if (isObj(v)) { for (const [k, x] of Object.entries(v)) if (!(k === 'reason' && 'status' in v)) statusLeaves(x, `${p}.${k}`, out); }
  else out.push(v);
  return out;
}
/** completed：manifest 每個 status 都是完成或不適用；其餘為 in_progress */
export function moduleState(manifest) {
  const vals = isObj(manifest?.status) ? statusLeaves(manifest.status, 'status', []) : [];
  return vals.length && vals.every(v => DONE.includes(v) || v === 'not_applicable') ? 'completed' : 'in_progress';
}
export function findModules(root) {
  const dir = path.join(root, 'modules');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, {withFileTypes: true}).filter(e => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'manifest.yaml'))).map(e => e.name).sort();
}
const RANK = {BLOCK: 3, HUMAN: 2, INFO: 1};
const STATE_LABEL = {completed: '已完成', in_progress: '進行中'};
const LEVEL_LABEL = {ACTION: '需處理', HUMAN: '交 Human', NONE: '不需處理'};
const KIND_LABEL = {unassessed: '未評估', drift: '版本落差', no_version: '未記錄版本', ahead: '版本比現行新', scope: '適用範圍不符', impact_record: '缺影響分析紀錄', comparison_drift: '比對版本落差', comparison_missing: '比對未套用', comparison_no_version: '比對未記錄版本'};
const CLASSES = ['PASS', 'APPROVED_BEHAVIOR_CHANGE', 'MIGRATION_DEFECT', 'SPEC_GAP', 'LEGACY_UNKNOWN', 'TEST_DATA_PROBLEM', 'REVIEW_REQUIRED'];

function comparisonCounts(moduleDir, rowsBy = null) {
  const counts = Object.fromEntries(CLASSES.map(c => [c, 0]));
  if (rowsBy && rowsBy['差異清單']) {
    for (const r of rowsBy['差異清單']) { const v = String(r.vals?.cls ?? '').trim(); if (v in counts) counts[v]++; }
    return counts;
  }
  const p = path.join(moduleDir, 'verification/comparison.md');
  if (!fs.existsSync(p)) return null;
  for (const t of tables(fs.readFileSync(p, 'utf8'))) {
    const tc = t.head.findIndex(h => norm(h) === 'tc'), cls = t.head.findIndex(h => norm(h) === '分類');
    if (tc < 0 || cls < 0) continue;
    for (const r of t.rows) { const v = (r.cells[cls] || '').trim(); if (v in counts) counts[v]++; }
  }
  return counts;
}

function decide(s, mod, its) {
  if (s.status !== 'APPROVED') {
    const affected = !mod.type || s.applies.has(mod.type);
    return {level: 'NONE', result: affected ? '規範尚未核准（預覽：核准後需要評估）' : `不適用（Work Type 為 ${mod.type}）`, action: affected ? '核准後重新執行影響分析' : '—', stages: []};
  }
  if (mod.type && !s.applies.has(mod.type) && !its.length) return {level: 'NONE', result: `不適用（Work Type 為 ${mod.type}）`, action: '—', stages: []};
  if (!its.length) return {level: 'NONE', result: '已依現行版本評估', action: '—', stages: []};
  const worst = its.reduce((a, x) => (RANK[x.severity] > RANK[a.severity] ? x : a));
  const result = [...new Set(its.map(x => KIND_LABEL[x.kind] || x.kind))].join('、');
  const stages = [...new Set(its.flatMap(x => x.stages))];
  const st = stages.length ? stages.join(' → ') : '—';
  if (worst.severity === 'INFO') return {level: 'NONE', result, action: mod.state === 'in_progress' && !its.some(x => /NEW_WORK_ONLY/.test(x.message)) ? '尚未到達相關階段，到達時一併評估' : '不需回補（NEW_WORK_ONLY）', stages};
  if (mod.state === 'completed') {
    if (s.policy === 'REQUIRED' && worst.severity === 'BLOCK') return {level: 'ACTION', result, action: `建議建立 CHANGE（work_item.trigger.type: STANDARD_CHANGE、trigger.standards: [${s.id}]），由 Human 決定排程`, stages};
    if (s.policy === 'NEW_WORK_ONLY' && worst.severity === 'BLOCK') return {level: 'HUMAN', result, action: 'Work Item 開始前已核准卻沒有評估：交 Human 確認是否另開 CHANGE', stages};
    return {level: 'HUMAN', result, action: '交 Human 決定是否建立 CHANGE（RECOMMENDED／無法判斷）', stages};
  }
  if (worst.severity === 'BLOCK') return {level: 'ACTION', result, action: `回到最早受影響 Stage 重新驗證（${st}）：manifest 設 revalidation.required: true、revalidation.standards 加入 ${s.id}`, stages};
  return {level: 'HUMAN', result, action: `交 Human 決定是否重新驗證（${st}）`, stages};
}

/** 分析規範對專案各 Module 的影響（只讀）；ids 省略時分析全部 APPROVED 規範 */
export function analyzeImpact({project, ids = null}) {
  const root = path.resolve(project);
  const std = readStandards(root);
  if (!std) fail(`找不到專案 standards/：${root}`);
  const selected = ids && ids.length
    ? ids.map(id => std.map.get(id) || fail(`專案 standards/ 中找不到規範 ${id}`))
    : [...std.map.values()].filter(s => s.status === 'APPROVED');
  const moduleNames = findModules(root);
  const cache = createRunCache();
  cache.memo.set(`standards\0${root}`, std);
  const modules = [];
  for (const name of moduleNames) {
    const dir = path.join(root, 'modules', name), rel = `modules/${name}`;
    let manifest, check;
    try {
      check = checkModule(dir, {project: root, hooks: false, secrets: false, links: false, testReport: false, alm: false, decisions: false, glossary: false, guidance: false, moduleMap: false, manifest: false, gitChecks: false, cache});
      manifest = check.manifest;
    } catch (e) {
      modules.push({module: rel, error: e instanceof YamlError ? `manifest.yaml 超出支援的 YAML 範圍：${e.message}` : e.message, results: selected.map(s => ({standard: s.id, level: 'HUMAN', result: '無法分析', action: '修正 manifest.yaml 後重新執行', stages: [], messages: []}))});
      continue;
    }
    const type = WORK_TYPES.includes(manifest?.work_item?.type) ? manifest.work_item.type : null;
    const mod = {module: rel, work_item: manifest?.work_item?.id ?? null, type, state: moduleState(manifest)};
    mod.results = selected.map(s => {
      const its = (check.standards || []).filter(x => x.standard === s.id);
      return {standard: s.id, ...decide(s, mod, its), messages: its.map(x => `${x.code} ${x.message}`)};
    });
    if (type === 'MIGRATION' && selected.some(s => s.id.startsWith('MIG-'))) mod.comparison = comparisonCounts(dir, check.rowsBy);
    modules.push(mod);
  }
  const all = modules.flatMap(m => m.results);
  const summary = {action: all.filter(r => r.level === 'ACTION').length, human: all.filter(r => r.level === 'HUMAN').length, none: all.filter(r => r.level === 'NONE').length};
  return {
    tool: 'adf-standards-impact', format: 1, project: root,
    standards: selected.map(s => ({id: s.id, version: s.version || null, status: s.status, change_policy: s.policy, applies: [...s.applies], file: s.file,
      impact_file: s.version ? `${IMPACT_DIR}/${s.id}-${s.version}.md` : null, impact_exists: !!s.version && fs.existsSync(path.join(root, IMPACT_DIR, `${s.id}-${s.version}.md`))})),
    problems: std.problems, modules, summary,
    exit: summary.action ? 1 : summary.human ? 3 : 0,
  };
}

/** 影響分析紀錄（standards/impact/<ID>-<version>.md）的內容 */
export function impactMarkdown(report, id, now = new Date()) {
  const s = report.standards.find(x => x.id === id);
  const mig = id.startsWith('MIG-');
  const out = ['---', `standard: ${id}`, `version: ${s.version}`, `change_policy: ${s.change_policy}`, 'generated_by: standards-impact.mjs', `generated_at: ${now.toISOString().slice(0, 10)}`, '---',
    `# 規範影響分析：${id} ${s.version}`, '',
    '> 由 `standards-impact.mjs --write` 產生；工具只讀取 Module、不修改任何 Artifact。處理決定由 Human 填入「Human 決策」，依 `adf-standard-impact-analysis` 執行。', '',
    '## 規範', '', '| 項目 | 內容 |', '|---|---|',
    `| 檔案 | \`${s.file}\` |`, `| 狀態 | ${s.status} |`, `| change_policy | ${s.change_policy} |`, `| 適用 Work Type | ${s.applies.join('、')} |`, '',
    '## 受影響的 Module', '', '| Module | Work Item | Work Type | 狀態 | 結果 | 分類 | 建議處理 | 最早受影響 Stage |', '|---|---|---|---|---|---|---|---|'];
  for (const m of report.modules) {
    const r = m.results.find(x => x.standard === id);
    if (!r) continue;
    out.push(`| ${m.module} | ${m.work_item ?? '—'} | ${m.type ?? '—'} | ${m.error ? '無法分析' : STATE_LABEL[m.state]} | ${r.result} | ${LEVEL_LABEL[r.level]} | ${r.action.replace(/\|/g, '\\|')} | ${r.stages.length ? r.stages.join(' → ') : '—'} |`);
  }
  if (!report.modules.length) out.push('| （沒有 Module） | — | — | — | — | — | — | — |');
  if (mig) {
    out.push('', '## Migration 差異分類（MIG 規範）', '', `- 變更性質（由 Human 填寫）：放寬／收緊／兩者`, `- ${RELAX}。`, '',
      '| Module | PASS | APPROVED_BEHAVIOR_CHANGE | MIGRATION_DEFECT | SPEC_GAP | LEGACY_UNKNOWN | TEST_DATA_PROBLEM | REVIEW_REQUIRED |', '|---|---|---|---|---|---|---|---|');
    for (const m of report.modules) if (m.comparison) out.push(`| ${m.module} | ${CLASSES.map(c => m.comparison[c]).join(' | ')} |`);
  }
  out.push('', '## Human 決策', '', '| 日期 | 決策者 | Module | 決定 |', '|---|---|---|---|', '');
  return out.join('\n');
}

/** 寫入影響分析紀錄：只新增，已存在就略過；規範需為 APPROVED 且有 version */
export function writeImpact(report, now = new Date()) {
  const written = [], skipped = [];
  for (const s of report.standards) {
    if (s.status !== 'APPROVED' || !s.version) { skipped.push({standard: s.id, reason: s.status !== 'APPROVED' ? `狀態是 ${s.status || '（空白）'}，核准後才寫入紀錄` : '沒有 version'}); continue; }
    const dest = path.join(report.project, s.impact_file);
    if (fs.existsSync(dest)) { skipped.push({standard: s.id, reason: `${s.impact_file} 已存在，不覆蓋`}); continue; }
    fs.mkdirSync(path.dirname(dest), {recursive: true});
    fs.writeFileSync(dest, impactMarkdown(report, s.id, now), {flag: 'wx'});
    written.push(s.impact_file);
  }
  return {written, skipped};
}

export function formatImpact(r) {
  const out = [`ADF 規範影響分析：${r.project}`];
  for (const p of r.problems) out.push(`  [${p.level === 'ERROR' ? '錯誤' : '警告'}] ${p.code} ${p.file}  ${p.message}`);
  if (!r.standards.length) out.push('  沒有 APPROVED 的規範');
  for (const s of r.standards) {
    out.push(`規範 ${s.id}（版本 ${s.version ?? '未填'}、${s.status || '狀態未填'}、${s.change_policy}、適用 ${s.applies.join('、')}）${s.impact_file ? `  影響分析紀錄：${s.impact_file}${s.impact_exists ? '' : '（尚未建立）'}` : ''}`);
    for (const m of r.modules) {
      const x = m.results.find(y => y.standard === s.id);
      if (!x) continue;
      out.push(`  [${LEVEL_LABEL[x.level]}] ${m.module}${m.work_item ? `（${m.work_item}、${m.type ?? '—'}、${m.error ? '無法分析' : STATE_LABEL[m.state]}）` : ''}  ${x.result}${x.action !== '—' ? ` → ${x.action}` : ''}`);
      if (m.error) out.push(`      - ${m.error}`);
    }
    if (!r.modules.length) out.push('  專案 modules/ 沒有任何 Module');
  }
  out.push(`摘要：需處理 ${r.summary.action}、交 Human ${r.summary.human}、不需處理 ${r.summary.none}`);
  out.push('工具只報告影響，不修改 Module；處理方式依 adf-standard-impact-analysis 由 Human 決定。');
  return out.join('\n');
}

// ---------- CLI ----------
const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
async function confirm(question) {
  const {createInterface} = await import('node:readline/promises');
  const rl = createInterface({input: process.stdin, output: process.stderr});
  try { return /^y(es)?$/i.test((await rl.question(question)).trim()); } finally { rl.close(); }
}
if (process.argv[1] && isMain()) {
  const argv = process.argv.slice(2);
  (async () => {
    const json = argv.includes('--json');
    try {
      const si = argv.indexOf('--standard');
      if (si >= 0 && (!argv[si + 1] || argv[si + 1].startsWith('--'))) fail('--standard 需要規範 ID');
      const ids = si >= 0 ? argv[si + 1].split(',').map(x => x.trim()).filter(Boolean) : null;
      const write = argv.includes('--write'), yes = argv.includes('--yes') || process.env.ADF_YES === '1';
      const project = argv.filter((a, i) => !a.startsWith('--') && (si < 0 || i !== si + 1))[0];
      if (!project) fail('用法：node standards-impact.mjs <project> [--standard <ID>[,<ID>...]] [--json] [--write] [--yes]');
      if (write && !ids) fail('--write 需要以 --standard 指定規範');
      const report = analyzeImpact({project, ids});
      if (write) {
        const targets = report.standards.filter(s => s.status === 'APPROVED' && s.version && !s.impact_exists).map(s => s.impact_file);
        if (targets.length && !yes) {
          if (!process.stdin.isTTY) fail('沒有互動終端，未寫入任何檔案；確認要寫入影響分析紀錄時請加 --yes（或設定 ADF_YES=1）');
          console.error(`將寫入：${targets.join('、')}`);
          if (!(await confirm('寫入影響分析紀錄？只新增、不覆蓋 [y/N] '))) { console.error('已取消，未寫入任何檔案'); process.exitCode = 1; return; }
        }
        report.write = writeImpact(report);
      }
      if (json) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(formatImpact(report));
        if (report.write) {
          for (const w of report.write.written) console.log(`已寫入：${w}`);
          for (const k of report.write.skipped) console.log(`略過 ${k.standard}：${k.reason}`);
        }
      }
      process.exitCode = report.exit;
    } catch (e) {
      if (json) console.log(JSON.stringify({tool: 'adf-standards-impact', format: 1, fatal: e.message}, null, 2)); else console.error(`無法執行：${e.message}`);
      process.exitCode = 2;
    }
  })();
}
