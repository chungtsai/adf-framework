import {createHash} from "node:crypto";
import {gunzipSync} from "node:zlib";
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const registry=JSON.parse(fs.readFileSync(path.join(root,'skills/adf-project-install/references/resources.json')));
const expected=JSON.parse(fs.readFileSync(path.join(root,'skills/adf-project-install/references/skills.json')));
const allSkillEntries=fs.readdirSync(path.join(root,'skills')).sort();
const dirs=allSkillEntries.filter(d=>fs.existsSync(path.join(root,'skills',d,'SKILL.md')));
const errors=[];
const skillTexts=new Map();
if(JSON.stringify(dirs)!==JSON.stringify(expected)||dirs.length!==39) errors.push('Expected the 39 declared skills');
// Every skill declares where it writes; Module paths must come from the Compact Artifacts table.
const invariants=fs.readFileSync(path.join(root,'skills/adf-project-install/references/core-invariants.md'),'utf8');
const artifactSection=invariants.match(/^## Compact Artifacts\n[\s\S]*?(?=^## )/m)?.[0]||'';
const artifactPaths=[...artifactSection.matchAll(/^\|[^|]*\|([^|]*)\|/gm)].flatMap(m=>[...m[1].matchAll(/`([^`]+)`/g)].map(x=>x[1]));
if(!artifactPaths.length) errors.push('core-invariants.md: Compact Artifacts table not found');
for(const name of dirs) {
 const folder=path.join(root,'skills',name),text=fs.readFileSync(path.join(folder,'SKILL.md'),'utf8');
 skillTexts.set(name,text);
 const front=text.match(/^---\s*\n([\s\S]*?)\n---/);
 if(!front||!front[1].includes(`name: ${name}`)||!/^description: .+/m.test(front?.[1]||'')) errors.push(`${name}: invalid frontmatter`);
 if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)||name.length>64) errors.push(`${name}: invalid name`);
 if(/framework\/(review|templates)|install\/base|docs\/proposals\/module-format\.md/.test(text)&&name!=='adf-project-install') errors.push(`${name}: stale resource reference`);
 const version=JSON.parse(fs.readFileSync(path.join(folder,'references/release.json'))).version;
 if(version!==registry.version) errors.push(`${name}: release mismatch`);
 const output=text.match(/^## 輸出\n[\s\S]*?(?=^## |(?![\s\S]))/m)?.[0];
 const written=[...(output||'').matchAll(/`([^`\n]+)`/g)].map(m=>m[1]);
 if(!output) errors.push(`${name}: missing "## 輸出" section (list every file it writes, or 不產生檔案)`);
 else if(!output.includes('不產生檔案')&&!written.some(p=>/\/|\.(md|yaml|yml|json|html|xlsx|mjs)$/.test(p))) errors.push(`${name}: "## 輸出" has no file path`);
 for(const p of written.map(p=>p.replace(/^modules\/<[^>]+>\//,'')))
  if(/^(spec|analysis|design|verification|decisions)\//.test(p)&&!artifactPaths.some(a=>p===a||(a.endsWith('/')&&p.startsWith(a)))) errors.push(`${name}: "## 輸出" path ${p} is not in the core/invariants.md Compact Artifacts table`);
}
// Shared rules live once in core/* and review/*; skills reference them through one canonical block.
const contract=fs.readFileSync(path.join(root,'skills/adf-project-install/references/skill-contract.md'),'utf8');
const canonical=contract.match(/```markdown\n(## 共用規範\n[\s\S]*?)```/)?.[1].trim();
if(!canonical) errors.push('skill-contract.md: canonical shared block not found');
const sharedLines=new Set((canonical||'').split('\n').map(l=>l.trim()).filter(Boolean));
const RETIRED_SECTIONS=['ADF 共通不變條件','v5.1 資源與舊專案相容性','Evidence-Guided Q&A'].map(h=>[h,new RegExp(`^## ${h.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}\\s*$`,'m')]);
const lineOwners=new Map();
for(const name of dirs) {
 if(name==='adf-project-install') continue; // owner of the shared resources
 const text=skillTexts.get(name);
 const block=text.match(/^## 共用規範\n[\s\S]*?(?=^## |(?![\s\S]))/m)?.[0].trim();
 if(block!==canonical) errors.push(`${name}: missing or modified "## 共用規範" block (copy it from core/skill-contract.md)`);
 for(const [h,re] of RETIRED_SECTIONS) if(re.test(text)) errors.push(`${name}: duplicated shared section "${h}"; reference core/* instead`);
 for(const key of text.match(/`((?:core|review|template|standard)\/[^`\s]+)`/g)||[]) {
  const k=key.slice(1,-1); if(!registry.resources[k]) errors.push(`${name}: unknown resource key ${k}`);
 }
 const body=text.replace(/^---[\s\S]*?\n---\n/,'');
 for(const line of new Set(body.split('\n').map(l=>l.trim()).filter(l=>l.length>=20&&!l.startsWith('#')&&!sharedLines.has(l)))) {
  if(!lineOwners.has(line)) lineOwners.set(line,[]); lineOwners.get(line).push(name);
 }
}
// A rule copied into 3+ skills will drift; move it to core/invariants.md instead.
for(const [line,owners] of lineOwners) if(owners.length>=3) errors.push(`Duplicated rule in ${owners.length} skills (${owners.join(', ')}): ${line.slice(0,60)}`);
const seen=new Set();
for(const [key,r] of Object.entries(registry.resources)) {
 const p=`skills/${r.skill}/${r.path}`;
 if(seen.has(p))errors.push(`${key}: duplicate owner`);seen.add(p);
 if(!fs.existsSync(path.join(root,p)))errors.push(`${key}: missing resource`);
}
const stdTexts=new Map();
for(const [k,r] of Object.entries(registry.resources)) {
 if(k.startsWith('standard/')) {
  const full=path.join(root,'skills',r.skill,r.path);
  if(fs.existsSync(full)) stdTexts.set(k,fs.readFileSync(full,'utf8'));
 }
}
// Starter standard packs may only install official standard/* resources; recommended packs come first (list numbers follow file order).
const packs=JSON.parse(fs.readFileSync(path.join(root,'skills/adf-project-install/references/standard-packs.json'))).packs,packIds=new Set();
if(packs.findIndex(p=>p.category==='optional')>=0&&packs.slice(packs.findIndex(p=>p.category==='optional')).some(p=>p.category==='recommended')) errors.push('standard-packs.json: recommended packs must come before optional packs');
for(const p of packs) {
 if(!/^[a-z0-9-]+$/.test(p.id)||packIds.has(p.id)) errors.push(`standard-packs.json: invalid or duplicate id ${p.id}`);packIds.add(p.id);
 if(!['recommended','optional'].includes(p.category)) errors.push(`standard-packs.json: ${p.id} category must be recommended or optional`);
 for(const k of p.resources||[]) if(!k.startsWith('standard/')||!registry.resources[k]) errors.push(`standard-packs.json: ${p.id} references unknown standard ${k}`);
 for(const k of p.resources||[]) {const t=stdTexts.get(k);if(t!==undefined&&!/^---\n[\s\S]*?^id:\s*\S+[\s\S]*?^status:\s*DRAFT$/m.test(t)) errors.push(`${k}: starter standard needs frontmatter id and status: DRAFT`);}
}
const fmt=fs.readFileSync(path.join(root,'skills/adf-project-install/references/core-module-format.md'),'utf8');
const [
 {parseStandard,parseApplies,defaultApplies,POLICIES,STD_ID,S_CODES},
 {A_CODES},
 {STAGES,parseHooks},
 {LINK_FIELDS,ENTRY_FIELDS,X_CODES},
 {REPORT_META_FIELDS,REPORT_RUN_FIELDS,REPORT_EVIDENCE_FIELDS,T_CODES},
 {HISTORY_FIELDS},
 {DEC_FIELDS,P_CODES,parseDecisions},
 {DEFAULT_POLICY},
 {TERM_FIELDS,CHANGE_FIELDS,U_CODES,parseGlossary},
 {GUIDE_FIELDS,RECORD_FIELDS,I_CODES,STAGE_SKILLS,parseGuidance},
 {MAP_FIELDS,UNASSIGNED_FIELDS,K_CODES,STRATEGIES,parseMap},
]=await Promise.all([
 import('../skills/adf-project-install/scripts/standards-impact.mjs'),
 import('../skills/adf-project-install/scripts/alm-mapping.mjs'),
 import('../skills/adf-project-install/scripts/hooks.mjs'),
 import('../skills/adf-project-install/scripts/module-links.mjs'),
 import('../skills/adf-project-install/scripts/test-report.mjs'),
 import('../skills/adf-project-install/scripts/test-archive.mjs'),
 import('../skills/adf-project-install/scripts/decisions.mjs'),
 import('../skills/adf-project-install/scripts/autopilot.mjs'),
 import('../skills/adf-project-install/scripts/glossary.mjs'),
 import('../skills/adf-project-install/scripts/guidance.mjs'),
 import('../skills/adf-project-install/scripts/module-map.mjs'),
]);
// 官方規範範例（standard/*）：frontmatter 必須能被 module-check／standards-impact 讀取；pack 的 applies 等於所含規範適用範圍的聯集
{
 const eff=new Map();
 for(const [k,text] of stdTexts) {
  const p=parseStandard(text);
  const want=k.startsWith('standard/migration/')?'MIG-':'DEV-';
  if(!p.id||!STD_ID.test(p.id)||!p.id.startsWith(want)) {errors.push(`${k}: frontmatter id 必須是 ${want}*`);continue;}
  if(!p.version) errors.push(`${k}: frontmatter 缺少 version`);
  if(p.status!=='DRAFT') errors.push(`${k}: 官方範例的 status 必須是 DRAFT`);
  if(!POLICIES.includes(p.policyRaw)) errors.push(`${k}: change_policy 必須是 ${POLICIES.join('、')}`);
  const a=parseApplies(p.appliesRaw);
  if(a.invalid.length) errors.push(`${k}: applies 有不允許的值 ${a.invalid.join(',')}`);
  eff.set(k,a.applies&&a.applies.size?[...a.applies]:defaultApplies(p.id));
 }
 for(const p of packs) {
  const union=[...new Set((p.resources||[]).flatMap(k=>eff.get(k)||[]))];
  const order=['NEW','CHANGE','MIGRATION'],norm=a=>order.filter(x=>a.includes(x)).join(',');
  if(norm(p.applies||[])!==norm(union)) errors.push(`standard-packs.json: ${p.id} 的 applies（${norm(p.applies||[])}）應等於所含規範的適用範圍（${norm(union)}）`);
 }
 // core/module-format.md 9.3 的 S-* 代碼表與工具一致
 const at=fmt.indexOf('### 9.3'),sec=at<0?'':fmt.slice(at,fmt.indexOf('\n### ',at+5)>0?fmt.indexOf('\n### ',at+5):undefined);
 const documented=[...sec.matchAll(/^\| `(S-\d\d)` \|/gm)].map(m=>m[1]);
 if(JSON.stringify(documented)!==JSON.stringify(Object.keys(S_CODES))) errors.push(`core-module-format.md 9.3 的 S-* 代碼表與 standards-impact.mjs S_CODES 不一致：${documented.join(',')}`);
 // core/module-format.md 13.4 的 A-* 代碼表與 alm-mapping.mjs A_CODES 一致
 {
  const at=fmt.indexOf('### 13.4'),sec=at<0?'':fmt.slice(at,fmt.indexOf('\n## ',at)>0?fmt.indexOf('\n## ',at):undefined);
  const documented=[...sec.matchAll(/^\| `(A-\d\d)` \|/gm)].map(m=>m[1]);
  if(JSON.stringify(documented)!==JSON.stringify(Object.keys(A_CODES))) errors.push(`core-module-format.md 13.4 的 A-* 代碼表與 alm-mapping.mjs A_CODES 不一致：${documented.join(',')}`);
 }
 const cmp=fs.readFileSync(path.join(root,'skills/adf-result-comparison/assets/comparison.md'),'utf8');
 if(!/^## 套用的 Migration Rule\n\n\| MIG \| 版本 \|/m.test(cmp)) errors.push('comparison.md 範本缺少「套用的 Migration Rule」表格（MIG、版本）');
 if(!/^\| TC \| LB \|.*\| 分類 \| 依據 \|/m.test(cmp)) errors.push('comparison.md 範本的差異清單缺少「依據」欄');
}
if(fs.existsSync(path.join(root,'framework/templates'))||fs.existsSync(path.join(root,'framework/review'))) errors.push('Duplicate legacy resources');
if(!fs.existsSync(path.join(root,'skills/adf-project-install/scripts/module-check.mjs'))) errors.push('Missing adf-project-install/scripts/module-check.mjs');
if(!fs.existsSync(path.join(root,'skills/adf-project-install/scripts/report.mjs'))) errors.push('Missing adf-project-install/scripts/report.mjs');
if(!fs.existsSync(path.join(root,'skills/adf-project-install/scripts/rule-inventory.mjs'))) errors.push('Missing adf-project-install/scripts/rule-inventory.mjs');
if(!fs.existsSync(path.join(root,'skills/adf-project-install/scripts/test-report.mjs'))) errors.push('Missing adf-project-install/scripts/test-report.mjs');
if(!fs.existsSync(path.join(root,'skills/adf-project-install/scripts/autopilot.mjs'))) errors.push('Missing adf-project-install/scripts/autopilot.mjs');
if(!fs.existsSync(path.join(root,'skills/adf-project-install/scripts/file-lock.mjs'))) errors.push('Missing adf-project-install/scripts/file-lock.mjs');
// 開啟報表網頁有副作用（本機伺服器、瀏覽器），只由使用者輸入 /adf-report 觸發；adf-ask 只用 --json
{
 const rep=(skillTexts.get('adf-report')||'').match(/^---\s*\n([\s\S]*?)\n---/)?.[1]||'';
 if(!/^disable-model-invocation: true$/m.test(rep)) errors.push('adf-report: frontmatter 必須有 disable-model-invocation: true');
 // 統籌會連續開啟子代理，只由使用者輸入 /adf-coordinator 觸發
 const coo=(skillTexts.get('adf-coordinator')||'').match(/^---\s*\n([\s\S]*?)\n---/)?.[1]||'';
 if(!/^disable-model-invocation: true$/m.test(coo)) errors.push('adf-coordinator: frontmatter 必須有 disable-model-invocation: true');
 const ask=skillTexts.get('adf-ask')||'';
 for(const m of ask.matchAll(/`node [^`]*report\.mjs[^`]*`/g)) if(!m[0].includes('--json')) errors.push(`adf-ask: report.mjs 只能以 --json 執行：${m[0]}`);
}
// 在使用者專案執行的工具不可在 Windows 彈出主控台視窗（git、Hook、背景伺服器、開啟瀏覽器）：每個子程序呼叫都要 windowsHide: true
for(const d of allSkillEntries){
 const dir=path.join(root,'skills',d,'scripts');
 if(!fs.existsSync(dir)) continue;
 for(const f of fs.readdirSync(dir).filter(x=>/\.m?js$/.test(x))){
  fs.readFileSync(path.join(dir,f),'utf8').split(/\r?\n/).forEach((ln,i)=>{
   if(/^\s*(import|\/\/)/.test(ln)) return;
   if(/\b(spawn|spawnSync|spawnImpl|execFile|execFileSync|exec|execSync|fork)\s*\((?!\s*\))/.test(ln.replace(/\.exec\(/g,'')) && !/windowsHide:\s*true/.test(ln))
    errors.push(`skills/${d}/scripts/${f}:${i+1}: 子程序呼叫必須在同一行設定 windowsHide: true（避免 Windows 彈出主控台視窗）`);
  });
 }
}
// 專案自訂 Hook（core/module-format.md 第 8 節）：插入點表與工具一致；範例預設不生效（DRAFT、全部停用），bat 只含 ASCII
{
 const sec=fmt.slice(fmt.indexOf('### 8.2 插入點'),fmt.indexOf('### 8.3'));
 const documented=[...sec.matchAll(/^\| `([a-z_.]+)` \|/gm)].map(m=>m[1]).filter(x=>x!=='completion');
 if(JSON.stringify(documented)!==JSON.stringify(Object.keys(STAGES))) errors.push(`core-module-format.md 8.2 插入點表與 hooks.mjs STAGES 不一致：${documented.join(',')}`);
 const sampleDir=path.join(root,'skills/adf-project-install/assets/hooks');
 const sample=parseHooks(fs.readFileSync(path.join(sampleDir,'standards/hooks.md'),'utf8'),sampleDir);
 if(sample.status!=='DRAFT') errors.push('範例 standards/hooks.md 必須是 status: DRAFT');
 if(!sample.hooks.length||sample.hooks.some(h=>h.enabled)) errors.push('範例 standards/hooks.md 的每個 Hook「啟用」必須是 N');
 for(const p of sample.problems) errors.push(`範例 standards/hooks.md：${p.code} ${p.id||''} ${p.message}`);
 const walkFiles=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walkFiles(path.join(d,e.name)):[path.join(d,e.name)]);
 for(const f of walkFiles(sampleDir).filter(f=>/\.(bat|cmd)$/i.test(f))) if(/[^\x00-\x7F]/.test(fs.readFileSync(f,'latin1'))) errors.push(`${path.relative(root,f)}: .bat/.cmd 只能使用 ASCII（cmd.exe 以系統字碼頁讀檔）`);
 for(const k of Object.keys(registry.resources).filter(k=>k.startsWith('template/hooks/'))) if(registry.resources[k].path!=='assets/hooks/'+k.slice('template/hooks/'.length)) errors.push(`${k}: 範例資源路徑必須對應 assets/hooks/`);
}
// 模組關聯（core/module-format.md 第 11 節）：欄位表、檢查代碼表與 design.md 範本的表頭都以 module-links.mjs 為準
{
 const sec=(a,b)=>{const i=fmt.indexOf(a);return i<0?'':fmt.slice(i,b&&fmt.indexOf(b,i)>0?fmt.indexOf(b,i):undefined);};
 const names=t=>[...t.matchAll(/^\| `([^`]+)` \|/gm)].map(m=>m[1]);
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(!same(names(sec('### 11.2','### 11.3')),LINK_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 11.2 的欄位表與 module-links.mjs LINK_FIELDS 不一致：${names(sec('### 11.2','### 11.3')).join(',')}`);
 if(!same(names(sec('### 11.3','### 11.4')),ENTRY_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 11.3 的欄位表與 module-links.mjs ENTRY_FIELDS 不一致：${names(sec('### 11.3','### 11.4')).join(',')}`);
 if(!same(names(sec('### 11.4','### 11.5')),Object.keys(X_CODES))) errors.push(`core-module-format.md 11.4 的 X-* 代碼表與 module-links.mjs X_CODES 不一致：${names(sec('### 11.4','### 11.5')).join(',')}`);
 const tpl=fs.readFileSync(path.join(root,'skills/adf-development-design/assets/design.md'),'utf8');
 const head=t=>{const i=tpl.indexOf(t);const l=i<0?null:tpl.slice(i).split('\n').find(x=>x.startsWith('|'));return l?l.split('|').slice(1,-1).map(x=>x.trim()):[];};
 if(!same(head('### Module Links'),LINK_FIELDS.map(f=>f.name))) errors.push('adf-development-design/assets/design.md 的 Module Links 表頭必須與 LINK_FIELDS 一致');
 if(!same(head('### Entry Points'),ENTRY_FIELDS.map(f=>f.name))) errors.push('adf-development-design/assets/design.md 的 Entry Points 表頭必須與 ENTRY_FIELDS 一致');
}
// 測試報告（core/module-format.md 第 12 節）：欄位表、檢查代碼表與 test-report.md 範本都以 test-report.mjs 為準
{
 const sec=(a,b)=>{const i=fmt.indexOf(a);return i<0?'':fmt.slice(i,b&&fmt.indexOf(b,i)>0?fmt.indexOf(b,i):undefined);};
 const names=t=>[...t.matchAll(/^\| `([^`]+)` \|/gm)].map(m=>m[1]);
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(!same(names(sec('### 12.2','### 12.3')),REPORT_META_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 12.2 的欄位表與 test-report.mjs REPORT_META_FIELDS 不一致：${names(sec('### 12.2','### 12.3')).join(',')}`);
 if(!same(names(sec('### 12.3','### 12.4')),REPORT_RUN_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 12.3 的欄位表與 test-report.mjs REPORT_RUN_FIELDS 不一致：${names(sec('### 12.3','### 12.4')).join(',')}`);
 if(!same(names(sec('### 12.4','### 12.5')),REPORT_EVIDENCE_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 12.4 的欄位表與 test-report.mjs REPORT_EVIDENCE_FIELDS 不一致：${names(sec('### 12.4','### 12.5')).join(',')}`);
 if(!same(names(sec('### 12.5','### 12.6')),Object.keys(T_CODES))) errors.push(`core-module-format.md 12.5 的 T-* 代碼表與 test-report.mjs T_CODES 不一致：${names(sec('### 12.5','### 12.6')).join(',')}`);
 const tpl=fs.readFileSync(path.join(root,'skills/adf-new-test/assets/test-report.md'),'utf8');
 const tplMeta=[...tpl.slice(tpl.indexOf('## 1. 測試摘要'),tpl.indexOf('## 2. 測試執行紀錄')).matchAll(/^\| ([^|\n]+) \|/gm)].map(m=>m[1].trim()).filter(x=>x!=='項目'&&!/^:?-+:?$/.test(x));
 if(!same(tplMeta,REPORT_META_FIELDS.map(f=>f.name))) errors.push(`adf-new-test/assets/test-report.md 的測試摘要項目必須與 REPORT_META_FIELDS 一致：${tplMeta.join(',')}`);
 const headOf=heading=>{const idx=tpl.indexOf(heading);const l=idx<0?null:tpl.slice(idx).split('\n').find(x=>x.startsWith('|'));return l?l.split('|').slice(1,-1).map(x=>x.trim()):[];};
 if(!same(headOf('## 2. 測試執行紀錄'),REPORT_RUN_FIELDS.map(f=>f.name))) errors.push('adf-new-test/assets/test-report.md 的測試執行紀錄表頭必須與 REPORT_RUN_FIELDS 一致');
 if(!same(headOf('## 3. 證據檔案清單'),REPORT_EVIDENCE_FIELDS.map(f=>f.name))) errors.push('adf-new-test/assets/test-report.md 的證據檔案清單表頭必須與 REPORT_EVIDENCE_FIELDS 一致');
 if(!same(names(sec('### 12.7','## 13.')),HISTORY_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 12.7 的封存紀錄欄位表與 test-archive.mjs HISTORY_FIELDS 不一致：${names(sec('### 12.7','## 13.')).join(',')}`);
}
// 自動駕駛（core/module-format.md 第 14 節）：欄位表、檢查代碼表、決策紀錄範本表頭以 decisions.mjs 為準；policy 範本可解析且數值合理
{
 const sec=(a,b)=>{const i=fmt.indexOf(a);return i<0?'':fmt.slice(i,b&&fmt.indexOf(b,i)>0?fmt.indexOf(b,i):undefined);};
 const names=t=>[...t.matchAll(/^\| `([^`]+)` \|/gm)].map(m=>m[1]);
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(!same(names(sec('### 14.3','### 14.4')),DEC_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 14.3 的欄位表與 decisions.mjs DEC_FIELDS 不一致：${names(sec('### 14.3','### 14.4')).join(',')}`);
 if(!same(names(sec('### 14.4','### 14.5')),Object.keys(P_CODES))) errors.push(`core-module-format.md 14.4 的 P-* 代碼表與 decisions.mjs P_CODES 不一致：${names(sec('### 14.4','### 14.5')).join(',')}`);
 const tpl=parseDecisions(fs.readFileSync(path.join(root,'skills/adf-autopilot/assets/decisions.md'),'utf8'));
 if(!same(tpl.head,DEC_FIELDS.map(f=>f.name))) errors.push('adf-autopilot/assets/decisions.md 的表頭必須與 DEC_FIELDS 一致');
 const pol=DEFAULT_POLICY;
 if(pol.gate_mode!=='batch'||pol.auto_decide?.LOW!==true||!Number.isInteger(pol.provisional_depth)||!Array.isArray(pol.learned_overrides)||pol.learned_overrides.length) errors.push('adf-autopilot/assets/policy.yaml 的預設值不正確（gate_mode: batch、auto_decide、provisional_depth、learned_overrides: []）');
}
// 專案通用語言（core/module-format.md 第 15 節）：欄位表、檢查代碼表與範本表頭以 glossary.mjs 為準
{
 const sec=(a,b)=>{const i=fmt.indexOf(a);return i<0?'':fmt.slice(i,b&&fmt.indexOf(b,i)>0?fmt.indexOf(b,i):undefined);};
 const names=t=>[...t.matchAll(/^\| `([^`]+)` \|/gm)].map(m=>m[1]);
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(!same(names(sec('### 15.2','### 15.3')),TERM_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 15.2 的欄位表與 glossary.mjs TERM_FIELDS 不一致：${names(sec('### 15.2','### 15.3')).join(',')}`);
 if(!same(names(sec('### 15.3','### 15.4')),CHANGE_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 15.3 的欄位表與 glossary.mjs CHANGE_FIELDS 不一致：${names(sec('### 15.3','### 15.4')).join(',')}`);
 if(!same(names(sec('### 15.4','### 15.5')),Object.keys(U_CODES))) errors.push(`core-module-format.md 15.4 的 U-* 代碼表與 glossary.mjs U_CODES 不一致：${names(sec('### 15.4','### 15.5')).join(',')}`);
 const tpl=parseGlossary(fs.readFileSync(path.join(root,'skills/adf-feature-init/assets/glossary.md'),'utf8'));
 if(!same(tpl.termHead,TERM_FIELDS.map(f=>f.name))||!same(tpl.changeHead,CHANGE_FIELDS.map(f=>f.name))||tpl.problems.length) errors.push('adf-feature-init/assets/glossary.md 的表頭必須與 TERM_FIELDS／CHANGE_FIELDS 一致且沒有格式錯誤');
}
// 基準切換（core/module-format.md 第 18 節）：欄位表、檢查代碼表與 manifest 範本以 baseline-cutover.mjs 為準
{
 const {BASELINE_FIELDS,B_CODES,AUTHORITY,CUTOVER_STATUS}=await import('../skills/adf-project-install/scripts/baseline-cutover.mjs');
 const {parseYaml}=await import('../skills/adf-project-install/scripts/module-check.mjs');
 const fmt=fs.readFileSync(path.join(root,'skills/adf-project-install/references/core-module-format.md'),'utf8');
 const sec=(a,b)=>{const i=fmt.indexOf(a);return i<0?'':fmt.slice(i,b&&fmt.indexOf(b,i)>0?fmt.indexOf(b,i):undefined);};
 const names=t=>[...t.matchAll(/^\| `([^`]+)` \|/gm)].map(m=>m[1]);
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(!same(names(sec('### 18.2','### 18.3')),BASELINE_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 18.2 的欄位表與 baseline-cutover.mjs BASELINE_FIELDS 不一致：${names(sec('### 18.2','### 18.3')).join(',')}`);
 if(!same(names(sec('### 18.3','### 18.4')),Object.keys(B_CODES))) errors.push(`core-module-format.md 18.3 的 B-* 代碼表與 baseline-cutover.mjs B_CODES 不一致：${names(sec('### 18.3','### 18.4')).join(',')}`);
 const tpl=parseYaml(fs.readFileSync(path.join(root,'skills/adf-feature-init/assets/manifest.yaml'),'utf8'));
 const b=tpl.module&&tpl.module.baseline;
 if(!b||BASELINE_FIELDS.some(f=>f.path.reduce((x,k)=>x&&typeof x==='object'?x[k]:undefined,b)===undefined)) errors.push('adf-feature-init/assets/manifest.yaml 的 module.baseline 必須含 BASELINE_FIELDS 的全部欄位');
 else if(b.authority!=='APPROVED_BASELINE'||b.cutover.status!=='NOT_APPLICABLE'||!AUTHORITY.includes(b.authority)||!CUTOVER_STATUS.includes(b.cutover.status)) errors.push('manifest 範本的 module.baseline 預設值必須是 NEW Module 的 APPROVED_BASELINE／NOT_APPLICABLE');
}
// 專案導引（core/module-format.md 第 16 節）：欄位表、檢查代碼表、階段對應 Skill 與範例以 guidance.mjs 為準；範例一律 DRAFT、停用
{
 const sec=(a,b)=>{const i=fmt.indexOf(a);return i<0?'':fmt.slice(i,b&&fmt.indexOf(b,i)>0?fmt.indexOf(b,i):undefined);};
 const names=t=>[...t.matchAll(/^\| `([^`]+)` \|/gm)].map(m=>m[1]);
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(!same(names(sec('### 16.2','### 16.3')),GUIDE_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 16.2 的欄位表與 guidance.mjs GUIDE_FIELDS 不一致：${names(sec('### 16.2','### 16.3')).join(',')}`);
 if(!same(names(sec('### 16.3','### 16.4')),RECORD_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 16.3 的欄位表與 guidance.mjs RECORD_FIELDS 不一致：${names(sec('### 16.3','### 16.4')).join(',')}`);
 if(!same(names(sec('### 16.4','### 16.5')),Object.keys(I_CODES))) errors.push(`core-module-format.md 16.4 的 I-* 代碼表與 guidance.mjs I_CODES 不一致：${names(sec('### 16.4','### 16.5')).join(',')}`);
 if(!same(Object.keys(STAGE_SKILLS),Object.keys(STAGES))) errors.push('guidance.mjs STAGE_SKILLS 的階段必須與 hooks.mjs STAGES 一致');
 for(const m of sec('### 8.2 插入點','### 8.3').matchAll(/^\| `([a-z_.]+)` \|[^|]*\|([^|]*)\|/gm)){
  const ids=[...m[2].matchAll(/`(adf-[a-z-]+)`/g)].map(x=>x[1]);
  if(m[1]==='completion'||!ids.length) continue;
  if(!same(ids,STAGE_SKILLS[m[1]])) errors.push(`core-module-format.md 8.2 的 ${m[1]} 對應 Skill 與 guidance.mjs STAGE_SKILLS 不一致：${ids.join(',')}`);
 }
 if(!same(STAGE_SKILLS.development,[...STAGE_SKILLS['development.backend'],...STAGE_SKILLS['development.frontend']])) errors.push('guidance.mjs STAGE_SKILLS.development 必須是 backend 與 frontend 的 Skill');
 for(const ids of Object.values(STAGE_SKILLS)) for(const id of ids) if(!dirs.includes(id)) errors.push(`guidance.mjs STAGE_SKILLS 的 ${id} 不是本版 Skill`);
 const sampleDir=path.join(root,'skills/adf-project-install/assets/guidance');
 const sample=parseGuidance(fs.readFileSync(path.join(sampleDir,'standards/guidance.md'),'utf8'),sampleDir);
 if(sample.status!=='DRAFT') errors.push('範例 standards/guidance.md 必須是 status: DRAFT');
 if(!same(sample.head,GUIDE_FIELDS.map(f=>f.name))) errors.push('範例 standards/guidance.md 的表頭必須與 GUIDE_FIELDS 一致');
 if(!sample.guides.length||sample.guides.some(g=>g.enabled)) errors.push('範例 standards/guidance.md 的每個導引「啟用」必須是 N');
 for(const g of sample.guides) if(!g.draft) errors.push(`範例導引 ${g.id} 的內容檔必須是 status: DRAFT`);
 for(const p of sample.problems) errors.push(`範例 standards/guidance.md：${p.code} ${p.id||''} ${p.message}`);
 for(const k of Object.keys(registry.resources).filter(k=>k.startsWith('template/guidance/'))) if(registry.resources[k].path!=='assets/guidance/'+k.slice('template/guidance/'.length)) errors.push(`${k}: 範例資源路徑必須對應 assets/guidance/`);
}
// 模組地圖（core/module-format.md 第 17 節）：欄位表、代碼表、策略表與範本表頭以 module-map.mjs 為準
{
 const sec=(a,b)=>{const i=fmt.indexOf(a);return i<0?'':fmt.slice(i,b&&fmt.indexOf(b,i)>0?fmt.indexOf(b,i):undefined);};
 const names=t=>[...t.matchAll(/^\| `([^`]+)` \|/gm)].map(m=>m[1]);
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(!same(names(sec('### 17.2','### 17.3')),MAP_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 17.2 的欄位表與 module-map.mjs MAP_FIELDS 不一致：${names(sec('### 17.2','### 17.3')).join(',')}`);
 if(!same(names(sec('### 17.3','### 17.4')),UNASSIGNED_FIELDS.map(f=>f.name))) errors.push(`core-module-format.md 17.3 的欄位表與 module-map.mjs UNASSIGNED_FIELDS 不一致：${names(sec('### 17.3','### 17.4')).join(',')}`);
 if(!same(names(sec('### 17.4','### 17.5')),Object.keys(K_CODES))) errors.push(`core-module-format.md 17.4 的 K-* 代碼表與 module-map.mjs K_CODES 不一致：${names(sec('### 17.4','### 17.5')).join(',')}`);
 const strat=[...sec('### 17.1','### 17.2').matchAll(/^\| `(S\d)` \| ([^|]+?) \|/gm)].map(m=>[m[1],m[2]]);
 if(!same(strat,Object.entries(STRATEGIES).map(([k,v])=>[k,v.name]))) errors.push('core-module-format.md 17.1 的策略表與 module-map.mjs STRATEGIES 不一致');
 const tpl=parseMap(fs.readFileSync(path.join(root,'skills/adf-feature-init/assets/module-map.md'),'utf8'));
 if(tpl.status!=='DRAFT'||!same(tpl.head,MAP_FIELDS.map(f=>f.name))||!same(tpl.unassignedHead,UNASSIGNED_FIELDS.map(f=>f.name))||tpl.problems.length) errors.push('adf-feature-init/assets/module-map.md 必須是 DRAFT，表頭與 MAP_FIELDS／UNASSIGNED_FIELDS 一致且沒有格式錯誤');
}
// adf-tech 開啟的本地教學網站：必須與 docs/workbench/（唯一來源）逐位元組一致，且不載入外部資源（離線可開、不連 GitHub）
{
 for(const f of ['index.html','flows.html']){
  const src=path.join(root,'docs/workbench',f),dst=path.join(root,'skills/adf-tech/assets/site',f);
  if(!fs.existsSync(dst)) {errors.push(`skills/adf-tech/assets/site/${f} 與 docs/workbench/${f} 不一致，請執行 npm run sync-site`);continue;}
  const dstBuf=fs.readFileSync(dst);
  if(!fs.readFileSync(src).equals(dstBuf)) {errors.push(`skills/adf-tech/assets/site/${f} 與 docs/workbench/${f} 不一致，請執行 npm run sync-site`);continue;}
  const html=dstBuf.toString('utf8');
  if(/<(script|img|iframe)[^>]+src=["']?https?:|<link[^>]+href=["']?https?:[^>]*>/i.test(html)) errors.push(`skills/adf-tech/assets/site/${f}: 不可載入外部資源`);
 }
}
// macOS bash 3.2 會把緊接在 $VAR 後的非 ASCII 字元當成變數名稱（set -u 時 unbound variable），一律寫成 ${VAR}
for(const f of fs.readdirSync(path.join(root,'scripts')).filter(f=>f.endsWith('.sh'))) fs.readFileSync(path.join(root,'scripts',f),'utf8').split('\n').forEach((l,i)=>{if(/\$[A-Za-z_][A-Za-z0-9_]*[^\x00-\x7F]/.test(l)) errors.push(`scripts/${f}:${i+1}: use \${VAR} before non-ASCII text (macOS bash 3.2)`);});
// 報表內附的 mermaid：解壓後的內容必須與登錄的官方檔案相同，並附授權文字
{
 const dir=path.join(root,'skills/adf-project-install/assets/report/vendor'),meta=JSON.parse(fs.readFileSync(path.join(dir,'mermaid.json'),'utf8'));
 const sha=createHash('sha256').update(gunzipSync(fs.readFileSync(path.join(dir,'mermaid.min.js.gz')))).digest('hex');
 if(sha!==meta.sha256) errors.push('assets/report/vendor/mermaid.min.js.gz 與 mermaid.json 的 sha256 不同');
 if(!fs.readFileSync(path.join(dir,'mermaid.LICENSE.txt'),'utf8').startsWith(`mermaid ${meta.version} `)) errors.push('mermaid.LICENSE.txt 的版本與 mermaid.json 不同');
}
if(errors.length){console.error(errors.join('\n'));process.exitCode=1;}else console.log(`Validated ${dirs.length} skills and ${seen.size} single-source resources.`);
