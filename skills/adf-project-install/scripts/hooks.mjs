#!/usr/bin/env node
// ADF 專案自訂 Hook：讀取專案 standards/hooks.md，在指定的階段前後執行專案的檢查腳本或要求執行流程，
// 並把結果記錄在 Module 的 verification/hooks.md。規則依共用規範 core/module-format.md（第 8 節）。
// 用法：
//   node hooks.mjs list   <project> [--module <module-dir>] [--json]
//   node hooks.mjs run    <project> --module <module-dir> (--at <插入點> | --all) [--json]
//   node hooks.mjs record <project> --module <module-dir> --hook <HK-*> --result <結果> --evidence <說明> [--approval <核准人與理由>]
//   node hooks.mjs sample <project> [HK-*,...|--all] [--dry-run] [--yes] [--json]
// run 的 exit code：0 必要 Hook 全部通過；1 有必要 Hook 未通過；3 有流程型 Hook 待執行或記錄；2 工具無法執行
// 安全：只執行 hooks.md 登記、位於專案內的腳本；不經過 shell 字串，參數只允許安全字元。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {git, memo, createRunCache} from './run-cache.mjs';
import {fileURLToPath} from 'node:url';
import {tables, parseYaml} from './module-check.mjs';
import {skillHash} from './project.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(here, '../references/resources.json'), 'utf8')).version;
export const SAMPLE_DIR = path.join(here, '../assets/hooks');
export const HOOKS_FILE = 'standards/hooks.md';
export const RECORD_FILE = 'verification/hooks.md';
const LOG_DIR = '.adf/hook-logs';

// ---------- 插入點（core/module-format.md 8.2） ----------
// 階段 → manifest status 路徑（相對於 status）；development 需 backend 與 frontend 都完成
export const STAGES = {
  analysis: ['analysis'],
  specification: ['specification'],
  standards: ['standards'],
  prototype: ['prototype'],
  design: ['design'],
  development: ['development.backend', 'development.frontend'],
  'development.backend': ['development.backend'],
  'development.frontend': ['development.frontend'],
  test_generation: ['verification.test_generation'],
  execution: ['verification.execution'],
  security: ['verification.security'],
  legacy_baseline: ['verification.legacy_baseline'],
  normalization: ['verification.normalization'],
  comparison: ['verification.comparison'],
  traceability: ['verification.traceability'],
  acceptance: ['verification.acceptance'],
};
export const POSITIONS = [...Object.keys(STAGES).flatMap(s => [`before:${s}`, `after:${s}`]), 'before:completion'];
const WORK_TYPES = ['NEW', 'CHANGE', 'MIGRATION'];
export const RESULTS = ['PASS', 'FAIL', 'ERROR', 'WAIVED', 'NOT_RUN', 'NOT_APPLICABLE'];
const OK_RESULTS = ['PASS', 'WAIVED', 'NOT_APPLICABLE'];
const ID = /^HK-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const ARG = /^[A-Za-z0-9._/:=@+,-]+$/;
const EXTS = ['.mjs', '.js', '.bat', '.cmd', '.ps1', '.sh'];
const DEFAULT_TIMEOUT = 600;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const blank = v => v === undefined || v === '' || v === '—' || v === '-';
const toPosix = p => p.split(path.sep).join('/');
const fail = message => { throw new Error(message); };

/** 階段狀態：done、pending、not_applicable（manifest 的 status） */
export function stageState(manifest, stage) {
  const st = manifest?.status;
  const vals = (STAGES[stage] || []).map(p => {
    const v = p.split('.').reduce((o, k) => (isObj(o) ? o[k] : undefined), st);
    return isObj(v) ? v.status : v;
  });
  if (!vals.length) return 'pending';
  if (vals.every(v => v === 'not_applicable')) return 'not_applicable';
  if (vals.every(v => ['done', 'passed', 'not_applicable'].includes(v))) return 'done';
  return 'pending';
}
const stageOf = pos => pos.split(':')[1];

// ---------- 路徑安全 ----------
/** 專案內的相對路徑；拒絕絕對路徑、..、以及任何一層是 symlink */
export function safeInside(root, rel) {
  if (typeof rel !== 'string' || !rel || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.split(/[\\/]/).includes('..')) return null;
  const p = path.resolve(root, rel);
  if (p !== root && !p.startsWith(root + path.sep)) return null;
  let cur = root;
  for (const part of path.relative(root, p).split(path.sep).filter(Boolean)) {
    cur = path.join(cur, part);
    try { if (fs.lstatSync(cur).isSymbolicLink()) return null; } catch { break; }
  }
  return p;
}

// ---------- 表格 ----------
function headMap(head, spec) {
  const names = head.map(norm), pos = {}, used = new Set();
  for (const [k, list] of Object.entries(spec)) {
    const want = list.map(norm);
    const i = names.findIndex((n, j) => !used.has(j) && want.includes(n));
    if (i >= 0) { pos[k] = i; used.add(i); }
  }
  return pos;
}
const HOOK_COLS = {
  hook: ['Hook'], position: ['位置', 'Position'], enabled: ['啟用', 'Enabled'], required: ['必要', 'Required'],
  applies: ['適用', 'Applies'], desc: ['說明', 'Description'], flow: ['流程', 'Flow'],
  win: ['Windows 指令', 'Windows'], unix: ['Unix 指令', 'Unix'], cmd: ['指令', 'Command'],
  timeout: ['逾時', 'Timeout'], standard: ['Standard', '規範'],
};
const HOOK_REQUIRED = ['hook', 'position', 'enabled', 'required', 'applies', 'desc'];
const REC_COLS = {
  wi: ['Work Item'], hook: ['Hook'], position: ['位置', 'Position'], result: ['Result', '結果'], commit: ['Commit'],
  time: ['時間', 'Time'], by: ['執行者', 'By'], evidence: ['Evidence', '證據'], approval: ['核准', 'Approval'],
};
const REC_HEAD = ['Work Item', 'Hook', '位置', 'Result', 'Commit', '時間', '執行者', 'Evidence', '核准'];

function frontmatter(text) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const map = new Map();
  if (fm) {
    for (const line of fm[1].split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i <= 0) continue;
      const k = line.slice(0, i).trim();
      if (!map.has(k)) map.set(k, line.slice(i + 1).trim().replace(/^['"]|['"]$/g, ''));
    }
  }
  return {get: k => map.get(k)};
}

/** 指令欄：腳本路徑與固定參數 */
export function parseCommand(cell) {
  if (blank(cell)) return null;
  const [script, ...args] = String(cell).trim().split(/\s+/);
  return {script: script.replace(/\\/g, '/'), args};
}

/** 解析 hooks.md 文字；problems 為格式問題（H-01～H-03），檔案存在性需另給 root */
export function parseHooks(text, root = null) {
  const out = {status: '', hooks: [], problems: []};
  const P = (code, line, id, message) => out.problems.push({code, line, id, message});
  text = String(text ?? '').replace(/^﻿/, '');
  out.status = frontmatter(text).get('status') || '';
  const t = tables(text).find(x => { const p = headMap(x.head, HOOK_COLS); return 'hook' in p && 'position' in p; });
  if (!t) { P('H-01', null, null, '找不到「Hook 清單」表格（需要 Hook、位置欄位）'); return out; }
  const pos = headMap(t.head, HOOK_COLS);
  for (const k of HOOK_REQUIRED) if (!(k in pos)) P('H-01', t.line, null, `「Hook 清單」缺少必要欄位「${HOOK_COLS[k][0]}」`);
  const seen = new Set();
  for (const r of t.rows) {
    if (r.cells.length !== t.head.length) { P('H-01', r.line, null, `欄數 ${r.cells.length} 與標題列 ${t.head.length} 不同`); continue; }
    const v = k => (k in pos ? r.cells[pos[k]] : '');
    const id = v('hook');
    if (!ID.test(id)) { P('H-01', r.line, id || null, `「${id || '（空白）'}」不是有效的 Hook ID（HK-<名稱>-<nn>）`); continue; }
    if (seen.has(id)) { P('H-01', r.line, id, `${id} 重複登記`); continue; }
    seen.add(id);
    const h = {id, line: r.line, position: v('position'), enabled: v('enabled'), required: v('required'), applies: new Set(), desc: v('desc'),
      flow: blank(v('flow')) ? null : v('flow'), cmd: {common: parseCommand(v('cmd')), win: parseCommand(v('win')), unix: parseCommand(v('unix'))},
      timeout: DEFAULT_TIMEOUT, standard: blank(v('standard')) ? null : v('standard')};
    if (!POSITIONS.includes(h.position)) P('H-01', r.line, id, `插入點「${h.position || '（空白）'}」不在允許清單（見 core/module-format.md）`);
    for (const k of ['enabled', 'required']) if (!['Y', 'N'].includes(h[k])) P('H-01', r.line, id, `「${HOOK_COLS[k][0]}」只能是 Y 或 N（目前：${h[k] || '（空白）'}）`);
    h.enabled = h.enabled === 'Y'; h.required = h.required === 'Y';
    for (const a of String(v('applies')).split(/[\s,，、]+/).filter(Boolean)) {
      if (a === '全部' || a.toUpperCase() === 'ALL') WORK_TYPES.forEach(w => h.applies.add(w));
      else if (WORK_TYPES.includes(a)) h.applies.add(a);
      else P('H-01', r.line, id, `「適用」的「${a}」不在允許值內：NEW、CHANGE、MIGRATION、全部`);
    }
    if (!h.applies.size) P('H-01', r.line, id, '「適用」不可空白');
    if (!blank(v('timeout'))) {
      const n = Number(v('timeout'));
      if (!Number.isInteger(n) || n < 1 || n > 86400) P('H-01', r.line, id, `「逾時」必須是 1～86400 的整數秒（目前：${v('timeout')}）`);
      else h.timeout = n;
    }
    const cmds = Object.values(h.cmd).filter(Boolean);
    h.type = cmds.length ? 'command' : 'flow';
    if (h.type === 'flow' && !h.flow) P('H-02', r.line, id, '流程型 Hook（三個指令欄都空白）必須填「流程」');
    for (const c of cmds) {
      const ext = path.extname(c.script).toLowerCase();
      if (!EXTS.includes(ext)) P('H-01', r.line, id, `不支援的腳本類型「${c.script}」（允許：${EXTS.join('、')}）`);
      for (const a of c.args) if (!ARG.test(a)) P('H-01', r.line, id, `參數「${a}」含有不允許的字元（只允許英數與 . _ / : = @ + , -）`);
      if (root) {
        const p = safeInside(root, c.script);
        if (!p) P('H-03', r.line, id, `腳本路徑「${c.script}」必須在專案內，且不可含 .. 或 symlink`);
        else if (!fs.existsSync(p) || !fs.statSync(p).isFile()) P('H-03', r.line, id, `找不到腳本「${c.script}」`);
      }
    }
    if (h.flow && root) {
      const p = safeInside(path.join(root, 'standards'), h.flow);
      if (!p || !fs.existsSync(p)) P('H-02', r.line, id, `找不到流程檔 standards/${h.flow}`);
    }
    out.hooks.push(h);
  }
  return out;
}

/** 讀取專案的 hooks.md：exists、active（APPROVED）、hooks、problems */
export function loadHooks(root) {
  const file = path.join(root, HOOKS_FILE);
  if (!fs.existsSync(file)) return {exists: false, active: false, status: null, hooks: [], problems: []};
  const parsed = parseHooks(fs.readFileSync(file, 'utf8'), root);
  return {exists: true, active: parsed.status === 'APPROVED', ...parsed};
}

// ---------- 執行紀錄 ----------
export function readRecords(moduleDir) {
  const file = path.join(moduleDir, RECORD_FILE);
  if (!fs.existsSync(file)) return [];
  const t = tables(fs.readFileSync(file, 'utf8')).find(x => { const p = headMap(x.head, REC_COLS); return 'wi' in p && 'hook' in p && 'result' in p; });
  if (!t) return [];
  const pos = headMap(t.head, REC_COLS);
  return t.rows.filter(r => r.cells.length === t.head.length).map(r => {
    const row = {line: r.line};
    for (const k of Object.keys(REC_COLS)) row[k] = k in pos ? r.cells[pos[k]] : '';
    return row;
  });
}
const cell = s => String(s ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim() || '—';
export function appendRecord(moduleDir, rec) {
  const file = path.join(moduleDir, RECORD_FILE);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, `# Hook 執行紀錄\n\n> 由 \`hooks.mjs\` 寫入；只新增、不修改既有列。同一 Work Item、同一 Hook 以最後一列為準。\n> 指令型 Hook 的列只能由 \`hooks.mjs\` 寫入；流程型 Hook 以 \`hooks.mjs record\` 記錄。\n\n## Hook 執行紀錄\n\n| ${REC_HEAD.join(' | ')} |\n|${REC_HEAD.map(() => '---').join('|')}|\n`);
  }
  let text = fs.readFileSync(file, 'utf8');
  if (!text.endsWith('\n')) text += '\n';
  const line = `| ${[rec.wi, rec.hook, rec.position, rec.result, rec.commit, rec.time, rec.by, rec.evidence, rec.approval].map(cell).join(' | ')} |\n`;
  fs.writeFileSync(file, text + line);
}
export const lastRecord = (records, wi, hook) => [...records].reverse().find(r => r.wi === wi && r.hook === hook) || null;

// ---------- git：run-cache.mjs 的 git()；cache 只在不會寫檔的檢查（hookChecks 不重新執行時）傳入 ----------
/** HEAD 與工作目錄是否有未提交修改（不計 Hook 紀錄與 log） */
export function gitState(root, moduleDir, cache) {
  const top = git(root, ['rev-parse', '--show-toplevel'], cache)?.trim();
  if (!top) return null;
  const realTop = fs.realpathSync(top);
  const head = git(top, ['rev-parse', 'HEAD'], cache)?.trim() || null;
  const ignore = [toPosix(path.relative(realTop, path.join(fs.realpathSync(moduleDir), RECORD_FILE))), toPosix(path.relative(realTop, path.join(fs.realpathSync(root), LOG_DIR))) + '/'];
  const dirty = (git(top, ['status', '--porcelain', '--untracked-files=all'], cache) || '').split('\n').filter(Boolean)
    .map(l => l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop())
    .some(p => !ignore.some(x => p === x || (x.endsWith('/') && p.startsWith(x))));
  return {top: realTop, head, dirty, commit: head ? head + (dirty ? '+dirty' : '') : null};
}
/** base_ref 到工作目錄的異動檔案（相對於專案根目錄）；沒有版控或 base_ref 時為 null */
export function changedFiles(root, base, cache) {
  if (!base) return null;
  const top = git(root, ['rev-parse', '--show-toplevel'], cache)?.trim();
  if (!top || git(top, ['cat-file', '-e', `${base}^{commit}`], cache) === null) return null;
  const realTop = fs.realpathSync(top), realRoot = fs.realpathSync(root);
  const list = [...(git(top, ['-c', 'core.quotepath=off', 'diff', '--name-only', '--no-renames', base], cache) || '').split('\n'), ...(git(top, ['-c', 'core.quotepath=off', 'ls-files', '--others', '--exclude-standard'], cache) || '').split('\n')].filter(Boolean);
  const out = new Set();
  for (const f of list) {
    const rel = path.relative(realRoot, path.join(realTop, f));
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) out.add(toPosix(rel));
  }
  return [...out].sort();
}
/** base_ref 時的檔案內容（相對於專案根目錄）；不存在時為 null */
export function fileAtBase(root, base, rel, cache) {
  if (!base) return undefined;
  const top = git(root, ['rev-parse', '--show-toplevel'], cache)?.trim();
  if (!top) return undefined;
  const p = toPosix(path.relative(fs.realpathSync(top), path.join(fs.realpathSync(root), rel)));
  if (git(top, ['cat-file', '-e', `${base}^{commit}`], cache) === null) return undefined;
  return git(top, ['show', `${base}:${p}`], cache);
}

// ---------- 流程型 Hook 通過後，程式是否又變更 ----------
const NOT_CODE = /^(?:modules|standards|\.adf|\.claude|\.agents)\/|\.md$|^skills-lock\.json$/i;
/** base_ref 起異動的程式檔 → 內容雜湊（換行統一為 LF，換作業系統取出仍相同）；沒有版控或 base_ref 時為 null */
export function codeState(root, base, cache) {
  if (!base) return null;
  return memo(cache, 'codeState', `${root}\0${base}`, () => {
    const list = changedFiles(root, base, cache);
    if (!list) return null;
    const out = {};
    for (const f of list) {
      if (NOT_CODE.test(f)) continue;
      const p = path.join(root, f);
      try {
        if (!fs.lstatSync(p).isFile()) { out[f] = 'other'; continue; }
        out[f] = crypto.createHash('sha256').update(fs.readFileSync(p).toString('latin1').replace(/\r\n/g, '\n'), 'latin1').digest('hex').slice(0, 16);
      } catch { out[f] = 'deleted'; }
    }
    return out;
  });
}
const codeFile = (root, wi, hook) => path.join(root, LOG_DIR, safeName(wi), `${safeName(hook)}.code.json`);
function saveCodeState(root, base, rec) {
  const p = codeFile(root, rec.wi, rec.hook), files = codeState(root, base);
  if (!files) { fs.rmSync(p, {force: true}); return; }
  fs.mkdirSync(path.dirname(p), {recursive: true});
  fs.writeFileSync(p, JSON.stringify({format: 1, time: rec.time, base, files}, null, 1) + '\n');
}
const FROM_CODE = Object.keys(STAGES).slice(Object.keys(STAGES).indexOf('development'));
/**
 * 流程型 Hook 最後一次記錄後又變更的程式檔。開始開發以前的插入點與程式無關，固定為 []；
 * 只完成一端的 after:development.backend／frontend 不計之後新增的檔案（另一端還在開發）。
 * 沒有當時的程式狀態（舊版紀錄、沒有版控）時為 null，表示無法判斷。
 */
export function changedAfter(root, base, hook, last, cache) {
  const [when, stage] = hook.position.split(':');
  if (!(stage === 'completion' || (FROM_CODE.includes(stage) && !(when === 'before' && stage.startsWith('development'))))) return [];
  let old;
  try { old = JSON.parse(fs.readFileSync(codeFile(root, last.wi, hook.id), 'utf8')); } catch { return null; }
  const cur = codeState(root, base, cache);
  if (!cur || old?.format !== 1 || old.time !== last.time || old.base !== base || !isObj(old.files)) return null;
  const partial = when === 'after' && /^development\./.test(stage);
  return [...new Set([...Object.keys(old.files), ...(partial ? [] : Object.keys(cur))])].filter(f => old.files[f] !== cur[f]).sort();
}
const fileList = (files, n = 5) => `${files.slice(0, n).join('、')}${files.length > n ? ` 等 ${files.length} 個檔案` : ''}`;

/** 派工當下仍有效的流程型 Hook（已通過，之後程式沒有變更；無法判斷時視為有效，由結案預檢交 Human） */
export function validFlowHooks(root, moduleDir, manifest) {
  const cfg = loadHooks(root), records = readRecords(moduleDir), wi = manifest?.work_item?.id ?? null, base = manifest?.work_item?.base_ref ?? null;
  const cache = createRunCache();
  return cfg.hooks.filter(h => {
    const last = h.type === 'flow' && lastRecord(records, wi, h.id);
    return last && OK_RESULTS.includes(last.result) && !changedAfter(root, base, h, last, cache)?.length;
  }).map(h => h.id);
}
/**
 * 一個 Stage 回報完成時，缺少有效通過紀錄的必要 Hook（供 autopilot.mjs record）。
 * since：派工時間，指令型 Hook 要在這次派工後執行過；valid：派工當下仍有效的流程型 Hook。沒有 since 時只看最後結果。
 */
export function missingHooks({root, moduleDir, manifest, stage, since = null, valid = []}) {
  const cfg = loadHooks(root);
  if (!cfg.active || cfg.problems.length) return [];
  const names = Object.keys(STAGES).filter(k => STAGES[k].includes(stage)), records = readRecords(moduleDir), out = [];
  const wi = manifest?.work_item?.id ?? null, type = manifest?.work_item?.type ?? null;
  const finished = name => STAGES[name].every(p => {
    const v = p.split('.').reduce((o, k) => (isObj(o) ? o[k] : undefined), manifest?.status);
    return ['done', 'passed', 'not_applicable', 'provisional'].includes(isObj(v) ? v.status : v);
  });
  for (const h of cfg.hooks) {
    const [when, name] = h.position.split(':');
    if (!h.required || !applies(h, type) || !names.includes(name)) continue;
    const both = STAGES[name].length > 1;
    if (when === 'after' && both && !finished(name)) continue;
    const last = lastRecord(records, wi, h.id);
    if (!last || !OK_RESULTS.includes(last.result)) out.push({hook: h.id, position: h.position, reason: last ? `最後結果是 ${last.result}` : '沒有執行紀錄'});
    else if (since && last.result !== 'WAIVED' && !(when === 'before' && both) && !(last.time >= since) && !valid.includes(h.id))
      out.push({hook: h.id, position: h.position, reason: h.type === 'flow' ? '上次通過後程式又變更，要重新執行' : '這次派工後沒有重新執行'});
  }
  return out;
}

// ---------- 執行指令 ----------
/** 依作業系統選擇指令：專用欄優先，其次「指令」欄 */
export function commandFor(hook, platform = process.platform) {
  return (platform === 'win32' ? hook.cmd.win : hook.cmd.unix) || hook.cmd.common || null;
}
/** 腳本的執行方式；目前作業系統不支援時回傳 null */
export function launcher(script, platform = process.platform) {
  const ext = path.extname(script).toLowerCase();
  const win = platform === 'win32';
  if (ext === '.mjs' || ext === '.js') return {file: process.execPath, pre: []};
  if (ext === '.bat' || ext === '.cmd') return win ? {file: process.env.ComSpec || 'cmd.exe', pre: ['/d', '/c']} : null;
  if (ext === '.ps1') return win ? {file: 'powershell.exe', pre: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']} : {file: 'pwsh', pre: ['-NoProfile', '-NonInteractive', '-File']};
  if (ext === '.sh') return win ? null : {file: 'bash', pre: []};
  return null;
}
const safeName = s => String(s ?? 'unknown').replace(/[^A-Za-z0-9._-]/g, '_');
const tail = (s, n = 200) => String(s ?? '').split(/\r?\n/).slice(-n).join('\n');

/** 執行一個指令型 Hook，回傳 {result, message, findings, log} */
export function execHook(root, moduleDir, hook, ctx) {
  const platform = ctx.platform || process.platform;
  const logDir = path.join(root, LOG_DIR, safeName(ctx.wi));
  const rel = toPosix(path.relative(root, logDir));
  const log = `${rel}/${hook.id}.log`, resultFile = path.join(logDir, `${hook.id}.result.json`);
  const cmd = commandFor(hook, platform);
  const run = cmd && launcher(cmd.script, platform);
  if (!cmd || !run) return {result: 'ERROR', message: cmd ? `「${cmd.script}」無法在這個作業系統執行（${platform}）` : `這個作業系統（${platform}）沒有可用的指令`, findings: [], log: null};
  const script = safeInside(root, cmd.script);
  if (!script || !fs.existsSync(script)) return {result: 'ERROR', message: `找不到腳本或路徑不安全：${cmd.script}`, findings: [], log: null};
  fs.mkdirSync(logDir, {recursive: true});
  const changedList = path.join(logDir, 'changed-files.txt');
  fs.writeFileSync(changedList, (ctx.changed || []).join('\n') + ((ctx.changed || []).length ? '\n' : ''));
  fs.rmSync(resultFile, {force: true});
  const env = {...process.env, ADF_PROJECT: root, ADF_MODULE: moduleDir, ADF_WORK_ITEM: ctx.wi ?? '', ADF_WORK_TYPE: ctx.type ?? '',
    ADF_HOOK: hook.id, ADF_POSITION: hook.position, ADF_BASE_REF: ctx.base ?? '', ADF_CHANGED_FILES: changedList, ADF_RESULT: resultFile};
  const scriptArg = platform === 'win32' ? script : path.relative(root, script) || script;
  const started = Date.now();
  const r = spawnSync(run.file, [...run.pre, scriptArg, ...cmd.args], {cwd: root, env, encoding: 'utf8', timeout: hook.timeout * 1000, maxBuffer: 64 * 1024 * 1024, windowsHide: true});
  let result, message;
  if (r.error?.code === 'ETIMEDOUT' || (r.signal && Date.now() - started >= hook.timeout * 1000 - 50)) { result = 'ERROR'; message = `逾時（${hook.timeout} 秒）`; }
  else if (r.error) { result = 'ERROR'; message = `無法執行 ${run.file}：${r.error.code || r.error.message}`; }
  else if (r.status === 0) { result = 'PASS'; message = '通過'; }
  else if (r.status === 1) { result = 'FAIL'; message = '發現違規'; }
  else { result = 'ERROR'; message = r.signal ? `被訊號 ${r.signal} 結束` : `工具錯誤（exit ${r.status}）`; }
  let findings = [], summary = null;
  const warnings = [];
  if (fs.existsSync(resultFile)) {
    try {
      const j = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
      if (j.format !== 1) warnings.push(`結果 JSON 的 format 不是 1，略過`);
      else { findings = Array.isArray(j.findings) ? j.findings.filter(isObj) : []; summary = typeof j.summary === 'string' ? j.summary : null; }
    } catch (e) { warnings.push(`結果 JSON 無法解析：${e.message}`); }
  }
  if (result === 'PASS' && findings.length) warnings.push(`exit 0 但結果 JSON 有 ${findings.length} 個 findings，以結束代碼為準`);
  const body = [`# ${hook.id} ${hook.position}`, `# ${new Date(started).toISOString()} ${run.file} ${[...run.pre, scriptArg, ...cmd.args].join(' ')}`,
    `# 結果：${result}（${message}）`, ...warnings.map(w => `# 注意：${w}`), '', tail([r.stdout, r.stderr].filter(Boolean).join('\n'))].join('\n');
  fs.writeFileSync(path.join(logDir, `${hook.id}.log`), body + '\n');
  return {result, message: summary ? `${message}；${summary}` : message, findings, warnings, log};
}

// ---------- run ----------
function loadManifest(moduleDir) {
  const p = path.join(moduleDir, 'manifest.yaml');
  if (!fs.existsSync(p)) fail(`找不到 ${toPosix(p)}`);
  const m = parseYaml(fs.readFileSync(p, 'utf8'));
  if (!isObj(m)) fail('manifest.yaml 的最上層必須是欄位對應（mapping）');
  return m;
}
const applies = (h, type) => h.enabled && h.applies.has(type);
/** 插入點是否已到達：階段完成時其 before／after 都已到達；before:completion 只在結案時 */
export function reached(manifest, position, {completion = false} = {}) {
  if (position === 'before:completion') return completion;
  return stageState(manifest, stageOf(position)) === 'done';
}

export function runHooks({project, module, at = null, all = false, completion = false, commandsOnly = false, platform, now = () => new Date()}) {
  const root = fs.realpathSync(path.resolve(project));
  const moduleDir = path.resolve(root, module);
  if (!fs.existsSync(moduleDir)) fail(`找不到 Module 資料夾：${module}`);
  if (at && !POSITIONS.includes(at)) fail(`插入點「${at}」不在允許清單：${POSITIONS.join('、')}`);
  if (!at && !all) fail('請指定 --at <插入點> 或 --all');
  const manifest = loadManifest(moduleDir);
  const wi = manifest.work_item?.id ?? null, type = manifest.work_item?.type ?? null, base = manifest.work_item?.base_ref ?? null;
  const cfg = loadHooks(root);
  const out = {tool: 'adf-hooks', format: 1, module: toPosix(path.relative(root, moduleDir)), work_item: wi, at, active: cfg.active, results: [], exit: 0};
  if (!cfg.exists) { out.note = '專案沒有 standards/hooks.md，不執行任何 Hook'; return out; }
  if (!cfg.active) { out.note = `standards/hooks.md 的 status 是 ${cfg.status || '（空白）'}，只有 APPROVED 才生效`; return out; }
  if (cfg.problems.length) { out.exit = 2; out.problems = cfg.problems; out.note = 'standards/hooks.md 有格式問題，請先修正'; return out; }
  const stageNA = pos => pos !== 'before:completion' && stageState(manifest, stageOf(pos)) === 'not_applicable';
  const records = readRecords(moduleDir);
  // 結案重跑時保留已豁免（WAIVED）的 Hook：豁免由 Human 在 G-13 確認
  const waived = h => commandsOnly && lastRecord(records, wi, h.id)?.result === 'WAIVED';
  const targets = cfg.hooks.filter(h => applies(h, type) && !stageNA(h.position) && !waived(h) && (at ? h.position === at : reached(manifest, h.position, {completion})));
  const needCmd = targets.some(h => h.type === 'command');
  const gs = needCmd ? gitState(root, moduleDir) : null;
  const changed = needCmd ? (changedFiles(root, base) || []) : [];
  for (const h of targets) {
    if (h.type === 'command') {
      const r = execHook(root, moduleDir, h, {wi, type, base, changed, platform});
      appendRecord(moduleDir, {wi, hook: h.id, position: h.position, result: r.result, commit: gs?.commit || '—', time: now().toISOString(), by: 'hooks.mjs',
        evidence: [r.log, r.message, ...(r.warnings || [])].filter(Boolean).join('；'), approval: '—'});
      out.results.push({hook: h.id, type: h.type, position: h.position, required: h.required, result: r.result, message: r.message, findings: r.findings, log: r.log});
    } else if (!commandsOnly) {
      const last = lastRecord(records, wi, h.id);
      const stale = last?.result === 'PASS' ? changedAfter(root, base, h, last) || [] : [];
      const result = last && !stale.length ? last.result : 'NOT_RUN';
      out.results.push({hook: h.id, type: h.type, position: h.position, required: h.required, result, flow: `standards/${h.flow}`,
        message: stale.length ? `上次通過（${last.time}）後又變更 ${fileList(stale)}；請依流程檔 standards/${h.flow} 重新執行，再以 hooks.mjs record 記錄`
          : last ? `已記錄（${last.time || '—'}）` : `請依流程檔 standards/${h.flow} 執行，再以 hooks.mjs record 記錄`});
    }
  }
  const req = out.results.filter(r => r.required);
  if (req.some(r => ['FAIL', 'ERROR'].includes(r.result))) out.exit = 1;
  else if (req.some(r => !OK_RESULTS.includes(r.result))) out.exit = 3;
  return out;
}

// ---------- record（流程型 Hook 與豁免） ----------
export function recordHook({project, module, hook, result, evidence, approval, now = () => new Date()}) {
  const root = fs.realpathSync(path.resolve(project));
  const moduleDir = path.resolve(root, module);
  const manifest = loadManifest(moduleDir);
  const cfg = loadHooks(root);
  const h = cfg.hooks.find(x => x.id === hook);
  if (!h) fail(`standards/hooks.md 沒有登記 ${hook}`);
  if (!['PASS', 'FAIL', 'WAIVED', 'NOT_APPLICABLE'].includes(result)) fail('--result 只能是 PASS、FAIL、WAIVED、NOT_APPLICABLE');
  if (h.type === 'command' && result !== 'WAIVED') fail(`${hook} 是指令型 Hook，結果只能由 hooks.mjs run 執行後寫入；確認是誤判時以 --result WAIVED 記錄並交 Human 核准`);
  if (blank(evidence)) fail('--evidence 必填：寫明做了什麼、結論在哪裡');
  if (result === 'WAIVED' && blank(approval)) fail('WAIVED 必須以 --approval 寫明核准的 Human 與理由');
  const gs = gitState(root, moduleDir);
  const rec = {wi: manifest.work_item?.id ?? '—', hook, position: h.position, result, commit: gs?.commit || '—', time: now().toISOString(), by: 'AI', evidence, approval: approval || '—'};
  appendRecord(moduleDir, rec);
  if (h.type === 'flow') saveCodeState(root, manifest.work_item?.base_ref ?? null, rec);
  return {status: 'recorded', record: rec};
}

// ---------- list ----------
export function listHooks({project, module = null}) {
  const root = fs.realpathSync(path.resolve(project));
  const cfg = loadHooks(root);
  let manifest = null, records = [];
  if (module) { const d = path.resolve(root, module); manifest = loadManifest(d); records = readRecords(d); }
  const wi = manifest?.work_item?.id;
  return {tool: 'adf-hooks', format: 1, exists: cfg.exists, active: cfg.active, status: cfg.status, problems: cfg.problems,
    hooks: cfg.hooks.map(h => ({id: h.id, position: h.position, type: h.type, enabled: h.enabled, required: h.required, applies: [...h.applies], description: h.desc,
      flow: h.flow && `standards/${h.flow}`, command: commandFor(h)?.script || null,
      ...(manifest ? {applicable: applies(h, manifest.work_item?.type), reached: reached(manifest, h.position), last: lastRecord(records, wi, h.id)?.result || null} : {})}))};
}

// ---------- 模組檢查（H-*，供 module-check.mjs 使用） ----------
/** 工具完整性（H-12）：adf-project-install 的 Skill 目錄與 skills-lock.json 的 computedHash 相同 */
export function toolIntegrity(root) {
  const lockFile = path.join(root, 'skills-lock.json');
  const folder = fs.realpathSync(path.join(here, '..'));
  if (!fs.existsSync(lockFile)) return {state: 'skip', message: '找不到 skills-lock.json，略過工具完整性檢查'};
  if (!folder.startsWith(fs.realpathSync(root) + path.sep)) return {state: 'skip', message: '檢查工具不在這個專案的 Skill 目錄內，略過工具完整性檢查'};
  let lock;
  try { lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch { return {state: 'fail', message: 'skills-lock.json 無法解析'}; }
  const entry = lock?.skills?.['adf-project-install'];
  if (!entry?.computedHash) return {state: 'skip', message: 'skills-lock.json 沒有 adf-project-install，略過工具完整性檢查'};
  const rels = [];
  const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) rels.push(toPosix(path.relative(folder, p))); } };
  walk(folder);
  try {
    return skillHash(folder, rels, lock.version) === entry.computedHash ? {state: 'ok'} : {state: 'fail', message: 'adf-project-install 的檔案與 skills-lock.json 記錄的內容不同（檢查工具或範例可能被修改）'};
  } catch (e) { return {state: 'fail', message: `無法計算 adf-project-install 的雜湊：${e.message}`}; }
}

/**
 * 依專案 Hook 設定檢查 Module：回傳 findings（level、code、file、line、id、message）與 G-13 結論。
 * opts.gate：結案預檢（before:completion 也視為已到達；先重新執行必要的指令型 Hook）。
 */
export function hookChecks({root, moduleDir, manifest, gate = false, gitEnabled = true, platform, rerun = gate, cache}) {
  const findings = [], reasons = [];
  const add = (level, code, file, line, id, message) => findings.push({level, code, file, line: line ?? null, id: id ?? null, message});
  const wi = manifest?.work_item?.id ?? null, type = manifest?.work_item?.type ?? null, base = gitEnabled ? manifest?.work_item?.base_ref ?? null : null;
  const cfg = memo(cache, 'hooks', root, () => loadHooks(root));
  const baseText = gitEnabled ? fileAtBase(root, base, HOOKS_FILE, cache) : undefined;
  const baseCfg = typeof baseText === 'string' ? memo(cache, 'hooksBase', baseText, () => parseHooks(baseText)) : null;
  const baseActive = baseCfg?.status === 'APPROVED';
  let rerunResult = null;

  // H-08：本次範圍內登記檔被刪除或弱化
  const weaken = [];
  if (baseActive) {
    if (!cfg.exists) weaken.push('standards/hooks.md 被刪除');
    else {
      if (!cfg.active) weaken.push(`status 由 APPROVED 改為 ${cfg.status || '（空白）'}`);
      for (const b of baseCfg.hooks) {
        const c = cfg.hooks.find(x => x.id === b.id);
        if (!c) { weaken.push(`${b.id} 被刪除`); continue; }
        if (b.enabled && !c.enabled) weaken.push(`${b.id} 的啟用由 Y 改為 N`);
        if (b.required && !c.required) weaken.push(`${b.id} 的必要由 Y 改為 N`);
        const lost = [...b.applies].filter(a => !c.applies.has(a));
        if (lost.length) weaken.push(`${b.id} 的適用範圍少了 ${lost.join('、')}`);
        if (b.position !== c.position) weaken.push(`${b.id} 的位置由 ${b.position} 改為 ${c.position}`);
        const cmdStr = h => ['common', 'win', 'unix'].map(k => h.cmd[k] ? [h.cmd[k].script, ...h.cmd[k].args].join(' ') : '').join('|');
        if (cmdStr(b) !== cmdStr(c)) weaken.push(`${b.id} 的指令被修改`);
      }
    }
  }
  for (const w of weaken) add('WARN', 'H-08', HOOKS_FILE, null, null, `REVIEW_REQUIRED：本次範圍內 ${w}，須由 Human 確認`);

  if (!cfg.exists || !cfg.active) {
    if (cfg.exists && cfg.problems.length === 0 && !weaken.length) add('INFO', 'H-01', HOOKS_FILE, null, null, `standards/hooks.md 的 status 是 ${cfg.status || '（空白）'}，Hook 尚未生效`);
    const state = weaken.length ? 'HUMAN' : 'PASS';
    return {findings, gate: {id: 'G-13', name: '專案自訂 Hook', state, reasons: weaken.length ? weaken.map(w => `本次範圍內 ${w}`) : [cfg.exists ? 'standards/hooks.md 尚未 APPROVED，Hook 未生效' : '未登記專案 Hook']}};
  }

  // H-01～H-03：登記檔格式
  for (const p of cfg.problems) add('ERROR', p.code, HOOKS_FILE, p.line, p.id, p.message);
  if (cfg.problems.length) return {findings, gate: {id: 'G-13', name: '專案自訂 Hook', state: 'BLOCKED', reasons: ['standards/hooks.md 有格式問題，請先修正']}};

  // 結案時重新執行必要的指令型 Hook（不採用既有紀錄）
  if (rerun && wi) {
    rerunResult = runHooks({project: root, module: moduleDir, all: true, completion: true, commandsOnly: true, platform});
    for (const r of rerunResult.results) reasons.push(`${r.hook} 已重新執行：${r.result}（${r.message}）`);
  }

  const records = readRecords(moduleDir);
  const gs = gitEnabled ? gitState(root, moduleDir, cache) : null;
  const relRec = RECORD_FILE;
  const human = [];

  // H-11：紀錄有未登記的 Hook
  for (const r of records) if (r.wi === wi && !cfg.hooks.some(h => h.id === r.hook)) add('WARN', 'H-11', relRec, r.line, r.hook, `${r.hook} 沒有登記在 standards/hooks.md`);

  for (const h of cfg.hooks) {
    if (!applies(h, type)) continue;
    const stage = stageOf(h.position);
    if (h.position !== 'before:completion' && stageState(manifest, stage) === 'not_applicable') continue;
    const last = lastRecord(records, wi, h.id);
    const lvl = h.required ? 'ERROR' : 'WARN';
    const isReached = reached(manifest, h.position, {completion: gate});
    // H-04：跳步
    if (isReached && (!last || !OK_RESULTS.includes(last.result)) && !(last && ['FAIL', 'ERROR'].includes(last.result))) {
      if (!h.required) add('WARN', 'H-04', relRec, null, h.id, `${h.id}（${h.position}）已到達但沒有通過紀錄（非必要）`);
      else {
        const registeredAtBase = baseActive && baseCfg.hooks.some(b => b.id === h.id && b.enabled && b.required);
        const what = h.type === 'flow' ? `請依 standards/${h.flow} 執行後以 hooks.mjs record 記錄` : '請執行 hooks.mjs run';
        if (registeredAtBase || h.position === 'before:completion') add('ERROR', 'H-04', relRec, null, h.id, `${h.id}（${h.position}）已到達但沒有通過紀錄：${what}`);
        else { add('WARN', 'H-04', relRec, null, h.id, `${h.id}（${h.position}）在本 Work Item 期間才登記或沒有版控可判斷，已完成的階段沒有紀錄；請 Human 確認是否補做（${what}）`); human.push(`${h.id} 是否需要補做`); }
      }
    }
    if (!last) continue;
    // H-05：紀錄不可信或過期
    if (h.type === 'command' && last.by !== 'hooks.mjs' && last.result !== 'WAIVED') add(lvl, 'H-05', relRec, last.line, h.id, `${h.id} 是指令型 Hook，結果只採信 hooks.mjs 寫入的紀錄（目前：${last.by || '（空白）'}）`);
    else if (h.type === 'command' && gs?.head && last.commit && last.commit !== '—' && last.result !== 'WAIVED' && last.commit.replace(/\+dirty$/, '') !== gs.head)
      add('WARN', 'H-05', relRec, last.line, h.id, `${h.id} 的結果是在 ${last.commit.slice(0, 7)} 執行，之後程式已變更；結案預檢會重新執行`);
    const stale = h.type === 'flow' && last.result === 'PASS' && gitEnabled ? changedAfter(root, base, h, last, cache) : [];
    if (stale?.length) add('WARN', 'H-05', relRec, last.line, h.id, `REVIEW_REQUIRED：${h.id} 通過後又變更 ${fileList(stale)}，原結果沒有涵蓋；請依 standards/${h.flow} 重新執行並記錄`);
    // H-06：豁免
    if (last.result === 'WAIVED') {
      if (blank(last.approval)) add('ERROR', 'H-06', relRec, last.line, h.id, `${h.id} 標 WAIVED 但沒有寫明核准的 Human 與理由`);
      else { add('WARN', 'H-06', relRec, last.line, h.id, `${h.id} 為 WAIVED（${last.approval}），須由 Human 確認`); human.push(`${h.id} 的豁免`); }
    }
    if (last.result === 'NOT_APPLICABLE' && h.type === 'flow') human.push(`${h.id} 標為 NOT_APPLICABLE（${last.evidence}）`);
    // H-09／H-10
    if (last.result === 'FAIL') add(lvl, 'H-09', relRec, last.line, h.id, `${h.id} 未通過：${last.evidence}`);
    if (last.result === 'ERROR') add(lvl, 'H-10', relRec, last.line, h.id, `${h.id} 執行失敗：${last.evidence}`);
    // 流程型 Hook 的 PASS 工具無法判斷內容，結案時交 Human 確認
    if (gate && h.type === 'flow' && h.required && last.result === 'PASS') human.push(stale?.length ? `${h.id} 通過後又變更 ${fileList(stale)}，請重新執行後再確認` : `${h.id} 的流程結果（${last.evidence}）${stale ? '' : '；沒有當時的程式狀態，無法判斷之後是否又修改程式'}`);
  }

  // H-07：本次範圍內修改了登記檔、流程檔或 Hook 腳本
  const changed = gitEnabled ? changedFiles(root, base, cache) : null;
  if (changed) {
    const watch = new Set([HOOKS_FILE]);
    for (const h of [...cfg.hooks, ...(baseCfg?.hooks || [])]) {
      if (h.flow) watch.add(`standards/${h.flow}`);
      for (const c of Object.values(h.cmd)) if (c) watch.add(c.script);
    }
    const hit = changed.filter(f => watch.has(f) || f.startsWith('standards/hooks/'));
    if (hit.length) { add('WARN', 'H-07', HOOKS_FILE, null, null, `REVIEW_REQUIRED：本次範圍內修改了 Hook 設定或腳本：${hit.join('、')}，須由 Human 確認`); human.push(`Hook 設定或腳本被修改：${hit.join('、')}`); }
    if (changed.includes('skills-lock.json')) { add('WARN', 'H-12', 'skills-lock.json', null, null, 'REVIEW_REQUIRED：本次範圍內修改了 skills-lock.json，須由 Human 確認'); human.push('skills-lock.json 被修改'); }
  } else if (gitEnabled && base === null) add('INFO', 'H-07', HOOKS_FILE, null, null, 'work_item.base_ref 為 null（沒有版控基準），無法偵測 Hook 設定或腳本是否在本次被修改');

  // H-12：檢查工具完整性（結案時）
  if (gate) {
    const ti = memo(cache, 'toolIntegrity', root, () => toolIntegrity(root));
    if (ti.state === 'fail') add('ERROR', 'H-12', null, null, null, ti.message);
    else if (ti.state === 'skip') add('INFO', 'H-12', null, null, null, ti.message);
  }
  if (weaken.length) human.push(...weaken.map(w => `本次範圍內 ${w}`));

  const hErr = findings.filter(f => f.level === 'ERROR');
  const state = hErr.length ? 'BLOCKED' : human.length ? 'HUMAN' : 'PASS';
  const gateReasons = hErr.length ? hErr.map(f => `${f.code} ${f.message}`) : human.length ? human : ['必要 Hook 都已通過'];
  return {findings, rerun: rerunResult, gate: {id: 'G-13', name: '專案自訂 Hook', state, reasons: [...reasons, ...gateReasons]}};
}

// ---------- sample ----------
const LF = s => s.replace(/\r\n/g, '\n');
const CRLF = s => LF(s).replace(/\n/g, '\r\n');
/** 範例清單（來源：本工具 Skill 的 assets/hooks） */
export function samples() {
  const text = fs.readFileSync(path.join(SAMPLE_DIR, HOOKS_FILE), 'utf8');
  const parsed = parseHooks(text);
  const lines = LF(text).split('\n');
  return parsed.hooks.map(h => {
    const files = [];
    if (h.flow) files.push(`standards/${h.flow}`);
    for (const c of Object.values(h.cmd)) if (c && !files.includes(c.script)) files.push(c.script);
    return {id: h.id, position: h.position, type: h.type, description: h.desc, files, row: lines[h.line - 1]};
  });
}

export function samplePlan(project, ids, {all = false} = {}) {
  const root = fs.realpathSync(path.resolve(project));
  const list = samples();
  if (!all && (!ids || !ids.length)) return {mode: 'list', samples: list.map(({row, ...s}) => s), next: '指定要安裝的範例（例如 HK-MYBATIS-01,HK-ASM-01）或 --all；不指定時只列出、不寫入'};
  const chosen = all ? list : ids.map(id => list.find(s => s.id === id) || fail(`沒有這個範例：${id}（可用：${list.map(s => s.id).join('、')}）`));
  const writes = [], skips = [];
  const hooksExists = fs.existsSync(path.join(root, HOOKS_FILE));
  if (hooksExists) skips.push({target: HOOKS_FILE, reason: '已存在，不修改；請自行貼上下方的登記列'});
  else writes.push({target: HOOKS_FILE, source: HOOKS_FILE});
  const seen = new Set();
  for (const s of chosen) for (const f of s.files) {
    if (seen.has(f)) continue; seen.add(f);
    const dest = safeInside(root, f);
    if (!dest) fail(`不安全的目的路徑：${f}`);
    if (fs.existsSync(dest)) skips.push({target: f, reason: '已存在，不覆寫'}); else writes.push({target: f, source: f});
  }
  const ga = fs.existsSync(path.join(root, '.gitattributes')) ? fs.readFileSync(path.join(root, '.gitattributes'), 'utf8') : '';
  const gitattributes = [['*.bat', 'eol=crlf'], ['*.cmd', 'eol=crlf'], ['*.sh', 'eol=lf']]
    .filter(([p, e]) => !new RegExp(`^${p.replace(/[.*]/g, c => '\\' + c)}\\s.*${e}`, 'm').test(ga)).map(([p, e]) => `${p} text ${e}`);
  return {mode: 'install', root, samples: chosen.map(s => s.id), writes, skips, rows: hooksExists ? chosen.map(s => s.row) : [], gitattributes, chosen};
}

/** 寫入範例：hooks.md 一律 DRAFT、所有 Hook 停用；只新增、不覆寫 */
export function sampleInstall(project, ids, {all = false, ref = `v${VERSION}`} = {}) {
  const root = fs.realpathSync(path.resolve(project));
  if (!fs.existsSync(path.join(root, '.adf/migration.json'))) fail('這個專案尚未安裝 ADF（找不到 .adf/migration.json），請先執行 install');
  if (!/^[A-Za-z0-9._/-]+$/.test(ref)) fail('ref 格式不正確');
  const plan = samplePlan(root, ids, {all});
  if (plan.mode !== 'install') return plan;
  const chosenIds = new Set(plan.samples);
  const written = [];
  for (const w of plan.writes) {
    let text = fs.readFileSync(path.join(SAMPLE_DIR, w.source), 'utf8');
    if (w.target === HOOKS_FILE) {
      const lines = LF(text).split('\n'), parsed = parseHooks(text);
      const drop = new Set(parsed.hooks.filter(h => !chosenIds.has(h.id)).map(h => h.line - 1));
      text = lines.filter((_, i) => !drop.has(i)).join('\n')
        .replace(/^status:\s*\S+\s*$/m, 'status: DRAFT')
        .replace(/^source:\s*(\S+?)(@\S+)?\s*$/m, (_, s) => `source: ${s}@${ref}`);
      // 啟用欄一律 N
      const t = parseHooks(text);
      const out = text.split('\n');
      const tbl = tables(text).find(x => { const p = headMap(x.head, HOOK_COLS); return 'hook' in p && 'position' in p; });
      const ei = headMap(tbl.head, HOOK_COLS).enabled;
      for (const h of t.hooks) { const cells = out[h.line - 1].split('|'); cells[ei + 1] = ' N '; out[h.line - 1] = cells.join('|'); }
      text = out.join('\n');
    }
    const ext = path.extname(w.target).toLowerCase();
    text = ext === '.bat' || ext === '.cmd' ? CRLF(text) : LF(text);
    const dest = safeInside(root, w.target);
    fs.mkdirSync(path.dirname(dest), {recursive: true});
    if (!safeInside(root, w.target)) fail(`不安全的目的路徑：${w.target}`);
    fs.writeFileSync(dest, text, {flag: 'wx'});
    if (ext === '.sh' || ext === '.mjs') { try { fs.chmodSync(dest, 0o755); } catch { /* Windows */ } }
    written.push(w.target);
  }
  return {status: written.length ? 'installed' : 'nothing_to_install', samples: plan.samples, written, skipped: plan.skips, rows: plan.rows, gitattributes: plan.gitattributes,
    next: ['閱讀每個範例的流程檔與腳本內容', '在 standards/hooks.md 把需要的 Hook 改成「啟用」Y，不需要的整列刪除', '把 standards/hooks.md 的 status 改成 APPROVED（由 Human 決定）']};
}

// ---------- CLI ----------
function formatRun(r) {
  const out = [`ADF Hook：${r.module}${r.work_item ? `（${r.work_item}）` : ''}${r.at ? ` ${r.at}` : ''}`];
  if (r.note) out.push(`  ${r.note}`);
  for (const p of r.problems || []) out.push(`  [錯誤] ${p.code} standards/hooks.md${p.line ? `:${p.line}` : ''}  ${p.message}`);
  for (const x of r.results) {
    out.push(`  [${x.result}] ${x.hook}（${x.type === 'command' ? '指令' : '流程'}、${x.required ? '必要' : '非必要'}）${x.message ? `  ${x.message}` : ''}`);
    for (const f of (x.findings || []).slice(0, 50)) out.push(`      - ${f.rule ? `${f.rule} ` : ''}${f.file || ''}${f.line ? `:${f.line}` : ''} ${f.message || ''}`);
    if (x.log) out.push(`      log：${x.log}`);
  }
  if (!r.results.length && !r.note) out.push('  這個插入點沒有適用的 Hook');
  out.push({0: '結論：必要 Hook 都已通過', 1: '結論：有必要 Hook 未通過，不得進入下一階段或標為完成', 2: '結論：無法執行', 3: '結論：有流程型 Hook 待執行或記錄'}[r.exit]);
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
  const usage = '用法：hooks.mjs list|run|record|sample <project> [選項]（見檔頭說明）';
  (async () => {
    let json = false;
    try {
      json = flag('--json');
      const module = opt('--module'), at = opt('--at'), hook = opt('--hook'), result = opt('--result'), evidence = opt('--evidence'), approval = opt('--approval'), ref = opt('--ref');
      const all = flag('--all'), dry = flag('--dry-run'), yes = flag('--yes') || process.env.ADF_YES === '1';
      const [mode, project, arg] = argv;
      if (!mode || !project) fail(usage);
      if (mode === 'list') { const r = listHooks({project, module}); console.log(JSON.stringify(r, null, 2)); return; }
      if (mode === 'run') {
        if (!module) fail('run 需要 --module <module-dir>');
        const r = runHooks({project, module, at: at || null, all});
        console.log(json ? JSON.stringify(r, null, 2) : formatRun(r));
        process.exitCode = r.exit; return;
      }
      if (mode === 'record') {
        if (!module || !hook || !result) fail('record 需要 --module、--hook、--result、--evidence');
        console.log(JSON.stringify(recordHook({project, module, hook, result, evidence, approval}), null, 2)); return;
      }
      if (mode === 'sample') {
        const ids = arg ? arg.split(',').map(s => s.trim()).filter(Boolean) : [];
        if (ids.length && all) fail('請擇一：指定範例或 --all');
        const plan = samplePlan(project, ids, {all});
        if (plan.mode === 'list' || dry) { const {chosen, ...p} = plan; console.log(JSON.stringify(p, null, 2)); return; }
        if (!yes) {
          if (!process.stdin.isTTY) fail('沒有互動終端，未寫入任何檔案；確認要安裝時請加 --yes（或設定 ADF_YES=1）');
          console.error(`將寫入：${plan.writes.map(w => w.target).join('、') || '（無）'}`);
          if (!(await confirm('安裝範例 Hook？安裝後一律 DRAFT、全部停用 [y/N] '))) { console.error('已取消，未寫入任何檔案'); process.exitCode = 1; return; }
        }
        console.log(JSON.stringify(sampleInstall(project, ids, {all, ...(ref ? {ref} : {})}), null, 2)); return;
      }
      fail(usage);
    } catch (e) {
      if (json) console.log(JSON.stringify({tool: 'adf-hooks', format: 1, fatal: e.message}, null, 2)); else console.error(`無法執行：${e.message}`);
      process.exitCode = 2;
    }
  })();
}
