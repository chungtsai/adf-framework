import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {PROFILES, handle, shellDecision, splitShell, currentSkill, frontmatter} from '../skills/adf-project-install/scripts/guard.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = path.join(repo, 'skills/adf-project-install/scripts/guard.mjs');

// transcript 條目格式與 Claude Code 的 JSONL 相同（user／assistant、tool_use、tool_result、isMeta）
const prompt = (text, uuid = 'u' + Math.random()) => ({type: 'user', uuid, message: {role: 'user', content: text}});
const meta = text => ({type: 'user', isMeta: true, message: {role: 'user', content: text}});
const skillCall = skill => ({type: 'assistant', message: {role: 'assistant', content: [{type: 'text', text: '執行'}, {type: 'tool_use', id: 't1', name: 'Skill', input: {skill}}]}});
const toolCall = name => ({type: 'assistant', message: {role: 'assistant', content: [{type: 'tool_use', id: 't2', name, input: {}}]}});
const toolResult = () => ({type: 'user', message: {role: 'user', content: [{type: 'tool_result', tool_use_id: 't1', content: 'ok'}]}});

function project(t, entries = []) {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-guard-'));
 t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
 const g = args => spawnSync('git', args, {cwd: dir, windowsHide: true});
 g(['init', '-q']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']);
 fs.mkdirSync(path.join(dir, 'modules/A'), {recursive: true});
 fs.mkdirSync(path.join(dir, 'standards/impact'), {recursive: true});
 fs.writeFileSync(path.join(dir, 'modules/A/manifest.yaml'), 'module:\n  id: A\n');
 fs.writeFileSync(path.join(dir, 'standards/impact/DEV-001-1.0.0.md'), '# old\n');
 g(['add', '-A']); g(['commit', '-qm', 'init']);
 const transcript = path.join(dir, '.transcript.jsonl');
 fs.writeFileSync(transcript, entries.map(e => JSON.stringify(e)).join('\n') + '\n');
 fs.appendFileSync(path.join(dir, '.git/info/exclude'), '.transcript.jsonl\n');
 return {dir, input: (o = {}) => ({session_id: 's-' + path.basename(dir), transcript_path: transcript, cwd: dir, ...o})};
}
const env = dir => ({CLAUDE_PROJECT_DIR: dir});
const decision = r => r.stdout ? JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision : 'pass';

test('only intervenes in the turn where the protected skill was last invoked', t => {
 const p = project(t, [prompt('看進度'), skillCall('adf-ask'), toolResult()]);
 const w = {tool_name: 'Write', tool_input: {file_path: path.join(p.dir, 'modules/A/notes.md'), content: 'x'}};
 assert.equal(decision(handle('pre', 'adf-ask', p.input(w), env(p.dir))), 'deny');
 // 其他 Skill 的 hook 不介入
 assert.equal(decision(handle('pre', 'adf-report', p.input(w), env(p.dir))), 'pass');
 // 下一輪使用者輸入後（沒有再呼叫 adf-ask）不再介入：hook 仍註冊著，但不能擋後續的開發工作
 fs.appendFileSync(p.input().transcript_path, JSON.stringify(prompt('好，請開始修改')) + '\n');
 assert.equal(decision(handle('pre', 'adf-ask', p.input(w), env(p.dir))), 'pass');
 // 同一輪改呼叫另一支 Skill 後也不介入
 fs.appendFileSync(p.input().transcript_path, [skillCall('adf-ask'), toolResult(), skillCall('adf-develop')].map(e => JSON.stringify(e)).join('\n') + '\n');
 assert.equal(decision(handle('pre', 'adf-ask', p.input(w), env(p.dir))), 'pass');
});

test('slash command, plugin prefix, tool results and system notices are recognised', t => {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-guard-tr-'));
 t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
 const f = path.join(dir, 't.jsonl'), write = es => fs.writeFileSync(f, es.map(e => JSON.stringify(e)).join('\n'));
 write([prompt('<command-name>/adf-report</command-name>\n<command-args></command-args>', 'p1'), meta('Base directory for this skill'), toolCall('Bash'), toolResult()]);
 assert.deepEqual(currentSkill(f), {skill: 'adf-report', turn: 'p1'});
 write([prompt('問', 'p2'), skillCall('plugin:adf-ask'), toolResult(), prompt('<task-notification>背景工作完成</task-notification>')]);
 assert.deepEqual(currentSkill(f), {skill: 'adf-ask', turn: 'p2'});
 write([prompt('<command-name>/clear</command-name>', 'p3')]);
 assert.equal(currentSkill(f).skill, 'clear');
 assert.equal(currentSkill(path.join(dir, 'missing.jsonl')), null);
});

test('read-only profile: write tools are denied, ADF tools are limited, unknown commands ask', t => {
 const p = project(t, [prompt('看進度'), skillCall('adf-ask')]);
 const run = (tool, tool_input) => decision(handle('pre', 'adf-ask', p.input({tool_name: tool, tool_input}), env(p.dir)));
 assert.equal(run('Edit', {file_path: 'modules/A/manifest.yaml', old_string: 'A', new_string: 'B'}), 'deny');
 assert.equal(run('NotebookEdit', {notebook_path: path.join(p.dir, 'n.ipynb')}), 'deny');
 assert.equal(run('Read', {file_path: 'modules/A/manifest.yaml'}), 'pass');
 const s = '.claude/skills/adf-project-install/scripts/';
 assert.equal(run('Bash', {command: `node ${s}module-check.mjs modules/A --gate --no-rerun-hooks --json`}), 'pass');
 assert.equal(run('Bash', {command: `node ${s}module-check.mjs modules/A --gate --json`}), 'deny');
 assert.equal(run('Bash', {command: `node ${s}report.mjs . --json 2>/dev/null | head -40`}), 'pass');
 assert.equal(run('Bash', {command: `node ${s}report.mjs .`}), 'deny');
 assert.equal(run('Bash', {command: `node ${s}hooks.mjs run . --module A --at before:design`}), 'deny');
 assert.equal(run('Bash', {command: `node ${s}autopilot.mjs status . --json`}), 'pass');
 assert.equal(run('Bash', {command: `node ${s}autopilot.mjs next .`}), 'deny');
 assert.equal(run('Bash', {command: 'git status && git log --oneline -3 2>&1'}), 'pass');
 assert.equal(run('Bash', {command: 'git commit -am x'}), 'deny');
 assert.equal(run('Bash', {command: 'cat modules/A/manifest.yaml > /tmp/copy'}), 'deny');
 assert.equal(run('Bash', {command: 'xdg-open http://127.0.0.1:3000'}), 'deny');
 assert.equal(run('Bash', {command: 'python3 -c "print(1)"'}), 'ask');
 assert.equal(run('PowerShell', {command: 'Get-Content a.md | Out-File b.md'}), 'deny');
 const r = JSON.parse(handle('pre', 'adf-ask', p.input({tool_name: 'Bash', tool_input: {command: 'rm -rf modules'}}), env(p.dir)).stdout);
 assert.match(r.hookSpecificOutput.permissionDecisionReason, /不得改用其他工具或寫法繞過/);
});

test('impact profile writes only new records under standards/impact and never escapes the project', t => {
 const p = project(t, [prompt('分析 DEV-001'), skillCall('adf-standard-impact-analysis')]);
 const run = (tool, file) => decision(handle('pre', 'adf-standard-impact-analysis', p.input({tool_name: tool, tool_input: {file_path: file}}), env(p.dir)));
 assert.equal(run('Write', path.join(p.dir, 'standards/impact/DEV-001-1.1.0.md')), 'pass');
 assert.equal(run('Write', path.join(p.dir, 'standards/impact/DEV-001-1.0.0.md')), 'deny'); // 不覆蓋
 assert.equal(run('Edit', path.join(p.dir, 'standards/impact/DEV-001-1.0.0.md')), 'pass'); // 補填 Human 決策
 assert.equal(run('Edit', path.join(p.dir, 'modules/A/manifest.yaml')), 'deny');
 assert.equal(run('Write', path.join(p.dir, 'standards/impact/../../modules/A/x.md')), 'deny');
 if (process.platform !== 'win32') { // Windows 建立 symlink 需要權限
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-guard-out-'));
  t.after(() => fs.rmSync(outside, {recursive: true, force: true}));
  fs.symlinkSync(outside, path.join(p.dir, 'standards/impact/link'));
  assert.equal(run('Write', path.join(p.dir, 'standards/impact/link/x.md')), 'deny');
 }
 const s = '.claude/skills/adf-project-install/scripts/';
 const bash = c => decision(handle('pre', 'adf-standard-impact-analysis', p.input({tool_name: 'Bash', tool_input: {command: c}}), env(p.dir)));
 assert.equal(bash(`node ${s}standards-impact.mjs . --standard DEV-001 --write`), 'pass');
 assert.equal(bash(`node ${s}module-check.mjs modules/A --json`), 'deny');
});

test('stop compares the working tree with the snapshot taken at the first tool call', t => {
 const p = project(t, [prompt('看進度'), skillCall('adf-ask')]);
 const pre = () => handle('pre', 'adf-ask', p.input({tool_name: 'Bash', tool_input: {command: 'ls'}}), env(p.dir));
 // 沒有變更：不阻擋
 pre();
 assert.equal(handle('stop', 'adf-ask', p.input(), env(p.dir)).stdout, undefined);
 // 有變更（例如經由 guard 無法判定的程式寫入）：要求 Claude 向使用者說明
 pre();
 fs.appendFileSync(path.join(p.dir, 'modules/A/manifest.yaml'), 'x: 1\n');
 fs.writeFileSync(path.join(p.dir, 'modules/A/new.md'), 'x');
 const r = JSON.parse(handle('stop', 'adf-ask', p.input(), env(p.dir)).stdout);
 assert.equal(r.decision, 'block');
 assert.match(r.reason, /modules\/A\/manifest\.yaml/);
 assert.match(r.reason, /modules\/A\/new\.md/);
 // Stop hook 已讓 Claude 繼續過一次：只提示，不再阻擋（避免迴圈）
 pre();
 fs.appendFileSync(path.join(p.dir, 'modules/A/manifest.yaml'), 'y: 2\n');
 const again = JSON.parse(handle('stop', 'adf-ask', p.input({stop_hook_active: true}), env(p.dir)).stdout);
 assert.equal(again.decision, undefined);
 assert.match(again.systemMessage, /manifest\.yaml/);
 // 允許寫入的路徑不算違規
 const q = project(t, [prompt('分析'), skillCall('adf-standard-impact-analysis')]);
 handle('pre', 'adf-standard-impact-analysis', q.input({tool_name: 'Bash', tool_input: {command: 'ls'}}), env(q.dir));
 fs.writeFileSync(path.join(q.dir, 'standards/impact/DEV-002-1.0.0.md'), '# new');
 assert.equal(handle('stop', 'adf-standard-impact-analysis', q.input(), env(q.dir)).stdout, undefined);
});

test('CLI reads hook JSON from stdin and prints a PreToolUse decision', t => {
 const p = project(t, [prompt('看進度'), skillCall('adf-ask')]);
 const run = input => spawnSync(process.execPath, [GUARD, 'pre', 'adf-ask'], {input: JSON.stringify(input), encoding: 'utf8', env: {...process.env, CLAUDE_PROJECT_DIR: p.dir}, windowsHide: true});
 const denied = run(p.input({hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: {file_path: path.join(p.dir, 'x.md'), content: ''}}));
 assert.equal(denied.status, 0);
 assert.equal(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision, 'deny');
 const passed = run(p.input({hook_event_name: 'PreToolUse', tool_name: 'Grep', tool_input: {pattern: 'x'}}));
 assert.equal(passed.status, 0);
 assert.equal(passed.stdout, '');
 // 輸入壞掉時不阻擋（交給一般權限流程）
 const bad = spawnSync(process.execPath, [GUARD, 'pre', 'adf-ask'], {input: 'not json', encoding: 'utf8', windowsHide: true});
 assert.equal(bad.status, 0);
 assert.equal(spawnSync(process.execPath, [GUARD], {encoding: 'utf8', windowsHide: true}).status, 2);
});

test('shell parsing treats quotes, fd redirects and substitutions conservatively', () => {
 assert.deepEqual(splitShell('echo "a > b" 2>&1 | grep a').writes, []);
 assert.deepEqual(splitShell('cmd >> out.log 2>/dev/null').writes, ['out.log', '/dev/null']);
 assert.deepEqual(splitShell('cmd &> all.log').writes, ['all.log']);
 assert.equal(splitShell('echo $(date)').subst, true);
 const P = PROFILES['adf-ask'];
 assert.equal(shellDecision('echo $(rm -rf x)', P, 'adf-ask')[0], 'ask');
 assert.equal(shellDecision('sed -n 1,5p a.md', P, 'adf-ask')[0], 'pass');
 assert.equal(shellDecision('sed -i.bak s/a/b/ a.md', P, 'adf-ask')[0], 'deny');
 assert.equal(shellDecision('find . -name "*.md" -delete', P, 'adf-ask')[0], 'deny');
 assert.equal(shellDecision('git branch -a', P, 'adf-ask')[0], 'pass');
 assert.equal(shellDecision('git branch feature', P, 'adf-ask')[0], 'deny');
 assert.equal(shellDecision('npm install left-pad', P, 'adf-ask')[0], 'deny');
 assert.equal(shellDecision('echo "unterminated', P, 'adf-ask')[0], 'ask');
});

test('protected skills carry exactly the generated frontmatter hooks', () => {
 for (const skill of Object.keys(PROFILES)) {
  const text = fs.readFileSync(path.join(repo, 'skills', skill, 'SKILL.md'), 'utf8');
  const front = text.match(/^---\n([\s\S]*?)\n---\n/)[1];
  assert.ok(front.endsWith(frontmatter(skill)), `${skill} frontmatter hooks 與 guard.mjs 不一致`);
 }
});
