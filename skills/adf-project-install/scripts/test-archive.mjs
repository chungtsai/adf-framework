// ADF 測試報告與證據檔封存（core/module-format.md 12.7，v5.12.0 起）：
// Module 工作目錄只保留目前 Work Item 的 verification/test-report-<work_item.id>.md 與 verification/evidence/<work_item.id>/，
// 前一個 Work Item 的在基準切換（新 Work Item 寫入 work_item.base_ref）時封存：
// 確認每個檔案在封存 Commit 中存在且內容相同 → 在 verification/test-history.md 記錄取回位置 → 從工作目錄刪除。
// 檔案仍在 git 歷史中，以 restore 或 git 指令取回；.git 本身不會變小（需要時另用 Git LFS）。
//
//   node test-archive.mjs archive <project> --module <module-dir> [--ref <commit>] [--dry-run] [--yes] [--json]
//   node test-archive.mjs history <project> --module <module-dir> [--json]
//   node test-archive.mjs restore <project> --module <module-dir> --work-item <WI> [--to <dir>] [--json]
//
// module-check.mjs 匯入 archiveChecks 做 T-13～T-15（全部不阻擋結案，不併入 G-14）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {git, prefetchExists} from './run-cache.mjs';
import {REPORT_PREFIX, reportFileFor, parseTestReport, extractEvidencePaths} from './test-report.mjs';
import {parseYaml} from './module-check.mjs';

export const HISTORY_FILE = 'verification/test-history.md';
export const EVIDENCE_DIR = 'verification/evidence';
/** 單一證據檔超過此大小時提醒（T-15） */
export const LARGE_EVIDENCE_BYTES = 5 * 1024 * 1024;

// 封存紀錄欄位（單一來源；core/module-format.md 12.7 的表格由 validate 比對）
export const HISTORY_FIELDS = [
  {key: 'wi', name: 'Work Item'},
  {key: 'verdict', name: '測試結論'},
  {key: 'tested', name: '測試版本（Commit）'},
  {key: 'commit', name: '封存 Commit'},
  {key: 'report', name: '報告'},
  {key: 'evidence', name: '證據'},
  {key: 'count', name: '檔案數'},
  {key: 'size', name: '大小'},
  {key: 'time', name: '封存時間'},
];

const HISTORY_HEAD = `# 測試報告封存紀錄

> 由 \`test-archive.mjs archive\` 寫入，請勿手動修改（core/module-format.md 12.7）。
> 下列檔案已從工作目錄移除，仍保存在 git 的「封存 Commit」中。取回：
> \`node <Skill 目錄>/adf-project-install/scripts/test-archive.mjs restore <project> --module <module-dir> --work-item <Work Item>\`
> 或 \`git archive <封存 Commit> <Module 路徑>/<報告或證據路徑> | tar -x -C <資料夾>\`

## 封存紀錄

`;

const fail = message => { throw new Error(message); };
const toPosix = p => p.split(path.sep).join('/');
const SHA_RE = /^[0-9a-f]{7,40}$/;

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function pad2(n) { return String(n).padStart(2, '0'); }
function localTime(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }

// 資料夾內的檔案（Module 相對路徑，posix）；symlink 與非一般檔案另列
function walkFiles(dir, base, out = {files: [], odd: []}) {
  let entries = [];
  try { entries = fs.readdirSync(dir, {withFileTypes: true}); } catch { return out; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    const rel = toPosix(path.relative(base, p));
    if (e.isSymbolicLink()) out.odd.push(rel);
    else if (e.isDirectory()) walkFiles(p, base, out);
    else if (e.isFile()) out.files.push(rel);
    else out.odd.push(rel);
  }
  return out;
}

/**
 * 不是目前 Work Item 的測試報告與證據資料夾，依 Work Item 分組。
 * 回傳 [{wi, report, evidence, files, odd, bytes}]；report／evidence 為 Module 相對路徑或 null。
 */
export function archiveCandidates(dir, wiId) {
  const groups = new Map();
  const get = wi => { if (!groups.has(wi)) groups.set(wi, {wi, report: null, evidence: null, files: [], odd: [], bytes: 0}); return groups.get(wi); };
  const ver = path.join(dir, 'verification');
  const prefix = path.basename(REPORT_PREFIX);
  let verEntries = [];
  try { verEntries = fs.readdirSync(ver, {withFileTypes: true}); } catch { /* 沒有 verification/ */ }
  for (const e of verEntries) {
    if (!e.name.startsWith(prefix) || !e.name.endsWith('.md')) continue;
    const wi = e.name.slice(prefix.length, -3);
    if (!wi || wi === String(wiId)) continue;
    const g = get(wi), rel = `verification/${e.name}`;
    g.report = rel;
    if (e.isFile()) g.files.push(rel); else g.odd.push(rel);
  }
  let evEntries = [];
  try { evEntries = fs.readdirSync(path.join(dir, EVIDENCE_DIR), {withFileTypes: true}); } catch { /* 沒有 evidence/ */ }
  for (const e of evEntries) {
    if (e.name === String(wiId)) continue;
    if (!e.isDirectory() || e.isSymbolicLink()) continue; // 不屬於任何 Work Item 的散檔不處理
    const g = get(e.name), rel = `${EVIDENCE_DIR}/${e.name}`;
    g.evidence = `${rel}/`;
    const w = walkFiles(path.join(dir, rel), dir);
    g.files.push(...w.files);
    g.odd.push(...w.odd);
  }
  for (const g of groups.values()) {
    for (const f of g.files) { try { g.bytes += fs.statSync(path.join(dir, f)).size; } catch { /* 略過 */ } }
  }
  return [...groups.values()].sort((a, b) => a.wi.localeCompare(b.wi));
}

// ---------- 封存紀錄 ----------

function cells(line) {
  const s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return s.split('|').map(c => c.trim());
}

/** 讀取 verification/test-history.md；回傳 {exists, rows: [{line, ...欄位}], problems: [{line, message}]} */
export function readHistory(dir) {
  const p = path.join(dir, HISTORY_FILE);
  if (!fs.existsSync(p)) return {exists: false, rows: [], problems: []};
  const lines = fs.readFileSync(p, 'utf8').replace(/^﻿/, '').split(/\r?\n/);
  const rows = [], problems = [];
  const start = lines.findIndex(l => /^##\s*封存紀錄\s*$/.test(l.trim()));
  if (start < 0) return {exists: true, rows, problems: [{line: null, message: '缺少「## 封存紀錄」章節'}]};
  let i = start + 1;
  while (i < lines.length && !lines[i].trim().startsWith('|') && !/^#/.test(lines[i])) i++;
  if (i >= lines.length || !lines[i].trim().startsWith('|')) return {exists: true, rows, problems};
  const head = cells(lines[i]);
  const idx = {};
  for (const f of HISTORY_FIELDS) {
    const k = head.indexOf(f.name);
    if (k < 0) problems.push({line: i + 1, message: `封存紀錄缺少「${f.name}」欄位`});
    idx[f.key] = k;
  }
  for (let j = i + 2; j < lines.length && lines[j].trim().startsWith('|'); j++) {
    const c = cells(lines[j]);
    const row = {line: j + 1};
    for (const f of HISTORY_FIELDS) row[f.key] = idx[f.key] >= 0 ? (c[idx[f.key]] ?? '') : '';
    rows.push(row);
  }
  return {exists: true, rows, problems};
}

const cellText = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const codeCell = v => (v ? `\`${v}\`` : '無');
const unCode = v => String(v ?? '').trim().replace(/^`|`$/g, '');

function appendHistory(dir, rows) {
  const p = path.join(dir, HISTORY_FILE);
  let text = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  if (!text || !/^##\s*封存紀錄\s*$/m.test(text)) {
    text = HISTORY_HEAD
      + `| ${HISTORY_FIELDS.map(f => f.name).join(' | ')} |\n`
      + `|${HISTORY_FIELDS.map(() => '---').join('|')}|\n`;
  }
  if (!text.endsWith('\n')) text += '\n';
  for (const r of rows) text += `| ${HISTORY_FIELDS.map(f => cellText(r[f.key])).join(' | ')} |\n`;
  fs.mkdirSync(path.dirname(p), {recursive: true});
  fs.writeFileSync(p, text);
}

// ---------- git ----------

function gitLoc(dir, cache) {
  const top = git(dir, ['rev-parse', '--show-toplevel'], cache)?.trim();
  if (!top) return null;
  return {top, rel: toPosix(path.relative(fs.realpathSync(top), fs.realpathSync(dir)))};
}
const inRepo = (loc, rel) => (loc.rel ? `${loc.rel}/${rel}` : rel);

function resolveCommit(top, ref, cache) {
  const out = git(top, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cache);
  return out ? out.trim() : null;
}

// commit 中 <prefix> 底下的檔案：path → {mode, sha}
function treeBlobs(top, commit, prefix) {
  const out = git(top, ['ls-tree', '-r', '-z', commit, '--', prefix]);
  const m = new Map();
  if (!out) return m;
  for (const rec of out.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const [mode, , sha] = rec.slice(0, tab).split(' ');
    m.set(rec.slice(tab + 1), {mode, sha});
  }
  return m;
}

function hashObjects(top, repoPaths) {
  const r = spawnSync('git', ['hash-object', '--stdin-paths'], {cwd: top, input: `${repoPaths.join('\n')}\n`, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true});
  if (r.status !== 0) return null;
  return r.stdout.trim().split(/\r?\n/);
}

// ---------- 封存 ----------

function loadManifest(moduleDir) {
  const p = path.join(moduleDir, 'manifest.yaml');
  if (!fs.existsSync(p)) fail(`找不到 manifest.yaml：${toPosix(p)}`);
  return parseYaml(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''));
}

function resolveModuleDir(project, module) {
  const root = fs.realpathSync(path.resolve(project));
  if (!module) fail('需要 --module <module-dir>');
  const dir = path.resolve(root, module);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) fail(`找不到 Module 資料夾：${module}`);
  const real = fs.realpathSync(dir);
  if (real !== root && !real.startsWith(root + path.sep)) fail(`Module 不在專案內：${module}`);
  return {root, dir: real};
}

// 目前 Work Item 的報告引用到的檔案（絕對路徑）；封存不得刪掉仍被本次報告引用的檔案
function referencedByCurrent(dir, root, wiId) {
  const rel = reportFileFor(wiId);
  const p = rel && path.join(dir, rel);
  if (!p || !fs.existsSync(p)) return [];
  const md = fs.readFileSync(p, 'utf8');
  const parsed = parseTestReport(md);
  const raws = [...parsed.evidences.map(e => e.path), ...parsed.runs.flatMap(r => r.inlinePaths), ...parsed.inlineLinks.map(l => l.path), ...extractEvidencePaths(md)];
  const out = new Set();
  for (const raw of raws) {
    const s = String(raw ?? '').trim().replace(/^`|`$/g, '');
    if (!s || path.isAbsolute(s)) continue;
    for (const base of [dir, path.join(dir, 'verification'), root]) out.add(path.resolve(base, s));
  }
  return [...out];
}

/**
 * 封存計畫（不寫檔）。回傳 {status, module, work_item, ref, commit, groups, problems, warnings}；
 * status：NOTHING（沒有要封存的）、NOT_APPLICABLE（不在版控內）、BLOCKED（有 problems，全部不刪）、READY。
 */
export function planArchive({project, module, ref = null}) {
  const {root, dir} = resolveModuleDir(project, module);
  const manifest = loadManifest(dir);
  const wiId = manifest?.work_item?.id;
  if (!wiId || wiId === 'CHANGE_ME') fail('manifest.yaml 的 work_item.id 未填，無法判斷目前 Work Item');
  const out = {status: 'READY', module: toPosix(path.relative(root, dir)), work_item: String(wiId), ref: null, commit: null, groups: [], problems: [], warnings: []};
  const groups = archiveCandidates(dir, wiId);
  out.groups = groups.map(g => ({wi: g.wi, report: g.report, evidence: g.evidence, files: g.files, bytes: g.bytes, size: formatBytes(g.bytes)}));
  if (!groups.length) { out.status = 'NOTHING'; return out; }
  const loc = gitLoc(dir);
  if (!loc) { out.status = 'NOT_APPLICABLE'; out.problems.push('不在 git 版控內（或沒有安裝 git）：無法保證可以取回，不封存'); return out; }
  out.ref = ref || manifest.work_item.base_ref || null;
  if (!out.ref) {
    out.status = 'BLOCKED';
    out.problems.push('work_item.base_ref 為 null；請先 commit 前一個 Work Item 的報告與證據，再以 --ref HEAD 指定封存 Commit');
    return out;
  }
  const commit = resolveCommit(loc.top, String(out.ref));
  if (!commit) { out.status = 'BLOCKED'; out.problems.push(`找不到封存 Commit「${out.ref}」`); return out; }
  out.commit = commit;
  const head = resolveCommit(loc.top, 'HEAD');
  if (head && git(loc.top, ['merge-base', '--is-ancestor', commit, head]) === null) {
    out.problems.push(`封存 Commit ${commit.slice(0, 7)} 不在目前分支的歷史中（HEAD 無法回溯到它），封存後可能取不回`);
  }
  const remotes = git(loc.top, ['remote']);
  if (remotes && remotes.trim()) {
    const contains = git(loc.top, ['branch', '-r', '--contains', commit]);
    if (contains !== null && !contains.trim()) out.warnings.push(`封存 Commit ${commit.slice(0, 7)} 尚未推送到任何遠端分支；封存後請推送，其他人才能取回`);
  }

  const blobs = treeBlobs(loc.top, commit, inRepo(loc, 'verification'));
  const all = groups.flatMap(g => g.files);
  for (const g of groups) for (const f of g.odd) out.problems.push(`${f} 是 symlink 或不是一般檔案，不封存（請人工處理）`);
  const hashes = all.length ? hashObjects(loc.top, all.map(f => inRepo(loc, f))) : [];
  if (hashes === null || hashes.length !== all.length) out.problems.push('無法計算工作目錄檔案的 git 雜湊');
  else {
    all.forEach((f, i) => {
      const b = blobs.get(inRepo(loc, f));
      if (!b) out.problems.push(`${f} 不在封存 Commit ${commit.slice(0, 7)} 中（尚未提交，刪除後無法取回）`);
      else if (b.mode === '120000') out.problems.push(`${f} 在封存 Commit 中是 symlink，不封存`);
      else if (b.sha !== hashes[i]) out.problems.push(`${f} 與封存 Commit ${commit.slice(0, 7)} 中的內容不同（有未提交的修改）`);
    });
  }
  const refs = referencedByCurrent(dir, root, wiId);
  for (const g of groups) {
    const abs = g.files.map(f => path.join(dir, f));
    const hit = refs.find(r => abs.includes(r) || (g.evidence && r.startsWith(path.join(dir, g.evidence))));
    if (hit) out.problems.push(`本次 Work Item 的測試報告仍引用 ${toPosix(path.relative(dir, hit))}（${g.wi}），不封存；請把仍需要的證據移到 ${EVIDENCE_DIR}/${wiId}/`);
  }
  if (out.problems.length) out.status = 'BLOCKED';
  return out;
}

/** 依 planArchive 的結果寫入封存紀錄並刪除檔案；只有 READY 時執行 */
export function applyArchive(plan, {project, now = () => new Date()}) {
  if (plan.status !== 'READY') return {...plan, archived: []};
  const {dir} = resolveModuleDir(project, plan.module);
  const existing = readHistory(dir).rows;
  const time = localTime(now());
  const rows = [];
  for (const g of plan.groups) {
    let verdict = '無報告', tested = '—';
    if (g.report) {
      try {
        const meta = parseTestReport(fs.readFileSync(path.join(dir, g.report), 'utf8')).meta;
        verdict = meta.verdict || '未填';
        tested = meta.commit || '未填';
      } catch { verdict = '無法讀取'; }
    }
    const dup = existing.some(r => r.wi === g.wi && unCode(r.commit) === plan.commit);
    if (!dup) rows.push({wi: g.wi, verdict, tested, commit: plan.commit, report: codeCell(g.report), evidence: codeCell(g.evidence), count: String(g.files.length), size: formatBytes(g.bytes), time});
  }
  if (rows.length) appendHistory(dir, rows);
  for (const g of plan.groups) {
    for (const f of g.files) fs.rmSync(path.join(dir, f), {force: true});
    if (g.evidence) removeEmptyDirs(path.join(dir, g.evidence));
  }
  removeEmptyDirs(path.join(dir, EVIDENCE_DIR));
  return {...plan, status: 'ARCHIVED', archived: plan.groups.map(g => g.wi), history: HISTORY_FILE};
}

function removeEmptyDirs(p) {
  let st;
  try { st = fs.lstatSync(p); } catch { return; }
  if (!st.isDirectory()) return;
  for (const e of fs.readdirSync(p)) removeEmptyDirs(path.join(p, e));
  if (!fs.readdirSync(p).length) fs.rmdirSync(p);
}

// ---------- 取回 ----------

// 路徑還不存在時，取最近一層已存在的上層資料夾 realpath 再接回其餘部分（macOS 的 /var → /private/var 等）
function realpathLoose(p) {
  const rest = [];
  let cur = p;
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...rest); } catch {}
    const parent = path.dirname(cur);
    if (parent === cur) return p;
    rest.unshift(path.basename(cur));
    cur = parent;
  }
}

/** 從封存 Commit 取回某個 Work Item 的報告與證據到 to（預設系統暫存）；不得取回到 Module 內 */
export function restoreArchive({project, module, workItem, to = null}) {
  const {dir} = resolveModuleDir(project, module);
  if (!workItem) fail('restore 需要 --work-item <Work Item>');
  const h = readHistory(dir);
  const row = [...h.rows].reverse().find(r => r.wi === workItem);
  if (!row) fail(`${HISTORY_FILE} 沒有 ${workItem} 的封存紀錄`);
  const loc = gitLoc(dir);
  if (!loc) fail('不在 git 版控內，無法取回');
  const commit = resolveCommit(loc.top, unCode(row.commit));
  if (!commit) fail(`找不到封存 Commit「${unCode(row.commit)}」（可能尚未 fetch）`);
  const dest = to ? path.resolve(to) : fs.mkdtempSync(path.join(os.tmpdir(), `adf-restore-${workItem.replace(/[^A-Za-z0-9_-]/g, '_')}-`));
  const destReal = realpathLoose(dest);
  if (destReal === dir || destReal.startsWith(dir + path.sep)) fail('不得取回到 Module 資料夾內（會被當成本次證據）；請指定其他 --to 或使用預設的暫存資料夾');
  const paths = [unCode(row.report), unCode(row.evidence)].filter(p => p && p !== '無').map(p => p.replace(/\/$/, ''));
  const written = [];
  const items = [];
  for (const p of paths) {
    const blobs = treeBlobs(loc.top, commit, inRepo(loc, p));
    for (const [repoPath, b] of blobs) {
      if (b.mode === '120000' || b.mode === '160000') continue;
      items.push({repoPath, sha: b.sha});
    }
  }
  if (!items.length) fail(`封存 Commit ${commit.slice(0, 7)} 中找不到 ${workItem} 的檔案`);
  const batch = items.length > 1
    ? spawnSync('git', ['cat-file', '--batch'], {cwd: loc.top, input: Buffer.from(`${items.map(x => x.sha).join('\n')}\n`, 'utf8'), maxBuffer: 1024 * 1024 * 1024, windowsHide: true})
    : null;
  let pos = 0;
  for (const item of items) {
    let data = null;
    if (batch && batch.status === 0 && batch.stdout) {
      const nl = batch.stdout.indexOf(10, pos);
      const head = nl >= 0 ? batch.stdout.subarray(pos, nl).toString('utf8') : '';
      const m = /^[0-9a-f]{40,64} blob (\d+)$/.exec(head);
      if (m) { const size = Number(m[1]); pos = nl + 1; data = batch.stdout.subarray(pos, pos + size); pos += size + 1; }
    }
    if (!data) {
      const r = spawnSync('git', ['cat-file', 'blob', item.sha], {cwd: loc.top, maxBuffer: 1024 * 1024 * 1024, windowsHide: true});
      if (r.status !== 0) fail(`無法讀取 ${item.repoPath}`);
      data = r.stdout;
    }
    const modRel = loc.rel ? item.repoPath.slice(loc.rel.length + 1) : item.repoPath;
    const target = path.join(dest, ...modRel.split('/'));
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, data);
    written.push(modRel);
  }
  return {status: 'RESTORED', work_item: workItem, commit, to: dest, files: written};
}

export function historyOf({project, module}) {
  const {root, dir} = resolveModuleDir(project, module);
  const h = readHistory(dir);
  return {module: toPosix(path.relative(root, dir)), file: HISTORY_FILE, exists: h.exists, rows: h.rows, problems: h.problems};
}

// ---------- 檢查（T-13～T-15，module-check 匯入） ----------

/**
 * T-13：工作目錄仍有前一個 Work Item 的報告或證據（INFO，不在版控內時不提示）。
 * T-14：封存紀錄格式錯誤，或封存 Commit／檔案在 git 中找不到（WARN）。
 * T-15：本次 Work Item 的證據檔超過 LARGE_EVIDENCE_BYTES（INFO）。
 */
export function archiveChecks({dir, manifest, gitEnabled = true, cache}) {
  const findings = [];
  const add = (level, code, file, line, message) => findings.push({level, code, file, line: line ?? null, id: null, message});
  const wiId = manifest?.work_item?.id;
  const loc = gitEnabled ? gitLoc(dir, cache) : null;

  if (wiId && loc) {
    const groups = archiveCandidates(dir, wiId);
    if (groups.length) {
      const list = groups.map(g => `${g.wi}（${g.files.length} 個檔案，${formatBytes(g.bytes)}）`).join('、');
      add('INFO', 'T-13', 'verification/', null, `工作目錄仍有前一個 Work Item 的測試報告或證據：${list}；可用 test-archive.mjs archive 封存（從 git 取回）`);
    }
  }

  const h = readHistory(dir);
  for (const p of h.problems) add('WARN', 'T-14', HISTORY_FILE, p.line, p.message);
  if (h.exists && loc) {
    if (cache) {
      const specs = [];
      for (const r of h.rows) {
        const c = unCode(r.commit);
        if (!SHA_RE.test(c)) continue;
        specs.push(`${c}^{commit}`);
        for (const p of [unCode(r.report), unCode(r.evidence)]) {
          if (p && p !== '無') specs.push(`${c}:${inRepo(loc, p.replace(/\/$/, ''))}`);
        }
      }
      prefetchExists(loc.top, specs, cache);
    }
    for (const r of h.rows) {
      const c = unCode(r.commit);
      if (!SHA_RE.test(c)) { add('WARN', 'T-14', HISTORY_FILE, r.line, `${r.wi || '封存紀錄'} 的封存 Commit「${r.commit}」格式錯誤`); continue; }
      if (git(loc.top, ['cat-file', '-e', `${c}^{commit}`], cache) === null) { add('WARN', 'T-14', HISTORY_FILE, r.line, `${r.wi} 的封存 Commit ${c.slice(0, 7)} 找不到（可能尚未 fetch 或歷史被改寫），無法取回`); continue; }
      for (const p of [unCode(r.report), unCode(r.evidence)]) {
        if (!p || p === '無') continue;
        const spec = `${c}:${inRepo(loc, p.replace(/\/$/, ''))}`;
        if (git(loc.top, ['cat-file', '-e', spec], cache) === null) add('WARN', 'T-14', HISTORY_FILE, r.line, `${r.wi} 的 ${p} 不在封存 Commit ${c.slice(0, 7)} 中，無法取回`);
      }
    }
  }

  if (wiId) {
    const w = walkFiles(path.join(dir, EVIDENCE_DIR, String(wiId)), dir);
    for (const f of w.files) {
      let size = 0;
      try { size = fs.statSync(path.join(dir, f)).size; } catch { continue; }
      if (size > LARGE_EVIDENCE_BYTES) add('INFO', 'T-15', f, null, `證據檔 ${f} 有 ${formatBytes(size)}（超過 ${formatBytes(LARGE_EVIDENCE_BYTES)}）；建議壓縮截圖、裁切 log，或改存 CI artifact 並在報告中記錄連結`);
    }
  }
  return findings;
}

// ---------- CLI ----------

function formatPlan(p) {
  const out = [`Module：${p.module}（目前 Work Item：${p.work_item}）`];
  if (p.status === 'NOTHING') { out.push('沒有需要封存的測試報告或證據。'); return out.join('\n'); }
  if (p.commit) out.push(`封存 Commit：${p.commit}（${p.ref}）`);
  for (const g of p.groups) {
    out.push(`- ${g.wi}：${g.files.length} 個檔案，${g.size}`);
    for (const f of g.files) out.push(`    ${f}`);
  }
  for (const w of p.warnings) out.push(`注意：${w}`);
  if (p.problems.length) { out.push(p.status === 'NOT_APPLICABLE' ? '不封存：' : '不封存（有下列問題，全部檔案都保留）：'); for (const x of p.problems) out.push(`  ${x}`); }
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
  const usage = '用法：test-archive.mjs archive|history|restore <project> --module <module-dir> [選項]（見檔頭說明）';
  (async () => {
    let json = false;
    try {
      json = flag('--json');
      const module = opt('--module'), ref = opt('--ref'), workItem = opt('--work-item'), to = opt('--to');
      const dry = flag('--dry-run'), yes = flag('--yes') || process.env.ADF_YES === '1';
      const [mode, project] = argv;
      if (!mode || !project) fail(usage);
      const print = (r, text) => console.log(json ? JSON.stringify({tool: 'adf-test-archive', format: 1, ...r}, null, 2) : text);
      if (mode === 'archive') {
        const plan = planArchive({project, module, ref});
        if (plan.status !== 'READY' || dry) {
          print(plan, formatPlan(plan) + (dry && plan.status === 'READY' ? '\n（--dry-run：未寫入、未刪除）' : ''));
          process.exitCode = plan.status === 'BLOCKED' ? 1 : 0;
          return;
        }
        if (!yes) {
          if (!process.stdin.isTTY) fail('沒有互動終端，未刪除任何檔案；確認要封存時請加 --yes（或設定 ADF_YES=1）');
          console.error(formatPlan(plan));
          if (!(await confirm('封存上列檔案（寫入封存紀錄後從工作目錄刪除，可從 git 取回）？[y/N] '))) { console.error('已取消，未刪除任何檔案'); process.exitCode = 1; return; }
        }
        const r = applyArchive(plan, {project});
        print(r, `${formatPlan(plan)}\n已封存：${r.archived.join('、')}；紀錄在 ${r.history}。請與本次變更一起 commit。`);
        return;
      }
      if (mode === 'history') {
        const r = historyOf({project, module});
        print(r, r.rows.length ? r.rows.map(x => `${x.wi}\t${x.verdict}\t${unCode(x.commit).slice(0, 12)}\t${x.count} 個檔案\t${x.size}\t${x.time}`).join('\n') : '沒有封存紀錄。');
        return;
      }
      if (mode === 'restore') {
        const r = restoreArchive({project, module, workItem, to});
        print(r, `已從 ${r.commit.slice(0, 7)} 取回 ${r.files.length} 個檔案到：${r.to}`);
        return;
      }
      fail(usage);
    } catch (e) {
      if (json) console.log(JSON.stringify({tool: 'adf-test-archive', format: 1, fatal: e.message}, null, 2)); else console.error(`無法執行：${e.message}`);
      process.exitCode = 2;
    }
  })();
}
