// 測試報告紀錄與 E2E 必要驗證（skills/adf-project-install/scripts/test-report.mjs）與 G-14，依 core/module-format.md 第 12 節。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkModule} from '../skills/adf-project-install/scripts/module-check.mjs';
import {
  REPORT_META_FIELDS, REPORT_RUN_FIELDS, REPORT_EVIDENCE_FIELDS, T_CODES,
  parseTestReport, compileOnlyReason, isPlaceholder, isVagueEvidence,
  isVagueFileDesc, extractEvidencePaths, claimsFileEvidence, verifyEvidenceFile,
} from '../skills/adf-project-install/scripts/test-report.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'skills/adf-project-install/scripts/module-check.mjs');
const write = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), {recursive: true}); fs.writeFileSync(path.join(r, p), c); };

const VALID_PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
const VALID_JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_LOG = '[2026-12-05T14:25:00Z] Running 1 test using 1 worker\n  ok 1 e2e/account.spec.ts:5:1 › query account TEST001 (1.2s)\n1 passed (1.3s)\n';

function buildManifest({execStatus = 'done', frontend = 'done', uiImpact = 'true', wiId = 'WI-001'} = {}) {
  return `module:
  id: account
  name: 帳號維護
  origin: NEW
work_item:
  id: ${wiId}
  type: NEW
  intents:
    - FEATURE
  title: 帳號查詢
  trigger:
    type: USER_REQUIREMENT
    standards: []
  base_ref: null
  changes:
    added: [REQ-001, BR-001, FS-001, TC-001]
    modified: []
    removed: []
behavior:
  change_allowed: true
  preserve: []
  approved_changes: []
impact:
  ui: ${uiImpact}
  backend: true
  database: false
revalidation:
  required: false
  reason: null
  standards: []
status:
  analysis: done
  specification: done
  standards: done
  prototype:
    status: not_applicable
    reason: 既有版型
  design: done
  development:
    backend: done
    frontend: ${frontend}
  verification:
    test_generation: done
    execution: ${execStatus}
    security: not_applicable
    legacy_baseline: not_applicable
    normalization: not_applicable
    comparison: not_applicable
    traceability: done
    acceptance: passed
blockers: []
review:
  status: APPROVED
  questions:
    total: 0
    answered: 0
    unresolved: 0
  blockers: []
  approval:
    required: false
    approved: false
`;
}

function makeReport({
  mod = 'account',
  wi = 'WI-001',
  time = '2026-12-05 14:30',
  commit = 'abc1234',
  env = 'local + Chrome 131',
  e2ePolicy = '必要',
  e2eReason = '不適用',
  verdict = 'PASS',
  runs = [
    '| TR-001 | E2E | TC-001 | 2026-12-05 14:25 | local Chrome | npx playwright test e2e/account.spec.ts | 1 passed (1/1), 頁面顯示 TEST001 | PASS |',
    '| TR-002 | UNIT | TC-002 | 2026-12-05 14:20 | local Node 20 | node --test tests/account.test.mjs | 5 passed, 0 failed | PASS |',
  ],
  evidences = [
    '| TR-001 | IMAGE | verification/evidence/WI-001/e2e-account.png | 帳號查詢 E2E 測試成功顯示 TEST001 資料列之畫面截圖 |',
    '| TR-001 | LOG | verification/evidence/WI-001/playwright.log | Playwright 執行輸出：1 passed (1.3s)，耗時 1.2s |',
  ],
  includeEvidenceSection = true,
  extra = '',
} = {}) {
  const evSec = includeEvidenceSection
    ? `\n## 3. 證據檔案清單\n\n| 對應紀錄 | 類型 | 檔案路徑 | 檔案內容說明 |\n|---|---|---|---|\n${evidences.join('\n')}\n`
    : '';
  return `# 測試報告：${wi} 帳號查詢

## 1. 測試摘要

| 項目 | 內容 |
|---|---|
| Module | ${mod} |
| Work Item | ${wi} |
| 測試時間 | ${time} |
| 測試版本（Commit） | ${commit} |
| 測試環境 | ${env} |
| E2E 測試適用性 | ${e2ePolicy} |
| E2E 不適用理由 | ${e2eReason} |
| 測試結論 | ${verdict} |

## 2. 測試執行紀錄

| 紀錄 ID | 測試類型 | 對應 TC | 執行時間 | 測試環境 | 執行指令／方式 | 實際結果與證據 | 結果 |
|---|---|---|---|---|---|---|---|
${runs.join('\n')}
${evSec}
## 4. 異常與備註

無
${extra}`;
}

function setupModule(t, overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-tr-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, '.adf/migration.json', '{"status":"verified"}');
  const dir = path.join(root, 'modules/account');
  const defaults = {
    'manifest.yaml': buildManifest(),
    'spec/requirements.md': '# R\n\n| ID | 名稱 | Status |\n|---|---|---|\n| REQ-001 | 帳號查詢 | APPROVED |\n',
    'spec/rules.md': '# Rules\n\n## Business Rules\n\n| ID | 規則 | 預期行為 | Source | Status |\n|---|---|---|---|---|\n| BR-001 | 停用不顯示 | 不顯示停用帳號 | REQ-001 | APPROVED |\n',
    'spec/standards.md': '# Standards\n\n| Standard | 版本 | 適用 | 理由 |\n|---|---|---|---|\n',
    'verification/functional-scenarios.md': '# FS\n\n| ID | Source | User Flow | UI Expected | Related Test | Status |\n|---|---|---|---|---|---|\n| FS-001 | REQ-001 | 1. 查詢 | 顯示 1 筆 | TC-001 | APPROVED |\n',
    'verification/test-cases.md': '# TC\n\n| ID | 名稱 | Source | Scenario | Steps | Expected Result | Status |\n|---|---|---|---|---|---|---|\n| TC-001 | 依帳號查到 1 筆 | REQ-001 | FS-001 | | 顯示 1 筆 | VERIFIED |\n| TC-002 | 查詢結果不含停用帳號 | BR-001 | | 1. 查詢 | 過濾停用 | APPROVED |\n',
    'verification/traceability.md': '# Traceability\n\n| Source | Rule | Functional Scenario | Test | Result |\n|---|---|---|---|---|\n| REQ-001 | | FS-001 | TC-001 | PASS |\n| REQ-001 | BR-001 | | TC-002 | PASS |\n',
    'verification/acceptance-WI-001.md': '# 驗收清單：WI-001\n\n## 3. 驗收項目\n\n| AC ID | 類型 | 來源 ID | 驗收項目 | 操作步驟 | 預期結果 | 對應測試與目前結果 | 結果 | 備註 |\n|---|---|---|---|---|---|---|---|---|\n| AC-001 | 功能 | REQ-001 | 查詢 | 查詢 | 1 筆 | TC-001 PASS | 通過 | |\n\n## 5. 簽核\n\n| 驗收人 | 日期 | 結論 | 說明 |\n|---|---|---|---|\n| 王小明 | 2026-12-05 | 通過 | |\n',
    'verification/test-report-WI-001.md': makeReport(),
    'verification/evidence/WI-001/e2e-account.png': VALID_PNG,
    'verification/evidence/WI-001/playwright.log': VALID_LOG,
    'specification.md': '# 規格書\n\n依 REQ-001、BR-001、FS-001。\n',
  };
  for (const [p, c] of Object.entries({...defaults, ...overrides})) {
    if (c !== null) write(dir, p, c);
  }
  return {root, dir};
}

const g14 = r => r.gate.gates.find(g => g.id === 'G-14');
const onlyT = (r, code) => r.findings.filter(f => f.code === code);

test('官方測試報告範本：結構與 REPORT_META_FIELDS／REPORT_RUN_FIELDS／REPORT_EVIDENCE_FIELDS 一致', () => {
  const tpl = fs.readFileSync(path.join(repo, 'skills/adf-new-test/assets/test-report.md'), 'utf8');
  const parsed = parseTestReport(tpl);
  assert.equal(parsed.summaryFound, true);
  assert.equal(parsed.runsFound, true);
  assert.equal(parsed.evidenceSectionFound, true);
  assert.deepEqual(Object.keys(parsed.meta), REPORT_META_FIELDS.map(f => f.key));
  assert.equal(parsed.runs.length, 0);
  assert.equal(parsed.evidences.length, 0);
  assert.equal(Object.keys(T_CODES).length, 15); // T-13～T-15 由 test-archive.mjs 檢查
  assert.equal(REPORT_RUN_FIELDS.length, 8);
  assert.equal(REPORT_EVIDENCE_FIELDS.length, 4);
});

test('T-01：早期階段非 --gate 不誤報；execution 完成或 --gate 時缺報告或章節即阻擋', t => {
  const early = setupModule(t, {
    'manifest.yaml': buildManifest({execStatus: 'pending'}),
    'verification/test-report-WI-001.md': null,
  });
  assert.deepEqual(onlyT(checkModule(early.dir, {git: false}), 'T-01'), []);

  const earlyGate = checkModule(early.dir, {git: false, gate: true});
  assert.equal(g14(earlyGate).state, 'BLOCKED');
  assert.equal(onlyT(earlyGate, 'T-01').length, 1);

  const doneNoReport = setupModule(t, {'verification/test-report-WI-001.md': null});
  assert.equal(onlyT(checkModule(doneNoReport.dir, {git: false}), 'T-01').length, 1);

  const docOnlyNa = setupModule(t, {
    'manifest.yaml': buildManifest({execStatus: 'not_applicable', frontend: 'not_applicable', uiImpact: 'false'}),
    'verification/functional-scenarios.md': null,
    'verification/test-cases.md': '# TC\n\n| ID | Source | Scenario | Expected Result | Status |\n|---|---|---|---|---|\n',
    'verification/traceability.md': '# Traceability\n\n| Source | Rule | Functional Scenario | Test | Result |\n|---|---|---|---|---|\n',
    'verification/test-report-WI-001.md': null,
  });
  assert.equal(g14(checkModule(docOnlyNa.dir, {git: false, gate: true})).state, 'NOT_APPLICABLE');

  const naWithTc = setupModule(t, {
    'manifest.yaml': buildManifest({execStatus: 'not_applicable'}),
    'verification/test-report-WI-001.md': null,
  });
  assert.equal(g14(checkModule(naWithTc.dir, {git: false, gate: true})).state, 'BLOCKED');

  const missingSection = setupModule(t, {'verification/test-report-WI-001.md': '# 測試報告\n\n只有標題。\n'});
  const mr = checkModule(missingSection.dir, {git: false, gate: true});
  assert.equal(onlyT(mr, 'T-01').length, 2);
  assert.equal(g14(mr).state, 'BLOCKED');
});

test('T-02～T-05：摘要欄位、Manifest 對齊、TR ID、TC 範圍、佔位字與空泛證據檢查', t => {
  const badMeta = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport({
      mod: 'other-mod',
      wi: 'WI-999',
      time: '2026/13/99',
      env: 'CHANGE_ME',
      runs: [
        '| bad-id | UNKNOWN_TYPE | TC-001~TC-002 | 2026-99-01 | local | node --test | ok | MAYBE |',
      ],
    }),
  });
  const r = checkModule(badMeta.dir, {git: false, gate: true});
  for (const code of ['T-03', 'T-04', 'T-05']) assert.ok(onlyT(r, code).length > 0, code);
  assert.equal(g14(r).state, 'BLOCKED');

  assert.equal(isPlaceholder('TBD'), true);
  assert.equal(isPlaceholder('<請填寫>'), true);
  assert.equal(isVagueEvidence('PASS'), true);
  assert.equal(isVagueEvidence('測試通過。'), true);
  assert.equal(isVagueEvidence('5 passed, 0 failed'), false);

  const missingCols = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport().replace('| 紀錄 ID | 測試類型 | 對應 TC | 執行時間 | 測試環境 | 執行指令／方式 | 實際結果與證據 | 結果 |', '| 紀錄 ID | 測試類型 | 未知欄 |'),
  });
  assert.ok(onlyT(checkModule(missingCols.dir, {git: false, gate: true}), 'T-02').some(f => f.level === 'ERROR'));
});

test('T-06：嚴格攔截以編譯／建置／Lint／跳過測試充數，但合法組合指令不誤報', t => {
  const badCases = [
    ['BUILD', 'mvn package', '打包成功'],
    ['UNIT', 'mvn compile', '5 targets compiled'],
    ['UNIT', 'mvn test -DskipTests', 'Tests run: 0, BUILD SUCCESS'],
    ['INTEGRATION', 'gradle build -x test', 'BUILD SUCCESSFUL in 4s'],
    ['E2E', 'npm run build', 'dist/ built in 2.1s'],
    ['UNIT', 'tsc --noEmit && eslint src/', '0 errors, 0 warnings'],
    ['UNIT', 'go build ./...', 'exit 0'],
    ['UNIT', 'cargo check', 'Finished dev'],
    ['E2E', 'npx playwright test e2e/a.spec.ts', '編譯成功'],
    ['UNIT', 'node --test', '僅編譯通過，未跑測試'],
  ];
  for (const [type, cmd, ev] of badCases) {
    assert.ok(
      compileOnlyReason(cmd, ev) || ['BUILD', 'COMPILE', 'LINT'].includes(type),
      `應攔截：${type} | ${cmd} | ${ev}`,
    );
    const {dir} = setupModule(t, {
      'verification/test-report-WI-001.md': makeReport({
        runs: [
          `| TR-001 | ${type} | TC-001, TC-002 | 2026-12-05 14:25 | local | ${cmd} | ${ev} | PASS |`,
        ],
      }),
    });
    const res = checkModule(dir, {git: false, gate: true});
    assert.ok(onlyT(res, 'T-06').length > 0, `應報 T-06：${type} | ${cmd} | ${ev}`);
    assert.equal(g14(res).state, 'BLOCKED');
  }

  for (const [cmd, ev] of [
    ['npm run build && npx playwright test e2e/account.spec.ts', '3 passed (3/3), screenshot saved'],
    ['mvn clean verify', 'Tests run: 12, Failures: 0, Errors: 0'],
    ['node --test tests/*.test.mjs', 'pass 42, fail 0'],
  ]) {
    assert.equal(compileOnlyReason(cmd, ev), null, `不應誤報：${cmd}`);
  }
});

test('T-07：無執行紀錄、結論非 PASS、未重測失敗阻擋；保留失敗紀錄並追加重測 PASS 允許通過', t => {
  const emptyRuns = setupModule(t, {'verification/test-report-WI-001.md': makeReport({runs: [], evidences: []})});
  assert.ok(onlyT(checkModule(emptyRuns.dir, {git: false, gate: true}), 'T-07').length > 0);

  const unfixedFail = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport({
      verdict: 'FAIL',
      runs: [
        '| TR-001 | E2E | TC-001 | 2026-12-05 14:20 | local | npx playwright test | expected 1 row got 0 | FAIL |',
        '| TR-002 | UNIT | TC-002 | 2026-12-05 14:21 | local | node --test | 5 passed | PASS |',
      ],
    }),
  });
  assert.ok(onlyT(checkModule(unfixedFail.dir, {git: false, gate: true}), 'T-07').length > 0);

  const retestedPass = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport({
      verdict: 'PASS',
      runs: [
        '| TR-001 | E2E | TC-001 | 2026-12-05 14:10 | local Chrome | npx playwright test e2e/account.spec.ts | 0/1 failed: timeout on search | FAIL |',
        '| TR-002 | UNIT | TC-002 | 2026-12-05 14:20 | local Node 20 | node --test tests/account.test.mjs | 5 passed, 0 failed | PASS |',
        '| TR-003 | E2E | TC-001 | 2026-12-05 14:30 | local Chrome | npx playwright test e2e/account.spec.ts | 1 passed (1/1), 顯示 TEST001 | PASS |',
      ],
      evidences: [
        '| TR-001 | LOG | verification/evidence/WI-001/playwright.log | 初次測試逾時錯誤記錄 |',
        '| TR-003 | IMAGE | verification/evidence/WI-001/e2e-account.png | 修正後 E2E 重測通過顯示 TEST001 之畫面截圖 |',
      ],
    }),
  });
  const res = checkModule(retestedPass.dir, {git: false, gate: true});
  assert.deepEqual(res.findings, []);
  assert.equal(g14(res).state, 'PASS');
  assert.equal(res.gate.verdict, 'READY');
});

test('T-08：產品測試必含 E2E；UI 模組不可宣告不適用；純技術模組填妥理由交 Human 確認', t => {
  const noE2e = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport({
      runs: [
        '| TR-001 | API | TC-001、TC-002 | 2026-12-05 14:20 | local | node --test tests/api.test.mjs | 6 passed | PASS |',
      ],
    }),
  });
  const rNoE2e = checkModule(noE2e.dir, {git: false, gate: true});
  assert.ok(onlyT(rNoE2e, 'T-08').some(f => f.level === 'ERROR'));
  assert.equal(g14(rNoE2e).state, 'BLOCKED');

  const uiClaimNa = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport({
      e2ePolicy: '不適用',
      e2eReason: '想偷懶',
      runs: [
        '| TR-001 | UNIT | TC-001、TC-002 | 2026-12-05 14:20 | local | node --test | 4 passed | PASS |',
      ],
    }),
  });
  assert.ok(onlyT(checkModule(uiClaimNa.dir, {git: false, gate: true}), 'T-08').some(f => f.level === 'ERROR'));

  const techMissingReason = setupModule(t, {
    'manifest.yaml': buildManifest({frontend: 'not_applicable', uiImpact: 'false'}),
    'verification/functional-scenarios.md': null,
    'verification/test-cases.md': '# TC\n\n| ID | Source | Scenario | Expected Result | Status |\n|---|---|---|---|---|\n| TC-001 | REQ-001 | | 查詢 1 筆 | VERIFIED |\n| TC-002 | BR-001 | | 過濾停用 | APPROVED |\n',
    'verification/traceability.md': '# Traceability\n\n| Source | Rule | Functional Scenario | Test | Result |\n|---|---|---|---|---|\n| REQ-001 | | | TC-001 | PASS |\n| REQ-001 | BR-001 | | TC-002 | PASS |\n',
    'verification/test-report-WI-001.md': makeReport({
      e2ePolicy: '不適用',
      e2eReason: '不適用',
      runs: [
        '| TR-001 | API | TC-001、TC-002 | 2026-12-05 14:20 | local | node --test tests/api.test.mjs | 8 passed | PASS |',
      ],
    }),
  });
  assert.equal(g14(checkModule(techMissingReason.dir, {git: false, gate: true})).state, 'BLOCKED');

  const techHuman = setupModule(t, {
    'manifest.yaml': buildManifest({frontend: 'not_applicable', uiImpact: 'false'}).replace('added: [REQ-001, BR-001, FS-001, TC-001]', 'added: [REQ-001, BR-001, TC-001]'),
    'verification/functional-scenarios.md': null,
    'verification/test-cases.md': '# TC\n\n| ID | Source | Scenario | Expected Result | Status |\n|---|---|---|---|---|\n| TC-001 | REQ-001 | | 查詢 1 筆 | VERIFIED |\n| TC-002 | BR-001 | | 過濾停用 | APPROVED |\n',
    'verification/traceability.md': '# Traceability\n\n| Source | Rule | Functional Scenario | Test | Result |\n|---|---|---|---|---|\n| REQ-001 | | | TC-001 | PASS |\n| REQ-001 | BR-001 | | TC-002 | PASS |\n',
    'verification/acceptance-WI-001.md': '# 驗收清單：WI-001\n\n## 3. 驗收項目\n\n| AC ID | 類型 | 來源 ID | 驗收項目 | 操作步驟 | 預期結果 | 對應測試與目前結果 | 結果 | 備註 |\n|---|---|---|---|---|---|---|---|---|\n| AC-001 | 功能 | REQ-001、BR-001 | 查詢 | 查詢 | 1 筆 | TC-001 PASS | 通過 | |\n\n## 5. 簽核\n\n| 驗收人 | 日期 | 結論 | 說明 |\n|---|---|---|---|\n| 王小明 | 2026-12-05 | 通過 | |\n',
    'specification.md': '# 規格書\n\n依 REQ-001、BR-001。\n',
    'verification/test-report-WI-001.md': makeReport({
      e2ePolicy: '不適用',
      e2eReason: '純後端排程批次模組，無前端畫面或使用者操作流程',
      runs: [
        '| TR-001 | INTEGRATION | TC-001、TC-002 | 2026-12-05 14:20 | staging | mvn test -Dtest=AccountBatchIT | 8 passed, DB 寫入 2 筆 | PASS |',
      ],
      evidences: [
        '| TR-001 | LOG | verification/evidence/WI-001/playwright.log | 整合測試執行輸出 8 passed 與資料庫寫入 2 筆記錄 |',
      ],
    }),
  });
  const resHuman = checkModule(techHuman.dir, {git: false, gate: true});
  assert.equal(g14(resHuman).state, 'HUMAN');
  assert.equal(onlyT(resHuman, 'T-08')[0].level, 'WARN');

  const cliOut = spawnSync(process.execPath, [cli, techHuman.dir, '--gate', '--no-git'], {encoding: 'utf8'});
  assert.equal(cliOut.status, 3, cliOut.stdout);
});

test('T-09／T-10 與 CLI：不存在／REMOVED TC 阻擋、未涵蓋已核准 TC 與 traceability 矛盾阻擋', t => {
  const {dir} = setupModule(t, {
    'verification/test-cases.md': '# TC\n\n| ID | Source | Scenario | Expected Result | Status |\n|---|---|---|---|---|\n| TC-001 | REQ-001 | FS-001 | 1 筆 | VERIFIED |\n| TC-002 | BR-001 | | 過濾 | APPROVED |\n| TC-003 | REQ-001 | | 舊版 | REMOVED |\n',
    'verification/test-report-WI-001.md': makeReport({
      runs: [
        '| TR-001 | E2E | TC-001、TC-003、TC-999 | 2026-12-05 14:25 | local Chrome | npx playwright test | 1 passed | PASS |',
      ],
    }),
  });
  const r = checkModule(dir, {git: false, gate: true});
  assert.equal(onlyT(r, 'T-09').length, 2);
  assert.ok(onlyT(r, 'T-10').some(f => /TC-002/.test(f.message)));
  assert.equal(g14(r).state, 'BLOCKED');

  const cliBad = spawnSync(process.execPath, [cli, dir, '--gate', '--no-git'], {encoding: 'utf8'});
  assert.equal(cliBad.status, 1);

  const ok = setupModule(t);
  const cliOk = spawnSync(process.execPath, [cli, ok.dir, '--gate', '--no-git'], {encoding: 'utf8'});
  assert.equal(cliOk.status, 0, cliOk.stdout);
});

test('T-11：證據檔案必須真實存在於邊界內、不可為空檔、不可用文字偽裝圖片、E2E 必附實體檔', t => {
  // 1. 不存在檔案（寫在證據清單）
  const missingFile = setupModule(t, {'verification/evidence/WI-001/e2e-account.png': null});
  assert.ok(onlyT(checkModule(missingFile.dir, {git: false, gate: true}), 'T-11').some(f => /不存在/.test(f.message)));

  // 2. 不存在檔案（寫在執行紀錄或 Markdown 圖片語法）
  const missingInline = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport({
      extra: '\n![不存在的圖片](verification/evidence/WI-001/fake-shot.png)\n',
    }),
  });
  assert.ok(onlyT(checkModule(missingInline.dir, {git: false, gate: true}), 'T-11').some(f => /fake-shot\.png/.test(f.message)));

  // 3. 0-byte 空檔與純空白／佔位 log
  const zeroByte = setupModule(t, {'verification/evidence/WI-001/playwright.log': ''});
  assert.ok(onlyT(checkModule(zeroByte.dir, {git: false, gate: true}), 'T-11').some(f => /空檔/.test(f.message)));

  const placeholderLog = setupModule(t, {'verification/evidence/WI-001/playwright.log': '   \nTBD\n'});
  assert.ok(onlyT(checkModule(placeholderLog.dir, {git: false, gate: true}), 'T-11').length > 0);

  // 4. 文字偽裝成 PNG / JPG
  const fakePng = setupModule(t, {'verification/evidence/WI-001/e2e-account.png': 'not a real png image'});
  const resFakePng = checkModule(fakePng.dir, {git: false, gate: true});
  assert.ok(onlyT(resFakePng, 'T-11').some(f => /PNG/.test(f.message)));
  assert.equal(g14(resFakePng).state, 'BLOCKED');

  const fakeJpg = setupModule(t, {
    'verification/evidence/WI-001/shot.jpg': 'fake jpeg',
    'verification/test-report-WI-001.md': makeReport({
      evidences: [
        '| TR-001 | IMAGE | verification/evidence/WI-001/shot.jpg | 帳號查詢畫面顯示 TEST001 資料列截圖 |',
      ],
    }),
  });
  assert.ok(onlyT(checkModule(fakeJpg.dir, {git: false, gate: true}), 'T-11').some(f => /JPEG/.test(f.message)));

  // 5. 有效 JPG 與專案根目錄相對路徑可通過
  const okJpg = setupModule(t, {
    'verification/evidence/WI-001/shot.jpg': VALID_JPG,
    'verification/test-report-WI-001.md': makeReport({
      evidences: [
        '| TR-001 | IMAGE | modules/account/verification/evidence/WI-001/shot.jpg | 帳號查詢畫面顯示 TEST001 資料列截圖 |',
      ],
    }),
  });
  const resOkJpg = checkModule(okJpg.dir, {git: false, gate: true});
  assert.deepEqual(resOkJpg.findings, []);
  assert.equal(g14(resOkJpg).state, 'PASS');

  // 6. 絕對路徑、.. 逃逸與指向專案外 symlink
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-tr-out-'));
  t.after(() => fs.rmSync(outsideDir, {recursive: true, force: true}));
  fs.writeFileSync(path.join(outsideDir, 'outside.log'), 'secret outside\n');

  const absReport = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport({
      evidences: [
        '| TR-001 | LOG | /tmp/evil.log | 絕對路徑試圖逃逸 |',
        '| TR-001 | IMAGE | ../../outside.png | 上層目錄逃逸試圖偽裝 |',
      ],
    }),
  });
  assert.equal(onlyT(checkModule(absReport.dir, {git: false, gate: true}), 'T-11').length, 3); // 2 path errors + missing E2E file

  const symMod = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport({
      evidences: [
        '| TR-001 | IMAGE | verification/evidence/WI-001/e2e-account.png | 帳號查詢 E2E 顯示 TEST001 截圖 |',
        '| TR-001 | LOG | verification/evidence/WI-001/out-link.log | 外部 symlink log 檔案測試 |',
      ],
    }),
  });
  fs.symlinkSync(path.join(outsideDir, 'outside.log'), path.join(symMod.dir, 'verification/evidence/WI-001/out-link.log'));
  assert.ok(onlyT(checkModule(symMod.dir, {git: false, gate: true}), 'T-11').some(f => /symlink/.test(f.message)));

  // 7. 宣稱留存截圖／log 卻無檔案，以及 E2E 缺少實體證據檔
  assert.equal(claimsFileEvidence('1 passed, 截圖已留存'), true);
  assert.equal(claimsFileEvidence('screenshot saved'), true);
  const noEvidenceSec = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport({
      runs: [
        '| TR-001 | E2E | TC-001 | 2026-12-05 14:25 | local Chrome | npx playwright test e2e/account.spec.ts | 1 passed，截圖已留存 | PASS |',
        '| TR-002 | UNIT | TC-002 | 2026-12-05 14:20 | local Node 20 | node --test tests/account.test.mjs | 5 passed, 0 failed | PASS |',
      ],
      includeEvidenceSection: false,
    }),
  });
  const rNoSec = checkModule(noEvidenceSec.dir, {git: false, gate: true});
  assert.ok(onlyT(rNoSec, 'T-11').length >= 2);
  assert.equal(g14(rNoSec).state, 'BLOCKED');
  assert.equal(verifyEvidenceFile('', {dir: noEvidenceSec.dir}).code, 'T-11');
});

test('T-12：證據檔案清單必須說明檔案內容、對應 TR-* 存在、類型與副檔名相容、行內檔案須登錄清單', t => {
  assert.equal(isVagueFileDesc('截圖', 'e2e.png'), true);
  assert.equal(isVagueFileDesc('e2e-account.png', 'verification/evidence/WI-001/e2e-account.png'), true);
  assert.equal(isVagueFileDesc('帳號查詢 E2E 顯示 TEST001 之畫面截圖', 'e2e.png'), false);
  assert.deepEqual(extractEvidencePaths('見 verification/evidence/WI-001/a.log 與 ![img](shot.png)'), ['shot.png', 'verification/evidence/WI-001/a.log']);

  // 1. 內容說明空泛、重複檔名、TR 不存在、類型與副檔名不符
  const badMeta = setupModule(t, {
    'verification/test-report-WI-001.md': makeReport({
      evidences: [
        '| TR-999 | IMAGE | verification/evidence/WI-001/playwright.log | 截圖 |',
        '| TR-001 | LOG | verification/evidence/WI-001/e2e-account.png | e2e-account |',
      ],
    }),
  });
  const rBad = checkModule(badMeta.dir, {git: false, gate: true});
  assert.ok(onlyT(rBad, 'T-12').length >= 4);
  assert.equal(g14(rBad).state, 'BLOCKED');

  // 2. 執行紀錄行內提及真實存在檔案，但未登錄在「證據檔案清單」
  const unregistered = setupModule(t, {
    'verification/evidence/WI-001/unit.log': '5 passed, 0 failed\n',
    'verification/test-report-WI-001.md': makeReport({
      runs: [
        '| TR-001 | E2E | TC-001 | 2026-12-05 14:25 | local Chrome | npx playwright test e2e/account.spec.ts | 1 passed (1/1) | PASS |',
        '| TR-002 | UNIT | TC-002 | 2026-12-05 14:20 | local Node 20 | node --test tests/account.test.mjs | 5 passed，詳見 verification/evidence/WI-001/unit.log | PASS |',
      ],
    }),
  });
  const rUnreg = checkModule(unregistered.dir, {git: false, gate: true});
  assert.ok(onlyT(rUnreg, 'T-12').some(f => /未登錄/.test(f.message)));
  assert.equal(g14(rUnreg).state, 'BLOCKED');
});
