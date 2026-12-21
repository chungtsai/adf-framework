#!/usr/bin/env node
// ADF 模組地圖（Module Map）：專案初始化前（或後來導入時）盤點專案，推薦 Module 切分策略與候選清單，
// 寫成專案根目錄的 module-map.md（DRAFT，Human 核准後 APPROVED），之後 adf-feature-init 依地圖建立 Module。
// 規格見 core/module-format.md 第 17 節。欄位、允許值與代碼只定義在本檔（MAP_FIELDS、UNASSIGNED_FIELDS、SCENARIOS、
// MAP_STATUS、STRATEGIES、K_CODES），文件表格與範本表頭由 validate 比對。
// 完全不修改 modules/、不執行專案程式、不連網；只有 plan --write 會新增 module-map.md（已存在不覆寫）。
// 本檔不匯入 module-check.mjs（避免循環匯入），module-check.mjs 匯入 mapChecks 做 K-02。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {memo} from './run-cache.mjs';

export const FORMAT = 1;
export const MAP_FILE = 'module-map.md';
export const MODULE_SECTION = '## 模組清單';
export const UNASSIGNED_SECTION = '## 未分配';
export const TBD = '待定';
export const SCENARIOS = ['NEW', 'MIGRATION', 'BASELINE_ADOPTION', 'RETROFIT_VERIFY'];
export const MAP_STATUS = ['PLANNED', 'ACTIVE', 'DROPPED'];
export const DEFAULT_LIMITS = {max_entries: 8, max_tables: 6};

// 切分策略；key 即 module-map.md frontmatter 的 strategy
export const STRATEGIES = {
  S1: {name: '依作業', unit: '一個選單作業或一組緊密相關的畫面', fit: '移轉、後來導入、多人並行（建議預設）'},
  S2: {name: '依業務領域', unit: '一個業務領域的全部作業', fit: '空專案的小型系統（作業約 10 個以內）、一人開發'},
  S3: {name: '依程式結構', unit: '一個程式套件或目錄', fit: '沒有選單、畫面或路由可依據，或純後端服務'},
};

// 欄位順序即範本表頭順序
export const MAP_FIELDS = [
  {name: 'Module', key: 'module', req: true, desc: 'Module ID（`modules/` 下的資料夾名稱，英文小寫、數字與 `-`），地圖內唯一'},
  {name: '名稱', key: 'name', req: true, desc: '作業或功能名稱（與 `glossary.md` 的標準術語一致）'},
  {name: '範圍', key: 'scope', req: true, desc: '負責的程式檔、目錄（結尾 `/`）或萬用字元（`*`、`**`），逗號或頓號分隔，`#` 之後為說明；還沒有程式時寫 `待定`'},
  {name: '情境', key: 'scenario', req: true, enum: SCENARIOS, desc: '`NEW`、`MIGRATION`、`BASELINE_ADOPTION`、`RETROFIT_VERIFY`；`adf-feature-init` 依此與 `core/invariants.md`「Work Model」填 manifest'},
  {name: '優先順序', key: 'priority', req: false, desc: '數字越小越先做；共用 Module 通常為 0'},
  {name: '依賴', key: 'deps', req: false, desc: '預估會使用的其他 Module，逗號分隔；建立後以 `### Module Links` 為準'},
  {name: '依據', key: 'evidence', req: false, desc: '選單設定、路由或 `檔案:行號`、需求文件位置'},
  {name: 'Status', key: 'status', req: true, enum: MAP_STATUS, desc: '`PLANNED`（尚未建立）、`ACTIVE`（已建立）、`DROPPED`（決定不做，保留該列）；`modules/<id>` 存在時工具一律視為已建立'},
];

export const UNASSIGNED_FIELDS = [
  {name: '範圍', key: 'scope', req: true, desc: '盤點找到、但還沒有 Module 負責的程式檔、目錄或萬用字元'},
  {name: '原因', key: 'reason', req: true, desc: '為什麼不分配（例如沒有選單入口、只有管理員使用、待確認是否移轉）'},
  {name: '處理', key: 'action', req: false, desc: 'Human 的決定（不移轉、之後另建 Module、併入某 Module）'},
];

export const K_CODES = {
  'K-01': {level: 'WARN', title: 'module-map.md 格式錯誤（找不到表、缺欄位、Module 重複或格式不符、必填空白、值不在允許值內）'},
  'K-02': {level: 'WARN', title: 'modules/ 有這個 Module，但模組地圖沒有列出'},
  'K-03': {level: 'INFO', title: '模組地圖中 PLANNED 的 Module 尚未建立（進度提示）'},
  'K-04': {level: 'WARN', title: '盤點到的程式入口沒有任何 Module 負責，也不在「未分配」'},
  'K-05': {level: 'WARN', title: '兩個 Module 的範圍重疊（同一個程式入口由兩個 Module 負責）'},
  'K-06': {level: 'INFO', title: '粒度提示：Module 的入口或資料表超過上限（可能過大），或只有一個入口且資料表都與另一個 Module 相同（可能過細）'},
};

const blank = v => v === undefined || v === null || v === '' || v === '—' || v === '-';
const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const posix = p => p.split(path.sep).join('/');
export const splitList = v => blank(v) ? [] : String(v).split(/[、,，;；]+/).map(x => x.trim()).filter(x => x && !blank(x));
export const MODULE_ID = /^[a-z0-9][a-z0-9-]*$/;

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
  if (missing.length) { problems.push({line: i + 1, message: `「${heading}」表格缺少必要欄位：${missing.join('、')}`}); return {head, rows: []}; }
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
  return {head, rows};
}

function frontmatter(lines) {
  const fm = {};
  if (lines[0]?.trim() !== '---') return fm;
  for (let i = 1; i < lines.length && lines[i].trim() !== '---'; i++) {
    const m = lines[i].match(/^([A-Za-z_][\w-]*)\s*:\s*(.*?)\s*(?:#.*)?$/);
    if (m) fm[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return fm;
}

/** 範圍項目：去掉 `#` 之後的說明；`待定` 不算 */
export const scopeItems = v => splitList(v).map(x => x.replace(/#.*$/, '').trim().replace(/^\.\//, '')).filter(x => x && x !== TBD);

/** 解析 module-map.md：{status, strategy, limits, head, unassignedHead, rows, unassigned, problems:[{line, module, message}]} */
export function parseMap(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r?\n/);
  const problems = [];
  const fm = frontmatter(lines);
  if (!['DRAFT', 'APPROVED'].includes(fm.status)) problems.push({line: 1, message: 'frontmatter 的 status 必須是 DRAFT 或 APPROVED'});
  if (!blank(fm.strategy) && !(fm.strategy in STRATEGIES)) problems.push({line: 1, message: `frontmatter 的 strategy「${fm.strategy}」不在允許值內：${Object.keys(STRATEGIES).join('、')}`});
  const limits = {...DEFAULT_LIMITS};
  for (const k of Object.keys(DEFAULT_LIMITS)) {
    if (blank(fm[k])) continue;
    if (/^[1-9]\d*$/.test(fm[k])) limits[k] = Number(fm[k]);
    else problems.push({line: 1, message: `frontmatter 的 ${k} 必須是正整數`});
  }
  const t = readTable(lines, MODULE_SECTION, MAP_FIELDS, problems);
  const u = readTable(lines, UNASSIGNED_SECTION, UNASSIGNED_FIELDS, problems);
  const rows = [], seen = new Map();
  for (const r of t?.rows || []) {
    const v = r.v;
    for (const f of MAP_FIELDS) {
      if (f.req && blank(v[f.key])) problems.push({line: r.line, module: v.module || null, message: `「${f.name}」不可空白`});
      if (f.enum && !blank(v[f.key]) && !f.enum.includes(v[f.key])) problems.push({line: r.line, module: v.module || null, message: `「${f.name}」的值「${v[f.key]}」不在允許值內：${f.enum.join('、')}`});
    }
    if (!blank(v.module) && !MODULE_ID.test(v.module)) problems.push({line: r.line, module: v.module, message: `Module ID「${v.module}」只能使用英文小寫、數字與 -`});
    if (!blank(v.priority) && !/^\d+$/.test(v.priority)) problems.push({line: r.line, module: v.module || null, message: '「優先順序」必須是 0 以上的整數'});
    if (!blank(v.module)) {
      if (seen.has(v.module)) { problems.push({line: r.line, module: v.module, message: `Module「${v.module}」重複（第一次在第 ${seen.get(v.module)} 行）`}); continue; }
      seen.set(v.module, r.line);
    }
    rows.push({line: r.line, ...v, scopeList: scopeItems(v.scope), depList: splitList(v.deps)});
  }
  for (const r of rows) for (const d of r.depList) if (!seen.has(d)) problems.push({line: r.line, module: r.module, message: `「依賴」的 ${d} 不在模組地圖中`});
  const unassigned = (u?.rows || []).map(r => {
    for (const f of UNASSIGNED_FIELDS) if (f.req && blank(r.v[f.key])) problems.push({line: r.line, message: `未分配「${f.name}」不可空白`});
    return {line: r.line, ...r.v, scopeList: scopeItems(r.v.scope)};
  });
  return {status: fm.status ?? null, strategy: fm.strategy || null, limits, head: t?.head ?? null, unassignedHead: u?.head ?? null, rows, unassigned, problems};
}

/** 專案的 module-map.md；沒有時為 null */
export function readMap(root) {
  if (!root) return null;
  const p = path.join(root, MAP_FILE);
  if (!fs.existsSync(p)) return null;
  return {file: MAP_FILE, ...parseMap(fs.readFileSync(p, 'utf8'))};
}

// ---------- 範圍比對 ----------
const escapeRe = s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const scopeMatcherCache = new Map();
function scopeMatcher(item) {
  let fn = scopeMatcherCache.get(item);
  if (fn) return fn;
  if (/[*]/.test(item)) {
    const re = new RegExp('^' + escapeRe(item).replace(/\*\*\//g, '\u0000').replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\u0000/g, '(?:.*/)?').replace(/\u0001/g, '.*') + '$');
    fn = p => re.test(p);
  } else {
    const dir = item.replace(/\/+$/, '');
    const prefix = dir + '/';
    fn = p => p === dir || p.startsWith(prefix);
  }
  scopeMatcherCache.set(item, fn);
  return fn;
}
/** 路徑是否在範圍清單內 */
export const inScope = (p, items) => items.some(i => scopeMatcher(i)(p));

// ---------- 掃描 ----------
const SKIP_DIRS = new Set(['.git', '.svn', '.hg', 'node_modules', 'modules', 'standards', '.adf', '.claude', '.agents', 'dist', 'build', 'target', 'out', 'bin', 'obj', 'vendor', 'coverage', '.idea', '.vscode', '.gradle', '.mvn', 'docs', 'test', 'tests', '__tests__', 'e2e']);
const CODE_EXT = /\.(asp|aspx|ascx|jsp|jspf|php|cfm|inc|java|kt|cs|vb|js|mjs|ts|jsx|tsx|vue|py|rb|go|sql|xml|json|ya?ml|properties|html?)$/i;
const PAGE_EXT = /\.(asp|aspx|jsp|php|cfm)$/i;
const VIEW_EXT = /\.(vue|jsx|tsx)$/i;
const MENU_NAME = /(menu|sitemap|struts|navigation|nav|router|routes)/i;
const GENERIC = new Set(['src', 'main', 'java', 'kotlin', 'scala', 'webapp', 'web', 'www', 'wwwroot', 'app', 'apps', 'client', 'server', 'frontend', 'backend', 'resources', 'static', 'public', 'views', 'view', 'pages', 'page', 'screens', 'controllers', 'controller', 'api', 'rest', 'web-inf', 'legacy', 'old', 'classic', 'com', 'org', 'net', 'tw', 'io', 'jp', 'cn', 'module', 'modules', 'system', 'sys', 'impl']);
const SUFFIX = /(Controller|RestController|ServiceImpl|Service|Repository|Mapper|Dao|DAO|Action|Impl|Page|View|Screen)$/;
const SQL_WORDS = new Set(['select', 'where', 'set', 'values', 'dual', 'table', 'the', 'a', 'an', 'if', 'exists', 'only', 'lateral', 'unnest', 'json_table']);
export const MAX_FILES = 20000;
const MAX_READ = 1024 * 1024;

const kebab = s => String(s).replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();

function walk(root, limit = MAX_FILES) {
  const files = [];
  let truncated = false;
  const visit = rel => {
    if (files.length >= limit) { truncated = true; return; }
    let ents;
    try { ents = fs.readdirSync(path.join(root, rel), {withFileTypes: true}); } catch { return; }
    ents.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of ents) {
      if (files.length >= limit) { truncated = true; return; }
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name.toLowerCase()) && !e.name.startsWith('.')) visit(r); }
      else if (e.isFile() && CODE_EXT.test(e.name)) files.push(r);
    }
  };
  visit('');
  return {files, truncated};
}

function readSmall(root, rel) {
  try {
    const p = path.join(root, rel);
    if (fs.statSync(p).size > MAX_READ) return '';
    return fs.readFileSync(p, 'utf8');
  } catch { return ''; }
}

export function tablesIn(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([A-Za-z_#@][\w$#@]*(?:\.[A-Za-z_][\w$#]*)?)/gi)) {
    const name = m[1];
    if (SQL_WORDS.has(name.toLowerCase())) continue;
    if (!(name.includes('_') || /^[A-Z0-9_$#.]+$/.test(name) || name.includes('.'))) continue; // 避免把註解中的英文單字當資料表
    out.add(name.toUpperCase());
  }
  return out;
}

function includesIn(text, fromRel) {
  const out = [];
  const add = (raw, virtual) => {
    const t = raw.replace(/\\/g, '/');
    out.push(posix(path.normalize(virtual || t.startsWith('/') ? t.replace(/^\/+/, '') : path.join(path.dirname(fromRel), t))));
  };
  for (const m of text.matchAll(/<!--\s*#include\s+(file|virtual)\s*=\s*"([^"]+)"/gi)) add(m[2], m[1].toLowerCase() === 'virtual');
  for (const m of text.matchAll(/<%@\s*include\s+file\s*=\s*"([^"]+)"/gi)) add(m[1], false);
  for (const m of text.matchAll(/<jsp:include\s+page\s*=\s*"([^"]+)"/gi)) add(m[1], false);
  return out;
}

const isController = (rel, text) => (/\.(java|kt)$/i.test(rel) && /@(Rest)?Controller\b/.test(text)) || (/\.cs$/i.test(rel) && (/\[ApiController\]/.test(text) || /class\s+\w+\s*:\s*(Api)?Controller(Base)?\b/.test(text)));

function routesIn(text) {
  const out = [];
  for (const m of text.matchAll(/@(?:Request|Get|Post|Put|Delete|Patch)Mapping\s*\(\s*(?:(?:value|path)\s*=\s*)?\{?\s*"([^"]+)"/g)) out.push(m[1]);
  for (const m of text.matchAll(/\[(?:Route|Http(?:Get|Post|Put|Delete|Patch))\s*\(\s*"([^"]+)"/g)) out.push(m[1]);
  return [...new Set(out)];
}

/** 是否屬於 Legacy：路徑在 legacy 目錄內（預設 legacy／old／classic 開頭的頂層或第二層目錄） */
function legacyOf(rel, legacyDirs) {
  if (legacyDirs?.length) return legacyDirs.some(d => inScope(rel, [d]));
  return rel.split('/').slice(0, 2).some(s => /^(legacy|old|classic)$/i.test(s));
}

function domainOf(rel) {
  const segs = rel.split('/').slice(0, -1).reverse();
  for (const s of segs) if (!GENERIC.has(s.toLowerCase()) && !/^v\d+$/i.test(s)) return kebab(s);
  return '';
}

function stemOf(rel, kind) {
  let s = path.basename(rel).replace(/\.[^.]+$/, '');
  if (kind === 'page') s = s.split(/[_]/)[0] || s; // apply.asp、apply_save.asp 視為同一個作業
  return s.replace(SUFFIX, '') || s;
}

function menuLabel(line) {
  const m = line.match(/(?:name|title|label|text|caption)\s*[=:]\s*["']([^"']*[^\x00-\x7F][^"']*)["']/i) || line.match(/>\s*([^<>]*[^\x00-\x7F][^<>]*?)\s*</);
  return m ? m[1].trim() : null;
}

/**
 * 掃描專案：狀態（A 空專案／B 後來導入／C 已有 Module）、程式入口、資料表、共用 include 與選單。
 * opts.legacy：Legacy 目錄（預設 legacy／old／classic）。
 */
export function scanProject(root, {legacy = null, limit = MAX_FILES} = {}) {
  root = fs.realpathSync(root);
  const mdir = path.join(root, 'modules');
  const modules = fs.existsSync(mdir) ? fs.readdirSync(mdir, {withFileTypes: true}).filter(e => e.isDirectory() && fs.existsSync(path.join(mdir, e.name, 'manifest.yaml'))).map(e => e.name).sort() : [];
  const {files, truncated} = walk(root, limit);
  const fileSet = new Set(files);
  const text = new Map(), tableCache = new Map();
  const get = rel => { if (!text.has(rel)) text.set(rel, readSmall(root, rel)); return text.get(rel); };
  const getTables = rel => { if (!tableCache.has(rel)) tableCache.set(rel, tablesIn(get(rel))); return tableCache.get(rel); };
  const entries = [], includedBy = new Map(), includesOf = new Map(), menus = [];
  const tech = new Set();
  for (const rel of files) {
    const ext = path.extname(rel).slice(1).toLowerCase();
    if (/^(asp|aspx|ascx|inc)$/.test(ext)) tech.add('ASP');
    else if (/^jspf?$/.test(ext)) tech.add('JSP');
    else if (ext === 'php') tech.add('PHP');
    else if (ext === 'vue') tech.add('Vue');
    else if (ext === 'jsx' || ext === 'tsx') tech.add('React');
    else if (ext === 'java' || ext === 'kt') tech.add('Java');
    else if (ext === 'cs') tech.add('.NET');
    if (PAGE_EXT.test(rel) || /\.(inc|jspf|ascx)$/i.test(rel)) {
      const incs = includesIn(get(rel), rel);
      if (incs.length) {
        includesOf.set(rel, incs);
        for (const inc of incs) { if (!includedBy.has(inc)) includedBy.set(inc, new Set()); includedBy.get(inc).add(rel); }
      }
    }
    if (MENU_NAME.test(path.basename(rel)) && /\.(xml|json|js|mjs|ts|ya?ml|properties|inc|asp|jsp|html?)$/i.test(rel)) menus.push(rel);
  }
  const entryPaths = new Set();
  for (const rel of files) {
    if (PAGE_EXT.test(rel)) { if (!includedBy.has(rel)) { entries.push({path: rel, kind: 'page'}); entryPaths.add(rel); } }
    else if (VIEW_EXT.test(rel) && rel.split('/').slice(0, -1).some(s => /^(views|pages|screens)$/i.test(s))) { entries.push({path: rel, kind: 'view'}); entryPaths.add(rel); }
    else if (/\.(java|kt|cs)$/i.test(rel)) { const t = get(rel); if (isController(rel, t)) { tech.add('API'); entries.push({path: rel, kind: 'api', routes: routesIn(t)}); entryPaths.add(rel); } }
  }
  // 選單：入口檔名出現在選單檔的第一行即為依據
  const menuLines = menus.filter(m => !entryPaths.has(m)).map(m => ({file: m, lines: get(m).split(/\r?\n/)}));
  const baseCount = new Map();
  for (const e of entries) { const b = path.basename(e.path).toLowerCase(); baseCount.set(b, (baseCount.get(b) || 0) + 1); }
  for (const e of entries) {
    // 由長到短比對路徑尾段（ot/query.asp 先於 query.asp）；檔名不唯一時不只用檔名比對
    const segs = e.path.split('/'), needles = [];
    for (let k = segs.length; k >= 1; k--) {
      let n = segs.slice(segs.length - k).join('/');
      if (e.kind !== 'page') n = n.replace(/\.[^./]+$/, '');
      if (k === 1 && baseCount.get(path.basename(e.path).toLowerCase()) > 1) break;
      needles.push(n);
    }
    found: for (const needle of needles) {
      const re = new RegExp(`(?<![\\w.-])${escapeRe(needle)}(?![\\w-])`, e.kind === 'page' ? 'i' : '');
      for (let mi = 0; mi < menuLines.length; mi++) {
        const m = menuLines[mi];
        const i = m.lines.findIndex(l => re.test(l));
        if (i >= 0) { e.menu = `${m.file}:${i + 1}`; e.menuOrder = mi * 1e6 + i; e.label = menuLabel(m.lines[i]); break found; }
      }
    }
  }
  // 同名檔（Controller／Service／Mapper…）合併資料表
  const byStem = new Map();
  for (const rel of files) {
    if (!/\.(java|kt|cs|xml|sql|js|ts|asp|inc|jsp)$/i.test(rel)) continue;
    const k = stemOf(rel, 'x').toLowerCase();
    if (!byStem.has(k)) byStem.set(k, []);
    byStem.get(k).push(rel);
  }
  for (const e of entries) {
    const tabs = new Set(), related = new Set([e.path]);
    const incs = includesOf.get(e.path) || [];
    if (e.kind === 'page') for (const inc of incs) if ((includedBy.get(inc)?.size || 0) < 3) related.add(inc);
    if (e.kind !== 'page') for (const r of byStem.get(stemOf(e.path, e.kind).toLowerCase()) || []) related.add(r);
    for (const r of related) for (const t of getTables(r)) tabs.add(t);
    e.tables = [...tabs].sort();
    e.legacy = legacyOf(e.path, legacy);
    e.domain = domainOf(e.path);
    e.stem = stemOf(e.path, e.kind);
    e.includes = incs;
  }
  const shared = [...includedBy].filter(([inc, by]) => by.size >= 3 && fileSet.has(inc)).map(([inc, by]) => ({path: inc, by: by.size})).sort((a, b) => b.by - a.by || a.path.localeCompare(b.path));
  const hasMenu = entries.some(e => e.menu);
  const sourceFiles = files.filter(f => !/\.(json|ya?ml|properties|xml|html?)$/i.test(f) || PAGE_EXT.test(f));
  const state = modules.length ? 'C' : (entries.length || sourceFiles.length ? 'B' : 'A');
  return {root, state, legacy, modules, files: files.length, truncated, tech: [...tech].sort(), entries, shared, menus, hasMenu, hasLegacy: entries.some(e => e.legacy), hasTarget: entries.some(e => !e.legacy)};
}

/** 依掃描結果推薦策略：{strategy, reasons} */
export function recommend(scan, {features = null} = {}) {
  if (scan.state === 'A') {
    const n = features?.length ?? null;
    if (n !== null && n > 0 && n <= 10) return {strategy: 'S1', reasons: [`空專案，列出 ${n} 個作業：建議 S1 依作業（一個作業一個 Module，方便並行與追溯）；若只有一人開發且作業之間大量共用規則，可改 S2 依業務領域`]};
    return {strategy: 'S1', reasons: ['空專案：建議 S1 依作業；先依需求文件或選單規劃列出作業（plan --from <清單>），作業約 10 個以內且一人開發時可改 S2 依業務領域']};
  }
  const pages = scan.entries.filter(e => e.kind !== 'api').length, apis = scan.entries.filter(e => e.kind === 'api').length;
  if (pages) return {strategy: 'S1', reasons: [`找到 ${pages} 個畫面入口${scan.hasMenu ? '與選單設定' : ''}：建議 S1 依作業（與 Legacy 頁面、選單一一對應，移轉與驗收最直接）`]};
  if (apis) return {strategy: 'S3', reasons: [`只找到 ${apis} 個 API Controller、沒有畫面：建議 S3 依程式結構（依套件或目錄分組）；若 API 依業務作業劃分清楚，可改 S1`]};
  return {strategy: 'S3', reasons: ['沒有辨識到畫面或 API 入口：建議 S3 依程式結構；請 AI 依目錄與需求補充候選 Module 並標 REVIEW_REQUIRED']};
}

/** 依策略把入口分組成候選 Module */
export function candidates(scan, strategy = 'S1', {features = null} = {}) {
  if (scan.state === 'A' || (!scan.entries.length && features?.length)) {
    return (features || []).map((f, i) => ({module: f.module, name: f.name, scope: [TBD], scenario: 'NEW', priority: i + 1, deps: [], evidence: f.evidence || '使用者列出的作業', entries: [], tables: [], notes: []}));
  }
  const menuOnly = scan.hasMenu;
  const unassigned = [];
  const groups = new Map();
  const menuPageKeys = new Set();
  for (const o of scan.entries) if (o.menu && o.kind === 'page') menuPageKeys.add(`${o.stem}\0${path.dirname(o.path)}`);
  const sharedSet = new Set(scan.shared.map(s => s.path));
  for (const e of scan.entries) {
    if (menuOnly && e.kind === 'page' && !e.menu && !menuPageKeys.has(`${e.stem}\0${path.dirname(e.path)}`)) { unassigned.push({scope: e.path, reason: '沒有選單入口（可能是管理員工具、彈出視窗或已停用）', action: ''}); continue; }
    let key;
    if (strategy === 'S2') key = e.domain || kebab(e.stem);
    else if (strategy === 'S3') key = posix(path.dirname(e.path)).split('/').filter(s => !GENERIC.has(s.toLowerCase())).slice(-2).map(kebab).join('-') || kebab(path.dirname(e.path)) || 'root';
    else { const s = kebab(e.stem); key = !e.domain || s === e.domain || s.startsWith(e.domain + '-') ? s : `${e.domain}-${s}`; }
    key = key.replace(/^-+|-+$/g, '') || 'root';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  const out = [];
  if (scan.shared.length && strategy !== 'S3') {
    out.push({module: 'common', name: '共用程式（待確認）', scope: scan.shared.map(s => s.path), scenario: scan.shared.every(s => legacyOf(s.path, scan.legacy)) ? 'MIGRATION' : 'BASELINE_ADOPTION', priority: 0, deps: [], evidence: scan.shared.slice(0, 3).map(s => `${s.path} 被 ${s.by} 個頁面引用`).join('；'), entries: [], tables: [], notes: ['被多個頁面引用的共用程式；只是工具函式時不需要 Module，改列「未分配」']});
  }
  for (const [key, es] of groups) {
    const legacyN = es.filter(e => e.legacy).length, targetN = es.length - legacyN;
    const notes = [];
    let scenario = legacyN && !targetN ? 'MIGRATION' : 'BASELINE_ADOPTION';
    if (legacyN && targetN) { scenario = 'MIGRATION'; notes.push(`Target 已有對應程式（${es.filter(e => !e.legacy).map(e => e.path).slice(0, 2).join('、')}）：若已完成移轉且 Legacy 仍可執行，改為 RETROFIT_VERIFY`); }
    const label = strategy === 'S1' || es.length === 1 ? es.find(e => e.label)?.label : null; // S2／S3 一個 Module 含多個作業，名稱由 Human 決定
    const menu = es.filter(e => e.menu).map(e => e.menu);
    const routes = [...new Set(es.flatMap(e => e.routes || []))];
    const evidence = [...menu.slice(0, 2), ...routes.slice(0, 2).map(r => `route ${r}`)].join('；') || es.slice(0, 2).map(e => e.path).join('、');
    const deps = scan.shared.length && strategy !== 'S3' && es.some(e => e.includes.some(i => sharedSet.has(i))) ? ['common'] : [];
    out.push({module: key, name: label || `待確認（${key}）`, scope: es.map(e => e.path), scenario, priority: null, deps, evidence, entries: es, tables: [...new Set(es.flatMap(e => e.tables))].sort(), notes, order: Math.min(...es.map(e => e.menuOrder ?? Infinity))});
  }
  const rest = out.filter(c => c.module !== 'common').sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.module.localeCompare(b.module));
  rest.forEach((c, i) => { c.priority = i + 1; delete c.order; });
  const result = [...out.filter(c => c.module === 'common'), ...rest];
  result.unassigned = unassigned;
  return result;
}

/** 粒度提示：[{module, kind: 'large'|'small', message}] */
export function granularity(list, limits = DEFAULT_LIMITS) {
  const out = [];
  const tableSets = list.map(c => new Set(c.tables || []));
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const n = c.entries?.length ?? 0, t = c.tables?.length ?? 0;
    if (n > limits.max_entries) out.push({module: c.module, kind: 'large', message: `${c.module} 有 ${n} 個入口（上限 ${limits.max_entries}），可能過大：同一時間只能有一個 Work Item，建議依作業拆開`});
    else if (t > limits.max_tables) out.push({module: c.module, kind: 'large', message: `${c.module} 使用 ${t} 張資料表（上限 ${limits.max_tables}），可能過大，建議確認是否包含多個作業`});
    if (n === 1 && t && !c.entries[0]?.menu) {
      const dom = c.entries[0]?.domain ?? '';
      let twin = null;
      for (let j = 0; j < list.length; j++) {
        if (j === i) continue;
        const o = list[j];
        if ((o.entries?.length ?? 0) === 0 || (o.entries[0]?.domain ?? '') !== dom) continue;
        const ts = tableSets[j];
        if (c.tables.every(x => ts.has(x))) { twin = o; break; }
      }
      if (twin) out.push({module: c.module, kind: 'small', message: `${c.module} 只有 1 個入口，資料表（${c.tables.slice(0, 3).join('、')}）都與 ${twin.module} 相同，可能過細，可考慮併入 ${twin.module}`});
    }
  }
  return out;
}

const cell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** 產生 module-map.md 草稿文字 */
export function renderMap({strategy, reasons = [], rows, unassigned = []}) {
  const s = STRATEGIES[strategy];
  const lines = ['---', 'status: DRAFT', `strategy: ${strategy}`, `max_entries: ${DEFAULT_LIMITS.max_entries}`, `max_tables: ${DEFAULT_LIMITS.max_tables}`, '---', '# 模組地圖', '',
    `> 由 \`module-map.mjs plan\` 產生的草稿。策略：${strategy} ${s.name}（一個 Module 是${s.unit}）。`,
    ...reasons.map(r => `> - ${r}`),
    '> Human 確認名稱、範圍、情境與優先順序後把 status 改為 APPROVED；之後 adf-feature-init 依本表建立 Module。', '',
    MODULE_SECTION, '', `| ${MAP_FIELDS.map(f => f.name).join(' | ')} |`, `|${MAP_FIELDS.map(() => '---').join('|')}|`];
  for (const r of rows) lines.push(`| ${[r.module, r.name, (r.scope || []).join('、'), r.scenario, r.priority ?? '', (r.deps || []).join('、'), r.evidence ?? '', r.status || 'PLANNED'].map(cell).join(' | ')} |`);
  if (!rows.length) lines.push(`| ${MAP_FIELDS.map(() => '').join(' | ')} |`);
  lines.push('', UNASSIGNED_SECTION, '', `| ${UNASSIGNED_FIELDS.map(f => f.name).join(' | ')} |`, `|${UNASSIGNED_FIELDS.map(() => '---').join('|')}|`);
  for (const u of unassigned) lines.push(`| ${[u.scope, u.reason, u.action ?? ''].map(cell).join(' | ')} |`);
  if (!unassigned.length) lines.push(`| ${UNASSIGNED_FIELDS.map(() => '').join(' | ')} |`);
  return lines.join('\n') + '\n';
}

/** 讀「作業清單」：每行一個作業，`<module-id> <名稱>` 或只有 `<名稱>`（Module ID 由 AI 或 Human 補上）；# 開頭為註解 */
export function readFeatures(text) {
  const out = [];
  String(text).split(/\r?\n/).forEach((l, i) => {
    const s = l.replace(/^\s*[-*]\s*/, '').trim();
    if (!s || s.startsWith('#')) return;
    const m = s.match(/^([a-z0-9][a-z0-9-]*)\s+(.+)$/);
    out.push(m ? {module: m[1], name: m[2].trim()} : {module: `module-${String(out.length + 1).padStart(2, '0')}`, name: s, evidence: `作業清單第 ${i + 1} 行（Module ID 待命名）`});
  });
  return out;
}

/** 產生計畫：{scan, strategy, reasons, rows, unassigned, granularity, existing} */
export function buildPlan(root, {strategy = null, legacy = null, features = null} = {}) {
  const scan = scanProject(root, {legacy});
  const rec = recommend(scan, {features});
  const s = strategy || rec.strategy;
  if (!(s in STRATEGIES)) throw new Error(`策略只能是 ${Object.keys(STRATEGIES).join('、')}`);
  const cand = candidates(scan, s, {features});
  const rows = cand.map(c => ({...c, status: scan.modules.includes(c.module) ? 'ACTIVE' : 'PLANNED'}));
  for (const m of scan.modules) if (!rows.some(r => r.module === m)) rows.push({module: m, name: `既有 Module（${m}）`, scope: [TBD], scenario: 'NEW', priority: 0, deps: [], evidence: `modules/${m} 已存在；範圍與情境請依 manifest 補上`, status: 'ACTIVE', entries: [], tables: [], notes: []});
  return {scan, strategy: s, recommended: rec.strategy, reasons: s === rec.strategy ? rec.reasons : [`依使用者指定採用 ${s} ${STRATEGIES[s].name}（工具推薦 ${rec.strategy}）`, ...rec.reasons], rows, unassigned: cand.unassigned || [], granularity: granularity(cand)};
}

/** 地圖與專案的差異：K-01～K-06。回傳 {exists, findings, map, scan} */
export function checkMap(root, {legacy = null, scan = null} = {}) {
  const map = readMap(root);
  const findings = [];
  const add = (code, line, id, message) => findings.push({level: K_CODES[code].level, code, file: MAP_FILE, line: line ?? null, id: id ?? null, message});
  if (!map) return {exists: false, findings, map: null, scan: null};
  for (const p of map.problems) add('K-01', p.line, p.module, p.message);
  scan = scan || scanProject(root, {legacy});
  const listed = new Set(map.rows.map(r => r.module));
  for (const m of scan.modules) if (!listed.has(m)) add('K-02', null, m, `modules/${m} 已存在，但模組地圖沒有列出；請補一列（Status ACTIVE）`);
  const modSet = new Set(scan.modules);
  for (const r of map.rows) if (r.status === 'PLANNED' && !modSet.has(r.module)) add('K-03', r.line, r.module, `${r.module}（${r.name}）尚未建立`);
  const live = map.rows.filter(r => r.status !== 'DROPPED');
  const liveSet = new Set(live);
  const unItems = map.unassigned.flatMap(u => u.scopeList);
  const owners = new Map();
  for (const e of scan.entries) {
    const by = map.rows.filter(r => inScope(e.path, r.scopeList));
    if (!by.length && !inScope(e.path, unItems)) add('K-04', null, e.path, `${e.path} 沒有任何 Module 負責，也不在「未分配」`);
    const liveBy = by.filter(r => liveSet.has(r));
    if (liveBy.length > 1) {
      const k = liveBy.map(r => r.module).join('|');
      if (!owners.has(k)) owners.set(k, []);
      owners.get(k).push(e.path);
    }
  }
  for (const [k, paths] of owners) add('K-05', null, k.split('|').join('、'), `${k.split('|').join('、')} 的範圍重疊：${paths.slice(0, 3).join('、')}${paths.length > 3 ? ` 等 ${paths.length} 個` : ''}`);
  const asCand = live.map(r => { const es = scan.entries.filter(e => inScope(e.path, r.scopeList)); return {module: r.module, line: r.line, entries: es, tables: [...new Set(es.flatMap(e => e.tables))].sort()}; });
  const candByMod = new Map(asCand.map(c => [c.module, c]));
  for (const g of granularity(asCand, map.limits)) add('K-06', candByMod.get(g.module)?.line, g.module, g.message);
  return {exists: true, findings, map, scan};
}

/** module-check.mjs 用：專案有 module-map.md 時，本 Module 不在地圖回報 K-02（格式錯誤由 module-map.mjs check 報告，這裡不重複） */
export function mapChecks({root, module, cache = null}) {
  const findings = [];
  const map = memo(cache, 'moduleMap', root, () => readMap(root));
  if (!map || !map.head) return {findings};
  if (!map.rows.some(r => r.module === module)) findings.push({level: K_CODES['K-02'].level, code: 'K-02', file: `../../${MAP_FILE}`, line: null, id: module, message: `專案的 ${MAP_FILE} 沒有列出 ${module}；請補一列（Status ACTIVE）或確認 Module 名稱`});
  return {findings};
}

// 範本的唯一來源是 owner Skill 的 assets/module-map.md；表頭由 validate 與 MAP_FIELDS／UNASSIGNED_FIELDS 比對
export const MAP_TEMPLATE = fileURLToPath(new URL('../../adf-feature-init/assets/module-map.md', import.meta.url));

// ---------- CLI ----------
const USAGE = `用法：
  node module-map.mjs scan <project> [--legacy <dir,...>] [--json]
      唯讀：判斷專案狀態（A 空專案／B 後來導入／C 已有 Module）、技術棧、程式入口與資料表，推薦切分策略與候選 Module
  node module-map.mjs plan <project> [--strategy S1|S2|S3] [--from <作業清單>] [--legacy <dir,...>] [--write] [--json]
      產生 module-map.md 草稿（DRAFT）；預設只印出，--write 才寫入專案根目錄（已存在不覆寫，改列出地圖沒有涵蓋的候選）
  node module-map.mjs check <project> [--legacy <dir,...>] [--json]
      唯讀：比對 module-map.md 與 modules/、程式入口（K-01～K-06）
Exit code：0 正常；1 module-map.md 格式錯誤（K-01）；2 參數錯誤或找不到專案；3 有需要 Human 確認的提示（K-02／K-04／K-05）`;

const STATE_TEXT = {A: 'A 空專案（沒有原始碼、沒有 modules/）', B: 'B 後來導入（有原始碼，modules/ 為空）', C: 'C 已有 Module（盤點覆蓋缺口）'};

function printPlan(p, mapText) {
  const sc = p.scan;
  console.log(`專案狀態：${STATE_TEXT[sc.state]}；掃描 ${sc.files} 個檔案${sc.truncated ? `（超過 ${MAX_FILES} 個，只掃描前面的檔案）` : ''}`);
  if (sc.tech.length) console.log(`技術：${sc.tech.join('、')}；入口 ${sc.entries.length} 個（畫面 ${sc.entries.filter(e => e.kind !== 'api').length}、API ${sc.entries.filter(e => e.kind === 'api').length}）${sc.hasMenu ? '；有選單設定' : ''}${sc.hasLegacy ? '；有 Legacy 程式' : ''}`);
  console.log(`推薦策略：${p.recommended} ${STRATEGIES[p.recommended].name}${p.strategy !== p.recommended ? `；採用 ${p.strategy} ${STRATEGIES[p.strategy].name}` : ''}`);
  for (const r of p.reasons) console.log(`  - ${r}`);
  console.log('策略比較：');
  for (const [k, s] of Object.entries(STRATEGIES)) console.log(`  ${k} ${s.name}：一個 Module 是${s.unit}；適合${s.fit}`);
  console.log(`候選 Module ${p.rows.length} 個${p.unassigned.length ? `、未分配 ${p.unassigned.length} 項` : ''}：`);
  for (const r of p.rows) {
    console.log(`  ${String(r.priority ?? '').padStart(2)} ${r.module}（${r.name}）[${r.scenario}${r.status === 'ACTIVE' ? '、已建立' : ''}] ${(r.scope || []).slice(0, 3).join('、')}${(r.scope || []).length > 3 ? ` 等 ${r.scope.length} 個` : ''}`);
    for (const n of r.notes || []) console.log(`     ※ ${n}`);
  }
  for (const g of p.granularity) console.log(`  [K-06] ${g.message}`);
  if (mapText) { console.log('\n---- module-map.md 草稿 ----'); process.stdout.write(mapText); }
}

function main(argv) {
  const cmd = argv[0];
  if (!cmd || argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); return cmd ? 0 : 2; }
  const flag = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const root = argv[1], json = argv.includes('--json');
  if (!['scan', 'plan', 'check'].includes(cmd)) { console.error(USAGE); return 2; }
  if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) { console.error('找不到專案資料夾'); return 2; }
  const legacy = flag('--legacy') ? splitList(flag('--legacy')) : null;
  if (cmd === 'check') {
    const r = checkMap(root, {legacy});
    if (json) console.log(JSON.stringify({tool: 'adf-module-map', format: FORMAT, command: 'check', exists: r.exists, findings: r.findings}, null, 2));
    else if (!r.exists) console.log(`專案沒有 ${MAP_FILE}；先執行 node module-map.mjs plan <project> 產生草稿`);
    else {
      console.log(`${MAP_FILE}（${r.map.status}、${r.map.strategy || '未指定策略'}）：${r.map.rows.length} 個 Module；問題 ${r.findings.filter(f => f.level !== 'INFO').length} 項、提示 ${r.findings.filter(f => f.level === 'INFO').length} 項`);
      for (const f of r.findings) console.log(`[${f.code}] ${f.level} ${f.file}${f.line ? `:${f.line}` : ''} ${f.message}`);
    }
    if (r.findings.some(f => f.code === 'K-01')) return 1;
    return r.findings.some(f => f.level === 'WARN') ? 3 : 0;
  }
  let features = null;
  const from = flag('--from');
  if (cmd === 'plan' && from) {
    if (!fs.existsSync(from)) { console.error(`找不到作業清單 ${from}`); return 2; }
    features = readFeatures(fs.readFileSync(from, 'utf8'));
  }
  const strategy = flag('--strategy') || null;
  if (strategy && !(strategy in STRATEGIES)) { console.error(`--strategy 只能是 ${Object.keys(STRATEGIES).join('、')}`); return 2; }
  const p = buildPlan(root, {strategy, legacy, features});
  const pick = r => ({module: r.module, name: r.name, scope: r.scope, scenario: r.scenario, priority: r.priority, deps: r.deps, evidence: r.evidence, status: r.status, tables: r.tables, notes: r.notes});
  if (cmd === 'scan') {
    if (json) console.log(JSON.stringify({tool: 'adf-module-map', format: FORMAT, command: 'scan', state: p.scan.state, files: p.scan.files, truncated: p.scan.truncated, tech: p.scan.tech, modules: p.scan.modules, entries: p.scan.entries.map(e => ({path: e.path, kind: e.kind, legacy: e.legacy, menu: e.menu ?? null, label: e.label ?? null, routes: e.routes ?? [], tables: e.tables})), shared: p.scan.shared, recommended: p.recommended, reasons: p.reasons, strategies: STRATEGIES, candidates: p.rows.map(pick), unassigned: p.unassigned, granularity: p.granularity}, null, 2));
    else printPlan(p, null);
    return 0;
  }
  const text = renderMap(p);
  const target = path.join(root, MAP_FILE);
  const exists = fs.existsSync(target);
  let written = false, uncovered = [];
  if (exists) {
    const map = readMap(root);
    uncovered = p.rows.filter(r => !map.rows.some(m => m.module === r.module) && !(r.scope || []).filter(s => s !== TBD).every(s => map.rows.some(m => inScope(s, m.scopeList)) || map.unassigned.some(u => inScope(s, u.scopeList))));
  } else if (argv.includes('--write')) { fs.writeFileSync(target, text); written = true; }
  if (json) console.log(JSON.stringify({tool: 'adf-module-map', format: FORMAT, command: 'plan', state: p.scan.state, strategy: p.strategy, recommended: p.recommended, reasons: p.reasons, rows: p.rows.map(pick), unassigned: p.unassigned, granularity: p.granularity, exists, written, uncovered: uncovered.map(pick), text: exists ? null : text}, null, 2));
  else {
    printPlan(p, exists ? null : text);
    if (exists) {
      console.log(`\n${MAP_FILE} 已存在，未修改。${uncovered.length ? `地圖沒有涵蓋的候選 ${uncovered.length} 個：` : '候選都已在地圖中。'}`);
      for (const r of uncovered) console.log(`  + ${r.module}（${r.name}）${(r.scope || []).slice(0, 3).join('、')}`);
    } else console.log(written ? `\n已寫入 ${MAP_FILE}（DRAFT）；Human 確認後把 status 改為 APPROVED` : `\n（預覽）加上 --write 寫入專案根目錄的 ${MAP_FILE}`);
  }
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
