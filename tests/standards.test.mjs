// Starter standards: project.mjs STANDARDS and the one-click standards.sh wrapper (offline, sources from this repo).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {standardsList,standardsInstall,standardsSelect,standardsPreview} from '../skills/adf-project-install/scripts/project.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const script=path.join(repo,'scripts/standards.sh');
const skipSh=process.platform==='win32'||spawnSync('bash',['--version']).status!==0;
const read=(r,p)=>fs.readFileSync(path.join(r,p),'utf8');
const write=(r,p,c)=>{fs.mkdirSync(path.dirname(path.join(r,p)),{recursive:true});fs.writeFileSync(path.join(r,p),c);};
function project(t,installed=true){
 const r=fs.mkdtempSync(path.join(os.tmpdir(),'adf-std-'));t.after(()=>fs.rmSync(r,{recursive:true,force:true}));
 if(installed) write(r,'.adf/migration.json','{"status":"verified"}');return r;
}
const REC=['sql-injection','data-scope','authorization','pagination','write-condition','file-path','param-token','legacy-vulnerability','xss','csrf','auth-session','mass-assignment','input-validation','personal-data','file-upload','secrets','audit-log','dependency'];
const OPT=['date','display-parity','shared-message','redirect','xml','command','http-header','concurrency','rate-limit','error-handling','null-empty','master-detail'];
const sh=(r,args,extra={},opts={})=>new Promise((resolve,reject)=>{
 const child=spawn('bash',[script,'--project',r,...args],{stdio:['ignore','pipe','pipe'],env:{...process.env,ADF_SOURCE_DIR:repo,ADF_YES:'',...extra},detached:!!opts.detached});
 let stdout='',stderr='';
 child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);
 child.on('error',reject);
 child.on('close',status=>resolve({status,stdout,stderr}));
});

test('every pack lists the official standards it installs',t=>{
 const l=standardsList(project(t));
 assert.deepEqual(l.packs.map(p=>p.id),[...REC,...OPT]);
 assert.deepEqual(l.packs.map(p=>p.category),[...REC.map(()=>'recommended'),...OPT.map(()=>'optional')]);
 assert.ok(l.packs.every(p=>p.state==='available'&&p.standards.every(s=>s.id&&s.target.startsWith('standards/'))));
 assert.deepEqual(l.packs[REC.length].standards.map(s=>s.id),['DEV-DATE-001','MIG-DATE-001']);
 assert.deepEqual(l.packs.find(p=>p.id==='master-detail').standards.map(s=>[s.id,s.target]),[['DEV-UI-MD-001','standards/development/frontend/master-detail.md'],['DEV-UI-DIALOG-001','standards/development/frontend/dialog.md'],['MIG-UI-001','standards/migration/frontend/page-to-dialog.md']]);
 assert.deepEqual(l.packs.find(p=>p.id==='null-empty').standards.map(s=>s.id),['MIG-NULL-001']);
});
test('selected packs are written as DRAFT with their source, nothing else changes',t=>{
 const r=project(t);const res=standardsInstall(r,['date','data-scope'],{ref:'main'});
 assert.deepEqual(res.written.map(w=>w.target),['standards/development/date-time.md','standards/migration/roc-calendar.md','standards/development/security/data-scope.md']);
 const text=read(r,'standards/development/security/data-scope.md');
 assert.match(text,/^status: DRAFT$/m);assert.match(text,/^source: adf-framework\/standard\/development\/security\/data-scope\.md@main$/m);assert.doesNotMatch(text,/approved_at/);
 assert.ok(!fs.existsSync(path.join(r,'standards/development/message.md')));
 assert.deepEqual(standardsList(r).packs.filter(p=>p.state==='installed').map(p=>p.id),['data-scope','date']);
});
test('recommended packs are included unless excluded; optional packs only when added',t=>{
 const r=project(t);
 assert.deepEqual(standardsSelect(r,{recommended:true}),REC);
 assert.deepEqual(standardsSelect(r,{exclude:'8 xss',add:`${REC.length+1},DEV-SEC-RATE-001`}),[...REC.filter(id=>!['legacy-vulnerability','xss'].includes(id)),'date','rate-limit']);
 assert.deepEqual(standardsSelect(r,{exclude:'all',add:'date'}),['date']);
 assert.deepEqual(standardsSelect(r,{add:'all'}),[...REC,...OPT]);
 assert.deepEqual(standardsSelect(r,{select:'DEV-SEC-TOKEN-001'}),['param-token']);
 assert.deepEqual(standardsSelect(r,{select:'DEV-UI-DIALOG-001,MIG-NULL-001'}),['null-empty','master-detail']);
 assert.throws(()=>standardsSelect(r,{exclude:'date'}),/Not a recommended pack/);
 assert.throws(()=>standardsSelect(r,{add:'xss'}),/Not an optional pack/);
 assert.throws(()=>standardsSelect(r,{select:'1',exclude:'2'}),/cannot be combined/);
 assert.throws(()=>standardsSelect(r,{exclude:'all'}),/at least one/);
 assert.throws(()=>standardsSelect(r,{exclude:'99'}),/Unknown standard pack/);
 const p=standardsPreview(r,['file-path','param-token']);assert.deepEqual(p.standards.map(s=>s.id),['DEV-SEC-PATH-001','DEV-SEC-TOKEN-001']);assert.equal(p.write,2);
 assert.ok(!fs.existsSync(path.join(r,'standards')));
});
test('APPROVED records when and how it was approved',t=>{
 const r=project(t);standardsInstall(r,['sql-injection'],{status:'APPROVED',date:'2026-11-04'});
 const text=read(r,'standards/development/security/sql-injection.md');
 assert.match(text,/^status: APPROVED$/m);assert.match(text,/^approved_at: 2026-11-04$/m);assert.match(text,/^approved_via: /m);
});
test('existing project standards are never overwritten, including the same ID under another name',t=>{
 const r=project(t);write(r,'standards/development/date-time.md','# Project date rule\nCUSTOM');write(r,'standards/roc.md','# MIG-DATE-001\nOld example copy');
 const res=standardsInstall(r,['date']);
 assert.equal(res.status,'nothing_to_install');assert.equal(res.skipped.length,2);assert.match(res.skipped[1].reason,/standards\/roc\.md/);
 assert.equal(read(r,'standards/development/date-time.md'),'# Project date rule\nCUSTOM');
 const again=standardsInstall(project(t),['shared-message']);assert.equal(again.written.length,1);
});
test('a second run skips what is already installed',t=>{
 const r=project(t);standardsInstall(r,['shared-message']);write(r,'standards/development/message.md',read(r,'standards/development/message.md')+'\n專案補充');
 const res=standardsInstall(r,['shared-message','display-parity']);
 assert.deepEqual(res.skipped.map(s=>s.reason),['already installed']);assert.match(read(r,'standards/development/message.md'),/專案補充/);
});
test('invalid requests are refused before any write',t=>{
 const r=project(t);
 assert.throws(()=>standardsInstall(r,['nope']),/Unknown standard pack/);
 assert.throws(()=>standardsInstall(r,['date'],{status:'OK'}),/DRAFT or APPROVED/);
 assert.throws(()=>standardsInstall(r,[]),/at least one/);
 assert.throws(()=>standardsInstall(project(t,false),['date']),/not installed/);
 assert.ok(!fs.existsSync(path.join(r,'standards')));
 const outside=fs.mkdtempSync(path.join(os.tmpdir(),'adf-out-'));t.after(()=>fs.rmSync(outside,{recursive:true,force:true}));
 fs.symlinkSync(outside,path.join(r,'standards'),'dir');assert.throws(()=>standardsInstall(r,['date']),/Symlink/);assert.deepEqual(fs.readdirSync(outside),[]);
});
test.describe('standards-sh',{concurrency:true},()=>{
test('standards.sh installs selected numbers non-interactively as DRAFT',{skip:skipSh},async t=>{
 const r=project(t);const res=await sh(r,['--select','19,1','--yes']);assert.equal(res.status,0,res.stderr+res.stdout);
 assert.match(res.stdout,/\[19\] 年度/);assert.match(res.stdout,/已寫入：standards\/development\/security\/sql-injection\.md/);
 assert.match(read(r,'standards/migration/roc-calendar.md'),/^status: DRAFT$/m);assert.ok(!fs.existsSync(path.join(r,'standards/development/message.md')));
 assert.ok(!fs.existsSync(path.join(r,'standards/development/security/xss.md')));
});
test('standards.sh installs recommended packs minus exclusions plus added optional packs',{skip:skipSh},async t=>{
 const r=project(t);const res=await sh(r,['--exclude','8,xss','--add','19','--yes']);assert.equal(res.status,0,res.stderr+res.stdout);
 assert.match(res.stdout,/建議項目（預設全部安裝/);assert.match(res.stdout,/選填項目（輸入編號才安裝）/);
 for(const f of ['security/sql-injection.md','security/dependency.md','security/param-token.md','date-time.md']) assert.ok(fs.existsSync(path.join(r,'standards/development',f)),f);
 assert.ok(!fs.existsSync(path.join(r,'standards/development/security/xss.md')));assert.ok(!fs.existsSync(path.join(r,'standards/migration/legacy-vulnerability.md')));
 assert.ok(!fs.existsSync(path.join(r,'standards/development/security/rate-limit.md')));
 const again=await sh(r,['--recommended','--yes']);assert.equal(again.status,0,again.stderr);assert.match(again.stdout,/已寫入：standards\/development\/security\/xss\.md/);assert.match(again.stdout,/略過：standards\/development\/security\/sql-injection\.md（已安裝）/);
});
test('standards.sh accepts pack IDs and --status APPROVED',{skip:skipSh},async t=>{
 const r=project(t);const res=await sh(r,['--select','data-scope','--status','APPROVED','--yes']);assert.equal(res.status,0,res.stderr+res.stdout);
 assert.match(read(r,'standards/development/security/data-scope.md'),/^status: APPROVED$/m);
});
test('standards.sh without a terminal or selection writes nothing',{skip:skipSh},async t=>{
 const r=project(t);
 const [a,d,e,b,c]=await Promise.all([
  sh(r,[],{},{detached:true}),
  sh(r,['--select','1','--exclude','2','--yes']),
  sh(r,['--add','xss','--yes']),
  sh(r,['--select','2'],{},{detached:true}),
  sh(r,['--select','99','--yes']),
 ]);
 assert.notEqual(a.status,0);assert.match(a.stderr,/--recommended/);
 assert.notEqual(d.status,0);assert.match(d.stderr,/不能與/);
 assert.notEqual(e.status,0);assert.match(e.stderr,/Not an optional pack/);
 assert.notEqual(b.status,0);assert.match(b.stderr,/--yes/);assert.match(b.stdout,/display-parity\.md/);
 assert.notEqual(c.status,0);
 assert.ok(!fs.existsSync(path.join(r,'standards')));
});
test('standards.sh requires an installed ADF project and supports --list',{skip:skipSh},async t=>{
 const r=project(t);
 const [a,b]=await Promise.all([sh(project(t,false),['--list']),sh(r,['--list'])]);
 assert.notEqual(a.status,0);assert.match(a.stderr,/尚未安裝 ADF/);
 assert.equal(b.status,0,b.stderr);assert.match(b.stdout,/\[2\] 資料範圍保護/);assert.match(b.stdout,/\[19\] 年度/);assert.ok(!fs.existsSync(path.join(r,'standards')));
});
test('standards.ps1 does not pass double quotes inside arguments to native commands',()=>{
 const ps=fs.readFileSync(path.join(repo,'scripts/standards.ps1'),'utf8').split(/\r?\n/);
 const bad=ps.map((l,i)=>[i+1,l]).filter(([,l])=>!l.trim().startsWith('#')&&/\b(node|npx|npm)(\.exe)?\s+[^#\n]*'[^']*"[^']*'/.test(l));
 assert.deepEqual(bad,[]);
});
test('tool path through a symlink (macOS TMPDIR /var → /private/var) still runs',{skip:skipSh},async t=>{
 const r=project(t),dir=fs.mkdtempSync(path.join(os.tmpdir(),'adf-std-link-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.symlinkSync(repo,path.join(dir,'src'));
 const res=await sh(r,['--list'],{ADF_SOURCE_DIR:path.join(dir,'src')});
 assert.equal(res.status,0,res.stderr);assert.match(res.stdout,/建議項目/);
});
});
