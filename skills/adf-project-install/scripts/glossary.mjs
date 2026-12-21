#!/usr/bin/env node
// ADF 專案通用語言（Ubiquitous Language）：讀專案根目錄的 glossary.md（跨 Module 共用的術語與每個 Work Item 的變更紀錄），
// 供 module-check.mjs 做 U-01～U-06 與 G-16；CLI 列出 Module 適用的術語（分析前預讀）或由範本建立檔案。規格見 core/module-format.md 第 15 節。
// 欄位、允許值與代碼只定義在本檔（TERM_FIELDS、CHANGE_FIELDS、TERM_STATUS、CHANGE_KINDS、U_CODES），文件表格與範本表頭由 validate 比對。
// 本檔不匯入 module-check.mjs（避免循環匯入），只用自己的表格讀取。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {memo} from './run-cache.mjs';

export const GLOSSARY_FILE = 'glossary.md';
export const TERM_SECTION = '## 術語';
export const CHANGE_SECTION = '## 變更紀錄';
export const TERM_STATUS = ['DRAFT', 'APPROVED', 'DEPRECATED'];
export const CHANGE_KINDS = ['ADDED', 'MODIFIED', 'DEPRECATED', 'NONE'];
export const ALL_MODULES = '全部';

// 欄位順序即範本表頭順序
export const TERM_FIELDS = [
  {name: '術語', key: 'term', req: true, desc: '專案內唯一的標準說法（討論、文件、畫面文字都用這個詞）'},
  {name: 'English', key: 'english', req: false, desc: '程式、API、資料表使用的英文名稱'},
  {name: '定義', key: 'definition', req: true, desc: '一到兩句業務定義，包含與相近術語的區別'},
  {name: '同義詞', key: 'synonyms', req: false, desc: '可接受的別名（指同一個概念），逗號分隔'},
  {name: '避免使用', key: 'avoid', req: false, desc: '容易混淆或已淘汰的說法，逗號分隔；在適用 Module 的 Artifact 出現時回報 `U-03`'},
  {name: 'Module', key: 'modules', req: true, desc: '使用這個術語的 Module（`modules/` 下的資料夾名稱），逗號分隔；全部 Module 共用寫 `全部`'},
  {name: '來源 ID', key: 'sources', req: false, desc: '定義依據的 `REQ-*`／`BR-*`／`LB-*` 等，寫成 `<module>:<ID>`；Module 只有一個時可省略 `<module>:`'},
  {name: 'Status', key: 'status', req: true, enum: TERM_STATUS, desc: '`DRAFT`（AI 提出或尚未確認）、`APPROVED`（Human 確認）、`DEPRECATED`（停用，保留該列並在定義寫明改用哪個術語）'},
  {name: 'Work Item', key: 'workItem', req: true, desc: '最後新增或修改本列的 Work Item ID'},
];

export const CHANGE_FIELDS = [
  {name: 'Work Item', key: 'workItem', req: true, desc: 'Work Item ID；每個 Work Item 至少一列'},
  {name: 'Module', key: 'module', req: true, desc: '該 Work Item 的 Module'},
  {name: '異動', key: 'kind', req: true, enum: CHANGE_KINDS, desc: '`ADDED`、`MODIFIED`、`DEPRECATED`，或本次沒有新增或修改術語時填 `NONE`'},
  {name: '術語', key: 'terms', req: false, desc: '異動的術語，逗號分隔；`NONE` 時留 `—`'},
  {name: '說明', key: 'note', req: false, desc: '異動原因或討論結論'},
];

export const U_CODES = {
  'U-01': {level: 'ERROR', title: '通用語言格式錯誤（找不到表、缺欄位、術語重複、必填空白、Status／異動不在允許值）'},
  'U-02': {level: 'WARN', title: '術語的 Module 不存在，或本 Module 的來源 ID 不存在或已 REMOVED'},
  'U-03': {level: 'WARN', title: '本 Module 的 Artifact 使用了「避免使用」的說法或已 DEPRECATED 的術語'},
  'U-04': {level: 'WARN', title: '本次 Work Item 沒有通用語言變更紀錄（沒有新增或修改術語也要記一列 NONE）'},
  'U-05': {level: 'WARN', title: '本次 Work Item 新增或修改的術語仍為 DRAFT，需 Human 確認'},
  'U-06': {level: 'WARN', title: '同一個說法對應兩個術語（術語、同義詞或避免使用互相重複），討論時會混淆'},
};

const blank = v => v === undefined || v === null || v === '' || v === '—' || v === '-';
const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
export const splitList = v => blank(v) ? [] : String(v).split(/[、,，;；]+/).map(x => x.trim()).filter(x => x && !blank(x));

function cells(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, '\n').replace(/`([^`]*)`/g, '$1').trim());
}

// 讀 heading 之後的第一張表
function readTable(lines, heading, fields, problems) {
  const at = lines.findIndex(l => l.trim() === heading);
  if (at < 0) { problems.push({line: null, message: `找不到「${heading}」章節`}); return null; }
  let i = at + 1;
  while (i < lines.length && !lines[i].trim().startsWith('|') && !/^#{1,2}\s/.test(lines[i])) i++;
  if (i >= lines.length || !lines[i].trim().startsWith('|')) { problems.push({line: at + 1, message: `「${heading}」章節沒有表格`}); return null; }
  const head = cells(lines[i]), pos = {};
  for (const f of fields) { const p = head.findIndex(h => norm(h) === norm(f.name)); if (p >= 0) pos[f.key] = p; }
  const missing = fields.filter(f => f.req && !(f.key in pos)).map(f => f.name);
  if (missing.length) { problems.push({line: i + 1, message: `「${heading}」表格缺少必要欄位：${missing.join('、')}`}); return {head, headLine: i + 1, rows: []}; }
  const rows = [];
  let j = i + 1;
  if (j < lines.length && /^\s*\|[\s:|-]+\|?\s*$/.test(lines[j])) j++;
  for (; j < lines.length && lines[j].trim().startsWith('|'); j++) {
    const c = cells(lines[j]);
    if (c.length !== head.length) { problems.push({line: j + 1, message: `欄數 ${c.length} 與標題列 ${head.length} 不同（儲存格中的 | 要寫成 \\|）`}); continue; }
    const v = {};
    for (const f of fields) v[f.key] = f.key in pos ? c[pos[f.key]] : '';
    if (fields.every(f => blank(v[f.key]))) continue; // 範本的空白列
    rows.push({line: j + 1, v});
  }
  return {head, headLine: i + 1, rows};
}

/** 解析 glossary.md：{terms, changes, termHead, changeHead, problems:[{line, message}]} */
export function parseGlossary(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r?\n/);
  const problems = [];
  const t = readTable(lines, TERM_SECTION, TERM_FIELDS, problems);
  const c = readTable(lines, CHANGE_SECTION, CHANGE_FIELDS, problems);
  const terms = [], seen = new Map();
  for (const r of t?.rows || []) {
    const v = r.v, row = {line: r.line, ...v, synonymList: splitList(v.synonyms), avoidList: splitList(v.avoid), moduleList: splitList(v.modules), sourceList: splitList(v.sources)};
    for (const f of TERM_FIELDS) {
      if (f.req && blank(v[f.key])) problems.push({line: r.line, term: v.term || null, message: `「${f.name}」不可空白`});
      if (f.enum && !blank(v[f.key]) && !f.enum.includes(v[f.key])) problems.push({line: r.line, term: v.term || null, message: `「${f.name}」的值「${v[f.key]}」不在允許值內：${f.enum.join('、')}`});
    }
    if (!blank(v.term)) {
      if (seen.has(norm(v.term))) { problems.push({line: r.line, term: v.term, message: `術語「${v.term}」重複定義（第一次在第 ${seen.get(norm(v.term))} 行）`}); continue; }
      seen.set(norm(v.term), r.line);
    }
    terms.push(row);
  }
  const changes = [];
  for (const r of c?.rows || []) {
    const v = r.v;
    for (const f of CHANGE_FIELDS) {
      if (f.req && blank(v[f.key])) problems.push({line: r.line, message: `變更紀錄「${f.name}」不可空白`});
      if (f.enum && !blank(v[f.key]) && !f.enum.includes(v[f.key])) problems.push({line: r.line, message: `變更紀錄「${f.name}」的值「${v[f.key]}」不在允許值內：${f.enum.join('、')}`});
    }
    if (v.kind !== 'NONE' && CHANGE_KINDS.includes(v.kind) && blank(v.terms)) problems.push({line: r.line, message: `變更紀錄為 ${v.kind} 時必須填寫異動的術語`});
    changes.push({line: r.line, ...v, termList: splitList(v.terms)});
  }
  return {terms, changes, termHead: t?.head ?? null, changeHead: c?.head ?? null, problems};
}

/** 專案的 glossary.md；沒有時為 null */
export function readGlossary(root) {
  if (!root) return null;
  const p = path.join(root, GLOSSARY_FILE);
  if (!fs.existsSync(p)) return null;
  return {file: GLOSSARY_FILE, ...parseGlossary(fs.readFileSync(p, 'utf8'))};
}

/** 術語是否適用某個 Module（Module 欄寫「全部」或列出該 Module） */
export const appliesTo = (term, module) => term.moduleList.some(m => m === ALL_MODULES || m === module);

/** 適用 Module 的術語（不含 DEPRECATED，除非 withDeprecated）；module 為空時全部 */
export function termsFor(glossary, module, {withDeprecated = false} = {}) {
  return (glossary?.terms || []).filter(t => (!module || appliesTo(t, module)) && (withDeprecated || t.status !== 'DEPRECATED'));
}

/** 來源 ID 拆成 {module, id}；沒有寫 module 且術語只有一個 Module 時使用該 Module */
function sourceRefs(term) {
  const only = term.moduleList.length === 1 && term.moduleList[0] !== ALL_MODULES ? term.moduleList[0] : null;
  return term.sourceList.map(s => {
    const m = /^([^:：\s]+)[:：](.+)$/.exec(s);
    return m ? {module: m[1].trim(), id: m[2].trim(), raw: s} : {module: only, id: s, raw: s};
  });
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// ASCII 說法以字邊界比對、不分大小寫；中文說法以子字串比對
const wordRe = w => (/^[\x20-\x7E]+$/.test(w) ? new RegExp(`(?<![A-Za-z0-9_])${escapeRe(w)}(?![A-Za-z0-9_])`, 'i') : new RegExp(escapeRe(w)));

/**
 * U-01～U-06 與 G-16。root：專案根目錄；module：Module 資料夾名稱；modules：專案的 Module 清單（null 時不檢查存在）；
 * defs：module-check 的 ID 定義；texts：本 Module 的 Artifact [{file, text}]。
 * 回傳 {findings, gate}；專案沒有 glossary.md 時 gate 為 NOT_APPLICABLE。
 */
export function glossaryChecks({root, module, manifest, modules = null, defs = new Map(), texts = [], cache}) {
  const findings = [];
  const add = (code, file, line, id, message) => findings.push({level: U_CODES[code].level, code, file, line: line ?? null, id: id ?? null, message});
  const g = memo(cache, 'glossary', root, () => readGlossary(root));
  if (!g) return {findings, gate: {id: 'G-16', name: '通用語言（glossary.md）', state: 'NOT_APPLICABLE', reasons: ['專案根目錄沒有 glossary.md；由 adf-feature-init 依範本 template/glossary.md 建立後，每個 Work Item 都要記錄']}};
  const F = GLOSSARY_FILE;
  for (const p of g.problems) add('U-01', F, p.line, p.term, p.message);

  // U-02：Module 與來源 ID
  const moduleSet = modules ? memo(cache, 'moduleSet', modules.join('\0'), () => new Set(modules)) : null;
  for (const t of g.terms) {
    if (moduleSet) for (const m of t.moduleList) if (m !== ALL_MODULES && !moduleSet.has(m)) add('U-02', F, t.line, t.term, `術語「${t.term}」的 Module「${m}」不存在於 modules/`);
    for (const s of sourceRefs(t)) {
      if (s.module !== module) continue; // 其他 Module 的來源 ID 由該 Module 的檢查回報
      const d = defs.get(s.id);
      if (!d) add('U-02', F, t.line, t.term, `術語「${t.term}」的來源 ID ${s.raw} 在本 Module 不存在`);
      else if (d.removed) add('U-02', F, t.line, t.term, `術語「${t.term}」的來源 ID ${s.raw} 已標 REMOVED`);
    }
  }

  // U-06：同一個說法對應兩個術語
  const u06 = memo(cache, 'glossaryU06', root, () => {
    const out = [], owner = new Map();
    for (const t of g.terms) {
      if (t.status === 'DEPRECATED') continue;
      for (const w of new Set([t.term, ...t.synonymList, ...t.avoidList].map(norm).filter(Boolean))) {
        const o = owner.get(w);
        if (o && o.term !== t.term) out.push([t.line, t.term, `「${w}」同時屬於術語「${o.term}」（第 ${o.line} 行）與「${t.term}」；一個說法只能對應一個概念`]);
        else owner.set(w, t);
      }
    }
    return out;
  });
  for (const [line, term, msg] of u06) add('U-06', F, line, term, msg);

  // U-03：本 Module 的 Artifact 使用避免的說法（APPROVED 術語的「避免使用」、DEPRECATED 術語本身）
  const bannedKey = `${root}\0${module}`;
  const {banned, preRe} = memo(cache, 'glossaryBanned', bannedKey, () => {
    const list = [];
    for (const t of termsFor(g, module, {withDeprecated: true})) {
      if (t.status === 'APPROVED') for (const w of t.avoidList) list.push({word: w, re: wordRe(w), use: t.term, keep: wordRe(t.term)});
      if (t.status === 'DEPRECATED') list.push({word: t.term, re: wordRe(t.term), use: null, why: t.definition});
    }
    const re = list.length ? new RegExp(list.map(b => escapeRe(b.word)).join('|'), 'i') : null;
    return {banned: list, preRe: re};
  });
  if (preRe) for (const {file, text} of texts) {
    const raw = String(text);
    if (!preRe.test(raw)) continue;
    const reported = new Set();
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l || !preRe.test(l)) continue;
      for (const b of banned) {
        if (reported.has(b.word) || !b.re.test(l) || (b.keep && b.keep.test(l))) continue; // 同一行同時寫出標準術語時視為說明對照
        reported.add(b.word);
        add('U-03', file, i + 1, b.word, b.use ? `使用了「${b.word}」，通用語言規定改用「${b.use}」` : `「${b.word}」已 DEPRECATED：${b.why || '請改用定義中指定的術語'}`);
      }
    }
  }

  // U-04／U-05：本次 Work Item 的紀錄
  const wi = manifest?.work_item?.id;
  let gate = {id: 'G-16', name: '通用語言（glossary.md）', state: 'PASS', reasons: []};
  if (wi) {
    const mine = g.changes.filter(c => c.workItem === wi);
    const draftTerms = g.terms.filter(t => t.workItem === wi && t.status === 'DRAFT');
    const draft = draftTerms.map(t => t.term);
    if (!mine.length) add('U-04', F, null, wi, `沒有 ${wi} 的變更紀錄；分析或修改 Artifact 時同步更新術語，沒有新增或修改術語也要記一列「NONE」`);
    for (const t of draftTerms) add('U-05', F, t.line, t.term, `術語「${t.term}」由 ${wi} 新增或修改，仍為 DRAFT，需 Human 確認後改為 APPROVED`);
    const list = a => a.slice(0, 20).join('、') + (a.length > 20 ? ` 等 ${a.length} 項` : '');
    if (!mine.length) gate = {...gate, state: 'BLOCKED', reasons: [`${F} 沒有 ${wi} 的變更紀錄（每個 Work Item 都要記錄；沒有新增或修改術語時記「NONE」）`]};
    else if (draft.length) gate = {...gate, state: 'HUMAN', reasons: [`本次新增或修改、尚未確認的術語：${list(draft)}；請 Human 確認定義後改為 APPROVED`]};
    else gate.reasons.push(`已記錄 ${wi} 的通用語言變更（${[...new Set(mine.map(c => c.kind))].join('、')}）`);
  } else gate.reasons.push('manifest 沒有 work_item.id，未檢查變更紀錄');
  return {findings, gate};
}

// 範本的唯一來源是 owner Skill 的 assets/glossary.md；表頭由 validate 與 TERM_FIELDS／CHANGE_FIELDS 比對
export const GLOSSARY_TEMPLATE = fileURLToPath(new URL('../../adf-feature-init/assets/glossary.md', import.meta.url));

/** 由範本建立 glossary.md；已存在時不覆寫。回傳 true 表示新建立 */
export function initGlossary(root) {
  const p = path.join(root, GLOSSARY_FILE);
  if (fs.existsSync(p)) return false;
  fs.writeFileSync(p, fs.readFileSync(GLOSSARY_TEMPLATE, 'utf8'));
  return true;
}

// ---------- CLI ----------
const USAGE = `用法：
  node glossary.mjs <project> [--module <id>] [--all] [--json]   列出 Module 適用的術語（分析前預讀；--all 含 DEPRECATED）
  node glossary.mjs init <project>                              專案沒有 glossary.md 時由範本建立（已存在不覆寫）
Exit code：0 正常；1 glossary.md 格式錯誤（U-01）；2 參數錯誤或找不到專案`;

function main(argv) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); return argv.length ? 0 : 2; }
  const flag = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv[0] === 'init') {
    const root = argv[1];
    if (!root || !fs.existsSync(root)) { console.error('找不到專案資料夾'); return 2; }
    console.log(initGlossary(root) ? `已建立 ${GLOSSARY_FILE}` : `${GLOSSARY_FILE} 已存在，未修改`);
    return 0;
  }
  const root = argv[0], module = flag('--module') || null, json = argv.includes('--json');
  if (!fs.existsSync(root)) { console.error('找不到專案資料夾'); return 2; }
  const g = readGlossary(root);
  if (!g) {
    if (json) console.log(JSON.stringify({tool: 'adf-glossary', format: 1, exists: false, terms: [], problems: []}, null, 2));
    else console.log(`專案沒有 ${GLOSSARY_FILE}；執行 node glossary.mjs init <project> 由範本建立`);
    return 0;
  }
  const terms = termsFor(g, module, {withDeprecated: argv.includes('--all')});
  const pick = t => ({term: t.term, english: t.english, definition: t.definition, synonyms: t.synonymList, avoid: t.avoidList, modules: t.moduleList, sources: t.sourceList, status: t.status, work_item: t.workItem, line: t.line});
  if (json) console.log(JSON.stringify({tool: 'adf-glossary', format: 1, exists: true, module, terms: terms.map(pick), problems: g.problems}, null, 2));
  else {
    console.log(`通用語言（${GLOSSARY_FILE}）${module ? `：適用 ${module} 的術語` : ''} ${terms.length} 個`);
    for (const t of terms) {
      console.log(`- ${t.term}${blank(t.english) ? '' : `（${t.english}）`} [${t.status}]：${t.definition}`);
      if (t.synonymList.length) console.log(`    同義詞：${t.synonymList.join('、')}`);
      if (t.avoidList.length) console.log(`    避免使用：${t.avoidList.join('、')}`);
    }
    for (const p of g.problems) console.log(`[U-01] ${GLOSSARY_FILE}${p.line ? `:${p.line}` : ''} ${p.message}`);
  }
  return g.problems.length ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
