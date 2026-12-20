import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {plan,apply,verify,restore,resolveResource,skillHash} from '../skills/adf-project-install/scripts/project.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const registry=JSON.parse(fs.readFileSync(path.join(repo,'skills/adf-project-install/references/resources.json')));
function digest(folder){const paths=[];function walk(p){for(const n of fs.readdirSync(p)){const f=path.join(p,n);if(fs.statSync(f).isDirectory())walk(f);else paths.push(path.relative(folder,f).split(path.sep).join('/'));}}walk(folder);const h=crypto.createHash('sha256');for(const rel of paths.sort((a,b)=>a.localeCompare(b))){h.update(rel);h.update(fs.readFileSync(path.join(folder,rel)));}return h.digest('hex');}
const baseLock=(()=>{const lock={version:1,skills:{}};for(const name of fs.readdirSync(path.join(repo,'skills'))){lock.skills[name]={source:'chungtsai/adf-framework',sourceType:'github',ref:`v${registry.version}`,skillPath:`skills/${name}/SKILL.md`,computedHash:digest(path.join(repo,'skills',name))};}return lock;})();
let sharedTpl='',sharedHome='',origHome=process.env.HOME;
test.before(()=>{
 sharedHome=fs.mkdtempSync(path.join(os.tmpdir(),'adf-mig-home-'));
 process.env.HOME=sharedHome;
 sharedTpl=fs.mkdtempSync(path.join(os.tmpdir(),'adf-mig-tpl-'));
 fs.mkdirSync(path.join(sharedTpl,'.agents'),{recursive:true});
 fs.cpSync(path.join(repo,'skills'),path.join(sharedTpl,'.agents/skills'),{recursive:true});
 fs.writeFileSync(path.join(sharedTpl,'skills-lock.json'),JSON.stringify(baseLock));
});
test.after(()=>{process.env.HOME=origHome;if(sharedTpl) fs.rmSync(sharedTpl,{recursive:true,force:true});if(sharedHome) fs.rmSync(sharedHome,{recursive:true,force:true});});
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'adf-test-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.cpSync(sharedTpl,root,{recursive:true});return root;}
function write(r,p,s){fs.mkdirSync(path.dirname(path.join(r,p)),{recursive:true});fs.writeFileSync(path.join(r,p),s);}
test('v5.0 migration preserves approved module and custom standard; backups restore old templates',t=>{
 const r=fixture(t);write(r,'modules/a/manifest.yaml','status: APPROVED\n');write(r,'standards/date.md','CUSTOM');write(r,'CLAUDE.md','Custom instructions');
 write(r,'.adf/templates/module/manifest.yaml',fs.readFileSync(path.join(repo,'tests/fixtures/manifest-v5.0.yaml')));
 const p=plan(r);assert.deepEqual(p.blockers,[]);const result=apply(r,p);assert.equal(verify(r).status,'verified');
 assert.equal(fs.readFileSync(path.join(r,'modules/a/manifest.yaml'),'utf8'),'status: APPROVED\n');assert.equal(fs.readFileSync(path.join(r,'standards/date.md'),'utf8'),'CUSTOM');
 assert.equal(JSON.parse(fs.readFileSync(path.join(r,'.adf/project.yaml'))).document_schema,'5.0');assert.ok(!fs.existsSync(path.join(r,'.adf/templates')));
 assert.equal(apply(r,plan(r)).status,'already_migrated');restore(r,result.backup);assert.ok(fs.existsSync(path.join(r,'.adf/templates/module/manifest.yaml')));assert.ok(!fs.existsSync(path.join(r,'.adf/project.yaml')));
});
test('read-only plan refuses unknown/custom template and makes no .adf config',t=>{const r=fixture(t);write(r,'.adf/templates/custom.md','Business logic');const p=plan(r);assert.ok(p.blockers.some(s=>s.includes('confirmed relocation')));assert.throws(()=>apply(r,p));assert.ok(!fs.existsSync(path.join(r,'.adf/project.yaml')));});
test('stale and tampered plans are rejected before write',t=>{const r=fixture(t);write(r,'modules/a/spec.md','v1');const p=plan(r);write(r,'modules/a/spec.md','v2');assert.throws(()=>apply(r,p),/Stale/);const fresh=plan(r);fresh.actions.remove_templates=['modules/a/spec.md'];assert.throws(()=>apply(r,fresh),/altered/);assert.ok(!fs.existsSync(path.join(r,'.adf/backups')));});
test('missing dependency and mismatched version block resource access',t=>{const r=fixture(t);fs.rmSync(path.join(r,'.agents/skills/adf-test-generation'),{recursive:true});assert.throws(()=>resolveResource(r,'template/verification/test-cases.md'),/Missing/);assert.ok(plan(r).blockers.length);write(r,'.agents/skills/adf-feature-init/references/release.json','{"version":"9.0"}');assert.throws(()=>resolveResource(r,'template/manifest.yaml'),/Incompatible/);});
test('agent copy conflicts and external symlinks are refused',t=>{const r=fixture(t);fs.mkdirSync(path.join(r,'.claude/skills'),{recursive:true});fs.cpSync(path.join(r,'.agents/skills/adf-feature-init'),path.join(r,'.claude/skills/adf-feature-init'),{recursive:true});write(r,'.claude/skills/adf-feature-init/assets/manifest.yaml','changed');assert.throws(()=>resolveResource(r,'template/manifest.yaml'),/Conflicting/);fs.rmSync(path.join(r,'.claude/skills/adf-feature-init'),{recursive:true});fs.symlinkSync(path.join(repo,'skills/adf-feature-init'),path.join(r,'.claude/skills/adf-feature-init'),'dir');assert.throws(()=>resolveResource(r,'template/manifest.yaml'),/external/);});
test('symlinked templates cannot read/delete outside project',t=>{const r=fixture(t);fs.mkdirSync(path.join(r,'.adf'));fs.symlinkSync(repo,path.join(r,'.adf/templates'),'dir');assert.throws(()=>plan(r),/Symlink/);assert.ok(fs.existsSync(path.join(repo,'README.md')));});
test('rollback refuses edits made after migration',t=>{const r=fixture(t);write(r,'modules/a/spec.md','approved');const result=apply(r,plan(r));write(r,'modules/a/spec.md','new work');assert.throws(()=>restore(r,result.backup),/changed/);assert.equal(fs.readFileSync(path.join(r,'modules/a/spec.md'),'utf8'),'new work');});
test('arbitrary YAML config is preserved and blocks automatic merge',t=>{const r=fixture(t);write(r,'.adf/project.yaml','custom: true\n');assert.ok(plan(r).blockers.some(s=>s.includes('YAML merge')));assert.equal(fs.readFileSync(path.join(r,'.adf/project.yaml'),'utf8'),'custom: true\n');});

test('manual copies without npx source records cannot claim migration completion',t=>{const r=fixture(t);fs.unlinkSync(path.join(r,'skills-lock.json'));assert.ok(plan(r).blockers.some(s=>s.includes('provenance')));assert.throws(()=>apply(r,plan(r)));});
test('raw GitHub v5.0 template byte hash is recognized',t=>{const r=fixture(t);let original=fs.readFileSync(path.join(repo,'tests/fixtures/manifest-v5.0.yaml'),'utf8');original=original.replace(/\n$/,'');write(r,'.adf/templates/module/manifest.yaml',original);assert.deepEqual(plan(r).blockers,[]);});

test('obsolete active ADF skill and standard legacy references are blockers',t=>{const r=fixture(t);write(r,'.claude/skills/adf-old-custom/SKILL.md','manual');write(r,'standards/reference.md','Read framework/review/approval-gate.md');const p=plan(r);assert.ok(p.blockers.some(s=>s.includes('obsolete')));assert.ok(p.blockers.some(s=>s.includes('legacy standard')));});
test('completed migration is idempotent after normal new work',t=>{const r=fixture(t);write(r,'modules/a/spec.md','approved');apply(r,plan(r));write(r,'modules/a/spec.md','approved new CHANGE');assert.equal(apply(r,plan(r)).status,'already_migrated');assert.equal(verify(r).subsequent_project_changes,true);});
test('confirmed custom information relocation preserves evidence and removes only template copy',t=>{
 const r=fixture(t);write(r,'.adf/templates/custom.md','custom rule');write(r,'standards/project-rule.md','approved custom rule');
 const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
 const entries=[{source:'custom.md',source_hash:sha('custom rule'),destination:'standards/project-rule.md',destination_hash:sha('approved custom rule'),human_confirmed:true}];
 const p=plan(r,{entries});assert.deepEqual(p.blockers,[]);const result=apply(r,p);assert.equal(fs.readFileSync(path.join(r,'standards/project-rule.md'),'utf8'),'approved custom rule');
 assert.equal(fs.readFileSync(path.join(r,'.adf/backups',result.backup,'templates/custom.md'),'utf8'),'custom rule');
});
test('backup tampering blocks restore without removing current config',t=>{const r=fixture(t);const res=apply(r,plan(r));write(r,`.adf/backups/${res.backup}/unexpected.md`,'tampered');assert.throws(()=>restore(r,res.backup),/integrity/);assert.ok(fs.existsSync(path.join(r,'.adf/project.yaml')));});
test('Agent symlink to canonical project owner resolves without duplicate resource',t=>{const r=fixture(t);fs.mkdirSync(path.join(r,'.claude/skills'),{recursive:true});fs.symlinkSync(path.join(r,'.agents/skills/adf-feature-init'),path.join(r,'.claude/skills/adf-feature-init'),'dir');assert.ok(resolveResource(r,'template/manifest.yaml').endsWith('assets/manifest.yaml'));assert.deepEqual(plan(r).blockers,[]);});
test('installed content changes invalidate provenance even when version file stays unchanged',t=>{const r=fixture(t);write(r,'.agents/skills/adf-develop/assets/specification.md','modified');assert.ok(plan(r).blockers.some(s=>s.includes('differs from npx lock')));});

test('legacy project Codex directory must be disabled before completion',t=>{const r=fixture(t);write(r,'.codex/skills/adf-feature-init/SKILL.md','old');assert.ok(plan(r).blockers.some(s=>s.includes('unsupported Agent')));assert.throws(()=>apply(r,plan(r)));});
test('VERIFY rejects newly introduced global conflicts and honors recorded loading evidence',t=>{const r=fixture(t);const home=fs.mkdtempSync(path.join(os.tmpdir(),'adf-home-'));t.after(()=>fs.rmSync(home,{recursive:true,force:true}));t.mock.method(os,'homedir',()=>home);apply(r,plan(r));const g=path.join(home,'.claude/skills/adf-feature-init');fs.mkdirSync(g,{recursive:true});fs.writeFileSync(path.join(g,'SKILL.md'),'old');assert.ok(plan(r).blockers.some(s=>s.includes('Global skill')));assert.throws(()=>verify(r),/Global skill/);});
test('confirmed global disposition survives migration verification',t=>{const r=fixture(t);const home=fs.mkdtempSync(path.join(os.tmpdir(),'adf-home-'));t.after(()=>fs.rmSync(home,{recursive:true,force:true}));t.mock.method(os,'homedir',()=>home);const g=path.join(home,'.claude/skills/adf-feature-init');fs.mkdirSync(g,{recursive:true});fs.writeFileSync(path.join(g,'SKILL.md'),'old');const p=plan(r,{entries:[],global_dispositions:[{path:g,disposition:'project_scope_only',human_confirmed:true,evidence:'Agent configured to load this project only'}]});assert.deepEqual(p.blockers,[]);apply(r,p);assert.equal(verify(r).status,'verified');});
test('project reached through a symlinked parent folder (macOS /var → /private/var) resolves its own skills',t=>{const r=fixture(t);const base=fs.mkdtempSync(path.join(os.tmpdir(),'adf-link-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));fs.symlinkSync(path.dirname(r),path.join(base,'tmp'),'dir');const viaLink=path.join(base,'tmp',path.basename(r));assert.ok(fs.existsSync(resolveResource(viaLink,'template/manifest.yaml')));assert.deepEqual(plan(viaLink).blockers,[]);});
test('shared core resources resolve from the project install owner',t=>{const r=fixture(t);for(const key of ['core/invariants.md','core/runtime-compat.md','core/skill-contract.md']) assert.ok(fs.existsSync(resolveResource(r,key)));});
let appliedTpl='';
test.before(()=>{
 const prevHome=os.homedir;
 os.homedir=()=>sharedHome;
 try{
  appliedTpl=fs.mkdtempSync(path.join(os.tmpdir(),'adf-mig-app-'));
  fs.cpSync(sharedTpl,appliedTpl,{recursive:true});
  apply(appliedTpl,plan(appliedTpl));
 }finally{os.homedir=prevHome;}
});
test.after(()=>{if(appliedTpl) fs.rmSync(appliedTpl,{recursive:true,force:true});});
for(const old of ['5.1.0','5.2.0','5.3.0','5.4.0','5.4.1','5.5.0','5.5.1','5.6.0','5.7.0','5.7.1','5.7.2']) test(`project configuration written by ${old} stays valid after upgrading to 5.8.0`,t=>{const r=fs.mkdtempSync(path.join(os.tmpdir(),'adf-test-'));t.after(()=>fs.rmSync(r,{recursive:true,force:true}));fs.cpSync(appliedTpl,r,{recursive:true});const cfg=path.join(r,'.adf/project.yaml');const c=JSON.parse(fs.readFileSync(cfg));c.tool_version=old;fs.writeFileSync(cfg,JSON.stringify(c,null,2)+'\n');const state=path.join(r,'.adf/migration.json');const m=JSON.parse(fs.readFileSync(state));m.after_config=crypto.createHash('sha256').update(fs.readFileSync(cfg)).digest('hex');fs.writeFileSync(state,JSON.stringify(m,null,2));assert.deepEqual(plan(r).blockers,[]);assert.equal(verify(r).status,'verified');c.tool_version='4.0.0';fs.writeFileSync(cfg,JSON.stringify(c,null,2)+'\n');assert.ok(plan(r).blockers.some(s=>s.includes('Unsupported project configuration')));});
test('lockfile pinned to the previous release tag is rejected',t=>{const r=fixture(t);const lock=JSON.parse(fs.readFileSync(path.join(r,'skills-lock.json')));for(const s of Object.values(lock.skills)) s.ref='v5.1.0';fs.writeFileSync(path.join(r,'skills-lock.json'),JSON.stringify(lock));assert.ok(plan(r).blockers.some(s=>s.includes('formal npx source')));});
test('lockfile from a pre-release tag of the same version verifies and reports prerelease',t=>{const r=fixture(t);const lock=JSON.parse(fs.readFileSync(path.join(r,'skills-lock.json')));for(const s of Object.values(lock.skills)) s.ref=`v${registry.version}-beta.2`;fs.writeFileSync(path.join(r,'skills-lock.json'),JSON.stringify(lock));assert.deepEqual(plan(r).blockers,[]);apply(r,plan(r));const v=verify(r);assert.equal(v.ref,`v${registry.version}-beta.2`);assert.equal(v.prerelease,true);});
test('formal install reports prerelease false',t=>{const r=fixture(t);apply(r,plan(r));const v=verify(r);assert.equal(v.ref,`v${registry.version}`);assert.equal(v.prerelease,false);});
test('mixed or unsupported pre-release refs are rejected',t=>{for(const mutate of [l=>{Object.values(l.skills)[0].ref=`v${registry.version}-beta.1`;},l=>{for(const s of Object.values(l.skills)) s.ref=`v${registry.version}-alpha.1`;},l=>{for(const s of Object.values(l.skills)) s.ref=`v${registry.version}-beta.0`;}]){const r=fixture(t);const lock=JSON.parse(fs.readFileSync(path.join(r,'skills-lock.json')));mutate(lock);fs.writeFileSync(path.join(r,'skills-lock.json'),JSON.stringify(lock));const b=plan(r).blockers;assert.ok(b.some(s=>/formal npx source|Mixed npx source refs/.test(s)),JSON.stringify(b));}});

// npx skills 1.9 起 skills-lock.json 為 version 2，computedHash 算法改變；npx 讀到 version 1 時會自動遷移成 version 2。
test('npx skills lock version 2: computedHash matches npx skills 1.9.1 (CRLF, excluded files, byte order)',()=>{
 const folder=path.join(repo,'tests/fixtures/npx-lock-v2/sample-skill');
 const rels=[];(function walk(p,pre){for(const n of fs.readdirSync(p)){const f=path.join(p,n);if(fs.statSync(f).isDirectory())walk(f,pre+n+'/');else rels.push(pre+n);}})(folder,'');
 // 預期值由 npx skills 1.9.1 的 computeSkillFolderHash 對同一個資料夾計算
 assert.equal(skillHash(folder,rels,2),'886cbbd61372fc2fe5ab4fb936802e1c0246feb251c30302d3362009a9bc1e19');
 assert.notEqual(skillHash(folder,rels,1),skillHash(folder,rels,2));
});
test('PLAN accepts lock version 2, still detects modified skills, and blocks unknown lock versions',t=>{
 const r=fixture(t);const lockPath=path.join(r,'skills-lock.json');const lock=JSON.parse(fs.readFileSync(lockPath));
 lock.version=2;
 for(const name of Object.keys(lock.skills)){const folder=path.join(r,'.agents/skills',name);const rels=[];(function walk(p,pre){for(const n of fs.readdirSync(p)){const f=path.join(p,n);if(fs.statSync(f).isDirectory())walk(f,pre+n+'/');else rels.push(pre+n);}})(folder,'');lock.skills[name].computedHash=skillHash(folder,rels,2);lock.skills[name].commit='0'.repeat(40);}
 fs.writeFileSync(lockPath,JSON.stringify(lock,null,2));
 assert.deepEqual(plan(r).blockers,[]);
 fs.appendFileSync(path.join(r,'.agents/skills/adf-ask/SKILL.md'),'\nlocal edit\n');
 assert.ok(plan(r).blockers.some(b=>b.includes('Installed skill differs from npx lock: adf-ask')));
 lock.version=3;fs.writeFileSync(lockPath,JSON.stringify(lock,null,2));
 assert.ok(plan(r).blockers.some(b=>b.includes('Unsupported npx skills lock format (version 3)')));
});
