// 報表的增量重算（v5.9.0）：Module 的輸入沒變時沿用上一次的計算結果，只重算有變的 Module。
// 快取是本機資料（含檔案時間），存在專案 .adf/reports/cache/（自帶 .gitignore，不提交）；
// 刪除這個資料夾或使用 --full 即完整重算。規格見 core/module-format.md 10.9。
//
// 一個 Module 的結果取決於（任一項不同就重算）：
// - 全域：工具程式（CODE_ID）、resources.json 版本、skills-lock.json、是否檢查版控、Module 清單、standards/ 全部檔案、專案通用語言 glossary.md、模組地圖 module-map.md
// - 自己的資料夾：全部檔案的路徑、大小與修改時間
// - 關聯：Module Links 目標 Module 的資料夾、其他 Module 指向自己的 Module Links
// - 測試報告引用的專案內證據檔（module-check 檢查時實際查看的路徑）
// - 版控（有檢查版控時）：HEAD 時 Module 資料夾的 tree、base_ref 是否存在；
//   專案 Hook 生效時另加 HEAD、git status、Hook log 與 base_ref 起的異動檔案；有流程型 Hook 時含程式內容雜湊（H-05）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {parseYaml} from './module-check.mjs';
import {readModuleLinks} from './module-links.mjs';
import {loadHooks, changedFiles, codeState} from './hooks.mjs';
import {git, memo, prefetchExists, realpath} from './run-cache.mjs';

export const CACHE_FORMAT = 1;
export const CACHE_DIR = '.adf/reports/cache';
const CACHE_FILE = 'modules.json';
const VERSION = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../references/resources.json'), 'utf8')).version;

const sha = v => crypto.createHash('sha1').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
const toPosix = p => p.split(path.sep).join('/');

/** 檔案特徵：大小＋修改時間＋變更時間；不存在為 null */
export function fileSig(p) {
  try {
    const st = fs.statSync(p);
    return st.isFile() ? `f:${st.size}:${st.mtimeMs}:${st.ctimeMs}` : st.isDirectory() ? 'd' : 'o';
  } catch { return null; }
}

/** 資料夾特徵：遞迴列出全部檔案的相對路徑與特徵（symlink 記錄指向與目標的特徵） */
export function dirSig(dir) {
  const out = [];
  const walk = (abs, rel) => {
    let list;
    try { list = fs.readdirSync(abs, {withFileTypes: true}); } catch { return; }
    for (const e of list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const a = path.join(abs, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) { let t = null; try { t = fs.readlinkSync(a); } catch { /* 略過 */ } out.push(`${r}\0l:${t}:${fileSig(a)}`); }
      else if (e.isDirectory()) { out.push(`${r}/`); walk(a, r); }
      else out.push(`${r}\0${fileSig(a)}`);
    }
  };
  if (!fs.existsSync(dir)) return null;
  walk(dir, '');
  return sha(out.join('\n'));
}

function readCache(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j && j.format === CACHE_FORMAT && j.modules && typeof j.modules === 'object' ? j : null;
  } catch { return null; }
}

/**
 * 開啟專案的報表快取。ids：這次要計算的 Module；allIds：modules/ 下全部 Module（判斷關聯與目標是否存在）。
 * 回傳 {get(id), put(id, report, touched), save(), stats}；get 找到相同輸入的結果時回傳一份新的物件，否則 null。
 */
export function openReportCache(project, {codeId, git: gitEnabled = true, allIds, runCache}) {
  const root = path.resolve(project);
  const modulesDir = path.join(root, 'modules');
  const dir = path.join(root, CACHE_DIR), file = path.join(dir, CACHE_FILE);
  const stats = {reused: 0, computed: 0, reasons: {}};

  // 全域輸入
  const hooks = memo(runCache, 'hooks', root, () => loadHooks(root));
  const top = gitEnabled ? git(root, ['rev-parse', '--show-toplevel'], runCache)?.trim() || null : null;
  // Hook 生效但沒有版控資訊時，Hook 腳本是否存在等專案層狀態無法判斷：不沿用
  const usable = !(hooks.active && !top);
  let hookGit = null;
  if (hooks.active && top) {
    hookGit = {
      head: git(top, ['rev-parse', 'HEAD'], runCache)?.trim() || null,
      status: sha(git(top, ['status', '--porcelain', '--untracked-files=all'], runCache) || ''),
      logs: dirSig(path.join(root, '.adf/hook-logs')),
    };
  }
  const global = sha({
    format: CACHE_FORMAT, code: codeId, version: VERSION, git: gitEnabled, modules: allIds,
    standards: dirSig(path.join(root, 'standards')), lock: fileSig(path.join(root, 'skills-lock.json')), glossary: fileSig(path.join(root, 'glossary.md')), moduleMap: fileSig(path.join(root, 'module-map.md')), hookGit,
  });

  // 每個 Module 的資料夾特徵、Module Links 與反向 incoming map（解析一次，所有 Module 共用，O(N*L)）
  const dirSigs = new Map(), links = new Map(), incomingByTarget = new Map(), baseById = new Map();
  for (const id of allIds) {
    const d = path.join(modulesDir, id);
    dirSigs.set(id, dirSig(d));
    const ls = memo(runCache, 'links', d, () => { try { return readModuleLinks(d); } catch { return null; } });
    const list = ls?.links || [];
    links.set(id, list);
    for (const l of list) {
      if (!l.target || l.target === id) continue;
      let arr = incomingByTarget.get(l.target);
      if (!arr) { arr = []; incomingByTarget.set(l.target, arr); }
      arr.push([id, l]);
    }
  }
  // HEAD 時各 Module 資料夾的 tree（一次列出 modules/）
  const trees = new Map();
  if (top) {
    let rel = null;
    try { rel = toPosix(path.relative(realpath(top, runCache), realpath(modulesDir, runCache))); } catch { rel = null; }
    if (rel !== null && !rel.startsWith('..')) {
      for (const line of (git(top, ['ls-tree', 'HEAD', '--', rel ? `${rel}/` : '.'], runCache) || '').split('\n')) {
        const m = /^\d+ tree ([0-9a-f]+)\t(.+)$/.exec(line);
        if (m) trees.set(path.posix.basename(m[2]), m[1]);
      }
    }
  }

  const baseOf = id => {
    if (baseById.has(id)) return baseById.get(id);
    let base = null;
    try {
      const m = parseYaml(fs.readFileSync(path.join(modulesDir, id, 'manifest.yaml'), 'utf8').replace(/^\uFEFF/, ''));
      const b = m?.work_item?.base_ref;
      base = b === null || b === undefined || b === '' ? null : String(b);
    } catch { base = null; }
    baseById.set(id, base);
    return base;
  };
  if (top) {
    const specs = [];
    for (const id of allIds) { const b = baseOf(id); if (b) specs.push(`${b}^{commit}`); }
    prefetchExists(top, specs, runCache);
  }
  const keyOf = id => {
    const own = links.get(id) || [];
    const targets = [...new Set(own.map(l => l.target).filter(Boolean))].sort().map(t => [t, dirSigs.get(t) ?? null]);
    const incoming = incomingByTarget.get(id) || [];
    let vcs = null;
    if (top) {
      const base = baseOf(id);
      vcs = {
        tree: trees.get(id) ?? null, base,
        baseExists: base ? git(top, ['cat-file', '-e', `${base}^{commit}`], runCache) !== null : null,
        changed: hookGit && base ? memo(runCache, 'changedFiles', base, () => sha(changedFiles(root, base, runCache) || [])) : null,
        code: hookGit && base && hooks.hooks.some(h => h.enabled && h.type === 'flow') ? codeState(root, base, runCache) : null,
      };
    }
    return sha({global, own: dirSigs.get(id) ?? null, targets, incoming, vcs});
  };

  const old = readCache(file);
  const entries = {};
  const keys = new Map();
  const key = id => { if (!keys.has(id)) keys.set(id, keyOf(id)); return keys.get(id); };
  const miss = (id, why) => { stats.computed++; stats.reasons[why] = (stats.reasons[why] || 0) + 1; return null; };

  return {
    stats,
    /** 完整重算：不沿用，計算後照常寫回 */
    skip(id) { return miss(id, 'full'); },
    get(id) {
      if (!usable) return miss(id, 'hooks-without-git');
      const e = old?.modules?.[id];
      if (!e) return miss(id, 'new');
      if (e.key !== key(id)) return miss(id, 'changed');
      if (Object.entries(e.files || {}).some(([p, s]) => fileSig(path.join(root, p)) !== s)) return miss(id, 'evidence');
      stats.reused++;
      entries[id] = e;
      const src = e.report;
      const r = src.links?.links
        ? {...src, links: {...src.links, links: src.links.links.map(l => ({...l}))}}
        : {...src};
      Object.defineProperty(r, 'changed', {value: e.changed || {}, enumerable: false});
      return r;
    },
    /** touched：module-check 實際查看過的專案內檔案（絕對路徑）；Module 自己資料夾內的已由資料夾特徵涵蓋 */
    put(id, report, touched = []) {
      if (!usable) return;
      let realRoot = root;
      try { realRoot = realpath(root, runCache); } catch { /* 沿用 */ }
      const own = path.join(realRoot, 'modules', id) + path.sep, files = {};
      for (const p of touched) {
        const rel = path.relative(realRoot, p);
        if (rel.startsWith('..') || path.isAbsolute(rel) || p.startsWith(own)) continue;
        files[toPosix(rel)] = fileSig(p);
      }
      entries[id] = {key: key(id), files, changed: report.changed || {}, report};
    },
    /** 寫回快取：只保留這次有計算或沿用的 Module，加上沒有在這次範圍內、仍存在的舊項目 */
    save() {
      if (!usable) return false;
      const modules = {};
      for (const id of allIds) if (entries[id]) modules[id] = entries[id]; else if (old?.modules?.[id]) modules[id] = old.modules[id];
      try {
        fs.mkdirSync(dir, {recursive: true});
        const ignore = path.join(dir, '.gitignore');
        if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '# ADF 報表的本機快取（檔案時間只在這台電腦有效），不提交\n*\n');
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({format: CACHE_FORMAT, modules}));
        fs.renameSync(tmp, file);
        return true;
      } catch { return false; } // 快取寫不進去不影響報表
    },
  };
}
