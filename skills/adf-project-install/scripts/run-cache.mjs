// 單次執行的共用快取（v5.9.0）：一份報表要檢查很多 Module，同一個 git 查詢或同一份專案檔案不必每個 Module 各做一次。
// 只用於「執行期間不寫入專案、也不變更 git 狀態」的唯讀流程（report.mjs 的 buildReport）；
// 會重新執行 Hook（module-check --gate）等可能寫檔的流程不得傳入快取。
// 沒有傳入快取（cache 為 undefined）時，git() 與 memo() 的行為和直接執行完全相同。
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const MAX_BUFFER = 64 * 1024 * 1024;

export function createRunCache() {
  return {git: new Map(), tops: [], memo: new Map(), stats: {spawn: 0, hit: 0}};
}

function spawnGit(cwd, args, cache, input) {
  if (cache) cache.stats.spawn++;
  try {
    const r = spawnSync('git', args, {cwd, input, encoding: input === undefined ? 'utf8' : 'buffer', maxBuffer: MAX_BUFFER, windowsHide: true});
    return r.status === 0 ? r.stdout : null;
  } catch { return null; }
}

/** 一般 key-value 快取；cache 為 undefined 時直接計算 */
export function memo(cache, kind, key, fn) {
  if (!cache) return fn();
  const k = `${kind}\0${key}`;
  if (cache.memo.has(k)) { cache.stats.hit++; return cache.memo.get(k); }
  const v = fn();
  cache.memo.set(k, v);
  return v;
}

const inside = (p, top) => p === top || p.startsWith(top + path.sep);
// p 與 top 之間（不含 top）有 .git（巢狀 repo 或 submodule）時不能沿用 top
function nestedRepo(p, top) {
  for (let d = p; d !== top; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return true;
    if (path.dirname(d) === d) return true;
  }
  return false;
}

/** 執行 git，回傳 stdout（字串）；失敗為 null。有快取時同一個 cwd＋參數只執行一次 */
export function git(cwd, args, cache) {
  if (!cache) return spawnGit(cwd, args);
  if (args.length === 2 && args[0] === 'rev-parse' && args[1] === '--show-toplevel') return showToplevel(cwd, cache);
  const k = `${cwd}\0${args.join('\0')}`;
  if (cache.git.has(k)) { cache.stats.hit++; return cache.git.get(k); }
  const v = spawnGit(cwd, args, cache);
  cache.git.set(k, v);
  return v;
}

// 同一個 repo 內的資料夾沿用已查到的 top（中間沒有其他 .git 才沿用）
function showToplevel(cwd, cache) {
  const k = `${cwd}\0rev-parse\0--show-toplevel`;
  if (cache.git.has(k)) { cache.stats.hit++; return cache.git.get(k); }
  let real = null;
  try { real = realpath(cwd, cache); } catch { /* 交給 git 回報 */ }
  if (real) for (const t of cache.tops) if (inside(real, t.real) && !nestedRepo(real, t.real)) { cache.stats.hit++; cache.git.set(k, t.out); return t.out; }
  const out = spawnGit(cwd, ['rev-parse', '--show-toplevel'], cache);
  cache.git.set(k, out);
  if (out) { try { cache.tops.push({real: realpath(out.trim(), cache), out}); } catch { /* 略過 */ } }
  return out;
}

/** 快取 fs.realpathSync；cache 為 undefined 時直接執行 */
export function realpath(p, cache) {
  if (!cache) return fs.realpathSync(p);
  return memo(cache, 'realpath', p, () => fs.realpathSync(p));
}

/**
 * 預先以一次 `git cat-file --batch-check` 檢查多個 `<object>` 是否存在，
 * 存成與 `git cat-file -e <spec>` 相同的快取結果（存在為 ''，不存在／有歧義為 null）。
 */
export function prefetchExists(top, specs, cache) {
  if (!cache) return;
  const todo = [...new Set(specs)].filter(s => s && !s.includes('\n') && !cache.git.has(`${top}\0cat-file\0-e\0${s}`));
  if (!todo.length) return;
  const out = spawnGit(top, ['cat-file', '--batch-check=%(objecttype)'], cache, Buffer.from(`${todo.join('\n')}\n`, 'utf8'));
  if (!out) return;
  const lines = out.toString('utf8').split('\n');
  for (let i = 0; i < todo.length; i++) {
    const line = lines[i];
    if (line === undefined || line === '') return; // 輸出異常：其餘交給逐一執行
    const k = `${top}\0cat-file\0-e\0${todo[i]}`;
    if (line.endsWith(' missing') || line.endsWith(' ambiguous')) cache.git.set(k, null);
    else if (/^(blob|tree|commit|tag)$/.test(line)) cache.git.set(k, '');
    else return;
  }
}

/**
 * 預先以一次 `git log` 取得 modulesRel 底下所有 `<module>/manifest.yaml` 的 commit 歷史（由新到舊），
 * 存成與 `git log --format=%H -- <relFile>` 相同的快取結果。knownRelPaths 為已知存在於磁碟的 manifest.yaml 相對路徑陣列。
 */
export function prefetchManifestLogs(top, modulesRel, cache, knownRelPaths = []) {
  if (!cache) return;
  const key = `${top}\0${modulesRel}`;
  memo(cache, 'manifestLogs', key, () => {
    const args = ['-c', 'core.quotePath=false', 'log', '-m', '--name-only', '--format=ADF_COMMIT:%H %cI', '--', modulesRel || '.'];
    const out = spawnGit(top, args, cache);
    if (out === null) return false;
    const prefix = modulesRel ? `${modulesRel}/` : '';
    const map = new Map();
    for (const rel of knownRelPaths) map.set(rel, []);
    let cur = null;
    const times = new Map(); // commit 時間（revisions.mjs 使用），與歷史同一次查詢取得
    for (const raw of out.split('\n')) {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (!line) continue;
      if (line.startsWith('ADF_COMMIT:')) { const at = line.indexOf(' '); cur = line.slice(11, at); times.set(cur, line.slice(at + 1)); continue; }
      if (!cur || !line.endsWith('/manifest.yaml')) continue;
      if (prefix && !line.startsWith(prefix)) continue;
      const rest = prefix ? line.slice(prefix.length) : line;
      if (rest.indexOf('/') !== rest.lastIndexOf('/')) continue; // 只處理 <module>/manifest.yaml 一層
      let arr = map.get(line);
      if (!arr) { arr = []; map.set(line, arr); }
      if (arr[arr.length - 1] !== cur) arr.push(cur);
    }
    cache.memo.set(`commitTimes\0${top}\0${modulesRel || '.'}`, times);
    for (const [rel, commits] of map) {
      const k = `${top}\0log\0--format=%H\0--\0${rel}`;
      if (!cache.git.has(k)) cache.git.set(k, commits.length ? `${commits.join('\n')}\n` : '');
    }
    return true;
  });
}

/**
 * 預先以一次 `git cat-file --batch` 讀取多個 `<commit>:<path>`，存成與 `git show <spec>` 相同的快取結果。
 * 只處理檔案（blob）；不存在或有歧義的 spec 與 `git show` 一樣得到 null。沒有快取時不做任何事。
 */
export function prefetchShow(top, specs, cache) {
  if (!cache) return;
  const todo = [...new Set(specs)].filter(s => !s.includes('\n') && !cache.git.has(`${top}\0show\0${s}`));
  if (!todo.length) return;
  const out = spawnGit(top, ['cat-file', '--batch'], cache, Buffer.from(`${todo.join('\n')}\n`, 'utf8'));
  if (!out) return;
  let pos = 0;
  for (const spec of todo) {
    const nl = out.indexOf(10, pos);
    if (nl < 0) return;
    const head = out.subarray(pos, nl).toString('utf8');
    pos = nl + 1;
    const m = /^[0-9a-f]{40,64} (\w+) (\d+)$/.exec(head);
    if (!m) {
      if (!/ (missing|ambiguous)$/.test(head)) return; // 無法辨識的輸出：其餘交給逐一執行
      cache.git.set(`${top}\0show\0${spec}`, null);
      continue;
    }
    const size = Number(m[2]);
    if (m[1] === 'blob') cache.git.set(`${top}\0show\0${spec}`, out.subarray(pos, pos + size).toString('utf8'));
    pos += size + 1;
  }
}
