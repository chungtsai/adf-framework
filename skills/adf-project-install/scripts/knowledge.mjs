// 進度報表的全文搜尋與規範、術語、決策專頁（core/module-format.md 10.14）。
// 解析沿用 standards-impact、glossary 與 decisions，不另訂規則、不做檢查、不寫檔。
import fs from 'node:fs';
import path from 'node:path';
import {tables} from './module-check.mjs';
import {readStandards, normVersion} from './standards-impact.mjs';
import {readGlossary} from './glossary.mjs';
import {readDecisionFiles} from './decisions.mjs';
import {listDocs, ITEM_TYPES} from './doc-view.mjs';

export const SEARCH_DOCS = 300, SEARCH_HITS = 5, SEARCH_QUERY = 200;
const SNIPPET = 200;
const ITEM_ID = new RegExp(`^(?:${ITEM_TYPES.join('|')})(?:-[A-Z0-9]+)+$`);
const readText = p => { try { return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } };

/**
 * 規範（含各 Module 的適用性評估）、術語與決策。modules：spec-items 的 all()。
 * 規範的 Module 狀態 state：ASSESSED、STALE（評估的版本空白或與現行不同，同 S-04）、MISSING（適用本 Work Type 但沒有評估，同 S-03）
 */
export function knowledge(projectDir, docs, modules) {
  const project = path.resolve(projectDir), titles = new Map(docs.map(d => [d.path, d.title]));
  const std = readStandards(project);
  const standards = [...(std?.map.values() ?? [])].map(s => {
    const uses = [];
    for (const m of modules) {
      const rows = (m.standards || []).filter(r => r.id === s.id || r.id.replace(/-R\d+$/, '') === s.id);
      for (const r of rows) uses.push({module: m.id, id: r.id, applies: r.applies, version: r.version, reason: r.reason, line: r.line, state: s.status === 'APPROVED' && s.version && normVersion(r.version) !== s.version ? 'STALE' : 'ASSESSED'});
      if (!rows.length && !m.error && s.status === 'APPROVED' && (!m.type || s.applies.has(m.type))) uses.push({module: m.id, id: s.id, state: 'MISSING'});
    }
    return {id: s.id, title: titles.get(s.file) ?? null, file: s.file, status: s.status || null, version: s.version || null, policy: s.policy, applies: [...s.applies], uses};
  }).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const g = readGlossary(project);
  const glossary = g && {file: g.file, problems: g.problems.length, changes: g.changes.map(c => ({workItem: c.workItem, module: c.module, kind: c.kind, terms: c.terms, note: c.note})),
    terms: g.terms.map(t => ({term: t.term, english: t.english, definition: t.definition, synonyms: t.synonymList, avoid: t.avoidList, modules: t.moduleList, sources: t.sourceList, status: t.status, workItem: t.workItem, line: t.line}))};
  const decisions = [];
  for (const id of new Set(docs.map(d => d.module).filter(Boolean))) for (const f of readDecisionFiles(path.join(project, 'modules', id))) {
    const lines = f.text.replace(/^\uFEFF/, '').split(/\r?\n/), at = f.parsed.headLine;
    for (const r of f.parsed.rows) {
      const {v} = r;
      decisions.push({module: id, id: v.id, level: v.level, category: v.category, question: v.question, decider: v.decider, status: v.status, workItem: f.workItem, file: `modules/${id}/${f.file}`, line: r.line,
        md: [lines[at - 1], lines[at], lines[r.line - 1]].join('\n')});
    }
  }
  return {standards, glossary, decisions};
}

// 一行一筆；表格列把欄位併成一筆，分隔列不列入。first 為表格列的第一欄
function indexOf(text, isMd) {
  const lines = text.split(/\r?\n/), out = [], skip = new Set();
  if (isMd) for (const t of tables(text)) {
    skip.add(t.line); skip.add(t.line + 1);
    for (const r of t.rows) { skip.add(r.line); out.push({line: r.line, section: t.section, first: r.cells[0], text: r.cells.filter(Boolean).join(' ｜ ').replace(/\s+/g, ' ')}); }
  }
  let section = '';
  lines.forEach((s, i) => {
    const h = isMd && /^#{1,6}\s+(.*)$/.exec(s);
    if (h) section = h[1].trim();
    if (!skip.has(i + 1) && s.trim()) out.push({line: i + 1, section: h ? '' : section, first: h ? h[1].trim().split(/[\s:：]/)[0] : null, text: (isMd ? s.replace(/^\s*(?:(?:#{1,6}|>|[-*+]|\d+[.)])\s+)+/, '').replace(/[`]|\*\*/g, '') : s).trim()});
  });
  return out.sort((a, b) => a.line - b.line).map(x => ({...x, low: x.text.toLowerCase()}));
}

/** 跨文件全文搜尋：同一行（或同一表格列）須包含全部關鍵字，不分大小寫；只在記憶體保留有變的檔案內容 */
export function createSearch(projectDir) {
  const project = path.resolve(projectDir), cache = new Map();
  return query => {
    const words = [...new Set(String(query ?? '').slice(0, SEARCH_QUERY).toLowerCase().split(/\s+/).filter(Boolean))];
    const docs = listDocs(project), paths = new Set(docs.map(d => d.path)), out = [];
    for (const p of cache.keys()) if (!paths.has(p)) cache.delete(p);
    if (!words.length) return {words, total: 0, matched: 0, docs: []};
    let total = 0;
    for (const d of docs) {
      const sig = `${d.size}\0${d.mtime}`;
      if (cache.get(d.path)?.sig !== sig) cache.set(d.path, {sig, rows: indexOf(readText(path.join(project, d.path)) ?? '', /\.md$/i.test(d.path))});
      const name = `${d.label} ${d.title ?? ''} ${d.id ?? ''} ${d.path}`.toLowerCase();
      const hits = cache.get(d.path).rows.filter(r => words.every(w => r.low.includes(w))), named = words.every(w => name.includes(w));
      if (!hits.length && !named) continue;
      total += hits.length;
      // 定義列（第一欄是要找的 ID）排在最前
      const def = r => (r.first && words.includes(r.first.toLowerCase()) ? 0 : 1);
      out.push({path: d.path, label: d.label, kind: d.kind, module: d.module, named, count: hits.length, def: hits.some(r => !def(r)),
        hits: hits.map((r, i) => [def(r), i, r]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, SEARCH_HITS).map(([, , r]) => {
          const at = Math.min(...words.map(w => r.low.indexOf(w))), from = Math.max(0, at - 60);
          return {line: r.line, section: r.section, item: d.module && r.first && ITEM_ID.test(r.first) ? r.first : null,
            text: (from ? '…' : '') + r.text.slice(from, from + SNIPPET) + (from + SNIPPET < r.text.length ? '…' : '')};
        })});
    }
    const rank = x => (x.def ? 0 : x.named ? 1 : 2);
    const sorted = out.map((x, i) => [rank(x), i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
    return {words, total, matched: sorted.length, docs: sorted.slice(0, SEARCH_DOCS)};
  };
}
