// ADF 自動駕駛的決策紀錄（DEC-*）：讀寫 Module 的 decisions/<work_item.id>.md，
// 供 module-check.mjs 做 P-01～P-05 與 G-15，並供 autopilot.mjs 新增與更新決策。規格見 core/module-format.md 第 14 節。
// 欄位、允許值與代碼只定義在本檔（DEC_FIELDS、LEVELS、DEC_STATUS、P_CODES），文件表格由 validate 比對。
// 本檔不匯入 module-check.mjs（避免循環匯入），只用自己的表格讀取。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const DECISIONS_DIR = 'decisions';
export const DECISION_FILE = /^(.+)\.md$/;
export const decisionFile = workItemId => `${DECISIONS_DIR}/${workItemId}.md`;

export const LEVELS = ['D0', 'D1', 'D2', 'D3', 'D4'];
export const DEC_STATUS = ['AUTO', 'CONFIRMED', 'OVERRIDDEN', 'DEFERRED'];
export const DECIDERS = ['AI', 'HUMAN'];
// D3（高風險）與 D4（不可回復）AI 不得決定
export const HUMAN_ONLY = ['D3', 'D4'];

// 欄位順序即範本表頭順序
export const DEC_FIELDS = [
  {name: 'ID', key: 'id', req: true, desc: '`DEC-` 加數字，Module 內唯一（跨 Work Item 連續編號）'},
  {name: '等級', key: 'level', req: true, enum: LEVELS, desc: '`D1`～`D4`（`D0` 只記在調度紀錄，不寫入本表）'},
  {name: '類別', key: 'category', req: false, desc: '決策類別的短標籤（例如「狀態碼語意」）；Human 推翻後，同類別的決策自動升一級'},
  {name: '問題', key: 'question', req: true, desc: '要決定的事'},
  {name: '決定', key: 'decision', req: false, desc: '目前採用的決定；`DEFERRED` 時留 `—`'},
  {name: '原決定', key: 'original', req: false, desc: '`OVERRIDDEN` 時填 AI 原本的決定'},
  {name: '其他選項', key: 'options', req: false, desc: '沒有採用的候選答案'},
  {name: 'Evidence', key: 'evidence', req: true, desc: '支持決定的檔案與行號或文件段落'},
  {name: '影響 ID', key: 'ids', req: false, desc: '受影響的 `REQ-*`／`BR-*`／`UI-*`／`FS-*`／`TC-*` 等，逗號分隔'},
  {name: '影響 Stage', key: 'stages', req: true, desc: 'manifest `status` 的鍵（例如 `specification`、`verification.test_generation`），逗號分隔'},
  {name: '決定者', key: 'decider', req: false, enum: DECIDERS, desc: '`AI` 或 `HUMAN`；`DEFERRED` 時留 `—`'},
  {name: 'Status', key: 'status', req: true, enum: DEC_STATUS, desc: '`AUTO`（AI 決定、未確認）、`CONFIRMED`、`OVERRIDDEN`（Human 推翻）、`DEFERRED`（等待 Human）'},
  {name: '任務', key: 'task', req: false, desc: '自動駕駛的任務 ID（`T-*`）'},
];

export const P_CODES = {
  'P-01': {level: 'ERROR', title: '決策紀錄格式錯誤（缺欄位、ID 無效或重複、等級／決定者／Status 不在允許值）'},
  'P-02': {level: 'ERROR', title: 'Artifact 引用不存在的 DEC-*'},
  'P-03': {level: 'WARN', title: '決策的影響 ID 不存在或已 REMOVED'},
  'P-04': {level: 'ERROR', title: 'D3／D4 由 AI 決定（高風險與不可回復事項只能由 Human 決定）'},
  'P-05': {level: 'ERROR', title: '決策欄位與 Status 不一致（OVERRIDDEN 缺原決定或決定者不是 HUMAN、DEFERRED 已填決定、AUTO 的決定者不是 AI）'},
};

const DEC_ID = /^DEC-\d+$/;
const DEC_REF = /(?<![A-Za-z0-9-])DEC-\d+(?![A-Za-z0-9])/g;
const blank = v => v === undefined || v === null || v === '' || v === '—' || v === '-';
const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();

function cells(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, '\n').replace(/`([^`]*)`/g, '$1').trim());
}
export const escapeCell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>').trim() || '—';
export const splitList = v => blank(v) ? [] : String(v).split(/[、,，;；\s]+/).map(x => x.trim()).filter(Boolean);

/** 讀一份決策檔：{head, headLine, rows:[{line, cells, v:{key:value}}], problems:[{line, message}]} */
export function parseDecisions(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r?\n/);
  const out = {head: null, headLine: null, rows: [], problems: []};
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('|')) continue;
    const head = cells(lines[i]);
    if (norm(head[0]) !== 'id' || !head.some(h => norm(h) === norm('等級'))) continue;
    out.head = head; out.headLine = i + 1;
    const pos = {};
    for (const f of DEC_FIELDS) { const at = head.findIndex(h => norm(h) === norm(f.name)); if (at >= 0) pos[f.key] = at; }
    for (const f of DEC_FIELDS) if (f.req && !(f.key in pos)) out.problems.push({line: i + 1, message: `決策表缺少必要欄位「${f.name}」`});
    let j = i + 1;
    if (j < lines.length && /^\s*\|[\s:|-]+\|?\s*$/.test(lines[j])) j++;
    for (; j < lines.length && lines[j].trim().startsWith('|'); j++) {
      const c = cells(lines[j]);
      if (c.length !== head.length) { out.problems.push({line: j + 1, message: `欄數 ${c.length} 與標題列 ${head.length} 不同（儲存格中的 | 要寫成 \\|）`}); continue; }
      const v = {};
      for (const f of DEC_FIELDS) v[f.key] = f.key in pos ? c[pos[f.key]] : '';
      out.rows.push({line: j + 1, cells: c, v});
    }
    out.pos = pos;
    break;
  }
  return out;
}

/** Module 內所有決策檔：[{file, workItem, text, parsed}] */
export function readDecisionFiles(dir) {
  const d = path.join(dir, DECISIONS_DIR);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(f => DECISION_FILE.test(f)).sort().map(f => {
    const text = fs.readFileSync(path.join(d, f), 'utf8');
    return {file: `${DECISIONS_DIR}/${f}`, workItem: f.match(DECISION_FILE)[1], text, parsed: parseDecisions(text)};
  });
}

const statusValue = s => (s && typeof s === 'object' ? s.status : s);
/** manifest 中標為 provisional 的 Stage（status 的鍵路徑） */
export function provisionalStages(manifest) {
  const out = [];
  const walk = (o, p) => {
    for (const [k, v] of Object.entries(o || {})) {
      const key = p ? `${p}.${k}` : k;
      if (v && typeof v === 'object' && !('status' in v)) walk(v, key);
      else if (statusValue(v) === 'provisional') out.push(key);
    }
  };
  walk(manifest?.status, '');
  return out;
}

/**
 * P-01～P-05 與 G-15。texts：Module 內其他 Artifact [{file, text}]（找 DEC-* 引用）；defs：module-check 的 ID 定義。
 * 回傳 {findings, gate, decisions}；gate 為 null 時表示未使用自動駕駛（G-15 不適用）。
 */
export function decisionChecks({dir, manifest, defs = new Map(), texts = []}) {
  const findings = [];
  const add = (code, file, line, id, message) => findings.push({level: P_CODES[code].level, code, file, line: line ?? null, id: id ?? null, message});
  const files = readDecisionFiles(dir);
  const all = new Map();
  for (const {file, workItem, parsed} of files) {
    if (!parsed.head) { add('P-01', file, null, null, '找不到決策表（表頭需有「ID」與「等級」）'); continue; }
    for (const p of parsed.problems) add('P-01', file, p.line, null, p.message);
    for (const r of parsed.rows) {
      const v = r.v, id = v.id;
      if (!DEC_ID.test(id)) { add('P-01', file, r.line, id || null, `「${id || '（空白）'}」不是有效的 DEC 識別碼`); continue; }
      if (all.has(id)) { add('P-01', file, r.line, id, `${id} 重複定義（第一次在 ${all.get(id).file}:${all.get(id).line}）`); continue; }
      all.set(id, {file, line: r.line, workItem, ...v});
      for (const f of DEC_FIELDS) {
        if (f.req && blank(v[f.key])) add('P-01', file, r.line, id, `「${f.name}」不可空白`);
        if (f.enum && !blank(v[f.key]) && !f.enum.includes(v[f.key])) add('P-01', file, r.line, id, `「${f.name}」的值「${v[f.key]}」不在允許值內：${f.enum.join('、')}`);
      }
      if (v.level === 'D0') add('P-01', file, r.line, id, 'D0（機械判定）只記在調度紀錄，不寫入決策表');
      if (HUMAN_ONLY.includes(v.level) && v.decider === 'AI' && v.status !== 'DEFERRED')
        add('P-04', file, r.line, id, `${id} 是 ${v.level}，不得由 AI 決定；改為 DEFERRED 交 Human`);
      if (v.status === 'AUTO' && v.decider !== 'AI') add('P-05', file, r.line, id, `${id} 為 AUTO 時決定者必須是 AI`);
      if (v.status === 'AUTO' && blank(v.decision)) add('P-05', file, r.line, id, `${id} 為 AUTO 但沒有填決定`);
      if (v.status === 'OVERRIDDEN' && (v.decider !== 'HUMAN' || blank(v.original) || blank(v.decision)))
        add('P-05', file, r.line, id, `${id} 為 OVERRIDDEN 時決定者必須是 HUMAN，並填寫決定與原決定`);
      if (v.status === 'DEFERRED' && !blank(v.decision)) add('P-05', file, r.line, id, `${id} 為 DEFERRED（等待 Human）時決定欄應為 —`);
      if (v.status === 'CONFIRMED' && blank(v.decision)) add('P-05', file, r.line, id, `${id} 為 CONFIRMED 但沒有填決定`);
      for (const ref of splitList(v.ids)) {
        if (!/^[A-Z]+(?:-[A-Z0-9]+)+$/.test(ref)) continue;
        const d = defs.get(ref);
        if (!d) add('P-03', file, r.line, id, `${id} 的影響 ID ${ref} 不存在`);
        else if (d.removed) add('P-03', file, r.line, id, `${id} 的影響 ID ${ref} 已標 REMOVED`);
      }
    }
  }
  for (const {file, text} of texts) {
    if (DECISION_FILE.test(path.basename(file)) && file.startsWith(`${DECISIONS_DIR}/`)) continue;
    const raw = String(text);
    if (!raw.includes('DEC-')) continue;
    raw.split(/\r?\n/).forEach((l, i) => {
      if (!l.includes('DEC-')) return;
      for (const ref of new Set(l.match(DEC_REF) || [])) if (!all.has(ref)) add('P-02', file, i + 1, ref, `引用的 ${ref} 不存在於 ${DECISIONS_DIR}/decisions-*.md`);
    });
  }

  const wi = manifest?.work_item?.id;
  const current = [...all.entries()].filter(([, d]) => d.workItem === wi);
  const prov = provisionalStages(manifest);
  let gate = null;
  if (current.length || prov.length || files.some(f => f.workItem === wi)) {
    const deferred = current.filter(([, d]) => d.status === 'DEFERRED').map(([id]) => id);
    const auto = current.filter(([, d]) => d.status === 'AUTO').map(([id]) => id);
    const list = ids => ids.slice(0, 20).join('、') + (ids.length > 20 ? ` 等 ${ids.length} 項` : '');
    const reasons = [];
    if (deferred.length) reasons.push(`等待 Human 決定的高風險／不可回復事項：${list(deferred)}`);
    if (prov.length) reasons.push(`先行（provisional）的 Stage，上游尚未核准：${prov.map(p => `status.${p}`).join('、')}`);
    if (auto.length) reasons.push(`AI 自動決定、尚未經 Human 確認：${list(auto)}`);
    const state = deferred.length || prov.length ? 'BLOCKED' : auto.length ? 'HUMAN' : 'PASS';
    gate = {id: 'G-15', name: '自動駕駛決策與先行 Stage', state,
      reasons: reasons.length ? reasons : [`本 Work Item 的 ${current.length} 個決策都已由 Human 確認或決定`]};
  }
  return {findings, gate, decisions: [...all.entries()].map(([id, d]) => ({id, ...d}))};
}

const header = () => `| ${DEC_FIELDS.map(f => f.name).join(' | ')} |\n|${DEC_FIELDS.map(() => '---').join('|')}|\n`;
// 範本的唯一來源是 owner Skill 的 assets/decisions.md；表頭由 validate 與 DEC_FIELDS 比對
export const DECISIONS_TEMPLATE = fileURLToPath(new URL('../../adf-autopilot/assets/decisions.md', import.meta.url));
export function decisionTemplate(workItemId) {
  return fs.readFileSync(DECISIONS_TEMPLATE, 'utf8').replaceAll('<work_item.id>', workItemId);
}

/** 下一個 DEC 編號（Module 內所有決策檔） */
export function nextDecisionId(dir) {
  let max = 0;
  for (const {parsed} of readDecisionFiles(dir)) for (const r of parsed.rows) { const m = /^DEC-(\d+)$/.exec(r.v.id); if (m) max = Math.max(max, Number(m[1])); }
  return `DEC-${String(max + 1).padStart(3, '0')}`;
}

const rowText = v => `| ${DEC_FIELDS.map(f => escapeCell(v[f.key])).join(' | ')} |`;

/** 新增一列；檔案不存在時由範本建立。回傳 {id, file} */
export function appendDecision(dir, workItemId, v) {
  const rel = decisionFile(workItemId), p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), {recursive: true});
  let text = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : decisionTemplate(workItemId);
  const parsed = parseDecisions(text);
  if (!parsed.head) text = text.replace(/\n*$/, '\n\n') + header();
  const id = v.id || nextDecisionId(dir);
  const lines = text.replace(/\n*$/, '').split('\n');
  const after = parsed.rows.length ? parsed.rows.at(-1).line : (parseDecisions(lines.join('\n')).headLine + 1);
  lines.splice(after, 0, rowText({...v, id}));
  fs.writeFileSync(p, lines.join('\n') + '\n');
  return {id, file: rel};
}

/** 更新既有的一列（依 ID，搜尋 Module 內所有決策檔）。patch 為 {key: value}。回傳更新後的值或 null */
export function updateDecision(dir, id, patch) {
  return updateDecisions(dir, [{id, patch}]).get(id) ?? null;
}

/** 批次更新多列（單次讀取與寫回各決策檔）。updates 為 [{id, patch}]。回傳 Map(id → 更新後的值) */
export function updateDecisions(dir, updates) {
  const results = new Map();
  if (!updates?.length) return results;
  const byId = new Map();
  for (const u of updates) byId.set(u.id, u.patch);
  for (const {file, text, parsed} of readDecisionFiles(dir)) {
    let lines = null;
    for (const r of parsed.rows) {
      const patch = byId.get(r.v.id);
      if (!patch) continue;
      if (!lines) lines = text.split('\n');
      const c = [...r.cells];
      for (const [k, val] of Object.entries(patch)) {
        const at = parsed.pos[k];
        if (at !== undefined) c[at] = val;
      }
      lines[r.line - 1] = `| ${c.map(escapeCell).join(' | ')} |`;
      results.set(r.v.id, {...r.v, ...patch});
      byId.delete(r.v.id);
    }
    if (lines) fs.writeFileSync(path.join(dir, file), lines.join('\n'));
    if (!byId.size) break;
  }
  return results;
}
