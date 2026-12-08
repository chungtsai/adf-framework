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
  let real = null;
  try { real = fs.realpathSync(cwd); } catch { /* 交給 git 回報 */ }
  if (real) for (const t of cache.tops) if (inside(real, t.real) && !nestedRepo(real, t.real)) { cache.stats.hit++; return t.out; }
  const k = `${cwd}\0rev-parse\0--show-toplevel`;
  if (cache.git.has(k)) { cache.stats.hit++; return cache.git.get(k); }
  const out = spawnGit(cwd, ['rev-parse', '--show-toplevel'], cache);
  cache.git.set(k, out);
  if (out) { try { cache.tops.push({real: fs.realpathSync(out.trim()), out}); } catch { /* 略過 */ } }
  return out;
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
