#!/usr/bin/env node
// ADF 進度報表：彙整專案所有 Module 的 Stage 進度、Review、Blocker、覆蓋率、結案預檢與檔案連結，輸出單檔互動 HTML 或 JSON。
// 資料一律來自 module-check.mjs（core/module-format.md）與 manifest.yaml；本工具只讀 Artifact，只寫入報表檔
// （預設在系統暫存資料夾），結案預檢不重新執行專案 Hook（G-13 依既有紀錄判斷）。產生後以系統預設瀏覽器開啟。
// 用法：node report.mjs <project> [--module <id>]... [--out <file.html>] [--json] [--no-git] [--no-open] [--next <module>=<skill>]...
// exit code：0 已產生；2 工具無法執行（找不到專案或 modules/）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkModule, parseYaml, YamlError, GATE_STATES} from './module-check.mjs';

export const REPORT_FORMAT = 1;

// Stage 顯示名稱與對應 Skill（順序即 manifest 範本順序）；工具建議只是提示，下一步以 adf-ask 判斷為準
export const STAGES = [
  ['analysis', '分析', null],
  ['specification', '規格', 'adf-business-rule'],
  ['standards', '規範適用性', 'adf-standards-applicability'],
  ['prototype', '畫面原型', 'adf-frontend-prototype'],
  ['design', '設計', 'adf-development-design'],
  ['development.backend', '後端開發', 'adf-backend-development'],
  ['development.frontend', '前端開發', 'adf-frontend-development'],
  ['verification.test_generation', '測試產生', 'adf-test-generation'],
  ['verification.execution', '測試執行', 'adf-develop'],
  ['verification.security', '安全驗證', 'adf-security-verification'],
  ['verification.legacy_baseline', 'Legacy 基準', 'adf-legacy-baseline'],
  ['verification.normalization', '結果正規化', 'adf-result-normalization'],
  ['verification.comparison', '結果比對', 'adf-result-comparison'],
  ['verification.traceability', '追溯檢查', 'adf-traceability-check'],
  ['verification.acceptance', '驗收', 'adf-acceptance-checklist'],
];
const DONE = ['done', 'passed'];
const ARTIFACT_FILES = [
  ['manifest.yaml', 'Manifest'], ['specification.md', '規格書（Read Model）'],
  ['spec/requirements.md', 'Requirement'], ['spec/rules.md', 'Rules'], ['spec/standards.md', 'Standards 適用性'],
  ['analysis/legacy-behavior.md', 'Legacy 行為清單'], ['design/design.md', 'Design'],
  ['verification/functional-scenarios.md', 'Functional Scenario'], ['verification/test-cases.md', 'Test Case'],
  ['verification/comparison.md', '結果比對'], ['verification/traceability.md', 'Traceability'],
];

const get = (o, p) => p.split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o);
const toPosix = p => p.split(path.sep).join('/');
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

export function stageState(v) {
  if (DONE.includes(v)) return 'done';
  if (v === 'not_applicable') return 'na';
  if (v === 'in_review') return 'review';
  if (v === 'failed') return 'failed';
  return 'pending';
}

export function stageProgress(manifest) {
  const stages = STAGES.map(([key, label, skill]) => {
    let raw = get(manifest?.status, key);
    if (raw && typeof raw === 'object') raw = raw.status; // prototype: {status, reason}
    return {key, label, skill, raw: raw ?? null, state: raw === undefined || raw === null ? 'pending' : stageState(raw)};
  });
  const applicable = stages.filter(s => s.state !== 'na');
  const done = applicable.filter(s => s.state === 'done').length;
  return {stages, done, total: applicable.length, percent: applicable.length ? Math.floor(done / applicable.length * 100) : 100,
    current: stages.find(s => s.state !== 'done' && s.state !== 'na')?.key ?? null};
}

// 工具建議（不取代 adf-ask）：未解決問題 → Human Review；第一個未完成 Stage → 對應 Skill；全部完成 → 結案預檢
export function nextHint({manifest, progress, gate}) {
  const wi = manifest?.work_item || {}, intents = Array.isArray(wi.intents) ? wi.intents : [];
  const q = manifest?.review?.questions || {};
  if (Number(q.unresolved) > 0 || manifest?.review?.status === 'QUESTIONS_PENDING')
    return {skill: 'Human Review', reason: `仍有 ${q.unresolved ?? '未知數量的'} 個未解決的 REV-Q 問題`};
  if (intents.some(i => ['SECURITY_FIX', 'REFACTOR'].includes(i)) && progress.current)
    return {skill: 'adf-develop', reason: `${intents.join('＋')} 依 Intent Routing 由 Orchestrator 決定下一個 Stage`};
  const cur = progress.stages.find(s => s.key === progress.current);
  if (cur) {
    let skill = cur.skill;
    if (cur.key === 'analysis') skill = intents.includes('BASELINE_ADOPTION') ? 'adf-baseline-adoption'
      : intents.includes('RETROFIT_VERIFY') ? 'adf-retrofit-verification'
      : wi.type === 'MIGRATION' ? 'adf-legacy-analysis' : 'adf-requirement-analysis';
    if (cur.state === 'review') return {skill: 'Human Review', reason: `${cur.label}等待 Human 簽核`};
    return {skill, reason: `第一個未完成的 Stage：${cur.label}（${cur.raw ?? '未填'}）`};
  }
  if (gate?.verdict === 'READY' || gate?.verdict === 'HUMAN_REQUIRED')
    return {skill: 'adf-development-complete', reason: gate.verdict === 'READY' ? '各 Stage 完成且結案預檢沒有阻擋項目' : '各 Stage 完成，結案預檢有待 Human 確認的 Gate'};
  const first = gate?.gates?.find(g => g.state === 'BLOCKED');
  return {skill: 'adf-develop', reason: first ? `結案預檢 ${first.id} ${first.name} 阻擋` : '依實際 Artifact 判斷下一個合法 Stage'};
}

function idBreakdown(defs) {
  const out = {};
  for (const [id, d] of defs || []) {
    const p = id.startsWith('REV-Q-') ? 'REV-Q' : id.split('-')[0];
    const s = d.status || '（未填）';
    (out[p] ||= {})[s] = (out[p][s] || 0) + 1;
  }
  return out;
}

function moduleReport(project, dir, opts) {
  const rel = toPosix(path.relative(project, dir));
  const files = ARTIFACT_FILES.map(([file, label]) => ({file: `${rel}/${file}`, label, exists: fs.existsSync(path.join(dir, file))}));
  const ver = path.join(dir, 'verification');
  if (fs.existsSync(ver)) for (const f of fs.readdirSync(ver).filter(f => /^acceptance-.+\.md$/.test(f)).sort())
    files.push({file: `${rel}/verification/${f}`, label: `驗收清單 ${f.slice(11, -3)}`, exists: true});
  const base = {id: path.basename(dir), path: rel, files};
  let r;
  try { r = checkModule(dir, {project, git: opts.git, gate: true, rerunHooks: false}); }
  catch (e) { return {...base, fatal: e instanceof YamlError ? `manifest.yaml 超出支援的 YAML 範圍：${e.message}` : e.message}; }
  let manifest = null;
  try { manifest = parseYaml(fs.readFileSync(path.join(dir, 'manifest.yaml'), 'utf8').replace(/^﻿/, '')); } catch { /* 已由 findings 回報 */ }
  const progress = stageProgress(manifest);
  const m = manifest || {}, wi = m.work_item || {};
  const override = opts.next?.[base.id];
  return {
    ...base,
    name: m.module?.name ?? null, origin: m.module?.origin ?? null,
    work_item: {id: wi.id ?? null, type: wi.type ?? null, intents: Array.isArray(wi.intents) ? wi.intents : [], title: wi.title ?? null,
      changes: {added: wi.changes?.added?.length ?? 0, modified: wi.changes?.modified?.length ?? 0, removed: wi.changes?.removed?.length ?? 0}},
    review: {status: m.review?.status ?? null, questions: m.review?.questions ?? null, approval: m.review?.approval ?? null},
    blockers: [...(Array.isArray(m.blockers) ? m.blockers : []), ...(Array.isArray(m.review?.blockers) ? m.review.blockers : [])].map(b => typeof b === 'object' ? JSON.stringify(b) : String(b)),
    progress, summary: r.summary, findings: r.findings, coverage: r.coverage, gate: r.gate, ids: idBreakdown(r.defs),
    next: override ? {skill: override, reason: 'adf-ask 依實際 Artifact 判斷', source: 'adf-ask'} : {...nextHint({manifest, progress, gate: r.gate}), source: 'tool'},
  };
}

function tree(project) {
  const skip = new Set(['.git', 'node_modules', '.claude', '.agents']);
  const walk = (abs, rel, depth) => {
    const out = [];
    for (const name of fs.readdirSync(abs).sort()) {
      if (skip.has(name)) continue;
      const a = path.join(abs, name), r = rel ? `${rel}/${name}` : name;
      const st = fs.lstatSync(a);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) out.push({name, path: r, children: depth < 6 ? walk(a, r, depth + 1) : []});
      else out.push({name, path: r});
    }
    return out;
  };
  return ['modules', 'standards', '.adf'].filter(d => fs.existsSync(path.join(project, d)))
    .map(d => ({name: d, path: d, children: walk(path.join(project, d), d, 1)}));
}

export function buildReport(projectDir, opts = {}) {
  const project = path.resolve(projectDir);
  const modulesDir = path.join(project, 'modules');
  if (!fs.existsSync(project) || !fs.statSync(project).isDirectory()) throw new Error(`找不到專案資料夾：${projectDir}`);
  if (!fs.existsSync(modulesDir)) throw new Error(`專案沒有 modules/：${projectDir}`);
  let ids = fs.readdirSync(modulesDir).filter(n => fs.existsSync(path.join(modulesDir, n, 'manifest.yaml'))).sort();
  if (opts.modules?.length) {
    const missing = opts.modules.filter(m => !ids.includes(m));
    if (missing.length) throw new Error(`找不到 Module：${missing.join('、')}`);
    ids = opts.modules;
  }
  const modules = ids.map(id => moduleReport(project, path.join(modulesDir, id), opts));
  let toolVersion = null;
  try { toolVersion = parseYaml(fs.readFileSync(path.join(project, '.adf/project.yaml'), 'utf8')).tool_version ?? null; } catch { /* 沒有或格式不符 */ }
  const lock = readJson(path.join(project, 'skills-lock.json'));
  const refs = lock?.skills ? [...new Set(Object.values(lock.skills).map(s => s?.ref).filter(Boolean))] : [];
  const ok = modules.filter(m => !m.fatal);
  const verdicts = {READY: 0, HUMAN_REQUIRED: 0, BLOCKED: 0, FATAL: modules.length - ok.length};
  for (const m of ok) verdicts[m.gate.verdict]++;
  const stagesDone = ok.reduce((s, m) => s + m.progress.done, 0), stagesTotal = ok.reduce((s, m) => s + m.progress.total, 0);
  return {
    tool: 'adf-report', format: REPORT_FORMAT, generated_at: (opts.now || new Date()).toISOString(),
    project: {name: path.basename(project), tool_version: toolVersion, skills_ref: refs},
    totals: {
      modules: modules.length, verdicts, stages_done: stagesDone, stages_total: stagesTotal,
      percent: stagesTotal ? Math.floor(stagesDone / stagesTotal * 100) : 0,
      error: ok.reduce((s, m) => s + m.summary.error, 0), warn: ok.reduce((s, m) => s + m.summary.warn, 0),
      blockers: ok.reduce((s, m) => s + m.blockers.length, 0),
    },
    gate_states: GATE_STATES,
    modules, sitemap: tree(project),
  };
}

// ---------- HTML（單檔、無外部資源，內網與離線可開） ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

export function renderHtml(report, {linkBase = ''} = {}) {
  const data = JSON.stringify({...report, link_base: linkBase}).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ADF 進度報表</title>
<meta name="description" content="${esc(report.project.name)} 的 ADF Module 進度、Review、覆蓋率與結案預檢（${esc(report.generated_at)}）">
<style>
:root{--bg:#f6f7f9;--card:#fff;--fg:#1d2330;--muted:#5d6675;--line:#dfe3ea;--accent:#2f6fde;
--done:#2e9b5f;--pending:#b8c0cc;--review:#d08a12;--failed:#d1453b;--na:#e9ecf1;--human:#d08a12;--blocked:#d1453b;--ready:#2e9b5f}
@media (max-width:600px){.kpi b{font-size:20px}}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#14171d;--card:#1d2129;--fg:#e6e9ef;--muted:#9aa3b2;--line:#2e3440;--accent:#6b9cff;--pending:#4a5260;--na:#262b34}}
:root[data-theme="dark"]{--bg:#14171d;--card:#1d2129;--fg:#e6e9ef;--muted:#9aa3b2;--line:#2e3440;--accent:#6b9cff;--pending:#4a5260;--na:#262b34}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 system-ui,"Noto Sans TC","Microsoft JhengHei",sans-serif}
header{background:var(--card);border-bottom:1px solid var(--line);padding:12px 16px;position:sticky;top:0;z-index:2}
header h1{font-size:18px;margin:0}header .meta{color:var(--muted);font-size:13px}
nav{display:flex;gap:4px;flex-wrap:wrap;margin-top:8px}nav a{padding:4px 12px;border-radius:999px;text-decoration:none;color:var(--fg);border:1px solid var(--line)}
nav a.on{background:var(--accent);color:#fff;border-color:var(--accent)}
main{max-width:1180px;margin:0 auto;padding:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin-bottom:16px;min-width:0}
.card h2{font-size:16px;margin:0 0 12px}.muted{color:var(--muted)}.small{font-size:13px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:16px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px}.kpi b{display:block;font-size:26px;line-height:1.2;overflow-wrap:anywhere}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}
.bar{height:10px;background:var(--na);border-radius:999px;overflow:hidden}.bar i{display:block;height:100%;background:var(--accent)}
.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;color:#fff;white-space:nowrap}
.b-READY,.b-PASS,.b-done{background:var(--ready)}.b-HUMAN_REQUIRED,.b-HUMAN,.b-review{background:var(--human)}
.b-BLOCKED,.b-FATAL,.b-failed,.b-ERROR{background:var(--blocked)}.b-NOT_APPLICABLE,.b-na{background:var(--pending)}.b-pending{background:var(--pending)}
.b-WARN{background:var(--review)}.b-INFO{background:var(--accent)}
.table{width:100%;border-collapse:collapse;font-size:14px}.table th,.table td{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top}
.scroll{overflow-x:auto}.mrow{cursor:pointer}.mrow:hover{background:var(--na)}
.pipe{display:flex;flex-wrap:wrap;gap:6px}.step{flex:1 1 110px;border-radius:8px;padding:6px 8px;font-size:13px;border-left:4px solid var(--pending);background:var(--na)}
.step.done{border-color:var(--done)}.step.review{border-color:var(--review)}.step.failed{border-color:var(--failed)}.step.na{opacity:.55}.step.cur{outline:2px solid var(--accent)}
.cov{display:grid;grid-template-columns:minmax(100px,170px) 1fr 100px;gap:8px;align-items:center;font-size:14px;margin:6px 0}
details{border-bottom:1px solid var(--line);padding:6px 0}summary{cursor:pointer}
.filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px}.filters button,.filters select{background:var(--card);color:var(--fg);border:1px solid var(--line);border-radius:6px;padding:4px 10px;font:inherit;font-size:13px}
.filters button.on{background:var(--accent);color:#fff;border-color:var(--accent)}
a{color:var(--accent)}ul.tree{list-style:none;padding-left:16px;margin:0}ul.tree li{margin:2px 0;overflow-wrap:anywhere}code{font-size:13px;overflow-wrap:anywhere}
.legend{display:flex;gap:12px;flex-wrap:wrap;font-size:13px}.legend span::before{content:"";display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;background:var(--c)}
.stack{display:flex;height:14px;border-radius:4px;overflow:hidden;background:var(--na)}.stack i{display:block;height:100%}
.empty{color:var(--muted);font-style:italic}
</style>
</head>
<body>
<header><h1>ADF 進度報表：<span id="pname"></span></h1><div class="meta" id="meta"></div><nav id="nav"></nav></header>
<main id="app"></main>
<script type="application/json" id="data">${data}</script>
<script>
(function(){
var R=JSON.parse(document.getElementById('data').textContent);
var GS=R.gate_states, STATE={done:'完成',pending:'未完成',review:'待簽核',failed:'不通過',na:'不適用'};
var VERDICT={READY:'可進結案 Gate',HUMAN_REQUIRED:'待 Human 確認',BLOCKED:'阻擋',FATAL:'無法檢查'};
var LEVEL={ERROR:'錯誤',WARN:'警告',INFO:'資訊'};
var SCOL={APPROVED:'var(--done)',VERIFIED:'#1f7a48',DRAFT:'var(--pending)',REVIEW_REQUIRED:'var(--review)',UNKNOWN:'#8a63d2',CONFLICT:'var(--failed)',REMOVED:'var(--na)',CONFIRMED:'#3a8fb7'};
function e(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function href(p,line){return encodeURI(R.link_base+p)+(line?'#L'+line:'');}
function link(p,label,line){return '<a href="'+href(p)+'" target="_blank" rel="noopener">'+e(label||p)+(line?':'+line:'')+'</a>';}
function badge(k,t){return '<span class="badge b-'+e(k)+'">'+e(t||k)+'</span>';}
function bar(p,c){return '<div class="bar" role="progressbar" aria-valuenow="'+p+'" aria-valuemin="0" aria-valuemax="100"><i style="width:'+p+'%'+(c?';background:'+c:'')+'"></i></div>';}
function pct(m){return !m||m.ratio==null?null:Math.floor(m.ratio*100);}
document.getElementById('pname').textContent=R.project.name;
document.getElementById('meta').textContent='產生時間 '+new Date(R.generated_at).toLocaleString()+'　tool_version '+(R.project.tool_version||'（未知）')+'　Skill ref '+(R.project.skills_ref.join('、')||'（未知）')+'　工具結論不等於核准；G-13 依既有 Hook 紀錄，正式結案以 module-check --gate 為準';
var views=[['overview','總覽'],['modules','Module 進度'],['sitemap','網站地圖']];
function nav(cur){document.getElementById('nav').innerHTML=views.map(function(v){return '<a href="#'+v[0]+'" class="'+(cur===v[0]?'on':'')+'">'+v[1]+'</a>';}).join('')+R.modules.map(function(m){return cur==='m/'+m.id?'<a class="on" href="#m/'+encodeURIComponent(m.id)+'">'+e(m.id)+'</a>':'';}).join('');}
function kpi(label,val,sub){return '<div class="kpi"><span class="muted small">'+e(label)+'</span><b>'+e(val)+'</b>'+(sub?'<span class="small muted">'+sub+'</span>':'')+'</div>';}
function donut(parts,label){var tot=parts.reduce(function(s,p){return s+p[1];},0),a=0,r=40,C=2*Math.PI*r,out='';
  if(!tot)return '<p class="empty">沒有資料</p>';
  parts.forEach(function(p){if(!p[1])return;var l=p[1]/tot*C;out+='<circle r="'+r+'" cx="50" cy="50" fill="none" stroke="'+p[2]+'" stroke-width="16" stroke-dasharray="'+l+' '+(C-l)+'" stroke-dashoffset="'+(-a)+'" transform="rotate(-90 50 50)"><title>'+e(p[0])+'：'+p[1]+'</title></circle>';a+=l;});
  return '<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap"><svg viewBox="0 0 100 100" width="120" height="120" role="img" aria-label="'+e(label)+'">'+out+'<text x="50" y="55" text-anchor="middle" font-size="16" fill="currentColor">'+tot+'</text></svg><div class="legend" style="flex-direction:column;gap:2px">'+parts.map(function(p){return '<span style="--c:'+p[2]+'">'+e(p[0])+' '+p[1]+'</span>';}).join('')+'</div></div>';}
function moduleRow(m){
  if(m.fatal)return '<tr class="mrow" data-id="'+e(m.id)+'"><td><b>'+e(m.id)+'</b></td><td colspan="4">'+badge('FATAL',VERDICT.FATAL)+' '+e(m.fatal)+'</td></tr>';
  var p=m.progress,cur=p.stages.filter(function(s){return s.key===p.current;})[0];
  return '<tr class="mrow" data-id="'+e(m.id)+'"><td><b>'+e(m.id)+'</b><div class="small muted">'+e(m.name||'')+'</div></td>'+
  '<td>'+e(m.work_item.id||'')+' '+e(m.work_item.type||'')+'<div class="small muted">'+e(m.work_item.intents.join('、'))+'</div></td>'+
  '<td style="min-width:140px">'+bar(p.percent)+'<span class="small">'+p.percent+'%（'+p.done+'／'+p.total+'）'+(cur?' · '+e(cur.label):'')+'</span></td>'+
  '<td>'+badge(m.gate.verdict,VERDICT[m.gate.verdict])+'<div class="small muted">錯誤 '+m.summary.error+'、警告 '+m.summary.warn+'</div></td>'+
  '<td>'+e(m.next.skill)+'<div class="small muted">'+e(m.next.reason)+'</div></td></tr>';}
function moduleTable(list){return list.length?'<div class="scroll"><table class="table"><thead><tr><th>Module</th><th>Work Item</th><th>進度</th><th>結案預檢</th><th>下一步</th></tr></thead><tbody>'+list.map(moduleRow).join('')+'</tbody></table></div>':'<p class="empty">沒有 Module</p>';}
function overview(){var t=R.totals,v=t.verdicts;
  var stageAgg={};R.modules.forEach(function(m){if(m.fatal)return;m.progress.stages.forEach(function(s){var a=stageAgg[s.key]||(stageAgg[s.key]={label:s.label,done:0,total:0});if(s.state!=='na'){a.total++;if(s.state==='done')a.done++;}});});
  return '<div class="kpis">'+kpi('Module',t.modules)+kpi('整體 Stage 完成',t.percent+'%',t.stages_done+'／'+t.stages_total)+kpi('可進結案 Gate',v.READY)+kpi('待 Human 確認',v.HUMAN_REQUIRED)+kpi('阻擋',v.BLOCKED+v.FATAL)+kpi('錯誤／警告',t.error+'／'+t.warn)+kpi('Blockers',t.blockers)+'</div>'+
  '<div class="grid2"><div class="card"><h2>結案預檢分布</h2>'+donut([['可進結案 Gate',v.READY,'var(--ready)'],['待 Human 確認',v.HUMAN_REQUIRED,'var(--human)'],['阻擋',v.BLOCKED,'var(--blocked)'],['無法檢查',v.FATAL,'#7a1f1a']],'結案預檢分布')+'</div>'+
  '<div class="card"><h2>各 Stage 完成度（不含不適用）</h2>'+Object.keys(stageAgg).filter(function(k){return stageAgg[k].total;}).map(function(k){var a=stageAgg[k],p=Math.floor(a.done/a.total*100);return '<div class="cov"><span>'+e(a.label)+'</span>'+bar(p,'var(--done)')+'<span class="small">'+a.done+'／'+a.total+'</span></div>';}).join('')+'</div></div>'+
  '<div class="card"><h2>Module 一覽</h2>'+moduleTable(R.modules)+'</div>';}
function modules(){var f=sessionGet('vf')||'ALL',q=sessionGet('vq')||'';
  var list=R.modules.filter(function(m){var vv=m.fatal?'FATAL':m.gate.verdict;return (f==='ALL'||vv===f)&&(!q||(m.id+' '+(m.name||'')+' '+(m.work_item&&m.work_item.id||'')).toLowerCase().indexOf(q.toLowerCase())>=0);});
  return '<div class="card"><h2>Module 進度</h2><div class="filters">'+['ALL','BLOCKED','HUMAN_REQUIRED','READY','FATAL'].map(function(k){return '<button data-vf="'+k+'" class="'+(f===k?'on':'')+'">'+(k==='ALL'?'全部':VERDICT[k])+'</button>';}).join('')+
  '<input id="vq" placeholder="搜尋 Module／Work Item" value="'+e(q)+'" style="flex:1;min-width:140px;padding:4px 8px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--fg)"></div>'+moduleTable(list)+'</div>';}
function covRow(label,m){var p=pct(m);if(!m||!m.total)return '<div class="cov"><span>'+e(label)+'</span><span class="small muted">不適用</span><span></span></div>';
  return '<div class="cov" title="'+e(m.uncovered&&m.uncovered.length?'未涵蓋：'+m.uncovered.join('、'):'全部涵蓋')+'"><span>'+e(label)+'</span>'+bar(p,p===100?'var(--done)':p>=60?'var(--accent)':'var(--review)')+'<span class="small">'+p+'%（'+m.covered+'／'+m.total+'）</span></div>'+(m.uncovered&&m.uncovered.length?'<div class="small muted" style="margin:-4px 0 6px">未涵蓋：'+e(m.uncovered.join('、'))+'</div>':'');}
function detail(id){var m=R.modules.filter(function(x){return x.id===id;})[0];if(!m)return '<p class="empty">找不到 Module '+e(id)+'</p>';
  var files='<ul class="tree">'+m.files.map(function(f){return '<li>'+(f.exists?link(f.file,f.label):'<span class="muted">'+e(f.label)+'（尚未建立）</span>')+' <code class="small muted">'+e(f.file)+'</code></li>';}).join('')+'</ul>';
  if(m.fatal)return '<div class="card"><h2>'+e(m.id)+' '+badge('FATAL',VERDICT.FATAL)+'</h2><p>'+e(m.fatal)+'</p><p class="small muted">修正 manifest.yaml 後重新產生報表（module-check exit 2）。</p></div><div class="card"><h2>檔案</h2>'+files+'</div>';
  var p=m.progress,c=m.coverage,x=c.execution,rv=m.review,q=rv.questions||{};
  var pipe='<div class="pipe">'+p.stages.map(function(s){return '<div class="step '+s.state+(s.key===p.current?' cur':'')+'" title="'+e(s.key+'：'+(s.raw||'未填'))+'"><b>'+e(s.label)+'</b><br><span class="small muted">'+STATE[s.state]+'</span></div>';}).join('')+'</div>';
  var cov=covRow('Requirement',c.requirement)+Object.keys(c.rules).map(function(k){return c.rules[k].total?covRow('Rule '+k,c.rules[k]):'';}).join('')+covRow('Functional Scenario',c.scenario)+covRow('本次變更',c.changes)+(c.legacy?covRow('Legacy 整體',c.legacy.overall)+covRow('Legacy 高風險',c.legacy.high_risk)+covRow('Legacy 通過',c.legacy.pass):'')+covRow('驗收',c.acceptance);
  var ids=Object.keys(m.ids).sort().map(function(k){var s=m.ids[k],t=0;for(var z in s)t+=s[z];return '<div class="cov"><span>'+e(k)+'</span><div class="stack">'+Object.keys(s).map(function(z){return '<i style="width:'+(s[z]/t*100)+'%;background:'+(SCOL[z]||'var(--accent)')+'" title="'+e(z)+' '+s[z]+'"></i>';}).join('')+'</div><span class="small">'+t+'</span></div>';}).join('');
  var legend='<div class="legend">'+Object.keys(SCOL).map(function(k){return '<span style="--c:'+SCOL[k]+'">'+k+'</span>';}).join('')+'</div>';
  var gates=m.gate.gates.map(function(g){return '<details'+(g.state==='BLOCKED'?' open':'')+'><summary>'+badge(g.state,GS[g.state])+' <b>'+e(g.id)+'</b> '+e(g.name)+'</summary><ul class="small">'+g.reasons.map(function(r){return '<li>'+e(r)+'</li>';}).join('')+'</ul></details>';}).join('');
  var lv=sessionGet('lv')||'ALL',fl=m.findings.filter(function(f){return lv==='ALL'||f.level===lv;});
  var findings='<div class="filters">'+['ALL','ERROR','WARN','INFO'].map(function(k){return '<button data-lv="'+k+'" class="'+(lv===k?'on':'')+'">'+(k==='ALL'?'全部':LEVEL[k])+' '+(k==='ALL'?m.findings.length:m.findings.filter(function(f){return f.level===k;}).length)+'</button>';}).join('')+'</div>'+
    (fl.length?'<div class="scroll"><table class="table"><thead><tr><th>等級</th><th>代碼</th><th>位置</th><th>說明</th></tr></thead><tbody>'+fl.map(function(f){return '<tr><td>'+badge(f.level,LEVEL[f.level])+'</td><td><code>'+e(f.code)+'</code></td><td class="small">'+(f.file?link(m.path+'/'+f.file,f.file,f.line):'（Module）')+'</td><td>'+e(f.message)+'</td></tr>';}).join('')+'</tbody></table></div>':'<p class="empty">沒有符合的發現</p>');
  return '<div class="card"><h2>'+e(m.id)+' '+e(m.name||'')+' '+badge(m.gate.verdict,VERDICT[m.gate.verdict])+'</h2><p class="small">Work Item <b>'+e(m.work_item.id)+'</b> '+e(m.work_item.title||'')+'　'+e(m.work_item.type)+'／'+e(m.work_item.intents.join('、'))+'　本次變更：新增 '+m.work_item.changes.added+'、修改 '+m.work_item.changes.modified+'、刪除 '+m.work_item.changes.removed+'</p>'+
  '<div class="kpis">'+kpi('Stage 進度',p.percent+'%',p.done+'／'+p.total)+kpi('Review',rv.status||'（未填）','問題 '+(q.answered||0)+'／'+(q.total||0)+'，未解 '+(q.unresolved||0))+kpi('Blockers',m.blockers.length)+kpi('下一步（'+(m.next.source==='tool'?'工具建議':'adf-ask')+'）',m.next.skill,e(m.next.reason))+'</div>'+pipe+
  (m.blockers.length?'<h2 style="margin-top:16px">Blockers</h2><ul>'+m.blockers.map(function(b){return '<li>'+e(b)+'</li>';}).join('')+'</ul>':'')+'</div>'+
  '<div class="grid2"><div class="card"><h2>覆蓋率（只計已核准的 TC）</h2>'+cov+'</div><div class="card"><h2>測試執行（已核准的 TC '+x.total+' 個）</h2>'+donut([['PASS',x.PASS,'var(--done)'],['FAIL',x.FAIL,'var(--failed)'],['NOT_RUN',x.NOT_RUN,'var(--pending)'],['BLOCKED',x.BLOCKED,'#7a1f1a'],['結果不明',x.UNCERTAIN,'var(--review)'],['未記錄',x.NOT_RECORDED,'#8a63d2']],'測試執行結果')+'</div></div>'+
  '<div class="grid2"><div class="card"><h2>結案預檢 G-01～G-12</h2>'+gates+'</div><div class="card"><h2>ID 狀態分布</h2>'+(ids||'<p class="empty">沒有 ID</p>')+legend+'</div></div>'+
  '<div class="card"><h2>檢查發現</h2>'+findings+'</div><div class="card"><h2>檔案</h2>'+files+'</div>';}
function treeHtml(nodes){return '<ul class="tree">'+nodes.map(function(n){return n.children?'<li><details'+(n.path.split('/').length<3?' open':'')+'><summary>📁 '+e(n.name)+(n.path.indexOf('modules/')===0&&n.path.split('/').length===2&&R.modules.some(function(m){return m.path===n.path;})?' · <a href="#m/'+encodeURIComponent(n.name)+'">報表</a>':'')+'</summary>'+treeHtml(n.children)+'</details></li>':'<li>📄 '+link(n.path,n.name)+'</li>';}).join('')+'</ul>';}
function sitemap(){return '<div class="grid2"><div class="card"><h2>報表頁面</h2><ul class="tree">'+views.map(function(v){return '<li><a href="#'+v[0]+'">'+v[1]+'</a></li>';}).join('')+'<li>Module 詳細<ul class="tree">'+R.modules.map(function(m){return '<li><a href="#m/'+encodeURIComponent(m.id)+'">'+e(m.id)+'</a> '+(m.fatal?badge('FATAL',VERDICT.FATAL):badge(m.gate.verdict,VERDICT[m.gate.verdict]))+'</li>';}).join('')+'</ul></li></ul></div>'+
  '<div class="card"><h2>專案檔案</h2>'+(R.sitemap.length?treeHtml(R.sitemap):'<p class="empty">沒有檔案</p>')+'</div></div>';}
var mem={};function sessionGet(k){try{return sessionStorage.getItem('adf-'+k);}catch(_){return mem[k];}}
function sessionSet(k,v){try{sessionStorage.setItem('adf-'+k,v);}catch(_){mem[k]=v;}}
function render(){var h=decodeURIComponent(location.hash.slice(1))||'overview',app=document.getElementById('app');
  if(h.indexOf('m/')===0){nav(h);app.innerHTML=detail(h.slice(2));}else if(h==='modules'){nav(h);app.innerHTML=modules();}else if(h==='sitemap'){nav(h);app.innerHTML=sitemap();}else{nav('overview');app.innerHTML=overview();}
  window.scrollTo(0,0);}
document.addEventListener('click',function(ev){var t=ev.target.closest('[data-id],[data-vf],[data-lv]');if(!t)return;
  if(t.dataset.id&&!ev.target.closest('a')){location.hash='m/'+encodeURIComponent(t.dataset.id);return;}
  if(t.dataset.vf){sessionSet('vf',t.dataset.vf);render();}if(t.dataset.lv){sessionSet('lv',t.dataset.lv);render();}});
document.addEventListener('input',function(ev){if(ev.target.id==='vq'){sessionSet('vq',ev.target.value);var pos=ev.target.selectionStart;render();var i=document.getElementById('vq');i.focus();i.setSelectionRange(pos,pos);}});
window.addEventListener('hashchange',render);render();
})();
</script>
</body>
</html>
`;
}

// 以系統預設瀏覽器開啟報表；不經 shell 字串，失敗時只提示手動開啟
export function openCommand(file, platform = process.platform) {
  if (platform === 'win32') return ['explorer.exe', [file]];
  if (platform === 'darwin') return ['open', [file]];
  return ['xdg-open', [file]];
}
export function openInBrowser(file, {platform = process.platform, spawnImpl = spawn} = {}) {
  const [cmd, args] = openCommand(file, platform);
  return new Promise(resolve => {
    let child;
    try { child = spawnImpl(cmd, args, {detached: true, stdio: 'ignore', windowsHide: true}); }
    catch { resolve(false); return; }
    child.once('error', () => resolve(false));
    child.once('spawn', () => { child.unref(); resolve(true); });
  });
}

const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && isMain()) {
  const argv = process.argv.slice(2);
  const takes = new Set(['--module', '--out', '--next']);
  const opt = k => argv.flatMap((a, i) => a === k ? [argv[i + 1]] : []).filter(Boolean);
  const target = argv.filter((a, i) => !a.startsWith('--') && !takes.has(argv[i - 1]))[0];
  if (!target) { console.error('用法：node report.mjs <project> [--module <id>]... [--out <file.html>] [--json] [--no-git] [--next <module>=<skill>]...'); process.exit(2); }
  try {
    const next = Object.fromEntries(opt('--next').map(s => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)]).filter(([k, v]) => k && v));
    const report = buildReport(target, {modules: opt('--module'), git: !argv.includes('--no-git'), next});
    if (argv.includes('--json')) { console.log(JSON.stringify(report, null, 2)); process.exit(0); }
    const out = path.resolve(opt('--out')[0] || path.join(os.tmpdir(), `adf-report-${report.project.name}.html`));
    const rel = toPosix(path.relative(path.dirname(out), path.resolve(target)));
    fs.mkdirSync(path.dirname(out), {recursive: true});
    fs.writeFileSync(out, renderHtml(report, {linkBase: rel ? `${rel}/` : ''}));
    const t = report.totals;
    console.log(`已產生 ADF 進度報表：${out}`);
    console.log(`Module ${t.modules} 個；Stage 完成 ${t.percent}%（${t.stages_done}／${t.stages_total}）；可進結案 Gate ${t.verdicts.READY}、待 Human 確認 ${t.verdicts.HUMAN_REQUIRED}、阻擋 ${t.verdicts.BLOCKED}、無法檢查 ${t.verdicts.FATAL}`);
    // CI 或 --no-open 不開啟；ADF_NO_OPEN=1 同 --no-open
    if (!argv.includes('--no-open') && !process.env.CI && process.env.ADF_NO_OPEN !== '1') {
      if (await openInBrowser(out)) console.log('已用預設瀏覽器開啟報表。');
      else console.log('無法自動開啟瀏覽器，請手動開啟上面的檔案。');
    }
  } catch (e) {
    console.error(`無法執行：${e.message}`);
    process.exit(2);
  }
}
