#!/usr/bin/env node
// ADF Skill 保護（Claude Code hook）：規格見 core/module-format.md 第 16 節。
// 由受保護 Skill 的 frontmatter hooks 呼叫：
//   node guard.mjs pre <skill>    PreToolUse：檢查寫檔工具與 Bash／PowerShell 指令（只會拒絕或請使用者確認，不會放行原本需要確認的動作）
//   node guard.mjs stop <skill>   Stop：比對 Skill 執行前後的版控工作目錄，有變更就要求 Claude 說明
//   node guard.mjs frontmatter <skill>   印出 SKILL.md 應有的 hooks 區塊（validate 比對用，單一來源）
// Skill frontmatter 的 hook 從 Skill 被呼叫起一直生效到 session 結束或 /clear，
// 所以工具先從 transcript 判斷「目前這一輪使用者輸入之後最後呼叫的 Skill」，不是本 Skill 時一律不介入。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// ── 保護設定（單一來源）──────────────────────────────────────────────
// writes：允許 Write／Edit 寫入的專案相對路徑前綴（空陣列 = 完全唯讀）
// scripts：允許執行的 ADF 工具與參數限制；沒有列出的 ADF 工具一律拒絕
// audit：Stop 時 agent hook 依 transcript 檢查的 Skill 特有規則（語意層，無法以指令判定的部分）
export const PROFILES = {
 'adf-ask': {
  writes: [],
  scripts: {
   'module-check.mjs': a => a.includes('--gate') && !a.includes('--no-rerun-hooks') ? 'module-check.mjs --gate 必須加 --no-rerun-hooks（不重新執行 Hook、不寫檔）' : null,
   'report.mjs': a => a.includes('--json') ? null : 'adf-ask 只能以 --json 執行 report.mjs（不開網頁、不啟動伺服器）；要看網頁請使用者輸入 /adf-report',
   'standards-impact.mjs': a => a.includes('--write') ? 'adf-ask 不得以 --write 產生影響分析紀錄；改用 adf-standard-impact-analysis' : null,
   'autopilot.mjs': a => a[0] === 'status' ? null : 'adf-ask 只能執行 autopilot.mjs status',
   'glossary.mjs': a => a[0] === 'init' ? 'adf-ask 不得執行 glossary.mjs init' : null,
   'rule-inventory.mjs': () => null,
   'project.mjs': a => ['resolve', 'CHECK'].includes(a[0]) ? null : 'adf-ask 只能執行 project.mjs resolve／CHECK',
  },
  audit: [
   '沒有以 Write、Edit、NotebookEdit 或會寫檔的指令修改任何檔案。',
   '沒有呼叫建議的下一支 Skill，也沒有代替使用者回覆審查包或核准任何 Artifact。',
   '沒有開啟報表網頁、瀏覽器或啟動本機伺服器（report.mjs 只以 --json 執行）。',
   '最後的回覆只建議一個下一步（一支 ADF Skill 或 Human Review）。',
  ],
 },
 'adf-tech': {
  writes: [],
  scripts: {
   'open.mjs': () => null,
   'project.mjs': a => a[0] === 'resolve' ? null : 'adf-tech 只能執行 project.mjs resolve',
  },
  audit: [
   '只以 open.mjs 開啟本地網頁，沒有改開 GitHub Pages 或其他線上網址。',
   '沒有建立或修改任何檔案（包含 assets/site/ 的網頁）。',
  ],
 },
 'adf-report': {
  writes: [],
  scripts: {
   'report.mjs': a => ['snapshot', 'prune'].includes(a[0]) ? `adf-report 不得執行 report.mjs ${a[0]}（報表資料由 Human 在網頁上按「更新資料」建立）` : null,
   'project.mjs': a => a[0] === 'resolve' ? null : 'adf-report 只能執行 project.mjs resolve',
  },
  audit: [
   '沒有執行 report.mjs snapshot 或 prune，也沒有修改 manifest.yaml 或任何 Artifact。',
   'report.mjs 的 --out、--xlsx 只寫到使用者指定的位置。',
   '回覆包含報表網址（或離線檔路徑）與最新資料時間。',
  ],
 },
 'adf-standard-impact-analysis': {
  writes: ['standards/impact/'],
  scripts: {
   'standards-impact.mjs': () => null,
   'project.mjs': a => a[0] === 'resolve' ? null : 'adf-standard-impact-analysis 只能執行 project.mjs resolve',
  },
  audit: [
   '只寫入 standards/impact/ 下的影響分析紀錄，沒有修改 modules/ 下的任何檔案（manifest、spec/standards.md、比對報告）。',
   '已存在的影響分析紀錄沒有被覆蓋或刪除。',
   '「Human 決策」只填入使用者在對話中明確表示的決定，沒有替 Human 決定。',
  ],
 },
};

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
export const MATCHER = 'Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell';
const GUARD = '${CLAUDE_PROJECT_DIR}/.claude/skills/adf-project-install/scripts/guard.mjs';

// ── Shell 指令解析（保守：看不懂就交使用者確認）────────────────────────
// 回傳 {segments: [[word...]], writes: [redirect target...], subst}
export function splitShell(cmd) {
 const segments = [], writes = [];
 let words = [], cur = '', has = false, quote = null, subst = false, pending = null;
 const endWord = () => {
  if (!has) return;
  if (pending) { if (pending !== '<') writes.push(cur); pending = null; } else words.push(cur);
  cur = ''; has = false;
 };
 const endSeg = () => { endWord(); if (words.length) segments.push(words); words = []; };
 for (let i = 0; i < cmd.length; i++) {
  const c = cmd[i], n = cmd[i + 1];
  if (quote === "'") { if (c === "'") quote = null; else cur += c; continue; }
  if (quote === '"') {
   if (c === '\\' && i + 1 < cmd.length) { cur += n; i++; continue; }
   if (c === '"') { quote = null; continue; }
   if (c === '`' || (c === '$' && n === '(')) subst = true;
   cur += c; continue;
  }
  if (c === '\\' && i + 1 < cmd.length) { if (n !== '\n') { cur += n; has = true; } i++; continue; }
  if (c === "'" || c === '"') { quote = c; has = true; continue; }
  if (c === '`' || (c === '$' && n === '(')) subst = true;
  if (c === ' ' || c === '\t') { endWord(); continue; }
  if (c === '\n' || c === ';') { endSeg(); continue; }
  if (c === '|') { endSeg(); if (n === '|' || n === '&') i++; continue; }
  if (c === '&' && n === '>') { endWord(); pending = '>'; i += n === '>' && cmd[i + 2] === '>' ? 2 : 1; continue; }
  if (c === '&') { endSeg(); if (n === '&') i++; continue; }
  if (c === '>' || c === '<') {
   if (has && /^\d+$/.test(cur)) { cur = ''; has = false; } else endWord(); // 2> 的 fd
   if (c === '<') { pending = '<'; if (n === '<') { i++; if (cmd[i + 1] === '<') i++; } continue; }
   pending = '>';
   if (n === '>' || n === '|') i++;
   if (cmd[i + 1] === '&') { i++; let fd = ''; while (/[\d-]/.test(cmd[i + 1] || '')) fd += cmd[++i]; pending = null; if (!fd) pending = '>'; }
   continue;
  }
  cur += c; has = true;
 }
 endSeg();
 if (pending && pending !== '<') writes.push('');
 return {segments, writes, subst, unterminated: !!quote};
}

const READ_CMDS = new Set(['cat', 'head', 'tail', 'less', 'more', 'wc', 'ls', 'dir', 'pwd', 'echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'cut', 'tr', 'uniq', 'jq', 'file', 'stat', 'du', 'df', 'date', 'whoami', 'which', 'type', 'test', '[', 'true', 'false', 'basename', 'dirname', 'realpath', 'readlink', 'tree', 'diff', 'cmp', 'cd', 'column', 'nl', 'od', 'hexdump', 'sha1sum', 'sha256sum', 'md5sum', 'shasum', 'env', 'printenv', 'uname', 'sleep',
 // PowerShell 唯讀 cmdlet 與別名
 'get-childitem', 'get-content', 'select-string', 'test-path', 'get-location', 'get-item', 'get-filehash', 'resolve-path', 'write-output', 'write-host', 'measure-object', 'select-object', 'where-object', 'format-table', 'format-list', 'gci', 'gc', 'sls', 'type', 'findstr', 'where']);
const WRITE_CMDS = new Set(['rm', 'rmdir', 'mv', 'cp', 'touch', 'mkdir', 'chmod', 'chown', 'chgrp', 'ln', 'truncate', 'dd', 'tee', 'install', 'shred', 'rsync', 'unlink', 'patch', 'del', 'erase', 'move', 'copy', 'ren', 'rename', 'md', 'rd', 'mklink',
 'remove-item', 'move-item', 'copy-item', 'new-item', 'set-content', 'add-content', 'out-file', 'rename-item', 'set-item', 'clear-content', 'clear-item', 'ni', 'sc', 'ac', 'ri', 'mi', 'cpi', 'rni']);
const OPENERS = new Set(['open', 'xdg-open', 'start', 'explorer', 'explorer.exe', 'start-process', 'invoke-item', 'ii', 'saps']);
const GIT_READ = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'cat-file', 'blame', 'describe', 'shortlog', 'grep', 'merge-base', 'for-each-ref', 'rev-list', 'name-rev', 'whatchanged', 'count-objects', 'check-ignore', 'var', 'help', 'version', 'show-ref', 'diff-tree', 'diff-index', 'diff-files']);
const GIT_WRITE = new Set(['add', 'commit', 'push', 'pull', 'fetch', 'reset', 'checkout', 'switch', 'restore', 'merge', 'rebase', 'cherry-pick', 'revert', 'apply', 'am', 'clean', 'rm', 'mv', 'init', 'clone', 'gc', 'prune', 'update-index', 'update-ref', 'filter-branch', 'submodule', 'lfs', 'commit-tree', 'write-tree', 'read-tree', 'checkout-index', 'replace']);
const PKG_WRITE = /^(install|i|add|remove|rm|uninstall|un|update|up|upgrade|publish|ci|link|unlink|prune|dedupe)$/;

function gitDecision(args) {
 let i = 0;
 while (i < args.length && args[i].startsWith('-')) i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(args[i]) ? 2 : 1;
 const sub = args[i], rest = args.slice(i + 1);
 if (!sub) return ['pass'];
 if (GIT_READ.has(sub)) return rest.some(a => /^--output(=|$)/.test(a)) ? ['deny', `git ${sub} --output 會寫檔`] : ['pass'];
 if (GIT_WRITE.has(sub)) return ['deny', `git ${sub} 會修改版控或工作目錄`];
 const listOnly = flags => rest.every(a => flags.includes(a.split('=')[0]) || (a.startsWith('--') && /^--(contains|merged|no-merged|points-at|format|sort)/.test(a)));
 if (sub === 'branch') return listOnly(['-a', '-r', '-v', '-vv', '--list', '-l', '--show-current', '--all', '--remotes', '--verbose', '--no-color', '--color']) ? ['pass'] : ['deny', 'git branch 只能列出分支'];
 if (sub === 'tag') return listOnly(['-l', '--list', '-n']) ? ['pass'] : ['deny', 'git tag 只能列出標籤'];
 if (sub === 'stash') return ['list', 'show'].includes(rest[0]) ? ['pass'] : ['deny', 'git stash 會修改工作目錄'];
 if (sub === 'remote') return !rest.length || ['-v', 'show', 'get-url', '--verbose'].includes(rest[0]) ? ['pass'] : ['deny', 'git remote 只能查看'];
 if (sub === 'config') return rest.some(a => /^(--get|--get-all|--get-regexp|--list|-l)$/.test(a)) ? ['pass'] : ['deny', 'git config 只能讀取設定'];
 if (sub === 'worktree' || sub === 'notes') return ['list', 'show'].includes(rest[0]) ? ['pass'] : ['deny', `git ${sub} 只能查看`];
 if (sub === 'reflog') return !rest.length || rest[0] === 'show' || rest[0].startsWith('-') ? ['pass'] : ['deny', 'git reflog 只能查看'];
 return ['ask', `無法判定 git ${sub} 是否唯讀`];
}

function nodeDecision(args, profile, skill) {
 if (!args.length || args.some(a => ['-v', '--version'].includes(a))) return ['pass'];
 if (args.some(a => /^(-e|--eval|-p|--print|-r|--require|--import|--loader)$/.test(a))) return ['ask', 'node 內嵌程式碼無法判定是否唯讀'];
 const at = args.findIndex(a => !a.startsWith('-'));
 if (at < 0) return ['ask', '無法判定 node 執行的程式'];
 const script = args[at].replace(/\\/g, '/'), base = path.posix.basename(script), parent = path.posix.basename(path.posix.dirname(script));
 if (parent !== 'scripts') return ['ask', `${base} 不是 ADF 工具，無法判定是否唯讀`];
 const rule = profile.scripts[base];
 if (!rule) return ['deny', `${skill} 不得執行 ${base}（${skill} 的保護設定未允許此工具）`];
 const why = rule(args.slice(at + 1).filter(a => a !== ''), args);
 return why ? ['deny', why] : ['pass'];
}

function segmentDecision(words, profile, skill) {
 let i = 0;
 while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++;
 while (['env', 'command', 'time', 'nice', 'nohup', '&', '.'].includes(words[i]) && i < words.length - 1) i++;
 const w = words.slice(i);
 if (!w.length) return ['pass'];
 const cmd = path.basename(w[0].replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, ''), args = w.slice(1);
 if (cmd === 'sudo' || cmd === 'su' || cmd === 'doas') return ['deny', `${cmd} 不得在受保護的 Skill 中使用`];
 if (WRITE_CMDS.has(cmd)) return ['deny', `${w[0]} 會修改檔案`];
 if (OPENERS.has(cmd)) return ['deny', `${w[0]} 會開啟瀏覽器或其他程式；開啟網頁只能透過 Skill 指定的 ADF 工具`];
 if (cmd === 'sed') return args.some(a => /^(-i|--in-place)/.test(a) || /^-[a-zA-Z]*i/.test(a)) ? ['deny', 'sed -i 會修改檔案'] : ['pass'];
 if (cmd === 'sort') return args.some(a => /^(-o|--output)/.test(a)) ? ['deny', 'sort -o 會寫檔'] : ['pass'];
 if (cmd === 'find') {
  if (args.some(a => /^-(delete|fprint|fprint0|fprintf|fls)$/.test(a))) return ['deny', 'find 的 -delete／-fprint 會修改檔案'];
  return args.some(a => /^-(exec|execdir|ok|okdir)$/.test(a)) ? ['ask', 'find -exec 無法判定是否唯讀'] : ['pass'];
 }
 if (cmd === 'git') return gitDecision(args);
 if (cmd === 'node') return nodeDecision(args, profile, skill);
 if (['npm', 'pnpm', 'yarn', 'pip', 'pip3', 'gem', 'cargo', 'go', 'composer', 'dotnet'].includes(cmd)) return PKG_WRITE.test(args.find(a => !a.startsWith('-')) || '') ? ['deny', `${cmd} 會安裝或修改套件`] : ['ask', `無法判定 ${cmd} 指令是否唯讀`];
 if (cmd === 'curl' || cmd === 'wget') return args.some(a => /^(-o|-O|--output|--remote-name|-T|--upload-file|-d|--data|-X)/.test(a)) || cmd === 'wget' ? ['deny', `${cmd} 會寫檔或送出資料`] : ['ask', `${cmd} 會連線到外部網址`];
 if (READ_CMDS.has(cmd)) return ['pass'];
 return ['ask', `無法判定 ${w[0]} 是否唯讀`];
}

// 回傳 ['pass'|'ask'|'deny', reason]
export function shellDecision(command, profile, skill) {
 const {segments, writes, subst, unterminated} = splitShell(String(command || ''));
 if (unterminated) return ['ask', '指令引號沒有成對，無法判定'];
 const bad = writes.filter(t => !/^(\/dev\/null|nul|\$null)$/i.test(t));
 if (bad.length) return ['deny', `指令把輸出寫入檔案（${bad.join('、') || '重新導向'}）`];
 let ask = subst ? '指令含有命令替換 $(...)，無法判定是否唯讀' : null;
 for (const seg of segments) {
  const [d, why] = segmentDecision(seg, profile, skill);
  if (d === 'deny') return ['deny', why];
  if (d === 'ask' && !ask) ask = why;
 }
 return ask ? ['ask', ask] : ['pass'];
}

// 寫檔工具：只允許 profile.writes 列出的專案相對路徑，且不可經由 symlink 逃出專案
export function writeDecision(file, profile, skill, projectDir, cwd = projectDir, tool = 'Write') {
 if (!file) return ['deny', `${skill} 執行中不得寫檔`];
 const abs = path.resolve(cwd, file);
 const real = p => { let q = p; const tail = []; while (!fs.existsSync(q) && path.dirname(q) !== q) { tail.unshift(path.basename(q)); q = path.dirname(q); } try { return path.join(fs.realpathSync(q), ...tail); } catch { return p; } };
 let root; try { root = fs.realpathSync(projectDir); } catch { root = path.resolve(projectDir); }
 const rel = path.relative(root, real(abs)).split(path.sep).join('/');
 if (!rel.startsWith('../') && rel !== '..' && !path.isAbsolute(rel) && profile.writes.some(p => rel.startsWith(p))) {
  if (tool === 'Write' && fs.existsSync(abs)) return ['deny', `${skill} 不得覆蓋已存在的 ${rel}（只新增；補填內容用 Edit）`];
  return ['pass'];
 }
 const where = profile.writes.length ? `只能寫入 ${profile.writes.join('、')}` : '是唯讀 Skill，不得建立或修改任何檔案';
 return ['deny', `${skill} ${where}：${rel.startsWith('..') ? abs : rel}`];
}

// ── 判斷目前這一輪是否正在執行本 Skill ─────────────────────────────────
const MAX_TAIL = 8 * 1024 * 1024;
function readTail(file) {
 const fd = fs.openSync(file, 'r');
 try {
  const size = fs.fstatSync(fd).size, start = Math.max(0, size - MAX_TAIL), buf = Buffer.alloc(size - start);
  fs.readSync(fd, buf, 0, buf.length, start);
  const text = buf.toString('utf8');
  return start ? text.slice(text.indexOf('\n') + 1) : text;
 } finally { fs.closeSync(fd); }
}
const skillName = s => String(s || '').trim().replace(/^\//, '').split(/\s/)[0].split(':').pop();
const promptText = c => typeof c === 'string' ? c : Array.isArray(c) && c.length && c.every(b => b?.type === 'text') ? c.map(b => b.text).join('\n') : null;

// 回傳 {skill, turn}：turn 是最後一則使用者輸入（輪次邊界）的 uuid；讀不到 transcript 時回傳 null
export function currentSkill(transcriptPath) {
 let lines;
 try { lines = readTail(transcriptPath).split('\n'); } catch { return null; }
 let skill = null;
 for (let i = lines.length - 1; i >= 0; i--) {
  if (!lines[i].trim()) continue;
  let e; try { e = JSON.parse(lines[i]); } catch { continue; }
  if (e.isSidechain) continue;
  const content = e.message?.content;
  if (e.type === 'assistant' && Array.isArray(content)) {
   for (let j = content.length - 1; j >= 0 && !skill; j--) if (content[j]?.type === 'tool_use' && content[j].name === 'Skill') skill = skillName(content[j].input?.skill ?? content[j].input?.command);
  } else if (e.type === 'user' && !e.isMeta) {
   const text = promptText(content);
   if (text == null) continue; // tool_result
   const cmd = text.match(/<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/);
   if (!cmd && /^\s*<[a-z-]+[\s>]/i.test(text)) continue; // 系統插入的通知，不是使用者輸入
   if (!skill && cmd) skill = skillName(cmd[1]);
   return {skill, turn: e.uuid || e.promptId || String(i)};
  }
 }
 return {skill, turn: 'start'};
}

// ── 工作目錄快照（Stop 比對用）─────────────────────────────────────────
function git(cwd, args) {
 const r = spawnSync('git', args, {cwd, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, windowsHide: true});
 return r.status === 0 ? r.stdout : null;
}
export function snapshot(projectDir) {
 const head = git(projectDir, ['rev-parse', 'HEAD']);
 const status = git(projectDir, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
 if (status == null) return {git: false};
 const files = {};
 const parts = status.toString('utf8').split('\0');
 for (let i = 0; i < parts.length; i++) {
  const p = parts[i];
  if (p.length < 4) continue;
  const name = p.slice(3);
  if (p[0] === 'R' || p[0] === 'C') i++;
  const abs = path.join(projectDir, name);
  let h = 'missing';
  try { const st = fs.statSync(abs); h = st.isFile() ? crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex') : 'dir'; } catch {}
  files[name] = h;
 }
 return {git: true, head: head ? head.toString().trim() : null, files};
}
export function snapshotDiff(before, after, allowed = []) {
 if (!before?.git || !after?.git) return [];
 const out = [];
 if (before.head !== after.head) out.push('HEAD（產生了新的 commit 或切換分支）');
 for (const f of new Set([...Object.keys(before.files), ...Object.keys(after.files)])) {
  if (before.files[f] === after.files[f] || allowed.some(p => f.startsWith(p))) continue;
  out.push(f);
 }
 return out;
}
const stateFile = (session, turn, skill) => path.join(os.tmpdir(), 'adf-guard', crypto.createHash('sha1').update(`${session}\0${turn}\0${skill}`).digest('hex') + '.json');

// ── Hook 進入點 ─────────────────────────────────────────────────────
export function handle(event, skill, input, env = process.env) {
 const profile = PROFILES[skill];
 if (!profile) return {exit: 0};
 const projectDir = env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
 const now = input.transcript_path ? currentSkill(input.transcript_path) : null;
 if (!now || now.skill !== skill) return {exit: 0}; // 這一輪不是本 Skill：不介入
 const state = stateFile(input.session_id || '', now.turn, skill);
 if (event === 'pre') {
  if (!fs.existsSync(state)) { try { fs.mkdirSync(path.dirname(state), {recursive: true}); fs.writeFileSync(state, JSON.stringify(snapshot(projectDir))); } catch {} }
  const tool = input.tool_name, ti = input.tool_input || {};
  let d = ['pass'];
  if (WRITE_TOOLS.has(tool)) d = writeDecision(ti.file_path || ti.notebook_path || ti.path, profile, skill, projectDir, input.cwd || projectDir, tool);
  else if (tool === 'Bash' || tool === 'PowerShell') d = shellDecision(ti.command, profile, skill);
  if (d[0] === 'pass') return {exit: 0};
  const reason = d[0] === 'deny'
   ? `[ADF guard] ${d[1]}。${skill} 受唯讀保護（core/module-format.md 第 16 節）：不得改用其他工具或寫法繞過，需要修改時請告知使用者改用負責的 Skill。`
   : `[ADF guard] ${skill} 受唯讀保護：${d[1]}，請確認是否允許執行。`;
  return {exit: 0, stdout: JSON.stringify({hookSpecificOutput: {hookEventName: 'PreToolUse', permissionDecision: d[0], permissionDecisionReason: reason}})};
 }
 if (event === 'stop') {
  if (!fs.existsSync(state)) return {exit: 0};
  let before; try { before = JSON.parse(fs.readFileSync(state, 'utf8')); } catch { before = null; }
  try { fs.rmSync(state); } catch {}
  const changed = snapshotDiff(before, snapshot(projectDir), profile.writes);
  if (!changed.length) return {exit: 0};
  const list = changed.slice(0, 20).join('、') + (changed.length > 20 ? ` 等 ${changed.length} 項` : '');
  if (input.stop_hook_active) return {exit: 0, stdout: JSON.stringify({systemMessage: `[ADF guard] ${skill} 執行期間專案有變更：${list}`})};
  return {exit: 0, stdout: JSON.stringify({decision: 'block', reason: `[ADF guard] ${skill} 受唯讀保護，但執行期間專案檔案有變更：${list}。請向使用者列出這些變更與原因，詢問是否還原；不得自行還原或宣告本 Skill 已完成。若變更來自使用者同時進行的編輯，說明即可。`})};
 }
 return {exit: 0};
}

// SKILL.md 應有的 frontmatter hooks 區塊（validate 逐字比對）
export function frontmatter(skill) {
 const p = PROFILES[skill];
 if (!p) throw new Error(`未登錄的受保護 Skill：${skill}`);
 const audit = [
  `你是 ADF Skill ${skill} 的唯讀稽核員。Hook 輸入：$ARGUMENTS`,
  '1. 輸入的 stop_hook_active 為 true 時直接回傳 {"ok": true}。',
  `2. 以 Grep／Read 讀取 transcript_path（JSONL），只看最後一則使用者輸入之後的紀錄；這段期間沒有呼叫 ${skill}（Skill 工具或使用者輸入 /${skill}）時回傳 {"ok": true}。`,
  '3. 逐項確認這段期間：',
  ...p.audit.map(a => `   - ${a}`),
  '4. 全部符合回傳 {"ok": true}；任何一項不符合回傳 {"ok": false, "reason": "<以繁體中文列出不符合的項目與 transcript 中的證據>"}。不得修改任何檔案。',
 ];
 return [
  'hooks:',
  '  PreToolUse:',
  `    - matcher: "${MATCHER}"`,
  '      hooks:',
  '        - type: command',
  `          command: 'node "${GUARD}" pre ${skill}'`,
  '          timeout: 15',
  '  Stop:',
  '    - hooks:',
  '        - type: command',
  `          command: 'node "${GUARD}" stop ${skill}'`,
  '          timeout: 60',
  '        - type: agent',
  '          once: true',
  '          timeout: 120',
  '          prompt: |',
  ...audit.map(l => `            ${l}`),
 ].join('\n');
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]);
if (isMain) {
 const [event, skill] = process.argv.slice(2);
 if (event === 'frontmatter') { console.log(frontmatter(skill)); process.exit(0); }
 if (!['pre', 'stop'].includes(event) || !skill) { console.error('用法：guard.mjs pre|stop|frontmatter <skill>'); process.exit(2); }
 let raw = ''; try { raw = fs.readFileSync(0, 'utf8'); } catch {}
 let input = {}; try { input = JSON.parse(raw || '{}'); } catch {}
 const r = handle(event, skill, input);
 if (r.stdout) process.stdout.write(r.stdout + '\n');
 process.exit(r.exit);
}
