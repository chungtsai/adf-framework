// ALM 對照表（選用）：Module 的 verification/alm-mapping.md 與 ADF 現況的比對（A-*）。
//
// 對照表由外部的測試管理工具（例如 ALM-Desktop）在上傳後寫回，記錄 ADF ID ↔ ALM ID、上傳時的 git commit 與內容摘要。
// 本檔只讀取、不修改任何檔案，也不連線 ALM：
// - 依每列記錄的 Commit 取出當時的 Module，比對 ID 的內容（不含 Status）是否已修改 → ALM 需要重新上傳
// - 已核准卻沒有上傳的 REQ／TC、對照到已不存在或 REMOVED 的 ID
// - 執行紀錄：TC 目前的執行結果（testResults：本次 Work Item 的測試報告，沒有時 traceability.md）與上傳時不同
// 所有代碼都不阻擋結案（INFO／WARN），規格在 core/module-format.md 第 11 節。
import {tables, moduleAt, gitLocation} from './module-check.mjs';
import {parseTestReport, reportFileFor} from './test-report.mjs';
import {git, prefetchExists} from './run-cache.mjs';

export const A_CODES = {
  'A-01': '對照表格式錯誤',
  'A-02': '對照的 ADF ID 不存在或已 REMOVED',
  'A-03': '上傳後 ADF 內容已修改',
  'A-04': '已核准的需求或測試尚未上傳',
  'A-05': '執行結果與上傳的執行紀錄不同',
  'A-06': '無法依 git 比對',
};
export const MAPPING_FILE = 'verification/alm-mapping.md';
export const ALM_TYPES = ['需求', '測試', '測試集', '執行紀錄'];
// 需求可為 REQ，或把規則當作需求上傳（沒有 REQ 的 MIGRATION Module）；MIG 是轉換規則，不上傳
const RULE_REQ = ['BR', 'VAL', 'Q', 'UI'];
const ID_TYPES = {'需求': ['REQ', ...RULE_REQ], '測試': ['TC'], '執行紀錄': ['TC']};
const COMMIT = /^([0-9a-f]{7,40})(\+dirty)?$/i;
const GOOD = ['APPROVED', 'VERIFIED'];
const COLS = {adf: ['adfid', 'adf'], type: ['alm類型', '類型', 'type'], alm: ['almid'], name: ['名稱', 'name'],
  commit: ['commit'], digest: ['摘要', 'digest'], time: ['上傳時間', 'uploaded']};
const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const prefixOf = id => String(id).split('-')[0];

const RANK = {FAIL: 4, BLOCKED: 3, NOT_RUN: 2, PASS: 1};
const worse = (a, b) => (!a || RANK[b] > RANK[a] ? b : a);

// TC 目前的執行結果 {source, results: Map(TC → {result, runs})}，上傳執行紀錄與 A-05 共用同一條規則：
// - 有本次 Work Item 的測試報告（verification/test-report-<work_item.id>.md）且有執行紀錄時以它為準：
//   同一個 TC、同一種測試類型以最後一列為準，各類型取最差（FAIL ＞ BLOCKED ＞ NOT_RUN ＞ PASS）；
//   只做編譯／建置的紀錄（T-06）不算；runs 為採用的 TR-* 紀錄
// - 沒有時以 traceability.md：同一個 TC 的多列取最差，runs 為空
export function testResults({read, manifest, traceRows}) {
  const file = reportFileFor(manifest?.work_item?.id);
  const text = file ? read(file) : null;
  const parsed = text === null ? null : parseTestReport(text);
  if (parsed && parsed.runs.some(r => r.tcIds.length && RANK[r.result])) {
    const latest = new Map();
    for (const r of parsed.runs) {
      if (r.compileOnly || !RANK[r.result]) continue;
      for (const tc of r.tcIds) latest.set(`${tc}\u0001${r.type || ''}`, {tc, run: r});
    }
    const results = new Map();
    for (const {tc, run} of latest.values()) {
      const cur = results.get(tc) || {result: null, runs: []};
      results.set(tc, {result: worse(cur.result, run.result), runs: [...cur.runs, run]});
    }
    return {source: file, results};
  }
  const results = new Map();
  for (const r of traceRows) {
    if (r.removed || !RANK[r.vals.result]) continue;
    for (const tc of r.vals.test || []) results.set(tc, {result: worse(results.get(tc)?.result, r.vals.result), runs: []});
  }
  return {source: 'verification/traceability.md', results};
}

// alm-mapping.md → {rows: [{adf, type, alm, name, commit, digest, time, line}], problems: [{line, message}]}
export function parseMapping(text) {
  const rows = [], problems = [];
  for (const t of tables(text)) {
    const names = t.head.map(norm), pos = {};
    for (const [k, aliases] of Object.entries(COLS)) {
      const i = names.findIndex(n => aliases.includes(n));
      if (i >= 0) pos[k] = i;
    }
    if (!('adf' in pos)) continue;
    for (const k of ['type', 'alm']) if (!(k in pos)) problems.push({line: t.line, message: `對照表缺少「${{type: 'ALM 類型', alm: 'ALM ID'}[k]}」欄`});
    if (!('type' in pos && 'alm' in pos)) continue;
    for (const r of t.rows) {
      const v = k => (k in pos ? String(r.cells[pos[k]] ?? '').trim() : '');
      rows.push({adf: v('adf'), type: v('type'), alm: v('alm'), name: v('name'), commit: v('commit'), digest: v('digest'), time: v('time'), line: r.line});
    }
  }
  return {rows, problems};
}

// A-01～A-06；read：Module 內的檔案讀取函式；defs、rows：checkModule 的定義與列（rows.TC、rows.TRACE）
export function almChecks({dir, read, manifest, defs, rows, gitEnabled = true, cache}) {
  const text = read(MAPPING_FILE);
  if (text === null) return [];
  const F = MAPPING_FILE, findings = [];
  const add = (level, code, line, id, message) => findings.push({level, code, file: F, line: line ?? null, id: id ?? null, message});
  const list = ids => ids.slice(0, 20).join('、') + (ids.length > 20 ? ` 等 ${ids.length} 項` : '');

  // A-01 格式
  const {rows: entries, problems} = parseMapping(text);
  for (const p of problems) add('WARN', 'A-01', p.line, null, p.message);
  const seen = new Map(), valid = [];
  for (const e of entries) {
    const bad = [];
    if (!e.adf) bad.push('ADF ID 空白');
    if (!ALM_TYPES.includes(e.type)) bad.push(`ALM 類型「${e.type || '（空白）'}」不在允許值內：${ALM_TYPES.join('、')}`);
    else if (ID_TYPES[e.type] && e.adf && !ID_TYPES[e.type].includes(prefixOf(e.adf))) bad.push(`${e.type}的 ADF ID 必須是 ${ID_TYPES[e.type].join('／')}`);
    if (!/^\d+$/.test(e.alm)) bad.push(`ALM ID「${e.alm || '（空白）'}」不是數字`);
    if (e.commit && !COMMIT.test(e.commit)) bad.push(`Commit「${e.commit}」不是 git commit（7～40 位十六進位，可加 +dirty）`);
    const key = `${e.type}\u0001${e.adf}`;
    if (seen.has(key)) bad.push(`與第 ${seen.get(key)} 行重複（同一個 ADF ID 與 ALM 類型只能有一列）`);
    else seen.set(key, e.line);
    if (bad.length) { add('WARN', 'A-01', e.line, e.adf || null, bad.join('；')); continue; }
    valid.push(e);
  }

  // A-02 對照的 ID 不存在或已 REMOVED
  for (const e of valid) {
    if (!ID_TYPES[e.type]) continue;
    const d = defs.get(e.adf);
    if (!d || d.removed) add('WARN', 'A-02', e.line, e.adf, `${e.adf} ${d ? '已標 REMOVED' : '在 Module 中不存在'}，ALM 的${e.type} ID ${e.alm} 不會自動刪除，請在 ALM 確認是否刪除或移出測試集`);
  }

  // A-04 已核准卻沒有上傳的 REQ／TC（對照表有規則時，規則也算）
  const uploaded = new Set(valid.filter(e => e.type === '需求' || e.type === '測試').map(e => e.adf));
  const kinds = ['REQ', 'TC', ...([...uploaded].some(id => RULE_REQ.includes(prefixOf(id))) ? RULE_REQ : [])];
  const missing = [...defs].filter(([id, d]) => kinds.includes(prefixOf(id)) && !d.removed && GOOD.includes(d.status) && !uploaded.has(id)).map(([id]) => id);
  if (missing.length) add('INFO', 'A-04', null, null, `已核准但沒有上傳到 ALM：${list(missing)}`);

  // A-05 執行結果與上傳的執行紀錄不同
  const {source, results} = testResults({read, manifest, traceRows: rows.TRACE});
  const runs = new Map(valid.filter(e => e.type === '執行紀錄').map(e => [e.adf, e]));
  for (const [tc, e] of runs) {
    const now = results.get(tc)?.result ?? null;
    if (e.name && now && now !== 'NOT_RUN' && now !== e.name) add('INFO', 'A-05', e.line, tc, `${tc} 上傳的執行結果為 ${e.name}（Run ${e.alm}），${source} 目前為 ${now}，ALM 需要新增執行紀錄`);
  }
  const notRun = [...results].filter(([tc, r]) => r.result !== 'NOT_RUN' && uploaded.has(tc) && !runs.has(tc)).map(([tc]) => tc);
  if (notRun.length) add('INFO', 'A-05', null, null, `已有執行結果但沒有上傳執行紀錄：${list(notRun)}`);

  // A-03 上傳後 ADF 內容已修改（依各列的 Commit 取出當時的 Module 比對；TC 一併比對所屬 FS）
  const targets = valid.filter(e => e.type === '需求' || e.type === '測試').filter(e => { const d = defs.get(e.adf); return d && !d.removed; });
  if (!targets.length) return findings;
  const loc = gitEnabled ? gitLocation(dir, cache) : null;
  if (!loc) { add('INFO', 'A-06', null, null, gitEnabled ? '不在 git 版控內（或沒有安裝 git），無法比對上傳後的修改' : '未啟用 git（--no-git），略過上傳後的修改比對'); return findings; }
  const tcRows = new Map(rows.TC.filter(r => r.id && !r.removed).map(r => [r.id, r]));
  const snaps = new Map(), skipped = {blank: [], dirty: [], unknown: []};
  if (cache) {
    const commits = [];
    for (const e of targets) { const m = COMMIT.exec(e.commit); if (m) commits.push(`${m[1]}^{commit}`); }
    prefetchExists(loc.top, commits, cache);
  }
  for (const e of targets) {
    const m = COMMIT.exec(e.commit);
    if (!m) { skipped.blank.push(e.adf); continue; }
    if (m[2]) skipped.dirty.push(e.adf);
    const commit = m[1];
    if (!snaps.has(commit)) {
      let snap = null;
      try { snap = git(loc.top, ['cat-file', '-e', `${commit}^{commit}`], cache) === null ? null : moduleAt(loc.top, loc.rel, commit, {cache, links: false, testReport: false, standards: false, decisions: false}); } catch { snap = null; }
      snaps.set(commit, snap && snap.defs.size ? snap.defs : null);
    }
    const old = snaps.get(commit);
    if (!old) { skipped.unknown.push(`${e.adf}（${commit.slice(0, 7)}）`); continue; }
    const related = [e.adf, ...(e.type === '測試' ? (tcRows.get(e.adf)?.vals.scenario || []) : [])];
    const changed = related.filter(id => { const now = defs.get(id), was = old.get(id); return now && (!was || was.sig !== now.sig); });
    if (changed.length) {
      const what = changed.length === 1 && changed[0] === e.adf ? '' : `（${changed.join('、')}）`;
      add('INFO', 'A-03', e.line, e.adf, `${e.adf} 在上傳到 ALM 後（${commit.slice(0, 7)}${m[2] ? '，當時有未提交的修改' : ''}）已修改${what}，ALM 的${e.type} ID ${e.alm} 需要重新上傳`);
    }
  }
  if (skipped.blank.length) add('INFO', 'A-06', null, null, `Commit 空白（上傳時沒有版控），無法比對：${list(skipped.blank)}`);
  if (skipped.dirty.length) add('INFO', 'A-06', null, null, `上傳時有未提交的修改，比對結果可能不準：${list(skipped.dirty)}`);
  if (skipped.unknown.length) add('INFO', 'A-06', null, null, `找不到 Commit（可能是 shallow clone、尚未 fetch 或已被改寫），無法比對：${list(skipped.unknown)}`);
  return findings;
}
