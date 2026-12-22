// Module 的變更紀錄與版本號（core/module-format.md 10.11）：每個 Work Item 是 Module 的一版（V1、V2…），
// 由 manifest.yaml 的版控歷史取得每一版的內容、是否完成（結案）與變更的 ID，區分「首次開發」與「結案後異動」，
// 並找出在多個版本重複異動的功能。只讀資料、不寫檔，也不需要團隊另外填寫版本號。
import fs from 'node:fs';
import path from 'node:path';
import {parseYaml, gitLocation} from './module-check.mjs';
import {readHistory} from './test-archive.mjs';
import {git, memo, prefetchShow} from './run-cache.mjs';

// 版本性質：INITIAL＝Module 的第一版；POST_CLOSE＝前一版已完成後才開的異動；OVERLAP＝前一版還沒完成就開了新的 Work Item；
// UNKNOWN＝找得到的第一版就是 CHANGE，或有無法排序的舊 Work Item，無法判斷前一版
export const REVISION_PHASES = ['INITIAL', 'POST_CLOSE', 'OVERLAP', 'UNKNOWN'];
// 版本狀態：CLOSED＝適用 Stage 全部完成；IN_PROGRESS＝目前進行中；SUPERSEDED＝沒有完成就被下一版取代
export const REVISION_STATES = ['CLOSED', 'IN_PROGRESS', 'SUPERSEDED'];
const KINDS = ['added', 'modified', 'removed'];
// 重複異動的「功能」：需求、Legacy 行為、規則與情境；測試（TC）隨功能調整，不列入
const FEATURE = /^(REQ|LB|BR|VAL|Q|UI|FS)-/;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const validId = id => id !== null && id !== undefined && id !== '' && String(id) !== 'CHANGE_ME';

// 已被取代的 Work Item 沒有 acceptance 欄位（5.5.0 之前建立）時不因此視為未完成
function isDone(manifest, progressOf, superseded) {
  const p = progressOf(manifest);
  const legacy = superseded && !(isObj(manifest?.status?.verification) && 'acceptance' in manifest.status.verification)
    && p.stages.some(s => s.key === 'verification.acceptance' && s.raw === null);
  return p.total > 0 && p.done === p.total - (legacy ? 1 : 0);
}

// commit 時間：有快取時整個 modules/ 只查一次
function commitTime(loc, commit, cache) {
  if (!commit) return null;
  if (!cache) return git(loc.top, ['show', '-s', '--format=%cI', commit])?.trim() || null;
  const scope = path.posix.dirname(loc.rel || '.');
  const all = memo(cache, 'commitTimes', `${loc.top}\0${scope}`, () => {
    const out = git(loc.top, ['log', '--full-history', '--format=%H %cI', '--', scope], cache) || '';
    return new Map(out.split('\n').filter(Boolean).map(l => l.split(' ')));
  });
  return all.get(commit) ?? (git(loc.top, ['show', '-s', '--format=%cI', commit], cache)?.trim() || null);
}

// 由舊到新的 manifest 版本：[{commit, manifest}]；無法解析的版本略過
function manifestVersions(loc, cache) {
  const file = loc.rel ? `${loc.rel}/manifest.yaml` : 'manifest.yaml';
  const commits = (git(loc.top, ['log', '--format=%H', '--', file], cache) || '').split('\n').filter(Boolean).reverse();
  prefetchShow(loc.top, commits.map(c => `${c}:${file}`), cache);
  const out = [];
  for (const commit of commits) {
    try {
      const manifest = parseYaml((git(loc.top, ['show', `${commit}:${file}`], cache) || '').replace(/^\uFEFF/, ''));
      if (isObj(manifest) && isObj(manifest.work_item)) out.push({commit, manifest});
    } catch { /* 略過 */ }
  }
  return out;
}

// 檔名或封存紀錄提到、但版控歷史中找不到的 Work Item（沒有版控、或導入版控之前的）：無法得知順序與是否完成
function idsFromFiles(dir) {
  const ids = new Set();
  const scan = (sub, re) => { try { for (const f of fs.readdirSync(path.join(dir, sub))) { const m = re.exec(f); if (m) ids.add(m[1]); } } catch { /* 沒有資料夾 */ } };
  scan('verification', /^(?:acceptance|test-report)-(.+)\.md$/);
  scan('decisions', /^(.+)\.md$/);
  try { for (const r of readHistory(dir).rows) { const id = String(r.wi ?? '').replace(/^`|`$/g, ''); if (id) ids.add(id); } } catch { /* 無法讀取 */ }
  return [...ids].filter(validId);
}

/**
 * Module 的變更紀錄。progressOf：report.mjs 的 stageProgress；titles：Map<ID, 說明>（重複異動清單用）。
 * 回傳 {source, current, versions, closed, reopened, unordered, shallow, repeated}；尚未建立 Work Item 且沒有歷史時 current 為 null。
 */
export function revisionsOf(dir, {manifest, progressOf, gitEnabled = true, cache, titles = new Map()}) {
  const loc = gitEnabled ? gitLocation(dir, cache) : null;
  const groups = new Map(); // Work Item ID → 由舊到新的 manifest 版本
  for (const v of loc ? manifestVersions(loc, cache) : []) {
    if (!validId(v.manifest.work_item.id)) continue;
    const id = String(v.manifest.work_item.id);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(v);
  }
  const wi = manifest?.work_item || {};
  const curId = validId(wi.id) ? String(wi.id) : null;
  if (curId) { // 目前的工作目錄一律是最後一版
    const own = groups.get(curId) || [];
    groups.delete(curId);
    groups.set(curId, [...own, {commit: null, manifest}]);
  }
  const unordered = idsFromFiles(dir).filter(id => !groups.has(id)).sort((a, b) => a.localeCompare(b, 'en', {numeric: true}));
  const versions = [];
  for (const [id, list] of groups) {
    const isCurrent = id === curId, last = list.at(-1).manifest, w = last.work_item, prev = versions.at(-1);
    const flags = list.map(v => isDone(v.manifest, progressOf, !isCurrent));
    let reopened = 0, closedAt = null;
    flags.forEach((done, i) => {
      if (done && !flags[i - 1]) closedAt = list[i].commit;
      if (!done && flags[i - 1]) { reopened++; closedAt = null; }
    });
    const intents = Array.isArray(w.intents) ? w.intents.map(String) : [];
    const p = progressOf(last), closed = flags.at(-1);
    versions.push({
      version: versions.length + 1, id, type: w.type ?? null, intents, title: w.title ?? null, current: isCurrent,
      phase: prev ? (prev.state === 'CLOSED' ? 'POST_CLOSE' : 'OVERLAP') : w.type === 'CHANGE' || unordered.length ? 'UNKNOWN' : 'INITIAL',
      state: closed ? 'CLOSED' : isCurrent ? 'IN_PROGRESS' : 'SUPERSEDED',
      percent: p.percent, done: p.done, total: p.total, reopened,
      started_at: loc ? commitTime(loc, list[0].commit, cache) : null,
      closed_at: loc ? commitTime(loc, closedAt, cache) : null,
      changes: Object.fromEntries(KINDS.map(k => [k, (Array.isArray(w.changes?.[k]) ? w.changes[k] : []).map(String)])),
    });
  }
  const seen = new Map();
  for (const v of versions) for (const kind of KINDS) for (const id of new Set(v.changes[kind])) {
    if (!FEATURE.test(id)) continue;
    if (!seen.has(id)) seen.set(id, []);
    seen.get(id).push({version: v.version, work_item: v.id, kind});
  }
  // 新增不算異動：建立之後在兩個以上版本被修改或刪除才是重複異動
  const repeated = [...seen].map(([id, history]) => ({id, title: titles.get(id) ?? null, times: history.filter(h => h.kind !== 'added').length, history}))
    .filter(x => x.times > 1).sort((a, b) => b.times - a.times || a.id.localeCompare(b.id, 'en', {numeric: true}));
  return {
    source: loc ? 'git' : 'manifest', current: versions.find(v => v.current)?.version ?? null, versions,
    closed: versions.filter(v => v.state === 'CLOSED').length, reopened: versions.reduce((s, v) => s + v.reopened, 0),
    unordered, shallow: loc ? git(loc.top, ['rev-parse', '--is-shallow-repository'], cache)?.trim() === 'true' : false, repeated,
  };
}

/** 專案加總：目前版本的性質分布（modules 為有目前版本的 Module 數）、交付過的 Module、進行中的結案後異動、重複異動的功能 */
export function revisionTotals(modules) {
  const out = {modules: 0, phases: Object.fromEntries(REVISION_PHASES.map(p => [p, 0])), delivered: 0, post_close_open: 0, versions: 0, reopened: 0, repeated: 0};
  for (const m of modules) {
    const r = m.revisions, cur = r?.versions.find(v => v.current);
    if (!r) continue;
    out.versions += r.versions.length; out.reopened += r.reopened; out.repeated += r.repeated.length;
    if (r.closed) out.delivered++;
    if (!cur) continue;
    out.modules++; out.phases[cur.phase]++;
    if (cur.phase === 'POST_CLOSE' && cur.state === 'IN_PROGRESS') out.post_close_open++;
  }
  return out;
}
