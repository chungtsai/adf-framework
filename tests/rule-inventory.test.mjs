// 規則自動化與標準盤點工具（skills/adf-project-install/scripts/rule-inventory.mjs）離線測試。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildInventory, formatText, FORMAT} from '../skills/adf-project-install/scripts/rule-inventory.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/rule-inventory.mjs');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };

function mkProject(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-rule-inv-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  for (const [rel, content] of Object.entries(files)) write(dir, rel, content);
  return dir;
}

const stdDoc = (id, {version = '1.0', status = 'APPROVED', policy = 'REQUIRED'} = {}) =>
  `---\nid: ${id}\nversion: ${version}\nstatus: ${status}\nchange_policy: ${policy}\n---\n# ${id}\n\n- **${id}-R1** 規則一\n- **${id}-R2** 規則二\n`;

const manifestYaml = (id, type = 'NEW') =>
  `module:\n  id: ${id}\n  name: ${id}\n  origin: ${type}\nwork_item:\n  id: WI-001\n  type: ${type}\n  intents: []\n`;

test('empty project returns valid format 1 structure with zero counts', t => {
  const dir = mkProject(t);
  const inv = buildInventory(dir);
  assert.equal(inv.tool, 'adf-rule-inventory');
  assert.equal(inv.format, FORMAT);
  assert.equal(inv.adfInstalled, false);
  assert.equal(inv.hooksFile.exists, false);
  assert.equal(inv.standards.length, 0);
  assert.equal(inv.modules.count, 0);
  assert.deepEqual(inv.gaps.uncoveredApprovedStandards, []);
  assert.ok(inv.gaps.ciGovernanceGaps.includes('missing_adf_gate_workflow'));
  const text = formatText(inv);
  assert.match(text, /ADF 規則自動化與標準盤點/);
});

test('standards coverage matrix distinguishes ENFORCED, PARTIAL, and UNCOVERED', t => {
  const dir = mkProject(t, {
    '.adf/migration.json': '{"version":"5.8.0"}',
    'standards/development/sql.md': stdDoc('DEV-SEC-SQL-001', {policy: 'REQUIRED'}),
    'standards/development/date.md': stdDoc('DEV-DATE-001', {policy: 'RECOMMENDED'}),
    'standards/migration/roc.md': stdDoc('MIG-DATE-001', {policy: 'RECOMMENDED'}),
    'tools/adf/hooks/sql-check.mjs': '#!/usr/bin/env node\nprocess.exit(0);\n',
    'standards/hooks/sql-check.md': '---\nhook: HK-SQL-01\n---\n# SQL\n',
    'standards/hooks/date-review.md': '---\nhook: HK-DATE-01\n---\n# Date\n',
    'standards/hooks.md': [
      '---',
      'id: HOOKS',
      'status: APPROVED',
      '---',
      '## Hook 清單',
      '| Hook | 位置 | 啟用 | 必要 | 適用 | 說明 | 流程 | 指令 | Windows 指令 | Unix 指令 | 逾時 | Standard |',
      '|---|---|---|---|---|---|---|---|---|---|---|---|',
      '| HK-SQL-01 | after:development.backend | Y | Y | 全部 | SQL 檢查 | hooks/sql-check.md | tools/adf/hooks/sql-check.mjs | — | — | 60 | DEV-SEC-SQL-001 |',
      '| HK-DATE-01 | after:design | Y | N | 全部 | 日期流程確認 | hooks/date-review.md | — | — | — | — | DEV-DATE-001 |',
    ].join('\n'),
    'modules/mod-a/manifest.yaml': manifestYaml('mod-a', 'MIGRATION'),
    'modules/mod-a/spec/standards.md': [
      '| Standard | 版本 | 適用 | 理由 |',
      '|---|---|---|---|',
      '| DEV-SEC-SQL-001 | 1.0 | 適用 | 有查詢 |',
      '| DEV-DATE-001 | 1.0 | 適用 | 有日期欄位 |',
      '| MIG-DATE-001 | 1.0 | 不適用 | 非民國年模組 |',
    ].join('\n'),
  });

  const inv = buildInventory(dir);
  assert.equal(inv.adfInstalled, true);
  assert.equal(inv.hooksFile.active, true);
  assert.equal(inv.hooksFile.enabled, 2);

  const byId = Object.fromEntries(inv.standards.map(s => [s.id, s]));
  assert.equal(byId['DEV-SEC-SQL-001'].coverageStatus, 'ENFORCED');
  assert.deepEqual(byId['DEV-SEC-SQL-001'].subRules, ['DEV-SEC-SQL-001-R1', 'DEV-SEC-SQL-001-R2']);
  assert.deepEqual(byId['DEV-SEC-SQL-001'].appliedByModules, ['mod-a']);

  assert.equal(byId['DEV-DATE-001'].coverageStatus, 'PARTIAL');
  assert.equal(byId['MIG-DATE-001'].coverageStatus, 'UNCOVERED');
  assert.deepEqual(byId['MIG-DATE-001'].appliedByModules, []);

  const uncoveredIds = inv.gaps.uncoveredApprovedStandards.map(x => x.id).sort();
  assert.deepEqual(uncoveredIds, ['DEV-DATE-001', 'MIG-DATE-001']);
  assert.deepEqual(inv.gaps.platformRisks, []);
});

test('detects cross-platform hook risk when only .bat exists on Linux CI', t => {
  const dir = mkProject(t, {
    'tools/adf/hooks/asm.bat': '@echo off\r\nexit /b 0\r\n',
    'standards/hooks.md': [
      '---',
      'id: HOOKS',
      'status: DRAFT',
      '---',
      '## Hook 清單',
      '| Hook | 位置 | 啟用 | 必要 | 適用 | 說明 | 流程 | 指令 | Windows 指令 | Unix 指令 | 逾時 | Standard |',
      '|---|---|---|---|---|---|---|---|---|---|---|---|',
      '| HK-ASM-01 | after:development.backend | Y | Y | 全部 | ASM 檢查 | — | — | tools/adf/hooks/asm.bat | — | 120 | 不適用 |',
    ].join('\n'),
    '.github/workflows/ci.yml': 'jobs:\n  build:\n    runs-on: ubuntu-latest\n',
  });

  const inv = buildInventory(dir);
  assert.equal(inv.hooksFile.active, false);
  assert.ok(inv.gaps.draftOrDisabledHooks.some(x => x.id === 'HOOKS'));
  assert.equal(inv.gaps.platformRisks.length, 1);
  assert.equal(inv.gaps.platformRisks[0].id, 'HK-ASM-01');
  assert.match(inv.gaps.platformRisks[0].issue, /H-10/);
  assert.ok(inv.gaps.ciGovernanceGaps.includes('missing_gitattributes_eol'));
});

test('indexes module rules, groups cross-module keyword buckets, skips REMOVED, and honors limit', t => {
  const dir = mkProject(t, {
    'modules/mod-a/manifest.yaml': manifestYaml('mod-a', 'MIGRATION'),
    'modules/mod-a/spec/rules.md': [
      '## Business Rules',
      '| ID | 說明 | Status |',
      '|---|---|---|',
      '| BR-A-001 | 查詢日期須由民國年轉西元年 | APPROVED |',
      '| BR-A-002 | 已廢棄規則 | REMOVED |',
      '| VAL-A-001 | 金額保留小數兩位並四捨五入 | APPROVED |',
      '',
      '## Migration Rules',
      '| ID | 依據 Standard | 規則或 Normalization | Status |',
      '|---|---|---|---|',
      '| MIG-A-001 | — | 空字串與 NULL 視為相同 | APPROVED |',
    ].join('\n'),
    'modules/mod-b/manifest.yaml': manifestYaml('mod-b', 'NEW'),
    'modules/mod-b/spec/requirements.md': [
      '| ID | 說明 | Status |',
      '|---|---|---|',
      '| REQ-B-001 | 報表日期顯示西元年 yyyy-MM-dd | APPROVED |',
      '| REQ-B-002 | 列表查詢每頁上限 50 筆分頁 | APPROVED |',
    ].join('\n'),
  });

  const inv = buildInventory(dir);
  assert.equal(inv.modules.count, 2);
  assert.equal(inv.modules.totalRules, 5); // BR-A-002 REMOVED excluded
  assert.equal(inv.modules.moduleMigrationRules.length, 1);
  assert.equal(inv.modules.moduleMigrationRules[0].id, 'MIG-A-001');
  assert.ok(inv.modules.keywordBuckets.date_calendar.crossModule);
  assert.deepEqual(inv.modules.keywordBuckets.date_calendar.modules, ['mod-a', 'mod-b']);
  assert.ok(inv.gaps.crossModuleKeywordBuckets.some(b => b.bucket === 'date_calendar'));

  const limited = buildInventory(dir, {limit: 2});
  assert.equal(limited.modules.ruleIndex.length, 2);
  assert.equal(limited.modules.ruleIndexTruncated, true);
});

test('detects ecosystems, existing tools, wired status, CI gate, CODEOWNERS, and .gitattributes', t => {
  const dir = mkProject(t, {
    'package.json': JSON.stringify({
      scripts: {lint: 'eslint src', test: 'node --test'},
      devDependencies: {eslint: '^9.0.0', typescript: '^5.0.0'},
    }),
    'pom.xml': '<project><plugins><plugin><artifactId>maven-checkstyle-plugin</artifactId></plugin></plugins></project>',
    'tools/adf/hooks/run-eslint.mjs': '// runs eslint\nprocess.exit(0);\n',
    'standards/hooks.md': [
      '---',
      'id: HOOKS',
      'status: APPROVED',
      '---',
      '## Hook 清單',
      '| Hook | 位置 | 啟用 | 必要 | 適用 | 說明 | 流程 | 指令 | Windows 指令 | Unix 指令 | 逾時 | Standard |',
      '|---|---|---|---|---|---|---|---|---|---|---|---|',
      '| HK-ESLINT-01 | after:development.frontend | Y | Y | 全部 | 跑 ESLint | — | tools/adf/hooks/run-eslint.mjs | — | — | 120 | 不適用 |',
    ].join('\n'),
    '.github/workflows/adf-hooks.yml': 'jobs:\n  gate:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node /tmp/adf/module-check.mjs modules/m1 --gate\n',
    '.github/CODEOWNERS': '/standards/hooks.md @team\n/standards/hooks/ @team\n/tools/adf/hooks/ @team\n/skills-lock.json @team\n',
    '.gitattributes': '*.bat text eol=crlf\n*.sh text eol=lf\n',
  });

  const inv = buildInventory(dir);
  assert.deepEqual(inv.tooling.ecosystems, ['java-maven', 'node']);
  const toolMap = Object.fromEntries(inv.tooling.detectedTools.map(x => [x.name, x]));
  assert.equal(toolMap.eslint.wiredInHooks, true);
  assert.equal(toolMap.checkstyle.wiredInHooks, false);
  assert.ok(inv.gaps.unwiredTools.includes('checkstyle'));
  assert.equal(inv.tooling.ci.hasAdfGate, true);
  assert.equal(inv.tooling.ci.codeownersCoversHooks, true);
  assert.equal(inv.tooling.ci.hasGitattributesEol, true);
  assert.deepEqual(inv.gaps.ciGovernanceGaps, []);
});

test('ignores symlink escaping project inside modules/ and validates CLI exit codes', t => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-outside-'));
  t.after(() => fs.rmSync(outside, {recursive: true, force: true}));
  write(outside, 'manifest.yaml', manifestYaml('escape'));

  const dir = mkProject(t, {
    'standards/development/sql.md': stdDoc('DEV-SEC-SQL-001'),
    'modules/real-mod/manifest.yaml': manifestYaml('real-mod'),
  });
  try {
    fs.symlinkSync(outside, path.join(dir, 'modules/link-mod'), 'dir');
  } catch { /* Windows without symlink privilege: skip symlink creation */ }

  const ok = spawnSync(process.execPath, [cli, dir, '--module', 'real-mod', '--standard', 'DEV-SEC-SQL-001', '--json'], {encoding: 'utf8'});
  assert.equal(ok.status, 0, ok.stderr);
  const parsed = JSON.parse(ok.stdout);
  assert.equal(parsed.modules.count, 1);
  assert.equal(parsed.modules.list[0].id, 'real-mod');
  assert.equal(parsed.standards.length, 1);

  const badMod = spawnSync(process.execPath, [cli, dir, '--module', 'nonexistent'], {encoding: 'utf8'});
  assert.equal(badMod.status, 2);

  const badStd = spawnSync(process.execPath, [cli, dir, '--standard', 'DEV-MISSING-999'], {encoding: 'utf8'});
  assert.equal(badStd.status, 2);

  const badFlag = spawnSync(process.execPath, [cli, dir, '--unknown'], {encoding: 'utf8'});
  assert.equal(badFlag.status, 2);
});
