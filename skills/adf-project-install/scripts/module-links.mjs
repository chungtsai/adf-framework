// ADF 模組關聯（core/module-format.md 第 11 節）：解析 design/design.md 的 `### Module Links`（本 Module 使用其他 Module 的功能）
// 與選填的 `### Entry Points`（本 Module 開放給其他 Module 使用的功能），並檢查欄位、ID 與跨 Module 的一致性（X-01～X-10）。
// 只由「使用的一方」記錄關聯，「被誰使用」由工具反查；不修改任何 Artifact。
// module-check.mjs 匯入 linkChecks 併入檢查發現（X-* 的 ERROR 會讓 G-01 阻擋）；report.mjs 匯入 parseModuleLinks 產生「模組關聯」頁。
import fs from 'node:fs';
import path from 'node:path';
import {memo} from './run-cache.mjs';

export const DESIGN_FILE = 'design/design.md';

// 關聯類型（欄位「類型」的允許值）
export const LINK_TYPES = {
  NAVIGATE: '畫面跳轉（例如清單點擊開啟其他 Module 的畫面）',
  EMBED: '嵌入或彈出其他 Module 的畫面',
  API: '呼叫其他 Module 的 API',
  EVENT: '送出事件或訊息給其他 Module',
};
export const LINK_STATUS = ['DRAFT', 'APPROVED', 'PENDING', 'REMOVED'];
// 目標尚未移轉或尚未建立（Status PENDING）時，使用的一方在過渡期間的處理；目標可用後改回 DRAFT／APPROVED 並填「不適用」
export const INTERIM = {
  HIDE: '隱藏入口（不顯示連結或按鈕）',
  DISABLE: '入口停用並提示「功能尚未開放」',
  LEGACY: '暫時開啟 Legacy 系統的對應畫面',
};
export const TBD = '待定';
// 「觸發」「目標功能」「功能」允許的前綴；API-* 沒有其他定義位置，只能由目標 Module 的 Entry Points 確認
export const FEATURE_PREFIXES = ['UI', 'FS', 'REQ', 'API'];
export const NO_PARAMS = '無';

// 欄位定義（單一來源；core/module-format.md 11.2、11.3 的表格由 validate 比對）。所有欄位都必須出現在表頭，值不可空白。
export const LINK_FIELDS = [
  {key: 'type', name: '類型', aliases: ['Type'], desc: '`NAVIGATE`、`EMBED`、`API`、`EVENT` 擇一'},
  {key: 'trigger', name: '觸發', aliases: ['Trigger'], desc: '本 Module 觸發這個關聯的 `UI-*`／`FS-*`／`REQ-*`／`API-*`，可多個；`API-*` 以外必須已定義且不是 `REMOVED`'},
  {key: 'target', name: '目標 Module', aliases: ['Target Module'], desc: '`modules/` 下的資料夾名稱（Module ID），必須存在且不是本 Module'},
  {key: 'feature', name: '目標功能', aliases: ['Target Feature'], desc: '目標 Module 的單一 `UI-*`／`FS-*`／`REQ-*`／`API-*`；`API-*` 以外必須已定義且不是 `REMOVED`。`PENDING` 且目標尚未定義 ID 時填 `待定`'},
  {key: 'params', name: '參數', aliases: ['Params', 'Parameters'], desc: '傳給目標的參數名稱，以「、」分隔（英數、`_`、`.`，英文字母或 `_` 開頭）；沒有參數填 `無`'},
  {key: 'desc', name: '說明', aliases: ['Description'], desc: '使用情境，例如「清單點擊開啟明細」'},
  {key: 'interim', name: '過渡處理', aliases: ['Interim'], desc: '`PENDING` 時填 `HIDE`、`DISABLE`、`LEGACY` 擇一（目標尚未移轉時入口怎麼處理）；其他 Status 填 `不適用`'},
  {key: 'status', name: 'Status', aliases: ['狀態'], desc: '`DRAFT`、`APPROVED`、`PENDING`（目標尚未移轉或尚未建立）、`REMOVED`；刪除關聯時不刪列，改為 `REMOVED`'},
];
export const ENTRY_FIELDS = [
  {key: 'feature', name: '功能', aliases: ['Feature'], desc: '本 Module 開放的單一 `UI-*`／`FS-*`／`REQ-*`／`API-*`；`API-*` 以外必須已定義且不是 `REMOVED`，同一功能只列一次'},
  {key: 'types', name: '類型', aliases: ['Type', 'Types'], desc: '允許的關聯類型，可多個（`NAVIGATE`、`EMBED`、`API`、`EVENT`）'},
  {key: 'params', name: '參數', aliases: ['Params', 'Parameters'], desc: '接受的參數；必填直接寫名稱，選填在名稱後加 `?`（例如 `orderNo、mode?`）；沒有參數填 `無`'},
  {key: 'desc', name: '說明', aliases: ['Description'], desc: '開放用途與限制，例如「需有訂單查詢權限」'},
  {key: 'status', name: 'Status', aliases: ['狀態'], desc: '`DRAFT`、`APPROVED`、`REMOVED`（不使用 `PENDING`）'},
];

// 檢查代碼（core/module-format.md 11.4 的表格由 validate 比對）
export const X_CODES = {
  'X-01': '表格格式：缺欄位、欄數不符、欄位值空白或不認得的欄位',
  'X-02': '類型、過渡處理或 Status 不是允許值',
  'X-03': '觸發 ID 不合法、不存在或已 REMOVED',
  'X-04': '目標 Module 不合法、不存在或是本 Module',
  'X-05': '目標功能不合法、在目標 Module 不存在或已 REMOVED',
  'X-06': '參數寫法錯誤、參數重複或關聯重複',
  'X-07': '目標 Module 的 Entry Points 沒有開放此功能或此類型',
  'X-08': '缺少 Entry Points 的必填參數，或傳了未宣告的參數',
  'X-09': 'Entry Points 的功能不合法、不存在、已 REMOVED 或重複',
  'X-10': '本次變更修改或刪除了其他 Module 正在使用的功能',
  'X-11': '等待目標移轉的關聯（PENDING）：目標尚未建立、目標已可使用，或其他 Module 正在等待本 Module',
};

const ID_RE = /^(?:UI|FS|REQ|API)(?:-[A-Z0-9]+)+$/;
const ANY_ID = /^[A-Z]+(?:-[A-Z0-9]+)+$/;
const MODULE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PARAM_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const SPLIT = /[\s,，、;；]+/;
const PSPLIT = /\s*[,，、;；]\s*/; // 參數不以空白分隔，「order no」視為寫法錯誤
const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const blank = v => v === '' || v === '—' || v === '-';
const prefixOf = id => id.split('-')[0];

function cells(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, ' ')
    .replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]*)`/g, '$1').trim());
}

// 找出指定標題（### Module Links／### Entry Points，也接受中文標題）下的第一張表格
const SECTIONS = {links: /^#{2,4}\s*(Module Links|模組關聯)\s*(?:[（(].*)?$/i, entries: /^#{2,4}\s*(Entry Points|開放入口)\s*(?:[（(].*)?$/i};
function sectionTable(lines, which) {
  const start = lines.findIndex(l => SECTIONS[which].test(l.trim()));
  if (start < 0) return null;
  const level = /^#+/.exec(lines[start].trim())[0].length;
  let fence = false;
  for (let i = start + 1; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (/^(```|~~~)/.test(raw)) { fence = !fence; continue; }
    if (fence) continue;
    const h = /^(#{1,6})\s/.exec(raw);
    if (h && h[1].length <= level) break;
    if (raw.startsWith('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const t = {line: start + 1, headLine: i + 1, head: cells(raw), rows: []};
      for (let j = i + 2; j < lines.length && lines[j].trim().startsWith('|'); j++) t.rows.push({line: j + 1, cells: cells(lines[j])});
      return t;
    }
  }
  return {line: start + 1, headLine: null, head: null, rows: []};
}

export function parseParams(v, {allowOptional = false} = {}) {
  const out = [], bad = [];
  if (v === NO_PARAMS || norm(v) === 'none') return {params: out, bad};
  for (const tok of String(v).trim().split(PSPLIT).filter(Boolean)) {
    const optional = tok.endsWith('?') || tok.endsWith('？');
    const name = optional ? tok.slice(0, -1) : tok;
    if (!PARAM_RE.test(name) || (optional && !allowOptional)) bad.push(tok);
    else out.push({name, required: !optional});
  }
  return {params: out, bad};
}

function readTable(t, fields, problems, label) {
  if (!t) return {found: false, rows: []};
  if (!t.head) { problems.push({level: 'ERROR', code: 'X-01', line: t.line, id: null, message: `「${label}」標題下沒有表格`}); return {found: true, rows: []}; }
  const pos = {}, used = new Set();
  for (const f of fields) {
    const want = [f.name, ...f.aliases].map(norm);
    const i = t.head.findIndex((h, j) => !used.has(j) && want.includes(norm(h)));
    if (i >= 0) { pos[f.key] = i; used.add(i); }
  }
  t.head.forEach((h, j) => { if (!used.has(j)) problems.push({level: 'WARN', code: 'X-01', line: t.headLine, id: null, message: `「${label}」有不認得的欄位「${h}」（是否拼錯？此欄不會被讀取）`}); });
  const missing = fields.filter(f => pos[f.key] === undefined).map(f => f.name);
  if (missing.length) {
    problems.push({level: 'ERROR', code: 'X-01', line: t.headLine, id: null, message: `「${label}」缺少欄位：${missing.join('、')}（欄位見 core/module-format.md 第 11 節；整張表未被讀取）`});
    return {found: true, rows: []};
  }
  const rows = [];
  for (const r of t.rows) {
    if (r.cells.length !== t.head.length) { problems.push({level: 'ERROR', code: 'X-01', line: r.line, id: null, message: `「${label}」這一列有 ${r.cells.length} 欄，表頭有 ${t.head.length} 欄`}); continue; }
    const v = {};
    for (const f of fields) v[f.key] = r.cells[pos[f.key]];
    if (fields.every(f => blank(v[f.key]))) continue;
    const empty = fields.filter(f => blank(v[f.key])).map(f => f.name);
    if (empty.length) problems.push({level: 'ERROR', code: 'X-01', line: r.line, id: null, message: `「${label}」的 ${empty.join('、')} 未填${empty.includes('參數') ? '（沒有參數填「無」）' : ''}`});
    rows.push({line: r.line, v, empty: new Set(empty)});
  }
  return {found: true, rows};
}

/** 解析 design.md：只檢查單一檔案內就能判斷的格式（X-01、X-02、X-06 與 ID 寫法），不查其他 Module。 */
export function parseModuleLinks(md) {
  const problems = [];
  const add = (level, code, line, id, message) => problems.push({level, code, line, id, message});
  const lines = String(md).replace(/^\uFEFF/, '').replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, '')).split(/\r?\n/);
  const lt = readTable(sectionTable(lines, 'links'), LINK_FIELDS, problems, 'Module Links');
  const et = readTable(sectionTable(lines, 'entries'), ENTRY_FIELDS, problems, 'Entry Points');
  const links = [], entries = [];
  const status = (r, label, allowed = LINK_STATUS) => {
    const s = r.v.status.toUpperCase();
    if (!r.empty.has('Status') && !allowed.includes(s)) { add('ERROR', 'X-02', r.line, null, `${label}的 Status「${r.v.status}」不是 ${allowed.join('、')}`); return null; }
    return r.empty.has('Status') ? null : s;
  };
  for (const r of lt.rows) {
    const type = r.v.type.toUpperCase();
    if (!r.empty.has('類型') && !LINK_TYPES[type]) add('ERROR', 'X-02', r.line, null, `類型「${r.v.type}」不是 ${Object.keys(LINK_TYPES).join('、')}`);
    const triggers = r.empty.has('觸發') ? [] : r.v.trigger.split(SPLIT).filter(Boolean);
    for (const id of triggers) if (!ID_RE.test(id)) add('ERROR', 'X-03', r.line, ANY_ID.test(id) ? id : null, `觸發「${id}」不是 ${FEATURE_PREFIXES.map(p => p + '-*').join('／')} 的 ID`);
    const target = r.v.target;
    if (!r.empty.has('目標 Module') && (!MODULE_RE.test(target) || target === '.' || target === '..')) add('ERROR', 'X-04', r.line, null, `目標 Module「${target}」不是 modules/ 下的資料夾名稱（只能用英數、「.」「_」「-」）`);
    const st = status(r, '關聯');
    const tbd = r.v.feature === TBD;
    const feats = r.empty.has('目標功能') || tbd ? [] : r.v.feature.split(SPLIT).filter(Boolean);
    if (tbd && st !== 'PENDING') add('ERROR', 'X-05', r.line, null, '目標功能只有 Status 為 PENDING（目標尚未移轉）時可填「待定」');
    const interimRaw = r.v.interim, interim = INTERIM[interimRaw.toUpperCase()] ? interimRaw.toUpperCase() : null;
    if (!r.empty.has('過渡處理')) {
      if (st === 'PENDING' && !interim) add('ERROR', 'X-02', r.line, null, `Status 為 PENDING 時，過渡處理必須是 ${Object.keys(INTERIM).join('、')}（目前「${interimRaw}」）`);
      else if (st !== 'PENDING' && interimRaw !== '不適用') add(interim ? 'WARN' : 'ERROR', 'X-02', r.line, null, interim ? `過渡處理「${interimRaw}」只用於 PENDING；目標可用後請改為「不適用」` : `過渡處理「${interimRaw}」不是 ${Object.keys(INTERIM).join('、')} 或「不適用」`);
    }
    if (feats.length > 1) add('ERROR', 'X-05', r.line, null, `目標功能只能填一個 ID（目前 ${feats.join('、')}）；使用多個功能請分列`);
    else if (feats.length && !ID_RE.test(feats[0])) add('ERROR', 'X-05', r.line, null, `目標功能「${feats[0]}」不是 ${FEATURE_PREFIXES.map(p => p + '-*').join('／')} 的 ID`);
    const pp = r.empty.has('參數') ? {params: [], bad: []} : parseParams(r.v.params);
    if (pp.bad.length) add('WARN', 'X-06', r.line, null, `參數「${pp.bad.join('、')}」寫法錯誤（只寫名稱：英數、「_」「.」，英文字母或「_」開頭；沒有參數填「無」）`);
    const names = pp.params.map(p => p.name), dup = names.filter((n, i) => names.indexOf(n) !== i);
    if (dup.length) add('WARN', 'X-06', r.line, null, `參數重複：${[...new Set(dup)].join('、')}`);
    links.push({line: r.line, type: LINK_TYPES[type] ? type : r.v.type, triggers: triggers.filter(id => ID_RE.test(id)), target,
      feature: feats.length === 1 && ID_RE.test(feats[0]) ? feats[0] : null, tbd, params: [...new Set(names)], desc: r.v.desc, interim: st === 'PENDING' ? interim : null, status: st});
  }
  const seen = new Map();
  for (const l of links) {
    if (l.status === 'REMOVED' || !l.feature) continue;
    const k = [l.type, l.target, l.feature, [...l.triggers].sort().join(',')].join('|');
    if (seen.has(k)) add('WARN', 'X-06', l.line, l.feature, `與第 ${seen.get(k)} 行是同一個關聯（類型、觸發、目標相同）`);
    else seen.set(k, l.line);
  }
  const efirst = new Map();
  for (const r of et.rows) {
    const feats = r.empty.has('功能') ? [] : r.v.feature.split(SPLIT).filter(Boolean);
    const feature = feats.length === 1 && ID_RE.test(feats[0]) ? feats[0] : null;
    if (feats.length > 1) add('ERROR', 'X-09', r.line, null, `Entry Points 的功能只能填一個 ID（目前 ${feats.join('、')}）`);
    else if (feats.length && !feature) add('ERROR', 'X-09', r.line, null, `Entry Points 的功能「${feats[0]}」不是 ${FEATURE_PREFIXES.map(p => p + '-*').join('／')} 的 ID`);
    const types = r.empty.has('類型') ? [] : r.v.types.split(SPLIT).filter(Boolean).map(t => t.toUpperCase());
    const badT = types.filter(t => !LINK_TYPES[t]);
    if (badT.length) add('ERROR', 'X-02', r.line, feature, `Entry Points 的類型「${badT.join('、')}」不是 ${Object.keys(LINK_TYPES).join('、')}`);
    const pp = r.empty.has('參數') ? {params: [], bad: []} : parseParams(r.v.params, {allowOptional: true});
    if (pp.bad.length) add('WARN', 'X-06', r.line, feature, `Entry Points 的參數「${pp.bad.join('、')}」寫法錯誤（必填寫名稱，選填在名稱後加「?」；沒有參數填「無」）`);
    const names = pp.params.map(p => p.name), dup = names.filter((n, i) => names.indexOf(n) !== i);
    if (dup.length) add('WARN', 'X-06', r.line, feature, `Entry Points 的參數重複：${[...new Set(dup)].join('、')}`);
    const st = status(r, 'Entry Points ', LINK_STATUS.filter(x => x !== 'PENDING'));
    if (feature && st !== 'REMOVED') {
      if (efirst.has(feature)) add('ERROR', 'X-09', r.line, feature, `${feature} 在 Entry Points 重複列出（第一次在第 ${efirst.get(feature)} 行）`);
      else efirst.set(feature, r.line);
    }
    entries.push({line: r.line, feature, types: types.filter(t => LINK_TYPES[t]), params: pp.params, desc: r.v.desc, status: st});
  }
  return {found: lt.found, entriesFound: et.found, links, entries, problems};
}

export function readModuleLinks(moduleDir) {
  const p = path.join(moduleDir, DESIGN_FILE);
  if (!fs.existsSync(p)) return null;
  return parseModuleLinks(fs.readFileSync(p, 'utf8'));
}

const live = l => l.status !== 'REMOVED';

/**
 * module-check 用：本 Module 的 X-* 檢查發現。
 * defs：本 Module 已解析的 ID（Map id → {removed}）；manifest：本 Module 的 manifest；
 * defsOf(dir)：取得其他 Module 的 ID（由 module-check 提供，避免循環匯入）；modulesDir：預設為本 Module 的上一層。
 */
export function linkChecks({dir, defs, manifest, defsOf, modulesDir = path.dirname(dir), readLinks = readModuleLinks, cache: runCache}) {
  const findings = [], pending = [];
  const add = (level, code, line, id, message) => findings.push({level, code, file: DESIGN_FILE, line: line ?? null, id: id ?? null, message});
  const self = path.basename(dir);
  const mine = readLinks(dir);
  if (mine) for (const p of mine.problems) add(p.level, p.code, p.line, p.id, p.message);
  const isDef = (map, id) => { const d = map?.get(id); return !d ? 'missing' : d.removed ? 'removed' : 'ok'; };
  const validModules = memo(runCache, 'validModules', modulesDir, () => {
    const set = new Set();
    if (fs.existsSync(modulesDir)) {
      for (const e of fs.readdirSync(modulesDir, {withFileTypes: true})) {
        if (!e.isDirectory() || !MODULE_RE.test(e.name) || e.name === '.' || e.name === '..') continue;
        if (fs.existsSync(path.join(modulesDir, e.name, 'manifest.yaml'))) set.add(e.name);
      }
    }
    return set;
  });
  const exists = name => validModules.has(name);
  const localCache = new Map();
  const other = name => {
    if (!localCache.has(name)) {
      const d = path.join(modulesDir, name);
      let ids = null;
      try { ids = defsOf ? defsOf(d) : null; } catch { ids = null; }
      localCache.set(name, {ids, links: readLinks(d)});
    }
    return localCache.get(name);
  };

  if (mine) {
    // Entry Points：功能必須是本 Module 已定義的 ID（API-* 除外）
    for (const en of mine.entries) {
      if (!en.feature || en.status === 'REMOVED' || prefixOf(en.feature) === 'API') continue;
      const s = isDef(defs, en.feature);
      if (s !== 'ok') add('ERROR', 'X-09', en.line, en.feature, `Entry Points 的 ${en.feature} ${s === 'missing' ? '在本 Module 不存在' : '已標 REMOVED'}`);
    }
    for (const l of mine.links.filter(live)) {
      for (const id of l.triggers) {
        if (prefixOf(id) === 'API') continue;
        const s = isDef(defs, id);
        if (s !== 'ok') add('ERROR', 'X-03', l.line, id, `觸發 ${id} ${s === 'missing' ? '在本 Module 不存在' : '已標 REMOVED'}`);
      }
      if (!MODULE_RE.test(l.target || '') || l.target === '.' || l.target === '..') continue; // 已回報 X-04
      if (l.target === self) { add('ERROR', 'X-04', l.line, null, '目標 Module 是本 Module；同一 Module 內的操作寫在 UI Rules，不寫 Module Links'); continue; }
      if (l.status === 'PENDING') {
        // 目標尚未移轉：不阻擋，結案預檢交 Human 確認過渡處理（G-05）；目標可用時提醒改回正式關聯
        const what = `${l.target} ${l.feature || TBD}（過渡處理 ${l.interim || '未填'}）`;
        pending.push({line: l.line, target: l.target, feature: l.feature, interim: l.interim});
        if (!exists(l.target)) { add('INFO', 'X-11', l.line, l.feature, `等待 ${what}：目標 Module 尚未建立`); continue; }
        if (!l.feature || prefixOf(l.feature) === 'API') { add('INFO', 'X-11', l.line, l.feature, `等待 ${what}：目標 Module 已建立，確定目標功能後填入 ID`); continue; }
        const ids = other(l.target).ids;
        const s = ids ? isDef(ids, l.feature) : 'missing';
        if (s === 'ok') add('WARN', 'X-11', l.line, l.feature, `${l.target} 已定義 ${l.feature}：請開 CHANGE 把這個關聯改為 DRAFT／APPROVED、過渡處理改為「不適用」，並移除過渡行為`);
        else add('INFO', 'X-11', l.line, l.feature, `等待 ${what}：${l.target} ${s === 'removed' ? `的 ${l.feature} 已標 REMOVED，請確認目標功能` : `尚未定義 ${l.feature}`}`);
        continue;
      }
      if (!exists(l.target)) { add('ERROR', 'X-04', l.line, null, `目標 Module「${l.target}」不存在（找不到 modules/${l.target}/manifest.yaml）；目標尚未移轉時 Status 填 PENDING 並填過渡處理`); continue; }
      if (!l.feature) continue; // 已回報 X-05
      const t = other(l.target);
      const isApi = prefixOf(l.feature) === 'API';
      if (!isApi) {
        if (!t.ids) add('WARN', 'X-05', l.line, l.feature, `無法讀取 ${l.target} 的 ID，略過 ${l.feature} 的存在檢查`);
        else {
          const s = isDef(t.ids, l.feature);
          if (s !== 'ok') add('ERROR', 'X-05', l.line, l.feature, `${l.target} 的 ${l.feature} ${s === 'missing' ? '不存在（目標尚未移轉時 Status 填 PENDING 並填過渡處理）' : '已標 REMOVED'}`);
        }
      }
      // Entry Points（選填）：目標有開放入口時才比對類型與參數
      const ents = (t.links?.entries || []).filter(e => e.feature && live(e));
      if (!ents.length) {
        if (isApi) add('INFO', 'X-07', l.line, l.feature, `${l.target} 沒有 Entry Points，無法確認 ${l.feature} 是否存在（API-* 只能由 Entry Points 確認）`);
        continue;
      }
      const en = ents.find(e => e.feature === l.feature);
      if (!en) { add('WARN', 'X-07', l.line, l.feature, `${l.target} 的 Entry Points 沒有開放 ${l.feature}`); continue; }
      if (LINK_TYPES[l.type] && en.types.length && !en.types.includes(l.type)) add('WARN', 'X-07', l.line, l.feature, `${l.target} 的 ${l.feature} 只開放 ${en.types.join('、')}，不含 ${l.type}`);
      const missing = en.params.filter(p => p.required && !l.params.includes(p.name)).map(p => p.name);
      if (missing.length) add('ERROR', 'X-08', l.line, l.feature, `缺少 ${l.target} ${l.feature} 的必填參數：${missing.join('、')}`);
      const extra = l.params.filter(n => !en.params.some(p => p.name === n));
      if (extra.length) add('WARN', 'X-08', l.line, l.feature, `${l.target} ${l.feature} 沒有宣告參數：${extra.join('、')}`);
    }
  }

  // X-10：本次修改或刪除的功能被其他 Module 使用（提醒確認對方仍可正常運作）
  // X-11：其他 Module 正在等待本 Module（PENDING 關聯指向本 Module）
  const ch = manifest?.work_item?.changes || {};
  const changed = new Map();
  for (const kind of ['modified', 'removed']) for (const id of Array.isArray(ch[kind]) ? ch[kind].map(String) : []) changed.set(id, kind);
  const incomingMap = memo(runCache, 'incomingLinks', modulesDir, () => {
    const map = new Map();
    for (const name of [...validModules].sort()) {
      const ls = readLinks(path.join(modulesDir, name));
      for (const l of (ls?.links || []).filter(live)) {
        if (!l.target) continue;
        let arr = map.get(l.target);
        if (!arr) { arr = []; map.set(l.target, arr); }
        arr.push({from: name, link: l});
      }
    }
    return map;
  });
  for (const {from: name, link: l} of incomingMap.get(self) || []) {
    if (name === self) continue;
    if (l.status === 'PENDING') {
      add('WARN', 'X-11', null, l.feature, `${name} 正在等待本 Module 的 ${l.feature || TBD}（${name}/${DESIGN_FILE}:${l.line}，${l.type}，觸發 ${l.triggers.join('、') || '—'}，過渡處理 ${l.interim || '未填'}）：本 Module 提供此功能後，請在 Entry Points 開放並通知 ${name} 開 CHANGE 改為正式關聯`);
      continue;
    }
    if (!changed.has(l.feature)) continue;
    const kind = changed.get(l.feature) === 'removed' ? '刪除' : '修改';
    add('WARN', 'X-10', null, l.feature, `本次${kind}的 ${l.feature} 被 ${name} 使用（${name}/${DESIGN_FILE}:${l.line}，${l.type}，觸發 ${l.triggers.join('、') || '—'}${l.params.length ? `，參數 ${l.params.join('、')}` : ''}），請確認 ${name} 仍可正常運作`);
  }
  return {findings, pending};
}
