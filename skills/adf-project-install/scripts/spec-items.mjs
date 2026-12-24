// 進度報表的規格查詢與 ID 詳細頁（core/module-format.md 10.13）：即時讀取每個 ID 的完整內容、上下游、測試結果與提到它的文件。
// 定義、狀態與連結沿用 module-check（checkModule）與 traceGraph，測試結果沿用 testResults，不另訂規則、不寫檔。
import fs from 'node:fs';
import path from 'node:path';
import {checkModule, tables} from './module-check.mjs';
import {testResults} from './alm-mapping.mjs';
import {createDocStore, ITEM_TYPES} from './doc-view.mjs';
import {traceGraph} from './report.mjs';

export const MENTION_LIMIT = 30; // 每份文件最多列出的筆數
const TITLE = {'Requirement': ['name'], 'Legacy 行為清單': ['behavior'], 'Rule': ['rule'], 'Migration Rule': ['rule'], 'Functional Scenario': ['flow'], 'Test Case': ['name', 'expected']};
const typeOf = id => id.slice(0, id.indexOf('-'));
const readText = p => { try { return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } };
const diskReader = project => rel => readText(path.join(project, rel));
const collator = new Intl.Collator('en', {numeric: true});

// 定義的原文：表格列連同表頭（畫面以同一個 Markdown 轉換顯示），標題寫法取到下一個標題
function sourceOf(lines, line) {
  const at = lines[line - 1] ?? '';
  if (at.trimStart().startsWith('|')) {
    let i = line - 1;
    while (i > 0 && lines[i - 1].trimStart().startsWith('|')) i--;
    return [lines[i], lines[i + 1], at].join('\n');
  }
  let end = line;
  while (end < lines.length && !/^#{1,6}\s/.test(lines[end])) end++;
  return lines.slice(line - 1, end).join('\n').trimEnd();
}

/** 單一 Module 的所有 ID：{id, name, items, trace}；manifest 無法解析時 {id, error, items: []} */
export function moduleItems(projectDir, id, {read = diskReader(path.resolve(projectDir))} = {}) {
  const project = path.resolve(projectDir), dir = path.join(project, 'modules', id), readOwn = f => read(`modules/${id}/${f}`);
  let r;
  try { r = checkModule(dir, {project, definitionsOnly: true, readText: readOwn}); }
  catch (e) { return {id, name: null, type: null, error: e.message, items: [], standards: [], trace: {nodes: [], edges: []}}; }
  const wi = r.manifest?.work_item ?? {}, titles = new Map(), extra = new Map(), change = new Map(), files = new Map();
  for (const [table, keys] of Object.entries(TITLE)) for (const row of r.rowsBy[table] || []) {
    const t = keys.map(k => row.vals?.[k]).find(v => typeof v === 'string' && v.trim());
    if (t && !titles.has(row.id)) titles.set(row.id, t.replace(/\s+/g, ' '));
    if (table === 'Legacy 行為清單') extra.set(row.id, {risk: row.vals.risk || null, certainty: row.vals.certainty || null});
  }
  for (const kind of ['added', 'modified', 'removed']) for (const x of Array.isArray(wi.changes?.[kind]) ? wi.changes[kind] : []) change.set(String(x), kind);
  const {results} = testResults({read: readOwn, manifest: r.manifest, traceRows: r.rowsBy['Traceability'] || []});
  const items = [];
  for (const [x, d] of r.defs) {
    const type = typeOf(x);
    if (!ITEM_TYPES.includes(type)) continue;
    if (!files.has(d.file)) files.set(d.file, (readOwn(d.file) ?? '').split(/\r?\n/));
    const md = sourceOf(files.get(d.file), d.line), res = results.get(x);
    const heading = /^#{1,6}\s+\S+\s*[:：-]?\s*(.*)$/.exec(md.split('\n', 1)[0]);
    items.push({id: x, type, title: titles.get(x) ?? (heading ? heading[1].trim() : ''), status: d.status || null, file: d.file, line: d.line,
      change: change.get(x) ?? null, result: res?.result ?? null, runs: (res?.runs ?? []).map(u => u.id).filter(Boolean), ...extra.get(x), md});
  }
  items.sort((a, b) => ITEM_TYPES.indexOf(a.type) - ITEM_TYPES.indexOf(b.type) || collator.compare(a.id, b.id));
  const g = traceGraph(r.rowsBy);
  const standards = (r.rowsBy['Standards 適用性'] || []).flatMap(row => (row.vals.standard || []).map(s => (
    {id: s, applies: typeof row.vals.applies === 'string' ? row.vals.applies : null, version: String(row.vals.version ?? ''), reason: String(row.vals.reason ?? ''), line: row.line})));
  return {id, name: r.manifest?.module?.name ?? null, type: wi.type ?? null, items, standards, trace: {nodes: g.nodes.map(({id: n, col, status, missing}) => ({id: n, col, status, ...(missing ? {missing} : {})})), edges: g.edges}};
}

/**
 * 提到指定 ID 的文件（不含定義列與直接上下游的定義列）。
 * 其他 Module 的同名 ID 不算：Module 外的文件只認 <module>:<ID>、同列「目標 Module」的「目標功能」與同列「Module」欄。
 */
export function mentionsOf(projectDir, docs, module, id, {file = null, line = null, skip = new Set(), read = diskReader(path.resolve(projectDir))} = {}) {
  const mods = new Set(docs.map(d => d.module).filter(Boolean));
  const re = new RegExp(`(?:^|[^A-Za-z0-9-])(?:([A-Za-z0-9][A-Za-z0-9_-]*):)?${id}(?![A-Za-z0-9]|-[A-Z0-9])`, 'g');
  // own：沒有寫 Module 時是否視為本 Module 的 ID
  const hit = (s, own) => [...s.matchAll(re)].some(m => (m[1] && mods.has(m[1]) ? m[1] === module : own));
  const out = [];
  for (const d of docs) {
    if (!/\.md$/i.test(d.path)) continue;
    const text = read(d.path);
    // 本 Module 以外的文件要寫出 Module 名稱才算（見 hit 與 rowOwn），沒有出現就不必解析
    if (!text || !text.includes(id) || (d.module !== module && !text.includes(module))) continue;
    const lines = text.split(/\r?\n/), own = d.module === module, isDef = own && d.path === `modules/${module}/${file}`;
    const blocks = [], inTable = new Set();
    let count = 0;
    for (const t of tables(text)) {
      const col = names => t.head.findIndex(h => names.includes(h));
      const tm = col(['目標 Module', 'Target Module']), tf = col(['目標功能', 'Target Feature']), mc = d.module ? -1 : col(['Module']);
      for (let l = t.line; l <= t.line + 1 + t.rows.length; l++) inTable.add(l);
      const rows = [];
      for (const r of t.rows) {
        if (isDef && r.line === line) continue;
        if (own && skip.has(r.cells[0])) continue;
        const rowOwn = own || (mc >= 0 && String(r.cells[mc] ?? '').split(/[、,，\s]+/).includes(module));
        if (r.cells.some((c, i) => hit(c, tf >= 0 && i === tf && tm >= 0 ? r.cells[tm] === module : rowOwn))) rows.push(r.line);
      }
      if (!rows.length) continue;
      const keep = rows.slice(0, Math.max(0, MENTION_LIMIT - count));
      count += rows.length;
      if (keep.length) blocks.push({line: keep[0], section: t.section, md: [lines[t.line - 1], lines[t.line], ...keep.map(l => lines[l - 1])].join('\n')});
    }
    lines.forEach((s, i) => {
      if (inTable.has(i + 1) || (isDef && i + 1 === line) || !hit(s, own)) return;
      if (++count <= MENTION_LIMIT) blocks.push({line: i + 1, md: s.trim()});
    });
    if (count) out.push({path: d.path, label: d.label, module: d.module, count, blocks: blocks.sort((a, b) => a.line - b.line)});
  }
  // 結果與決定在前，其餘依文件清單順序
  const rank = p => ['/verification/test-report-', '/verification/comparison.md', '/verification/acceptance-', '/decisions/'].findIndex(x => p.includes(x));
  return out.map((m, i) => [rank(m.path) < 0 ? 9 : rank(m.path), i, m]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
}

/** 本機伺服器用：依 Module 檔案的特徵沿用結果，只重讀有變的 Module（只存在記憶體） */
export function createItemStore(projectDir, store = createDocStore(projectDir)) {
  const project = path.resolve(projectDir), cache = new Map();
  const load = docs => {
    const by = new Map();
    for (const d of docs) if (d.module) { if (!by.has(d.module)) by.set(d.module, []); by.get(d.module).push(`${d.path}\0${store.sigOf(d.path)}`); }
    for (const id of [...cache.keys()]) if (!by.has(id)) cache.delete(id);
    const get = id => {
      if (!by.has(id) || !fs.existsSync(path.join(project, 'modules', id, 'manifest.yaml'))) return null;
      const sig = by.get(id).join('\n');
      if (cache.get(id)?.sig !== sig) cache.set(id, {sig, data: moduleItems(project, id, {read: store.text})});
      return cache.get(id).data;
    };
    return {ids: [...by.keys()], get};
  };
  const all = (docs = store.list().docs) => { const m = load(docs); return m.ids.map(m.get).filter(Boolean); };
  const low = new WeakMap(); // 搜尋用的小寫內文
  return {
    all,
    /** 畫面清單用：不含原文與規範評估 */
    summary: docs => all(docs).map(({standards, items, ...m}) => ({...m, items: items.map(({md, ...x}) => x)})),
    /** 關鍵字比對定義的所有欄位，須全部符合：{<module>: [ID]} */
    match(query, docs) {
      const words = String(query ?? '').slice(0, 200).toLowerCase().split(/\s+/).filter(Boolean), out = {};
      for (const m of all(docs)) {
        if (!low.has(m)) low.set(m, m.items.map(i => `${i.id} ${i.title} ${i.md}`.toLowerCase()));
        const ids = m.items.filter((i, n) => words.every(w => low.get(m)[n].includes(w))).map(i => i.id);
        if (ids.length) out[m.id] = ids;
      }
      return out;
    },
    /** 逐一 Module 預先解析；回傳產生器，由呼叫端決定何時繼續 */
    * warm() { const m = load(store.list().docs); for (const id of m.ids) { m.get(id); yield id; } },
    one(module, id, docs = store.list().docs) {
      if (!new RegExp(`^(?:${ITEM_TYPES.join('|')})(?:-[A-Z0-9]+)+$`).test(id)) return null;
      const mod = load(docs).get(module);
      if (!mod) return null;
      const item = mod.items.find(x => x.id === id) ?? null;
      const skip = new Set(mod.trace.edges.filter(e => e.includes(id)).flat());
      return {module: {...mod, items: mod.items.map(({md, ...x}) => x)}, item, mentions: mentionsOf(project, docs, module, id, {file: item?.file, line: item?.line, skip, read: store.text})};
    },
  };
}
