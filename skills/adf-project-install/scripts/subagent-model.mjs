// 子代理模型（v5.20.0，core/module-format.md 14.6「子代理模型」）：由 autopilot.mjs 匯入，不單獨執行。
// checkModels／modelsFor：policy.yaml 的 models（等級與 Stage）→ 派工時要指定的模型。
// actualModel：派工後核對子代理實際使用的模型。只讀目前 Claude Code session 的子代理紀錄，只取模型名稱，不保存內容；
// 紀錄格式不是公開介面，讀不到或看不懂時一律回報 UNKNOWN，不影響任務結果。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MODEL_AGENTS = ['claude-code', 'codex'];
export const INHERIT = 'inherit';
const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable'];
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 檢查 models 的格式；stages 為全部 Stage（PIPELINE），fail 為丟出錯誤的函式 */
export function checkModels(models, stages, fail) {
  if (models === null || models === undefined) return {};
  const bad = msg => fail(`policy.yaml 的 models ${msg}`);
  if (!isObj(models)) bad('必須包含 tiers 與 stages');
  const extra = Object.keys(models).filter(k => !['tiers', 'stages', 'phases'].includes(k));
  if (extra.length) bad(`只能有 tiers、stages 與 phases（目前：${extra.join('、')}）${extra.some(k => MODEL_AGENTS.includes(k)) ? '；v5.20.0-beta.2 的寫法已改為：模型名稱放在 tiers.<Agent>.<等級>，stages 只寫等級' : ''}`);
  const tiers = models.tiers ?? {}, map = models.stages ?? {};
  if (!isObj(tiers)) bad(`.tiers 必須依 ${MODEL_AGENTS.join('、')} 分開設定`);
  if (!isObj(map)) bad('.stages 必須是「Stage: 等級」的清單，全部相同時寫 default: <等級>');
  for (const [agent, t] of Object.entries(tiers)) {
    if (!MODEL_AGENTS.includes(agent)) bad(`.tiers 只能有 ${MODEL_AGENTS.join('、')}（目前：${agent}）`);
    if (t === null) continue;
    if (!isObj(t)) bad(`.tiers.${agent} 必須是「等級: 模型」的清單`);
    for (const [tier, v] of Object.entries(t)) {
      if (tier === INHERIT) bad(`.tiers.${agent} 的等級不可命名為 ${INHERIT}`);
      if (typeof v !== 'string' || !/^[\w.:/@[\]-]+$/.test(v)) bad(`.tiers.${agent}.${tier} 的模型名稱不正確`);
      if (agent === 'claude-code' && v.startsWith('claude-')) bad(`.tiers.${agent}.${tier} 只能用別名（例如 opus、sonnet、haiku），派工時不接受完整模型 ID（目前：${v}）`);
    }
  }
  const agents = Object.entries(tiers).filter(([, t]) => isObj(t) && Object.keys(t).length);
  const groups = [...new Set(stages.map(s => s.split('.')[0]))];
  const tier = (key, v) => {
    if (v === null || v === INHERIT) return;
    if (typeof v !== 'string') bad(`.stages.${key} 必須是等級名稱`);
    if (!agents.length) bad(`.stages.${key} 使用等級「${v}」，但 tiers 沒有定義任何等級`);
    const miss = agents.filter(([, t]) => !Object.hasOwn(t, v)).map(([a]) => a);
    if (miss.length) bad(`.stages.${key} 的等級「${v}」沒有定義在 tiers.${miss.join('、tiers.')}（這裡寫等級，不寫模型名稱）`);
  };
  const phases = models.phases ?? {};
  if (!isObj(phases)) bad('.phases 必須是「工作段: 等級」的清單');
  for (const [key, v] of Object.entries(phases)) {
    if (!['default', 'design', 'develop', 'test'].includes(key)) bad(`.phases 沒有工作段「${key}」（可用：default、design、develop、test）`);
    tier(`phases.${key}`, v);
  }
  for (const [key, v] of Object.entries(map)) {
    if (key !== 'default' && !groups.includes(key)) bad(`.stages 沒有 Stage「${key}」（可用：default、${groups.join('、')}）`);
    if (key === 'default' || !isObj(v)) { tier(key, v); continue; }
    for (const [sub, x] of Object.entries(v)) {
      if (sub !== 'default' && !stages.includes(`${key}.${sub}`)) bad(`.stages 沒有 Stage「${key}.${sub}」`);
      tier(`${key}.${sub}`, x);
    }
  }
  return models;
}

/** 任務派工時要指定的模型 {agent: 模型}；沒有設定或 inherit 的不列，沿用執行環境的預設 */
export function modelsFor(policy, stage, segment = null) {
  const {tiers, stages: map = {}, phases = {}} = policy.models || {}, [group, sub] = stage.split('.'), out = {};
  if (!isObj(tiers) || !isObj(map)) return out;
  // 整個工作段交給一個子代理時用 phases；沒有設定時用 stages.default
  const g = map[group], tier = segment ? phases?.[segment] ?? phases?.default ?? map.default : (isObj(g) ? g[sub] ?? g.default : g) ?? map.default;
  if (!tier || tier === INHERIT) return out;
  for (const agent of MODEL_AGENTS) {
    const v = isObj(tiers[agent]) ? tiers[agent][tier] : null;
    if (v && v !== INHERIT) out[agent] = v;
  }
  return out;
}

/** 指定的別名與實際模型 ID 是否相符：true、false，或 null（無法判斷） */
export function sameModel(alias, actual, env = process.env) {
  const strip = s => String(s).replace(/\[[^\]]*\]$/, '').toLowerCase();
  const a = strip(alias), m = strip(actual), mapped = FAMILIES.includes(a) && env[`ANTHROPIC_DEFAULT_${a.toUpperCase()}_MODEL`];
  if (mapped && strip(mapped) === m) return true;
  if (m === a || m.split(/[^a-z0-9]+/).includes(a)) return true;
  return FAMILIES.includes(a) ? false : null;
}

const unknown = (requested, reason) => ({requested, actual: [], state: 'UNKNOWN', reason});
/** 核對一次派工：{requested, actual, state: MATCH|MISMATCH|UNKNOWN, reason?} */
export function actualModel({requested, run, task, since, env = process.env}) {
  try {
    const sid = env.CLAUDE_CODE_SESSION_ID;
    if (!sid || !/^[\w-]+$/.test(sid)) return unknown(requested, '目前環境沒有可讀取的子代理紀錄');
    const root = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects'), from = Date.parse(since) || 0;
    const mark = `${run}/handoff/${task}.md`;
    let hit = null;
    for (const proj of fs.readdirSync(root)) {
      const dir = path.join(root, proj, sid, 'subagents');
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        if (!f.endsWith('.jsonl') || fs.statSync(p).mtimeMs < from) continue;
        const rows = fs.readFileSync(p, 'utf8').split('\n').flatMap(l => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });
        const first = rows.find(r => r.type === 'user'), at = Date.parse(first?.timestamp) || 0;
        if (!first || at < from || !JSON.stringify(first.message?.content ?? '').replace(/\\+/g, '/').includes(mark)) continue;
        if (!hit || at > hit.at) hit = {at, models: [...new Set(rows.filter(r => r.type === 'assistant').map(r => r.message?.model).filter(m => typeof m === 'string' && m && !m.startsWith('<')))]};
      }
    }
    if (!hit?.models.length) return unknown(requested, '找不到這次派工的子代理紀錄');
    const same = hit.models.map(m => sameModel(requested, m, env));
    if (same.includes(false)) return {requested, actual: hit.models, state: 'MISMATCH'};
    return {requested, actual: hit.models, state: same.includes(null) ? 'UNKNOWN' : 'MATCH', ...(same.includes(null) ? {reason: '無法判斷別名對應的模型'} : {})};
  } catch { return unknown(requested, '無法讀取子代理紀錄'); }
}
