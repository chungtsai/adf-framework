#!/usr/bin/env node
// ADF 基準切換（v5.14.0）：Module 移轉完成並切換後，比對基準的權威由 Legacy 改為 Approved Baseline。
// 讀 manifest.yaml 的 module.baseline，供 module-check.mjs 做 B-01～B-06 與 G-18；CLI 列出各 Module 的切換狀態（status）、
// 預覽（plan）與寫入（apply，需要 Human 確認）。規格見 core/module-format.md 第 18 節。
// 欄位、允許值與代碼只定義在本檔（BASELINE_FIELDS、AUTHORITY、CUTOVER_STATUS、DISPOSITION、B_CODES），文件表格與 manifest 範本由 validate 比對。
// 本檔不靜態匯入 module-check.mjs（避免循環匯入）：只有 CLI 的 plan／apply 才動態匯入，用來取得結案 Work Item 的 G-08。
// apply 只寫 manifest.yaml 的 module.baseline，不寫 review.approval，也不修改任何其他 Artifact。
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {git} from './run-cache.mjs';

export const AUTHORITY = ['LEGACY', 'APPROVED_BASELINE'];
export const CUTOVER_STATUS = ['NOT_APPLICABLE', 'PENDING', 'CUTOVER_DONE'];
export const DISPOSITION = ['RETIRED', 'KEPT'];
export const COMPARISON_FILE = 'verification/comparison.md';

// 欄位順序即範本（adf-feature-init/assets/manifest.yaml）的順序
export const BASELINE_FIELDS = [
  {name: 'authority', path: ['authority'], enum: AUTHORITY, desc: '比對基準的權威：`LEGACY`（以舊程式行為為準，MIGRATION／RETROFIT_VERIFY 流程）或 `APPROVED_BASELINE`（以已核准的新系統為準）'},
  {name: 'cutover.status', path: ['cutover', 'status'], enum: CUTOVER_STATUS, desc: '`NOT_APPLICABLE`（沒有 Legacy，例如 NEW Module）、`PENDING`（尚未切換）、`CUTOVER_DONE`（已切換）'},
  {name: 'cutover.work_item', path: ['cutover', 'work_item'], desc: '切換時結案的 MIGRATION／RETROFIT_VERIFY Work Item ID；該 Work Item 的 manifest 仍留在 Module 內，不視為切換後又開移轉（`B-04`）'},
  {name: 'cutover.decided_by', path: ['cutover', 'decided_by'], desc: '決定切換的 Human（姓名或帳號）；由 `apply --by` 寫入'},
  {name: 'cutover.decided_at', path: ['cutover', 'decided_at'], desc: '切換的時間（UTC，`YYYY-MM-DDTHH:MM:SSZ`），由工具寫入'},
  {name: 'cutover.ref', path: ['cutover', 'ref'], desc: '切換當下新系統的 git commit（沒有版控為 `null`，並在 `note` 說明）；`comparison.md` 以此版本為凍結基準（`B-06`）'},
  {name: 'cutover.legacy_ref', path: ['cutover', 'legacy_ref'], desc: '舊程式的 commit 或 tag，日後需要重現舊行為時取回；舊程式不在本專案版控時寫其位置，沒有填 `null` 並在 `note` 說明（`B-03`）'},
  {name: 'cutover.legacy_disposition', path: ['cutover', 'legacy_disposition'], enum: DISPOSITION, nullable: true, desc: '舊程式處置：`RETIRED`（已下線或移除）、`KEPT`（保留，例如只讀或其他系統仍在使用）；尚未決定為 `null`'},
  {name: 'cutover.note', path: ['cutover', 'note'], desc: '切換說明：未涵蓋的高風險 LB 的 Human 決策、舊程式預計下線時間、沒有 `ref`／`legacy_ref` 的原因'},
];

export const B_CODES = {
  'B-01': {level: 'ERROR', title: 'module.baseline 格式錯誤（不是欄位對應、欄位值不在允許值內、decided_at 不是 UTC 時間）'},
  'B-02': {level: 'ERROR', title: '已切換（CUTOVER_DONE）但缺少 work_item、decided_by、decided_at，或 ref 與 note 都空白'},
  'B-03': {level: 'WARN', title: '已切換但 legacy_ref 與 note 都空白，日後無法取回舊程式的行為'},
  'B-04': {level: 'WARN', title: '基準權威已是 APPROVED_BASELINE，卻又開了 MIGRATION 或 RETROFIT_VERIFY 的 Work Item（切換後的差異應走 CHANGE）'},
  'B-05': {level: 'ERROR', title: 'authority 與 cutover.status 互相矛盾（LEGACY 必須是 PENDING；APPROVED_BASELINE 必須是 NOT_APPLICABLE 或 CUTOVER_DONE）'},
  'B-06': {level: 'WARN', title: '切換後 verification/comparison.md 與切換 commit（cutover.ref）的內容不同；切換後比對紀錄凍結，差異請走 CHANGE'},
};

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const blank = v => v === undefined || v === null || String(v).trim() === '';
const getIn = (o, p) => p.reduce((x, k) => (isObj(x) && k in x ? x[k] : undefined), o);
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** manifest 的 module.baseline；沒有（5.14.0 之前建立的 Module）時為 undefined */
export const readBaseline = manifest => manifest?.module?.baseline;

/**
 * B-01～B-06 與 G-18。dir：Module 資料夾；manifest：已解析的 manifest；root：專案根目錄（版控比對用，可省略）；
 * gitEnabled 為 false 時不比對 comparison.md（B-06）。
 * 回傳 {findings, gate}；gate.closing 為 true 時，computeGate 另要求本 Work Item 的 G-08 不是 BLOCKED。
 */
export function baselineChecks({dir, manifest, gitEnabled = true, cache}) {
  const findings = [];
  const F = 'manifest.yaml';
  const add = (code, message) => findings.push({level: B_CODES[code].level, code, file: F, line: null, id: null, message});
  const gate = (state, reasons, closing = false) => ({id: 'G-18', name: '基準切換（Legacy → Approved Baseline）', state, reasons, closing});
  const b = readBaseline(manifest);
  if (b === undefined) return {findings, gate: gate('NOT_APPLICABLE', ['manifest 沒有 module.baseline（5.14.0 之前建立的 Module）；需要切換基準時由 baseline-cutover.mjs apply 寫入'])};
  if (!isObj(b)) { add('B-01', 'module.baseline 必須是欄位對應（mapping）'); return {findings, gate: gate('BLOCKED', ['module.baseline 格式錯誤（B-01）'])}; }

  for (const f of BASELINE_FIELDS) {
    const v = getIn(b, f.path);
    if (f.enum) {
      if (v === undefined) add('B-01', `module.baseline.${f.name} 缺少`);
      else if (blank(v) && f.nullable) continue;
      else if (!f.enum.includes(v)) add('B-01', `module.baseline.${f.name} 的值「${v}」不在允許值內：${f.enum.join('、')}`);
    } else if (v === undefined) add('B-01', `module.baseline.${f.name} 缺少（沒有內容填 null）`);
  }
  const c = isObj(b.cutover) ? b.cutover : {};
  if (!isObj(b.cutover) && b.cutover !== undefined) add('B-01', 'module.baseline.cutover 必須是欄位對應（mapping）');
  if (!blank(c.decided_at) && !UTC.test(String(c.decided_at))) add('B-01', `module.baseline.cutover.decided_at「${c.decided_at}」不是 UTC 時間（YYYY-MM-DDTHH:MM:SSZ）`);

  const auth = b.authority, status = c.status;
  const consistent = (auth === 'LEGACY' && status === 'PENDING') || (auth === 'APPROVED_BASELINE' && ['NOT_APPLICABLE', 'CUTOVER_DONE'].includes(status));
  if (AUTHORITY.includes(auth) && CUTOVER_STATUS.includes(status) && !consistent)
    add('B-05', `authority ${auth} 與 cutover.status ${status} 矛盾；切換請用 baseline-cutover.mjs apply，不要手動只改其中一個`);

  const wi = manifest?.work_item || {};
  const done = status === 'CUTOVER_DONE';
  let closing = false;
  if (done) {
    const miss = [];
    if (blank(c.work_item)) miss.push('work_item');
    if (blank(c.decided_by)) miss.push('decided_by');
    if (blank(c.decided_at)) miss.push('decided_at');
    if (blank(c.ref) && blank(c.note)) miss.push('ref（沒有版控時改在 note 說明）');
    if (miss.length) add('B-02', `已切換但缺少：${miss.join('、')}`);
    if (blank(c.legacy_ref) && blank(c.note)) add('B-03', '已切換但 legacy_ref 與 note 都空白；請填舊程式的 commit 或 tag，沒有時在 note 說明原因');
    closing = !blank(c.work_item) && c.work_item === wi.id;
    const migrating = wi.type === 'MIGRATION' || (wi.intents ?? []).includes('RETROFIT_VERIFY');
    if (auth === 'APPROVED_BASELINE' && migrating && !closing)
      add('B-04', `基準權威已於 ${c.work_item ?? '（未填）'} 切換為 APPROVED_BASELINE，本 Work Item（${wi.id ?? '未填'}）卻是 ${wi.type === 'MIGRATION' ? 'MIGRATION' : 'RETROFIT_VERIFY'}；切換後的行為差異請改開 CHANGE，並在 trigger 引用 LB-* 與 legacy_ref`);
    if (gitEnabled && dir && !blank(c.ref)) {
      const changed = comparisonChanged(dir, String(c.ref), cache);
      if (changed) add('B-06', `${COMPARISON_FILE} 與切換 commit ${String(c.ref).slice(0, 12)} 的內容不同；切換後比對紀錄凍結，請還原或改走 CHANGE`);
    }
  }

  const errors = findings.filter(f => f.level === 'ERROR'), warns = findings.filter(f => f.level === 'WARN');
  if (errors.length) return {findings, gate: gate('BLOCKED', errors.map(f => `${f.code} ${f.message}`), closing)};
  if (warns.length) return {findings, gate: gate('HUMAN', warns.map(f => `${f.code} ${f.message}`), closing)};
  if (!done) return {findings, gate: gate(auth === 'LEGACY' ? 'PASS' : 'NOT_APPLICABLE', [auth === 'LEGACY' ? '尚未切換：比對基準仍是 Legacy（MIGRATION／RETROFIT_VERIFY 流程）' : '沒有 Legacy 基準（NEW Module）'])};
  return {findings, gate: gate('PASS', [`已於 ${c.decided_at} 由 ${c.decided_by} 切換為 APPROVED_BASELINE（${c.work_item}、舊程式 ${blank(c.legacy_ref) ? '未記錄' : c.legacy_ref}${c.legacy_disposition ? `、${c.legacy_disposition}` : ''}）`], closing)};
}

// 目前工作目錄的 comparison.md 與 ref 時的內容是否不同；任一邊不存在、沒有版控或 ref 無法解析時視為沒有差異
function comparisonChanged(dir, ref, cache) {
  const p = path.join(dir, COMPARISON_FILE);
  if (!fs.existsSync(p)) return false;
  let real;
  try { real = fs.realpathSync(dir); } catch { return false; }
  const top = git(real, ['rev-parse', '--show-toplevel'], cache);
  if (!top) return false;
  let topReal;
  try { topReal = fs.realpathSync(top.trim()); } catch { return false; }
  const rel = path.relative(topReal, real).split(path.sep).join('/');
  const then = git(topReal, ['show', `${ref}:${rel ? `${rel}/` : ''}${COMPARISON_FILE}`], cache);
  if (then === null) return false;
  const norm = s => String(s).replace(/^﻿/, '').replace(/\r\n/g, '\n').trimEnd();
  return norm(then) !== norm(fs.readFileSync(p, 'utf8'));
}

// ---------- manifest 寫入（只改 module.baseline） ----------
const q = v => (v === null || v === undefined ? 'null' : `"${String(v).replace(/"/g, "'").replace(/[\r\n]+/g, ' ')}"`);
const enumOrNull = v => (v === null || v === undefined ? 'null' : String(v));

/** module.baseline 的 YAML 文字（縮排 2，接在 module: 底下） */
export function baselineYaml(b) {
  const c = b.cutover || {};
  return [
    '  baseline:',
    `    authority: ${b.authority}`,
    '    cutover:',
    `      status: ${c.status}`,
    `      work_item: ${q(c.work_item)}`,
    `      decided_by: ${q(c.decided_by)}`,
    `      decided_at: ${q(c.decided_at)}`,
    `      ref: ${q(c.ref)}`,
    `      legacy_ref: ${q(c.legacy_ref)}`,
    `      legacy_disposition: ${enumOrNull(c.legacy_disposition)}`,
    `      note: ${q(c.note)}`,
  ].join('\n');
}

/** 把 module.baseline 寫進 manifest 文字：已有就取代整個區塊，沒有就接在 module: 區塊最後；其餘文字（含註解）不動 */
export function setBaselineText(text, b) {
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const indentOf = l => l.length - l.trimStart().length;
  const isContent = l => l.trim() !== '' && !l.trim().startsWith('#');
  const mi = lines.findIndex(l => /^module:\s*(#.*)?$/.test(l));
  if (mi < 0) throw new Error('manifest.yaml 找不到最上層的 module:');
  let end = lines.length;
  for (let i = mi + 1; i < lines.length; i++) if (isContent(lines[i]) && indentOf(lines[i]) === 0) { end = i; break; }
  // module 區塊最後一行實際內容（略過結尾的空白行與註解，它們屬於下一個區塊）
  let last = mi;
  for (let i = mi + 1; i < end; i++) if (isContent(lines[i])) last = i;
  const bi = lines.slice(mi + 1, end).findIndex(l => /^ {2}baseline:\s*(#.*)?$/.test(l));
  const block = baselineYaml(b).split('\n');
  if (bi >= 0) {
    const start = mi + 1 + bi;
    let stop = start + 1;
    while (stop < end && (indentOf(lines[stop]) > 2 || lines[stop].trim() === '' || (lines[stop].trim().startsWith('#') && indentOf(lines[stop]) > 2))) stop++;
    while (stop > start + 1 && lines[stop - 1].trim() === '') stop--; // 區塊後的空白行保留
    lines.splice(start, stop - start, ...block);
  } else lines.splice(last + 1, 0, ...block);
  return lines.join(nl);
}

// ---------- 專案掃描 ----------
function modulesOf(project) {
  const mdir = path.join(project, 'modules');
  if (!fs.existsSync(mdir)) return [];
  return fs.readdirSync(mdir, {withFileTypes: true}).filter(e => e.isDirectory() && fs.existsSync(path.join(mdir, e.name, 'manifest.yaml'))).map(e => e.name).sort();
}

async function loadCheck() { return import('./module-check.mjs'); }

/** 各 Module 的基準狀態：{module, authority, status, work_item, legacy_ref, disposition, decided_at, decided_by, origin, wi, fatal?} */
export async function statusOf(project) {
  const {parseYaml} = await loadCheck();
  return modulesOf(project).map(name => {
    try {
      const m = parseYaml(fs.readFileSync(path.join(project, 'modules', name, 'manifest.yaml'), 'utf8'));
      const b = readBaseline(m), c = isObj(b?.cutover) ? b.cutover : {};
      return {module: name, origin: m?.module?.origin ?? null, wi: m?.work_item?.id ?? null, declared: b !== undefined, authority: b?.authority ?? null, status: c.status ?? null,
        work_item: c.work_item ?? null, decided_by: c.decided_by ?? null, decided_at: c.decided_at ?? null, ref: c.ref ?? null, legacy_ref: c.legacy_ref ?? null, disposition: c.legacy_disposition ?? null, note: c.note ?? null};
    } catch (e) { return {module: name, fatal: e.message}; }
  });
}

const projectHead = (project) => { const out = git(project, ['rev-parse', 'HEAD']); return out ? out.trim() : null; };
const dirty = project => { const out = git(project, ['status', '--porcelain']); return !!(out && out.trim()); };
const resolves = (project, ref) => !!git(project, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);

/**
 * 切換預覽：每個目標 Module 回傳 {module, ok, problems, human, next}。
 * 前置條件：module.baseline 是 LEGACY／PENDING（5.14.0 之前建立、origin 為 MIGRATION 的 Module 視為 LEGACY／PENDING），
 * 且目前 Work Item 為 MIGRATION 或 RETROFIT_VERIFY、G-08 為 PASS 或 HUMAN（HUMAN 時必須在 note 寫明 Human 的決策）。
 */
export async function planCutover(project, targets, {by, legacyRef, disposition, note, now = new Date()} = {}) {
  const {checkModule, parseYaml} = await loadCheck();
  const {createRunCache} = await import('./run-cache.mjs');
  const head = projectHead(project);
  const out = [];
  for (const name of targets) {
    const dir = path.join(project, 'modules', name), problems = [];
    let human = false, next = null;
    try {
      const m = parseYaml(fs.readFileSync(path.join(dir, 'manifest.yaml'), 'utf8'));
      const b = readBaseline(m);
      const implicit = b === undefined && m?.module?.origin === 'MIGRATION';
      if (b === undefined && !implicit) problems.push('沒有 module.baseline，且 module.origin 不是 MIGRATION（沒有 Legacy 可切換）');
      else if (b !== undefined && !(b.authority === 'LEGACY' && b.cutover?.status === 'PENDING')) problems.push(`基準權威已是 ${b.authority}（${b.cutover?.status}），不需要或不能再切換`);
      const wi = m?.work_item || {};
      if (!(wi.type === 'MIGRATION' || (wi.intents ?? []).includes('RETROFIT_VERIFY'))) problems.push(`目前的 Work Item（${wi.id ?? '未填'}）不是 MIGRATION 或 RETROFIT_VERIFY；切換發生在最後一次移轉驗證結案之後，請在該 Work Item 仍是目前 Work Item 時切換`);
      const r = checkModule(dir, {project, gate: true, rerunHooks: false, cache: createRunCache()});
      const g08 = r.gate?.gates.find(g => g.id === 'G-08');
      if (!g08 || g08.state === 'NOT_APPLICABLE') problems.push('G-08 不適用；沒有 Legacy 行為與結果比對可作為切換依據');
      else if (g08.state === 'BLOCKED') problems.push(`G-08 阻擋：${g08.reasons.join('；')}`);
      else if (g08.state === 'HUMAN') { human = true; if (blank(note)) problems.push(`G-08 待 Human 確認（${g08.reasons.join('；')}）；切換時必須用 --note 寫明 Human 的決策`); }
      if (blank(by)) problems.push('缺少 --by（決定切換的 Human）');
      if (blank(legacyRef) && blank(note)) problems.push('缺少 --legacy-ref（舊程式的 commit 或 tag）；沒有時用 --note 說明原因');
      if (disposition !== undefined && disposition !== null && !DISPOSITION.includes(disposition)) problems.push(`--legacy-disposition 必須是 ${DISPOSITION.join('、')}`);
      if (!problems.length) next = {
        authority: 'APPROVED_BASELINE',
        cutover: {status: 'CUTOVER_DONE', work_item: wi.id, decided_by: by, decided_at: now.toISOString().replace(/\.\d+Z$/, 'Z'), ref: head, legacy_ref: blank(legacyRef) ? null : legacyRef,
          legacy_disposition: disposition ?? null, note: blank(note) ? null : note},
      };
      if (next && head === null && blank(note)) problems.push('專案沒有 git 版控，cutover.ref 會是 null；請用 --note 說明');
    } catch (e) { problems.push(`無法讀取：${e.message}`); }
    out.push({module: name, ok: !problems.length, problems, human, next});
  }
  return out;
}

/** 寫入（全部通過才寫；任何一個 Module 失敗就一個都不寫）。回傳 {written, plans} */
export async function applyCutover(project, targets, opts) {
  const plans = await planCutover(project, targets, opts);
  if (plans.some(p => !p.ok)) return {written: [], plans};
  const originals = new Map();
  try {
    for (const p of plans) {
      const f = path.join(project, 'modules', p.module, 'manifest.yaml');
      const text = fs.readFileSync(f, 'utf8');
      originals.set(f, text);
      fs.writeFileSync(f, setBaselineText(text, p.next));
    }
  } catch (e) {
    for (const [f, text] of originals) fs.writeFileSync(f, text); // 部分失敗時還原
    throw e;
  }
  return {written: plans.map(p => p.module), plans};
}

// ---------- CLI ----------
const USAGE = `用法：
  node baseline-cutover.mjs status <project> [--json]
  node baseline-cutover.mjs plan <project> (--module <id> | --all) --by <Human> [--legacy-ref <commit|tag>] [--legacy-disposition RETIRED|KEPT] [--note <說明>]
  node baseline-cutover.mjs apply <project> (--module <id> | --all) --by <Human> [--legacy-ref ...] [--legacy-disposition ...] [--note ...] [--yes]
基準切換：把 Module 的比對基準權威由 LEGACY 改為 APPROVED_BASELINE，只寫 manifest.yaml 的 module.baseline。
--all 只處理目前基準仍是 LEGACY／PENDING 的 Module；全部通過前置條件才寫入，任何一個不通過就一個都不寫。
寫入前詢問 [y/N]；--yes 或環境變數 ADF_YES=1 略過。
Exit code：0 完成；1 前置條件不符或未確認；2 參數錯誤或找不到專案`;

const flag = (argv, n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const ask = prompt => new Promise(resolve => {
  const rl = readline.createInterface({input: process.stdin, output: process.stdout});
  rl.question(prompt, a => { rl.close(); resolve(/^y(es)?$/i.test(a.trim())); });
  rl.on('close', () => resolve(false));
});

async function main(argv) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); return argv.length ? 0 : 2; }
  const [cmd, project] = argv;
  if (!['status', 'plan', 'apply'].includes(cmd)) { console.error(USAGE); return 2; }
  if (!project || !fs.existsSync(path.join(project, 'modules'))) { console.error('找不到專案資料夾或 modules/'); return 2; }
  const json = argv.includes('--json');
  const rows = await statusOf(project);
  if (cmd === 'status') {
    const total = rows.filter(r => !r.fatal).length, done = rows.filter(r => r.status === 'CUTOVER_DONE').length, pending = rows.filter(r => r.status === 'PENDING').length;
    if (json) console.log(JSON.stringify({tool: 'adf-baseline-cutover', format: 1, total, cutover_done: done, pending, modules: rows}, null, 2));
    else {
      console.log(`基準切換：已切換 ${done}／${total}（尚未切換 ${pending}）`);
      for (const r of rows) console.log(r.fatal ? `- ${r.module}  無法讀取：${r.fatal}` : `- ${r.module}  ${r.declared ? `${r.authority} / ${r.status}` : '（沒有 module.baseline）'}${r.status === 'CUTOVER_DONE' ? `  ${r.decided_at} ${r.decided_by}  legacy_ref=${r.legacy_ref ?? '—'}${r.disposition ? ` ${r.disposition}` : ''}` : ''}`);
    }
    return 0;
  }
  const all = argv.includes('--all'), one = flag(argv, '--module');
  if (!all && !one) { console.error('請指定 --module <id> 或 --all'); return 2; }
  const targets = all ? rows.filter(r => !r.fatal && (r.authority === 'LEGACY' || (!r.declared && r.origin === 'MIGRATION')) && r.status !== 'CUTOVER_DONE').map(r => r.module) : [one];
  if (!targets.length) { console.log('沒有基準仍是 LEGACY 的 Module，不需要切換'); return 0; }
  for (const t of targets) if (!fs.existsSync(path.join(project, 'modules', t, 'manifest.yaml'))) { console.error(`找不到 Module：${t}`); return 2; }
  const opts = {by: flag(argv, '--by'), legacyRef: flag(argv, '--legacy-ref'), disposition: flag(argv, '--legacy-disposition'), note: flag(argv, '--note')};
  const plans = await planCutover(project, targets, opts);
  console.log(`基準切換${cmd === 'plan' ? '預覽' : ''}：${targets.length} 個 Module`);
  for (const p of plans) {
    console.log(`- ${p.module}  ${p.ok ? `可切換${p.human ? '（G-08 待 Human 確認，已附 note）' : ''}` : '不可切換'}`);
    for (const x of p.problems) console.log(`    · ${x}`);
    if (p.next?.cutover.legacy_ref && !resolves(project, p.next.cutover.legacy_ref)) console.log(`    · 提醒：legacy_ref「${p.next.cutover.legacy_ref}」無法在本專案版控中解析（舊程式在其他 repo 時是正常的）`);
  }
  if (plans.some(p => p.next) && dirty(project)) console.log('提醒：工作樹有未提交的變更，cutover.ref 記錄的是目前 HEAD；建議先提交再切換');
  if (plans.some(p => !p.ok)) { console.log('有 Module 不符合前置條件，一個都不寫入'); return 1; }
  if (cmd === 'plan') return 0;
  if (!(argv.includes('--yes') || process.env.ADF_YES === '1')) {
    if (!(await ask(`確認把上列 Module 的基準權威改為 APPROVED_BASELINE（舊程式不再是比對基準）？[y/N] `))) { console.log('未確認，沒有寫入'); return 1; }
  }
  const r = await applyCutover(project, targets, opts);
  console.log(`已寫入 ${r.written.length} 個 Module 的 module.baseline：${r.written.join('、')}`);
  console.log('下一步：提交 manifest.yaml；之後的行為差異請開 CHANGE（comparison.md 已凍結）。');
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then(c => { process.exitCode = c; }, e => { console.error(`無法執行：${e.message}`); process.exitCode = 2; });
