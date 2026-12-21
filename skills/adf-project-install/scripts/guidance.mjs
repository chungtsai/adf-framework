#!/usr/bin/env node
// ADF 專案導引（Stage Guidance）：讀專案 standards/guidance.md（導引清單）與 standards/guidance/*.md（導引內容），
// Skill 進入階段前以 list 讀取適用的導引；「逐項回應」導引以 record 寫入 Module 的 verification/guidance.md。
// 供 module-check.mjs 做 I-01～I-08 與 G-17。規格見 core/module-format.md 第 16 節。
// 欄位、允許值與代碼只定義在本檔（GUIDE_FIELDS、RECORD_FIELDS、RESULTS、I_CODES、STAGE_SKILLS），文件表格與範例表頭由 validate 比對；
// 階段清單沿用 hooks.mjs 的 STAGES（只允許 before:<階段>）。
// 用法：
//   node guidance.mjs list   <project> [--module <module-dir>] [--at before:<階段>] [--skill <skill-id>] [--json]
//   node guidance.mjs record <project> --module <module-dir> --guide <GD-*> --result APPLIED|NOT_APPLICABLE|UNAVAILABLE --evidence <說明>
//   node guidance.mjs sample <project> [GD-*,...|--all] [--dry-run] [--yes] [--json]
// list 的 exit code：0 正常；3 有「逐項回應」導引尚未記錄；2 工具無法執行或 guidance.md 有格式錯誤
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {STAGES, stageState, safeInside, fileAtBase} from './hooks.mjs';
import {memo} from './run-cache.mjs';
import {parseYaml, findIds, prefixOf} from './module-check.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(here, '../references/resources.json'), 'utf8')).version;
export const SAMPLE_DIR = path.join(here, '../assets/guidance');
export const GUIDANCE_FILE = 'standards/guidance.md';
export const GUIDANCE_DIR = 'standards/guidance';
export const RECORD_FILE = 'verification/guidance.md';
export const LIST_SECTION = '## 導引清單';
export const RECORD_SECTION = '## 導引回應紀錄';
export const RESULTS = ['APPLIED', 'NOT_APPLICABLE', 'UNAVAILABLE'];
export const TEXT_LIMIT = 8000; // 同一位置的導引內容總長度（字元）上限，超過回報 I-08
const WORK_TYPES = ['NEW', 'CHANGE', 'MIGRATION'];
const ID = /^GD-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const PLACEHOLDER = /<填寫[^>]*>/;

// 各階段對應的 Skill（core/module-format.md 8.2）；「適用 Skill」只能填該階段的 Skill
export const STAGE_SKILLS = {
  analysis: ['adf-requirement-analysis', 'adf-business-rule', 'adf-query-analysis', 'adf-legacy-analysis', 'adf-target-analysis', 'adf-refactor-analysis', 'adf-security-analysis'],
  specification: ['adf-screen-specification'],
  standards: ['adf-standards-applicability'],
  prototype: ['adf-frontend-prototype', 'adf-prototype-review'],
  design: ['adf-development-design'],
  development: ['adf-backend-development', 'adf-frontend-development'],
  'development.backend': ['adf-backend-development'],
  'development.frontend': ['adf-frontend-development'],
  test_generation: ['adf-test-generation'],
  execution: ['adf-new-test'],
  security: ['adf-security-verification'],
  legacy_baseline: ['adf-legacy-baseline'],
  normalization: ['adf-result-normalization'],
  comparison: ['adf-result-comparison'],
  traceability: ['adf-traceability-check'],
  acceptance: ['adf-acceptance-checklist'],
};
// 延遲計算：hooks.mjs 與 module-check.mjs 互相匯入，模組載入時 STAGES 可能尚未初始化
export const positions = () => Object.keys(STAGES).map(s => `before:${s}`);

// 欄位順序即範例表頭順序
export const GUIDE_FIELDS = [
  {name: '導引', key: 'id', req: true, desc: '`GD-<名稱>-<nn>`，專案內唯一'},
  {name: '位置', key: 'position', req: true, desc: '`before:<階段>`；階段同 8.2，不接受 `after:` 與 `before:completion`'},
  {name: '啟用', key: 'enabled', req: true, desc: '`Y`／`N`'},
  {name: '逐項回應', key: 'respond', req: true, desc: '`Y`：該階段完成前必須以 `guidance.mjs record` 留下回應；`N`：只要求讀取'},
  {name: '適用 Skill', key: 'skills', req: false, desc: '空白＝該階段的所有 Skill；填寫時只能是 8.2 表中對應該階段的 Skill，逗號分隔'},
  {name: '適用', key: 'applies', req: true, desc: '`NEW`、`CHANGE`、`MIGRATION` 的組合或 `全部`'},
  {name: '內容', key: 'content', req: true, desc: '導引內容檔，相對於 `standards/`，必須在 `standards/guidance/` 下'},
  {name: '說明', key: 'desc', req: true, desc: '一句話，顯示在 `list` 摘要與報表'},
];
export const RECORD_FIELDS = [
  {name: 'Work Item', key: 'wi', req: true, desc: 'Active Work Item'},
  {name: '導引', key: 'guide', req: true, desc: '`GD-*`'},
  {name: '位置', key: 'position', req: true, desc: '記錄當下導引的位置'},
  {name: 'Result', key: 'result', req: true, enum: RESULTS, desc: '`APPLIED`（已依導引檢查或套用）、`NOT_APPLICABLE`（本 Module 不適用）、`UNAVAILABLE`（來源無法取得）'},
  {name: '內容雜湊', key: 'hash', req: true, desc: '記錄當下內容檔的 SHA-256 前 12 碼，由工具計算'},
  {name: '時間', key: 'time', req: false, desc: '記錄時間（UTC）'},
  {name: 'Evidence', key: 'evidence', req: true, desc: '`APPLIED` 時列出對應的 Artifact ID（`LB-*`、`TC-*` 等）或 `檔案:行號`；其他結果寫原因'},
];

export const I_CODES = {
  'I-01': {level: 'ERROR', title: '導引登記檔格式錯誤（缺欄、ID 重複、位置不是 before:<階段>、Y／N、適用、適用 Skill 不存在或不屬於該階段）'},
  'I-02': {level: 'ERROR', title: '導引內容檔不存在、不在 standards/guidance/ 下或經過 symlink'},
  'I-03': {level: 'WARN', title: '階段已完成，適用的「逐項回應」導引沒有本 Work Item 的回應（本 Work Item 期間才登記時為 INFO）'},
  'I-04': {level: 'WARN', title: '回應紀錄的內容雜湊與目前內容檔不同（回應後導引被修改）'},
  'I-05': {level: 'WARN', title: 'APPLIED 沒有引用 Artifact ID 或檔案位置、引用的 ID 不存在，或其他結果沒有寫原因'},
  'I-06': {level: 'WARN', title: '本次範圍內刪除、停用或縮小導引（逐項回應改為 N、適用範圍縮小、位置變更、guidance.md 不再是 APPROVED）'},
  'I-07': {level: 'WARN', title: '回應紀錄中有未登記的導引'},
  'I-08': {level: 'INFO', title: '啟用的導引內容仍為 DRAFT 或含範例佔位字，或同一位置的導引內容超過長度上限'},
};

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const blank = v => v === undefined || v === null || v === '' || v === '—' || v === '-';
const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const toPosix = p => p.split(path.sep).join('/');
const fail = message => { throw new Error(message); };
const splitList = v => blank(v) ? [] : String(v).split(/[、,，;；\s]+/).map(x => x.trim()).filter(x => x && !blank(x));
export const hashText = text => crypto.createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex').slice(0, 12);

function cells(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').replace(/`([^`]*)`/g, '$1').trim());
}
function frontmatter(text) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const map = new Map();
  if (fm) {
    for (const line of fm[1].split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i <= 0) continue;
      const k = line.slice(0, i).trim();
      if (!map.has(k)) map.set(k, line.slice(i + 1).replace(/[ \t]*#.*$/, '').trim().replace(/^['"]|['"]$/g, ''));
    }
  }
  return k => map.get(k) ?? '';
}

// 讀 heading 之後的第一張表
function readTable(lines, heading, fields, problems) {
  const at = lines.findIndex(l => l.trim() === heading);
  if (at < 0) { problems?.push({line: null, message: `找不到「${heading}」章節`}); return null; }
  let i = at + 1;
  while (i < lines.length && !lines[i].trim().startsWith('|') && !/^#{1,2}\s/.test(lines[i])) i++;
  if (i >= lines.length || !lines[i].trim().startsWith('|')) { problems?.push({line: at + 1, message: `「${heading}」章節沒有表格`}); return null; }
  const head = cells(lines[i]), pos = {};
  for (const f of fields) { const p = head.findIndex(h => norm(h) === norm(f.name)); if (p >= 0) pos[f.key] = p; }
  const missing = fields.filter(f => f.req && !(f.key in pos)).map(f => f.name);
  if (missing.length) { problems?.push({line: i + 1, message: `「${heading}」表格缺少必要欄位：${missing.join('、')}`}); return {head, rows: []}; }
  const rows = [];
  let j = i + 1;
  if (j < lines.length && /^\s*\|[\s:|-]+\|?\s*$/.test(lines[j])) j++;
  for (; j < lines.length && lines[j].trim().startsWith('|'); j++) {
    const c = cells(lines[j]);
    if (c.length !== head.length) { problems?.push({line: j + 1, message: `欄數 ${c.length} 與標題列 ${head.length} 不同（儲存格中的 | 要寫成 \\|）`}); continue; }
    const v = {};
    for (const f of fields) v[f.key] = f.key in pos ? c[pos[f.key]] : '';
    if (fields.every(f => blank(v[f.key]))) continue;
    rows.push({line: j + 1, v});
  }
  return {head, rows};
}

/** 解析 guidance.md 文字：{status, head, guides, problems:[{code, line, id, message}]}；給 root 時檢查內容檔（I-02） */
export function parseGuidance(text, root = null) {
  text = String(text ?? '').replace(/^﻿/, '');
  const out = {status: frontmatter(text)('status'), head: null, guides: [], problems: []};
  const P = (code, line, id, message) => out.problems.push({code, line: line ?? null, id: id ?? null, message});
  const tp = [];
  const t = readTable(text.split(/\r?\n/), LIST_SECTION, GUIDE_FIELDS, tp);
  for (const p of tp) P('I-01', p.line, null, p.message);
  if (!t) return out;
  out.head = t.head;
  const seen = new Set(), pos = positions();
  for (const r of t.rows) {
    const v = r.v, id = v.id;
    if (!ID.test(id)) { P('I-01', r.line, id || null, `「${id || '（空白）'}」不是有效的導引 ID（GD-<名稱>-<nn>）`); continue; }
    if (seen.has(id)) { P('I-01', r.line, id, `${id} 重複登記`); continue; }
    seen.add(id);
    const g = {id, line: r.line, position: v.position, stage: String(v.position).replace(/^before:/, ''), enabled: v.enabled === 'Y', respond: v.respond === 'Y',
      skills: splitList(v.skills), applies: new Set(), content: blank(v.content) ? null : v.content.replace(/\\/g, '/'), desc: v.desc};
    if (!pos.includes(v.position)) P('I-01', r.line, id, `位置「${v.position || '（空白）'}」必須是 before:<階段>（${pos.join('、')}）`);
    for (const k of ['enabled', 'respond']) if (!['Y', 'N'].includes(v[k])) P('I-01', r.line, id, `「${GUIDE_FIELDS.find(f => f.key === k).name}」只能是 Y 或 N（目前：${v[k] || '（空白）'}）`);
    for (const a of splitList(v.applies)) {
      if (a === '全部' || a.toUpperCase() === 'ALL') WORK_TYPES.forEach(w => g.applies.add(w));
      else if (WORK_TYPES.includes(a)) g.applies.add(a);
      else P('I-01', r.line, id, `「適用」的「${a}」不在允許值內：NEW、CHANGE、MIGRATION、全部`);
    }
    if (!g.applies.size) P('I-01', r.line, id, '「適用」不可空白');
    const allowed = STAGE_SKILLS[g.stage];
    if (allowed) for (const s of g.skills) if (!allowed.includes(s)) P('I-01', r.line, id, `「適用 Skill」的「${s}」不屬於 ${g.stage} 階段（可用：${allowed.join('、')}）`);
    if (blank(v.desc)) P('I-01', r.line, id, '「說明」不可空白');
    if (!g.content) P('I-02', r.line, id, '「內容」不可空白');
    else if (!g.content.startsWith('guidance/')) P('I-02', r.line, id, `內容檔「${g.content}」必須在 ${GUIDANCE_DIR}/ 下（寫成 guidance/<名稱>.md）`);
    else if (root) {
      const p = safeInside(path.join(root, 'standards'), g.content);
      if (!p) P('I-02', r.line, id, `內容檔路徑「${g.content}」不可含 .. 或 symlink`);
      else if (!fs.existsSync(p) || !fs.statSync(p).isFile()) P('I-02', r.line, id, `找不到內容檔 standards/${g.content}`);
      else {
        const body = fs.readFileSync(p, 'utf8').replace(/^﻿/, '');
        g.text = body; g.hash = hashText(body);
        g.draft = frontmatter(body)('status') === 'DRAFT';
        g.placeholder = PLACEHOLDER.test(body);
      }
    }
    out.guides.push(g);
  }
  return out;
}

/** 讀取專案的 guidance.md：exists、active（APPROVED）、guides、problems */
export function loadGuidance(root) {
  const file = path.join(root, GUIDANCE_FILE);
  if (!fs.existsSync(file)) return {exists: false, active: false, status: null, guides: [], problems: []};
  const parsed = parseGuidance(fs.readFileSync(file, 'utf8'), root);
  return {exists: true, active: parsed.status === 'APPROVED', ...parsed};
}

/** 導引是否生效（啟用、內容檔可讀且不是 DRAFT） */
export const live = g => g.enabled && typeof g.text === 'string' && !g.draft;
/** 導引是否適用 Work Type 與 Skill（skill 為空時不篩選 Skill） */
export const appliesTo = (g, type, skill) => (!type || g.applies.has(type)) && (!skill || !g.skills.length || g.skills.includes(skill));

// ---------- 回應紀錄 ----------
export function readRecords(moduleDir) {
  const file = path.join(moduleDir, RECORD_FILE);
  if (!fs.existsSync(file)) return [];
  const t = readTable(fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/), RECORD_SECTION, RECORD_FIELDS, null);
  return (t?.rows || []).map(r => ({line: r.line, ...r.v}));
}
export const lastRecord = (records, wi, guide) => [...records].reverse().find(r => r.wi === wi && r.guide === guide) || null;
const cell = s => String(s ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim() || '—';
function appendRecord(moduleDir, rec) {
  const file = path.join(moduleDir, RECORD_FILE);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const head = RECORD_FIELDS.map(f => f.name);
    fs.writeFileSync(file, `# 導引回應紀錄\n\n> 由 \`guidance.mjs record\` 寫入；只新增、不修改既有列。同一 Work Item、同一導引以最後一列為準。\n> 內容雜湊由工具計算；導引內容在回應後被修改時，結案預檢會提醒重新檢視（\`I-04\`）。\n\n${RECORD_SECTION}\n\n| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n`);
  }
  let text = fs.readFileSync(file, 'utf8');
  if (!text.endsWith('\n')) text += '\n';
  fs.writeFileSync(file, text + `| ${RECORD_FIELDS.map(f => cell(rec[f.key])).join(' | ')} |\n`);
}

function loadManifest(moduleDir) {
  const p = path.join(moduleDir, 'manifest.yaml');
  if (!fs.existsSync(p)) fail(`找不到 ${toPosix(p)}`);
  const m = parseYaml(fs.readFileSync(p, 'utf8'));
  if (!isObj(m)) fail('manifest.yaml 的最上層必須是欄位對應（mapping）');
  return m;
}

// ---------- list ----------
export function listGuidance({project, module = null, at = null, skill = null}) {
  const root = fs.realpathSync(path.resolve(project));
  if (at && !positions().includes(at)) fail(`位置「${at}」必須是 before:<階段>：${positions().join('、')}`);
  const cfg = loadGuidance(root);
  let manifest = null, records = [], moduleRel = null;
  if (module) { const d = path.resolve(root, module); manifest = loadManifest(d); records = readRecords(d); moduleRel = toPosix(path.relative(root, d)); }
  const wi = manifest?.work_item?.id ?? null, type = manifest?.work_item?.type ?? null;
  const out = {tool: 'adf-guidance', format: 1, module: moduleRel, work_item: wi, at, skill, exists: cfg.exists, active: cfg.active, status: cfg.status, problems: cfg.problems, guides: [], pending: [], warnings: [], exit: 0};
  if (!cfg.exists) { out.note = '專案沒有 standards/guidance.md，沒有導引'; return out; }
  if (!cfg.active) { out.note = `standards/guidance.md 的 status 是 ${cfg.status || '（空白）'}，只有 APPROVED 才生效`; return out; }
  if (cfg.problems.length) { out.exit = 2; out.note = 'standards/guidance.md 有格式問題，請先修正'; return out; }
  const len = {};
  for (const g of cfg.guides) {
    if (at && g.position !== at) continue;
    if (!live(g) || !appliesTo(g, type, skill)) continue;
    if (manifest && stageState(manifest, g.stage) === 'not_applicable') continue;
    const last = wi ? lastRecord(records, wi, g.id) : null;
    out.guides.push({id: g.id, position: g.position, respond: g.respond, skills: g.skills, applies: [...g.applies], description: g.desc,
      content: `standards/${g.content}`, hash: g.hash, placeholder: g.placeholder, text: g.text, ...(manifest ? {last: last ? {result: last.result, hash: last.hash, time: last.time} : null} : {})});
    if (manifest && g.respond && !last) out.pending.push(g.id);
    len[g.position] = (len[g.position] || 0) + g.text.length;
  }
  for (const [p, n] of Object.entries(len)) if (n > TEXT_LIMIT) out.warnings.push(`${p} 的導引內容共 ${n} 字，超過 ${TEXT_LIMIT} 字；請整併或升格為規範`);
  for (const g of out.guides) if (g.placeholder) out.warnings.push(`${g.id} 的內容仍有範例佔位字（<填寫…>）`);
  if (out.pending.length) out.exit = 3;
  return out;
}

// ---------- record ----------
export function recordGuide({project, module, guide, result, evidence, now = () => new Date()}) {
  const root = fs.realpathSync(path.resolve(project));
  const moduleDir = path.resolve(root, module);
  const manifest = loadManifest(moduleDir);
  const wi = manifest.work_item?.id;
  if (!wi) fail('manifest 沒有 work_item.id');
  const cfg = loadGuidance(root);
  if (!cfg.exists) fail('專案沒有 standards/guidance.md');
  const g = cfg.guides.find(x => x.id === guide);
  if (!g) fail(`standards/guidance.md 沒有登記 ${guide}`);
  if (typeof g.text !== 'string') fail(`${guide} 的內容檔無法讀取（standards/${g.content}）`);
  if (!RESULTS.includes(result)) fail(`--result 只能是 ${RESULTS.join('、')}`);
  if (blank(evidence)) fail('--evidence 必填：APPLIED 時列出對應的 Artifact ID 或檔案位置，其他結果寫原因');
  const rec = {wi, guide, position: g.position, result, hash: g.hash, time: now().toISOString(), evidence};
  appendRecord(moduleDir, rec);
  return {status: 'recorded', record: rec};
}

// ---------- 模組檢查（I-*，供 module-check.mjs 使用） ----------
const FILE_LOC = /[\w./-]+\.[A-Za-z0-9]+:\d+/;
const CHECKED_PREFIXES = ['REQ', 'LB', 'BR', 'VAL', 'Q', 'UI', 'FS', 'TC']; // Module 內定義的 ID；DEV／MIG／AC 等不在本 Module 檢查
/**
 * 依專案導引檢查 Module：回傳 findings 與 G-17 結論。
 * defs：module-check 的 ID 定義（I-05 檢查引用）；gitEnabled 為 false 時不比對 base_ref（I-06、I-03 一律 INFO）。
 */
export function guidanceChecks({root, moduleDir, manifest, defs = new Map(), gitEnabled = true, cache}) {
  const findings = [];
  const add = (code, file, line, id, message, level = I_CODES[code].level) => findings.push({level, code, file, line: line ?? null, id: id ?? null, message});
  const G = (state, reasons) => ({id: 'G-17', name: '專案導引', state, reasons});
  const wi = manifest?.work_item?.id ?? null, type = manifest?.work_item?.type ?? null, base = gitEnabled ? manifest?.work_item?.base_ref ?? null : null;
  const cfg = memo(cache, 'guidance', root, () => loadGuidance(root));
  const baseText = gitEnabled ? fileAtBase(root, base, GUIDANCE_FILE, cache) : undefined; // 有快取時已由 module-check 的 gitChecks 一併預讀
  const baseCfg = typeof baseText === 'string' ? memo(cache, 'guidanceBase', baseText, () => parseGuidance(baseText)) : null;
  const baseActive = baseCfg?.status === 'APPROVED';

  // I-06：本次範圍內刪除或弱化導引
  const weaken = [];
  if (baseActive) {
    if (!cfg.exists) weaken.push('standards/guidance.md 被刪除');
    else {
      if (!cfg.active) weaken.push(`status 由 APPROVED 改為 ${cfg.status || '（空白）'}`);
      for (const b of baseCfg.guides) {
        const c = cfg.guides.find(x => x.id === b.id);
        if (!c) { weaken.push(`${b.id} 被刪除`); continue; }
        if (b.enabled && !c.enabled) weaken.push(`${b.id} 的啟用由 Y 改為 N`);
        if (b.respond && !c.respond) weaken.push(`${b.id} 的逐項回應由 Y 改為 N`);
        const lost = [...b.applies].filter(a => !c.applies.has(a));
        if (lost.length) weaken.push(`${b.id} 的適用範圍少了 ${lost.join('、')}`);
        const sk = s => s.length ? s : STAGE_SKILLS[b.stage] || [];
        const lostSkills = sk(b.skills).filter(s => !sk(c.skills).includes(s));
        if (lostSkills.length) weaken.push(`${b.id} 的適用 Skill 少了 ${lostSkills.join('、')}`);
        if (b.position !== c.position) weaken.push(`${b.id} 的位置由 ${b.position} 改為 ${c.position}`);
      }
    }
  }
  for (const w of weaken) add('I-06', GUIDANCE_FILE, null, null, `REVIEW_REQUIRED：本次範圍內 ${w}，須由 Human 確認`);

  if (!cfg.exists || !cfg.active) {
    if (weaken.length) return {findings, gate: G('HUMAN', weaken.map(w => `本次範圍內 ${w}`))};
    if (cfg.exists) add('I-08', GUIDANCE_FILE, null, null, `standards/guidance.md 的 status 是 ${cfg.status || '（空白）'}，導引尚未生效`);
    return {findings, gate: G('NOT_APPLICABLE', [cfg.exists ? 'standards/guidance.md 尚未 APPROVED，導引未生效' : '專案沒有登記導引（standards/guidance.md）'])};
  }

  // I-01／I-02：登記檔格式
  for (const p of cfg.problems) add(p.code, GUIDANCE_FILE, p.line, p.id, p.message);
  if (cfg.problems.length) return {findings, gate: G('BLOCKED', ['standards/guidance.md 有格式問題，請先修正'])};

  const records = readRecords(moduleDir);
  const human = [], len = {};
  // I-07：紀錄有未登記的導引
  for (const r of records) if (r.wi === wi && !cfg.guides.some(g => g.id === r.guide)) add('I-07', RECORD_FILE, r.line, r.guide, `${r.guide} 沒有登記在 standards/guidance.md`);

  let used = 0;
  for (const g of cfg.guides) {
    if (!g.enabled) continue;
    if (g.draft) add('I-08', `standards/${g.content}`, null, g.id, `${g.id} 已啟用，但內容檔的 status 是 DRAFT，導引不會生效`);
    if (g.placeholder) add('I-08', `standards/${g.content}`, null, g.id, `${g.id} 的內容仍有範例佔位字（<填寫…>）`);
    if (!live(g)) continue;
    len[g.position] = (len[g.position] || 0) + g.text.length;
    if (!appliesTo(g, type) || stageState(manifest, g.stage) === 'not_applicable') continue;
    used++;
    if (!g.respond || !wi) continue;
    const last = lastRecord(records, wi, g.id);
    if (!last) {
      if (stageState(manifest, g.stage) !== 'done') continue;
      const atBase = baseActive && baseCfg.guides.some(b => b.id === g.id && b.enabled && b.respond);
      if (atBase) { add('I-03', RECORD_FILE, null, g.id, `${g.id}（${g.position}）的階段已完成，但沒有 ${wi} 的回應；請依 standards/${g.content} 檢查後以 guidance.mjs record 記錄`); human.push(`${g.id} 沒有回應`); }
      else add('I-03', RECORD_FILE, null, g.id, `${g.id}（${g.position}）在本 Work Item 期間才登記或沒有版控可判斷，已完成的階段沒有回應；請 Human 確認是否補做`, 'INFO');
      continue;
    }
    if (last.hash && last.hash !== '—' && last.hash !== g.hash) { add('I-04', RECORD_FILE, last.line, g.id, `${g.id} 在回應後被修改（紀錄 ${last.hash}、目前 ${g.hash}）；請重新檢視本 Module 是否符合新的導引並再記錄一次`); human.push(`${g.id} 回應後被修改`); }
    if (!RESULTS.includes(last.result)) { add('I-05', RECORD_FILE, last.line, g.id, `${g.id} 的 Result「${last.result}」不在允許值內：${RESULTS.join('、')}`); human.push(`${g.id} 的回應格式`); continue; }
    if (blank(last.evidence)) { add('I-05', RECORD_FILE, last.line, g.id, `${g.id} 的回應沒有 Evidence`); human.push(`${g.id} 的回應沒有證據`); continue; }
    if (last.result === 'APPLIED') {
      const ids = findIds(last.evidence);
      const bad = ids.filter(id => CHECKED_PREFIXES.includes(prefixOf(id))).filter(id => { const d = defs.get(id); return !d || d.removed; });
      if (!ids.length && !FILE_LOC.test(last.evidence)) { add('I-05', RECORD_FILE, last.line, g.id, `${g.id} 為 APPLIED，但 Evidence 沒有引用 Artifact ID（LB-*、TC-* 等）或檔案位置（檔案:行號）`); human.push(`${g.id} 的回應沒有引用`); }
      else if (bad.length) { add('I-05', RECORD_FILE, last.line, g.id, `${g.id} 的 Evidence 引用的 ${bad.join('、')} 在本 Module 不存在或已 REMOVED`); human.push(`${g.id} 的引用不存在`); }
    } else human.push(`${g.id} 為 ${last.result}（${last.evidence}）`);
  }
  for (const [p, n] of Object.entries(len)) if (n > TEXT_LIMIT) add('I-08', GUIDANCE_FILE, null, null, `${p} 的導引內容共 ${n} 字，超過 ${TEXT_LIMIT} 字；請整併或升格為規範`);
  if (weaken.length) human.push(...weaken.map(w => `本次範圍內 ${w}`));
  if (human.length) return {findings, gate: G('HUMAN', human)};
  return {findings, gate: G('PASS', [used ? `適用的導引 ${used} 條，逐項回應都已記錄` : '沒有適用本 Work Item 的導引'])};
}

// ---------- sample ----------
const LF = s => s.replace(/\r\n/g, '\n');
/** 範例清單（來源：本工具 Skill 的 assets/guidance） */
export function samples() {
  const text = LF(fs.readFileSync(path.join(SAMPLE_DIR, GUIDANCE_FILE), 'utf8'));
  const lines = text.split('\n');
  return parseGuidance(text).guides.map(g => ({id: g.id, position: g.position, skills: g.skills, respond: g.respond, description: g.desc, files: [`standards/${g.content}`], row: lines[g.line - 1]}));
}

export function samplePlan(project, ids, {all = false} = {}) {
  const root = fs.realpathSync(path.resolve(project));
  const list = samples();
  if (!all && (!ids || !ids.length)) return {mode: 'list', samples: list.map(({row, ...s}) => s), next: '指定要安裝的範例（例如 GD-LEGACY-01）或 --all；不指定時只列出、不寫入'};
  const chosen = all ? list : ids.map(id => list.find(s => s.id === id) || fail(`沒有這個範例：${id}（可用：${list.map(s => s.id).join('、')}）`));
  const writes = [], skips = [];
  const exists = fs.existsSync(path.join(root, GUIDANCE_FILE));
  if (exists) skips.push({target: GUIDANCE_FILE, reason: '已存在，不修改；請自行貼上下方的登記列（啟用改為 N）'});
  else writes.push({target: GUIDANCE_FILE});
  for (const s of chosen) for (const f of s.files) {
    if (writes.some(w => w.target === f) || skips.some(k => k.target === f)) continue;
    if (!safeInside(root, f)) fail(`不安全的目的路徑：${f}`);
    if (fs.existsSync(path.join(root, f))) skips.push({target: f, reason: '已存在，不覆寫'}); else writes.push({target: f});
  }
  return {mode: 'install', samples: chosen.map(s => s.id), writes, skips, rows: exists ? chosen.map(s => s.row) : []};
}

/** 寫入範例：guidance.md 與內容檔一律 DRAFT、所有導引停用；只新增、不覆寫 */
export function sampleInstall(project, ids, {all = false, ref = `v${VERSION}`} = {}) {
  const root = fs.realpathSync(path.resolve(project));
  if (!fs.existsSync(path.join(root, '.adf/migration.json'))) fail('這個專案尚未安裝 ADF（找不到 .adf/migration.json），請先執行 install');
  if (!/^[A-Za-z0-9._/-]+$/.test(ref)) fail('ref 格式不正確');
  const plan = samplePlan(root, ids, {all});
  if (plan.mode !== 'install') return plan;
  const keep = new Set(plan.samples);
  const written = [];
  for (const w of plan.writes) {
    let text = LF(fs.readFileSync(path.join(SAMPLE_DIR, w.target), 'utf8'));
    text = text.replace(/^status:\s*\S+\s*$/m, 'status: DRAFT').replace(/^source:\s*(\S+?)(@\S+)?\s*$/m, (_, s) => `source: ${s}@${ref}`);
    if (w.target === GUIDANCE_FILE) {
      const parsed = parseGuidance(text), lines = text.split('\n');
      const drop = new Set(parsed.guides.filter(g => !keep.has(g.id)).map(g => g.line - 1));
      const ei = parsed.head.findIndex(h => norm(h) === norm('啟用'));
      for (const g of parsed.guides) if (keep.has(g.id)) { const c = lines[g.line - 1].split('|'); c[ei + 1] = ' N '; lines[g.line - 1] = c.join('|'); }
      text = lines.filter((_, i) => !drop.has(i)).join('\n');
    }
    const dest = safeInside(root, w.target);
    if (!dest) fail(`不安全的目的路徑：${w.target}`);
    fs.mkdirSync(path.dirname(dest), {recursive: true});
    if (!safeInside(root, w.target)) fail(`不安全的目的路徑：${w.target}`);
    fs.writeFileSync(dest, text, {flag: 'wx'});
    written.push(w.target);
  }
  return {status: written.length ? 'installed' : 'nothing_to_install', samples: plan.samples, written, skipped: plan.skips, rows: plan.rows,
    next: ['依專案實況填寫內容檔中的 <填寫…>，填完後把內容檔的 status 改成 APPROVED', '在 standards/guidance.md 把需要的導引改成「啟用」Y，不需要的整列刪除', '把 standards/guidance.md 的 status 改成 APPROVED（由 Human 決定）']};
}

// ---------- CLI ----------
function formatList(r) {
  const out = [`ADF 專案導引${r.module ? `：${r.module}${r.work_item ? `（${r.work_item}）` : ''}` : ''}${r.at ? ` ${r.at}` : ''}${r.skill ? ` ${r.skill}` : ''}`];
  if (r.note) out.push(`  ${r.note}`);
  for (const p of r.problems || []) out.push(`  [錯誤] ${p.code} ${GUIDANCE_FILE}${p.line ? `:${p.line}` : ''}  ${p.message}`);
  if (r.exit !== 2) for (const g of r.guides) {
    out.push('', `==== ${g.id}（${g.position}${g.respond ? '、需逐項回應' : ''}）${g.description}`, `來源：${g.content}${g.last ? `  已回應：${g.last.result}` : ''}`, '', g.text.trim());
  }
  if (!r.guides.length && !r.note && r.exit !== 2) out.push('  沒有適用的導引');
  for (const w of r.warnings || []) out.push(`  [注意] ${w}`);
  out.push('', {0: '結論：已列出適用的導引；開始前讀完，並遵守 core/invariants.md、Skill 禁止事項與 APPROVED 規範（衝突時以它們為準並回報 Human）', 2: '結論：無法讀取導引',
    3: `結論：完成階段前，以 guidance.mjs record 記錄逐項回應：${r.pending.join('、')}`}[r.exit]);
  return out.join('\n');
}

const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
async function confirm(question) {
  const {createInterface} = await import('node:readline/promises');
  const rl = createInterface({input: process.stdin, output: process.stderr});
  try { return /^y(es)?$/i.test((await rl.question(question)).trim()); } finally { rl.close(); }
}
if (process.argv[1] && isMain()) {
  const argv = process.argv.slice(2);
  const opt = name => { const i = argv.indexOf(name); if (i < 0) return undefined; const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) fail(`${name} 需要值`); argv.splice(i, 2); return v; };
  const flag = name => { const i = argv.indexOf(name); if (i < 0) return false; argv.splice(i, 1); return true; };
  const usage = '用法：guidance.mjs list|record|sample <project> [選項]（見檔頭說明）';
  (async () => {
    let json = false;
    try {
      json = flag('--json');
      const module = opt('--module'), at = opt('--at'), skill = opt('--skill'), guide = opt('--guide'), result = opt('--result'), evidence = opt('--evidence'), ref = opt('--ref');
      const all = flag('--all'), dry = flag('--dry-run'), yes = flag('--yes') || process.env.ADF_YES === '1';
      const [mode, project, arg] = argv;
      if (!mode || !project) fail(usage);
      if (!fs.existsSync(project)) fail('找不到專案資料夾');
      if (mode === 'list') {
        const r = listGuidance({project, module, at: at || null, skill: skill || null});
        console.log(json ? JSON.stringify(r, null, 2) : formatList(r));
        process.exitCode = r.exit; return;
      }
      if (mode === 'record') {
        if (!module || !guide || !result) fail('record 需要 --module、--guide、--result、--evidence');
        console.log(JSON.stringify(recordGuide({project, module, guide, result, evidence}), null, 2)); return;
      }
      if (mode === 'sample') {
        const ids = arg ? arg.split(',').map(s => s.trim()).filter(Boolean) : [];
        if (ids.length && all) fail('請擇一：指定範例或 --all');
        const plan = samplePlan(project, ids, {all});
        if (plan.mode === 'list' || dry) { console.log(JSON.stringify(plan, null, 2)); return; }
        if (!yes) {
          if (!process.stdin.isTTY) fail('沒有互動終端，未寫入任何檔案；確認要安裝時請加 --yes（或設定 ADF_YES=1）');
          console.error(`將寫入：${plan.writes.map(w => w.target).join('、') || '（無）'}`);
          if (!(await confirm('安裝範例導引？安裝後一律 DRAFT、全部停用 [y/N] '))) { console.error('已取消，未寫入任何檔案'); process.exitCode = 1; return; }
        }
        console.log(JSON.stringify(sampleInstall(project, ids, {all, ...(ref ? {ref} : {})}), null, 2)); return;
      }
      fail(usage);
    } catch (e) {
      if (json) console.log(JSON.stringify({tool: 'adf-guidance', format: 1, fatal: e.message}, null, 2)); else console.error(`無法執行：${e.message}`);
      process.exitCode = 2;
    }
  })();
}
