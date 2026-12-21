#!/usr/bin/env node
// ADF 規則自動化與標準盤點工具（唯讀）：掃描專案 standards/、standards/hooks.md、standards/guidance.md、modules/* 與技術棧／CI 設定，
// 輸出規範覆蓋矩陣、跨 Module 規則索引、既有工具與治理缺口，供 adf-rule-automation 與 Human 盤點使用。
// 用法：
//   node rule-inventory.mjs <project> [--module <id>[,<id>...]] [--standard <ID>[,<ID>...]] [--limit <n>] [--json]
// exit code：0 盤點完成；2 參數錯誤或找不到專案／指定項目。本工具完全唯讀，不寫入任何專案檔案。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {tables, parseYaml, YamlError} from './module-check.mjs';
import {readStandards, STD_ID} from './standards-impact.mjs';
import {loadHooks, HOOKS_FILE, commandFor, launcher, safeInside} from './hooks.mjs';
import {loadGuidance, readRecords as readGuidanceRecords, GUIDANCE_FILE} from './guidance.mjs';

export const FORMAT = 1;
const DEFAULT_LIMIT = 500;
const MAX_SUMMARY = 160;
const STD_REF_RE = /(?:DEV|MIG)(?:-[A-Z0-9]+)+/g;
const RULE_ID_RE = /^(REQ|LB|BR|VAL|Q|UI|MIG)-[A-Za-z0-9_-]+$/;
const APPLIES_YES = new Set(['適用', 'YES', 'PARTIAL']);

export const KEYWORD_BUCKETS = {
  date_calendar: /日期|民國|西元|年度|時區|時間|yyyy|roc|calendar|date|time/i,
  sql_query: /\bsql\b|mybatis|查詢|排序|like|order\s+by|\$\{|#\{|注入|injection|萬用字元/i,
  pagination: /分頁|頁數|每頁|筆數上限|page|pagination|limit|offset/i,
  auth_data_scope: /權限|角色|資料範圍|登入|session|token|csrf|auth|scope|tenant/i,
  error_message: /錯誤訊息|錯誤碼|例外|提示訊息|error|exception|message/i,
  null_empty: /\bnull\b|空字串|空白|空值|empty|blank|trim/i,
  file_path_upload: /檔案|上傳|副檔名|路徑|目錄|upload|path|traversal|symlink/i,
  secret_crypto_pii: /個資|遮罩|加密|密鑰|密碼|稽核|mask|pii|secret|audit|log/i,
  amount_precision: /金額|小數|四捨五入|無條件|幣別|稅額|amount|decimal|round|currency/i,
  concurrency_lock: /併發|鎖定|樂觀鎖|重複提交|節流|rate\s*limit|concurrency|lock|idempoten/i,
  frontend_ui: /對話框|彈窗|主從|表單|xss|dialog|master.?detail|modal|form/i,
};

const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const toPosix = p => p.split(path.sep).join('/');
const truncate = (s, n = MAX_SUMMARY) => {
  const flat = String(s ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > n ? flat.slice(0, n - 1) + '…' : flat;
};

function readTextSafe(root, rel) {
  const full = safeInside(root, rel);
  if (!full || !fs.existsSync(full)) return null;
  try {
    if (!fs.statSync(full).isFile()) return null;
    return fs.readFileSync(full, 'utf8');
  } catch { return null; }
}

function findCol(head, aliases) {
  const want = aliases.map(norm);
  const full = head.map(norm);
  const short = head.map(h => norm(String(h ?? '').replace(/[（(][^）)]*[）)]/g, '')));
  let i = full.findIndex(n => want.includes(n));
  if (i < 0) i = short.findIndex(n => want.includes(n));
  return i;
}

function extractStdRefs(raw) {
  if (!raw || raw === '不適用' || raw === '—' || raw === '-') return [];
  return [...new Set(String(raw).match(STD_REF_RE) || [])];
}

function hookPlatforms(hook) {
  if (hook.type !== 'command') return null;
  const winCmd = commandFor(hook, 'win32');
  const unixCmd = commandFor(hook, 'linux');
  return {
    win: !!(winCmd && launcher(winCmd.script, 'win32')),
    unix: !!(unixCmd && launcher(unixCmd.script, 'linux')),
  };
}

function collectModuleRules(root, moduleId, moduleDir, appliedMap) {
  const manifestRel = toPosix(path.relative(root, path.join(moduleDir, 'manifest.yaml')));
  const manifestText = readTextSafe(root, manifestRel);
  let workType = null, manifestError = null;
  if (manifestText !== null) {
    try {
      const m = parseYaml(manifestText);
      workType = m?.work_item?.type || null;
    } catch (e) {
      manifestError = e instanceof YamlError ? e.message : String(e.message || e);
    }
  } else {
    manifestError = '找不到 manifest.yaml';
  }

  // spec/standards.md：統計模組實際套用哪些標準
  const stdRel = toPosix(path.relative(root, path.join(moduleDir, 'spec/standards.md')));
  const stdText = readTextSafe(root, stdRel);
  if (stdText) {
    for (const t of tables(stdText)) {
      const cStd = findCol(t.head, ['Standard', '規範', '標準', 'ID']);
      const cApp = findCol(t.head, ['適用', 'Applies', 'Applicable']);
      if (cStd < 0 || cApp < 0) continue;
      for (const r of t.rows) {
        if (r.cells.length !== t.head.length) continue;
        const app = String(r.cells[cApp] || '').trim().toUpperCase();
        if (!APPLIES_YES.has(app) && !APPLIES_YES.has(String(r.cells[cApp] || '').trim())) continue;
        for (const id of extractStdRefs(r.cells[cStd])) {
          if (!appliedMap.has(id)) appliedMap.set(id, new Set());
          appliedMap.get(id).add(moduleId);
        }
      }
    }
  }

  // 掃描需求、規則、Legacy 行為
  const sources = [
    'spec/requirements.md',
    'spec/rules.md',
    'analysis/legacy-behavior.md',
  ];
  const rules = [];
  for (const relSub of sources) {
    const rel = toPosix(path.relative(root, path.join(moduleDir, relSub)));
    const text = readTextSafe(root, rel);
    if (!text) continue;
    for (const t of tables(text)) {
      const cId = findCol(t.head, ['ID', '編號', 'REQ', 'BR', 'VAL', 'Q', 'UI', 'LB', 'MIG']);
      if (cId < 0) continue;
      const cStatus = findCol(t.head, ['Status', '狀態']);
      const cStd = findCol(t.head, ['依據 Standard', 'Standard', '規範', '標準']);
      const cSummary = findCol(t.head, ['說明', '規則', '描述', '行為', '內容', '需求', '規則或 Normalization', 'Summary', 'Description', 'Rule']);
      for (const r of t.rows) {
        if (r.cells.length !== t.head.length) continue;
        const id = String(r.cells[cId] || '').trim();
        const m = RULE_ID_RE.exec(id);
        if (!m) continue;
        const status = cStatus >= 0 ? String(r.cells[cStatus] || '').trim() : '';
        if (status.toUpperCase() === 'REMOVED') continue;
        const summaryParts = [];
        if (cSummary >= 0 && r.cells[cSummary]) summaryParts.push(r.cells[cSummary]);
        else {
          for (let i = 0; i < r.cells.length; i++) {
            if (i === cId || i === cStatus || i === cStd) continue;
            if (r.cells[i]) { summaryParts.push(r.cells[i]); if (summaryParts.length >= 2) break; }
          }
        }
        rules.push({
          module: moduleId,
          file: rel,
          kind: m[1],
          id,
          summary: truncate(summaryParts.join(' — ')),
          status: status || null,
          standardRef: cStd >= 0 ? extractStdRefs(r.cells[cStd]) : [],
        });
      }
    }
  }

  return {
    id: moduleId,
    workType,
    manifestError,
    ruleCount: rules.length,
    localMigCount: rules.filter(r => r.kind === 'MIG').length,
    rules,
  };
}

function collectHookTextCorpus(root, loadedHooks) {
  const chunks = [];
  for (const h of loadedHooks.hooks) {
    chunks.push(h.id, h.desc || '', h.standard || '');
    for (const c of Object.values(h.cmd)) {
      if (!c) continue;
      chunks.push(c.script, ...(c.args || []));
      const body = readTextSafe(root, c.script);
      if (body) chunks.push(body);
    }
  }
  return chunks.join('\n').toLowerCase();
}

function detectTooling(root, loadedHooks) {
  const ecosystems = new Set();
  const detected = new Map();
  const hookCorpus = collectHookTextCorpus(root, loadedHooks);
  const addTool = (name, source, detail = null) => {
    const key = name.toLowerCase();
    if (detected.has(key)) return;
    const wiredInHooks = hookCorpus.includes(key);
    detected.set(key, {name, source, ...(detail ? {detail} : {}), wiredInHooks});
  };

  // Node / Frontend
  const pkgText = readTextSafe(root, 'package.json');
  if (pkgText) {
    ecosystems.add('node');
    try {
      const pkg = JSON.parse(pkgText);
      const allDeps = {...(pkg.dependencies || {}), ...(pkg.devDependencies || {})};
      const scripts = pkg.scripts || {};
      const nodeTools = ['eslint', 'biome', '@biomejs/biome', 'stylelint', 'typescript', 'oxlint', 'prettier', 'vitest', 'jest'];
      for (const dep of nodeTools) {
        if (dep in allDeps) addTool(dep.replace(/^@biomejs\//, ''), 'package.json');
      }
      for (const [k, v] of Object.entries(scripts)) {
        if (/^(lint|typecheck|check|validate|format:check|test)/i.test(k)) {
          addTool(`npm:${k}`, 'package.json', truncate(v, 80));
        }
      }
    } catch { /* ignore malformed package.json */ }
  }
  const configMarkers = [
    ['eslint', ['.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', 'eslint.config.js', 'eslint.config.mjs', 'eslint.config.ts']],
    ['biome', ['biome.json', 'biome.jsonc']],
    ['typescript', ['tsconfig.json']],
    ['semgrep', ['.semgrep.yml', '.semgrep.yaml', '.semgrepignore']],
    ['sonarqube', ['sonar-project.properties']],
    ['ruff', ['ruff.toml', '.ruff.toml']],
    ['golangci-lint', ['.golangci.yml', '.golangci.yaml']],
  ];
  for (const [name, files] of configMarkers) {
    for (const f of files) {
      if (safeInside(root, f) && fs.existsSync(path.join(root, f))) { addTool(name, f); break; }
    }
  }

  // Java / JVM
  const pomText = readTextSafe(root, 'pom.xml');
  if (pomText) {
    ecosystems.add('java-maven');
    const jvmTools = ['checkstyle', 'spotbugs', 'pmd', 'archunit', 'jacoco', 'mybatis', 'sonar'];
    for (const t of jvmTools) if (new RegExp(t, 'i').test(pomText)) addTool(t, 'pom.xml');
  }
  for (const gf of ['build.gradle', 'build.gradle.kts']) {
    const gText = readTextSafe(root, gf);
    if (!gText) continue;
    ecosystems.add('java-gradle');
    const jvmTools = ['checkstyle', 'spotbugs', 'pmd', 'archunit', 'jacoco', 'mybatis', 'sonar'];
    for (const t of jvmTools) if (new RegExp(t, 'i').test(gText)) addTool(t, gf);
  }

  // Python / Go / .NET
  const pyText = readTextSafe(root, 'pyproject.toml');
  if (pyText) {
    ecosystems.add('python');
    for (const t of ['ruff', 'flake8', 'mypy', 'bandit', 'pytest']) if (new RegExp(`\\b${t}\\b`, 'i').test(pyText)) addTool(t, 'pyproject.toml');
  }
  if (readTextSafe(root, 'go.mod') !== null) ecosystems.add('go');
  try {
    for (const e of fs.readdirSync(root, {withFileTypes: true})) {
      if (e.isFile() && /\.(csproj|sln)$/i.test(e.name)) { ecosystems.add('dotnet'); break; }
    }
  } catch { /* ignore */ }

  // CI & Governance files
  const workflows = [];
  const runners = new Set();
  let hasAdfGate = false;
  const wfDir = safeInside(root, '.github/workflows');
  if (wfDir && fs.existsSync(wfDir) && fs.statSync(wfDir).isDirectory()) {
    for (const e of fs.readdirSync(wfDir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!e.isFile() || !/\.ya?ml$/i.test(e.name)) continue;
      const rel = `.github/workflows/${e.name}`;
      const body = readTextSafe(root, rel);
      if (body === null) continue;
      workflows.push(rel);
      if (/module-check\.mjs[\s\S]*--gate/.test(body)) hasAdfGate = true;
      for (const m of body.matchAll(/runs-on:\s*([^\s#\]]+)/g)) runners.add(m[1].replace(/^['"]|['"]$/g, ''));
    }
  }
  const gitlabText = readTextSafe(root, '.gitlab-ci.yml');
  if (gitlabText !== null) {
    workflows.push('.gitlab-ci.yml');
    if (/module-check\.mjs[\s\S]*--gate/.test(gitlabText)) hasAdfGate = true;
  }

  let hasCodeowners = false, codeownersCoversHooks = false;
  for (const co of ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']) {
    const body = readTextSafe(root, co);
    if (body === null) continue;
    hasCodeowners = true;
    const coversHooks = /standards\/hooks(?:\.md|\/)?/.test(body) && /tools\/adf\/hooks/.test(body) && /skills-lock\.json/.test(body);
    if (coversHooks) codeownersCoversHooks = true;
  }

  const gitattr = readTextSafe(root, '.gitattributes');
  const hasGitattributesEol = !!(gitattr && /\*\.bat\b.*eol=crlf/i.test(gitattr) && /\*\.sh\b.*eol=lf/i.test(gitattr));

  return {
    ecosystems: [...ecosystems].sort(),
    detectedTools: [...detected.values()],
    ci: {
      workflows,
      hasAdfGate,
      runners: [...runners].sort(),
      hasCodeowners,
      codeownersCoversHooks,
      hasGitattributesEol,
    },
  };
}

/** 執行唯讀盤點，回傳 format 1 結構化資料 */
export function buildInventory(project, {modules: filterModules = null, standards: filterStandards = null, limit = DEFAULT_LIMIT} = {}) {
  if (!project || !fs.existsSync(project) || !fs.statSync(project).isDirectory()) {
    throw new Error(`找不到專案目錄：${project}`);
  }
  const root = fs.realpathSync(project);
  const adfInstalled = fs.existsSync(path.join(root, '.adf/migration.json'));
  const loadedHooks = loadHooks(root);
  const stdData = readStandards(root);
  const stdMap = new Map(
    stdData ? [...stdData.map.entries()].filter(([id, s]) => STD_ID.test(id) && s.file !== HOOKS_FILE) : []
  );
  const standardsProblems = stdData ? stdData.problems.filter(p => p.file !== HOOKS_FILE) : [];

  if (filterStandards && filterStandards.length) {
    for (const id of filterStandards) {
      if (!stdMap.has(id)) throw new Error(`專案 standards/ 中找不到指定規範：${id}`);
    }
  }

  // 掃描 modules/*
  const modulesDir = safeInside(root, 'modules');
  const allModuleIds = [];
  if (modulesDir && fs.existsSync(modulesDir) && fs.statSync(modulesDir).isDirectory()) {
    for (const e of fs.readdirSync(modulesDir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isSymbolicLink() || !e.isDirectory()) continue;
      if (!safeInside(root, `modules/${e.name}`)) continue;
      allModuleIds.push(e.name);
    }
  }
  if (filterModules && filterModules.length) {
    for (const id of filterModules) {
      if (!allModuleIds.includes(id)) throw new Error(`專案 modules/ 中找不到指定 Module：${id}`);
    }
  }
  const targetModules = filterModules && filterModules.length ? allModuleIds.filter(id => filterModules.includes(id)) : allModuleIds;

  const appliedMap = new Map();
  const moduleList = [];
  const allRules = [];
  for (const id of targetModules) {
    const info = collectModuleRules(root, id, path.join(root, 'modules', id), appliedMap);
    moduleList.push({id: info.id, workType: info.workType, manifestError: info.manifestError, ruleCount: info.ruleCount, localMigCount: info.localMigCount});
    allRules.push(...info.rules);
  }

  // 專案導引（core/module-format.md 第 16 節）：多個 Module 以 APPLIED 回應同一條導引時，列為升格成規範或 Hook 的候選
  const loadedGuidance = loadGuidance(root);
  const appliedByGuide = new Map();
  if (loadedGuidance.guides.length) {
    for (const id of targetModules) {
      for (const r of readGuidanceRecords(path.join(root, 'modules', id))) {
        if (r.result !== 'APPLIED') continue;
        let arr = appliedByGuide.get(r.guide);
        if (!arr) { arr = []; appliedByGuide.set(r.guide, arr); }
        if (arr[arr.length - 1] !== id) arr.push(id);
      }
    }
  }
  const guidance = loadedGuidance.guides.map(g => {
    const applied = appliedByGuide.get(g.id) || [];
    return {id: g.id, position: g.position, enabled: g.enabled, respond: g.respond, skills: g.skills, description: g.desc, appliedModules: applied};
  });

  const moduleMigrationRules = allRules.filter(r => r.kind === 'MIG');
  const keywordBuckets = {};
  for (const [bucket, re] of Object.entries(KEYWORD_BUCKETS)) {
    const hits = allRules.filter(r => re.test(r.summary));
    if (!hits.length) continue;
    const mods = [...new Set(hits.map(h => h.module))];
    keywordBuckets[bucket] = {
      count: hits.length,
      moduleCount: mods.length,
      crossModule: mods.length >= 2,
      modules: mods,
      samples: hits.slice(0, 12).map(h => ({module: h.module, id: h.id, kind: h.kind, summary: h.summary})),
    };
  }

  const ruleIndex = limit > 0 ? allRules.slice(0, limit) : allRules;
  const ruleIndexTruncated = limit > 0 && allRules.length > limit;

  // Hooks 正規化與標準對照
  const hookRecords = loadedHooks.hooks.map(h => {
    const platforms = hookPlatforms(h);
    const stdRefs = extractStdRefs(h.standard);
    return {
      id: h.id,
      position: h.position,
      enabled: h.enabled,
      required: h.required,
      applies: [...h.applies],
      type: h.type,
      standard: h.standard,
      standardRefs: stdRefs,
      platforms,
      desc: h.desc,
    };
  });

  const targetStdIds = filterStandards && filterStandards.length
    ? [...filterStandards]
    : [...stdMap.keys()].sort();

  const standards = targetStdIds.map(id => {
    const s = stdMap.get(id);
    const matched = hookRecords.filter(h => h.standardRefs.includes(id));
    const hasActiveEnforced = loadedHooks.active && matched.some(h => h.enabled && h.required && h.type === 'command');
    const coverageStatus = hasActiveEnforced ? 'ENFORCED' : (matched.length ? 'PARTIAL' : 'UNCOVERED');
    const appliedByModules = [...(appliedMap.get(id) || [])].sort();
    return {
      id: s.id,
      file: s.file,
      status: s.status,
      version: s.version,
      policy: s.policy,
      applies: [...s.applies],
      subRules: [...s.subs].sort(),
      appliedByModules,
      hooks: matched.map(h => ({id: h.id, enabled: h.enabled, required: h.required, position: h.position, type: h.type, platforms: h.platforms})),
      coverageStatus,
    };
  });

  const tooling = detectTooling(root, loadedHooks);

  // 確定性缺口彙整
  const uncoveredApprovedStandards = standards
    .filter(s => s.status === 'APPROVED' && s.coverageStatus !== 'ENFORCED')
    .map(s => ({id: s.id, coverageStatus: s.coverageStatus, policy: s.policy, appliedByCount: s.appliedByModules.length}));

  const draftOrDisabledHooks = [];
  if (loadedHooks.exists && !loadedHooks.active) {
    draftOrDisabledHooks.push({id: 'HOOKS', reason: `standards/hooks.md 狀態為 ${loadedHooks.status || '（空白）'}（非 APPROVED）`});
  }
  for (const h of hookRecords) {
    if (!h.enabled) draftOrDisabledHooks.push({id: h.id, reason: '啟用為 N'});
  }

  const hasLinuxRunner = tooling.ci.runners.some(r => /ubuntu|linux/i.test(r));
  const hasWindowsRunner = tooling.ci.runners.some(r => /windows/i.test(r));
  const platformRisks = [];
  for (const h of hookRecords) {
    if (h.type !== 'command' || !h.platforms) continue;
    if (!h.platforms.unix && (hasLinuxRunner || !hasWindowsRunner)) {
      platformRisks.push({id: h.id, required: h.required, enabled: h.enabled, issue: '缺少 Linux/macOS 可執行指令（CI Linux 環境將回報 H-10）'});
    }
    if (!h.platforms.win) {
      platformRisks.push({id: h.id, required: h.required, enabled: h.enabled, issue: '缺少 Windows 可執行指令（Windows 開發環境將回報 H-10）'});
    }
  }

  const ciGovernanceGaps = [];
  if (!tooling.ci.hasAdfGate) ciGovernanceGaps.push('missing_adf_gate_workflow');
  if (!tooling.ci.codeownersCoversHooks) ciGovernanceGaps.push('missing_codeowners_for_hooks');
  const usesBatOrSh = loadedHooks.hooks.some(h => Object.values(h.cmd).some(c => c && /\.(bat|cmd|sh)$/i.test(c.script)));
  if (usesBatOrSh && !tooling.ci.hasGitattributesEol) ciGovernanceGaps.push('missing_gitattributes_eol');

  const unwiredTools = tooling.detectedTools.filter(t => !t.wiredInHooks).map(t => t.name);
  const crossModuleKeywordBuckets = Object.entries(keywordBuckets)
    .filter(([, b]) => b.crossModule)
    .map(([k, b]) => ({bucket: k, moduleCount: b.moduleCount, count: b.count, modules: b.modules}));

  return {
    tool: 'adf-rule-inventory',
    format: FORMAT,
    generated_at: new Date().toISOString(),
    project: root,
    adfInstalled,
    hooksFile: {
      exists: loadedHooks.exists,
      status: loadedHooks.status,
      active: loadedHooks.active,
      total: hookRecords.length,
      enabled: hookRecords.filter(h => h.enabled).length,
      problems: loadedHooks.problems,
    },
    guidanceFile: {
      exists: loadedGuidance.exists,
      status: loadedGuidance.status,
      active: loadedGuidance.active,
      total: guidance.length,
      enabled: guidance.filter(g => g.enabled).length,
      problems: loadedGuidance.problems,
    },
    guidance,
    standardsProblems,
    standards,
    hooks: hookRecords,
    modules: {
      count: moduleList.length,
      totalRules: allRules.length,
      list: moduleList,
      moduleMigrationRules,
      keywordBuckets,
      ruleIndexTruncated,
      ruleIndex,
    },
    tooling,
    gaps: {
      uncoveredApprovedStandards,
      draftOrDisabledHooks,
      platformRisks,
      ciGovernanceGaps,
      unwiredTools,
      crossModuleKeywordBuckets,
      guidancePromotionCandidates: guidance.filter(g => g.appliedModules.length >= 2).map(g => ({id: g.id, position: g.position, moduleCount: g.appliedModules.length, modules: g.appliedModules})),
    },
  };
}

/** 人類可讀摘要 */
export function formatText(inv) {
  const lines = [
    `ADF 規則自動化與標準盤點（${inv.project}）`,
    `ADF 安裝：${inv.adfInstalled ? '是' : '否'}｜規範數：${inv.standards.length}｜Hook：${inv.hooksFile.exists ? `${inv.hooksFile.enabled}/${inv.hooksFile.total} 啟用（${inv.hooksFile.status || '無狀態'}）` : '尚未建立'}｜Module：${inv.modules.count}（共 ${inv.modules.totalRules} 條規則）`,
    '',
  ];
  lines.push('== 規範覆蓋現況 ==');
  if (!inv.standards.length) lines.push('  （無規範）');
  for (const s of inv.standards) {
    const h = s.hooks.length ? s.hooks.map(x => `${x.id}(${x.enabled ? 'Y' : 'N'}/${x.required ? '必' : '選'})`).join(', ') : '無';
    lines.push(`  [${s.coverageStatus.padEnd(9)}] ${s.id} (${s.status}, ${s.policy}, 套用 ${s.appliedByModules.length} 個 Module) → Hook: ${h}`);
  }
  lines.push('');
  lines.push('== 技術棧與既有工具 ==');
  lines.push(`  生態系：${inv.tooling.ecosystems.length ? inv.tooling.ecosystems.join(', ') : '未偵測'}`);
  lines.push(`  未接軌工具：${inv.gaps.unwiredTools.length ? inv.gaps.unwiredTools.join(', ') : '無'}`);
  lines.push(`  CI --gate：${inv.tooling.ci.hasAdfGate ? '已設定' : '未設定'}｜CODEOWNERS 保護 Hook：${inv.tooling.ci.codeownersCoversHooks ? '是' : '否'}`);
  lines.push('');
  lines.push('== 跨 Module 候選規則領域 ==');
  if (!inv.gaps.crossModuleKeywordBuckets.length && !inv.modules.moduleMigrationRules.length) {
    lines.push('  （尚未發現跨 Module 重複規則領域或單模組 MIG-*）');
  } else {
    for (const b of inv.gaps.crossModuleKeywordBuckets) {
      lines.push(`  - ${b.bucket}：${b.count} 條規則，涵蓋 ${b.moduleCount} 個 Module（${b.modules.join(', ')}）`);
    }
    if (inv.modules.moduleMigrationRules.length) {
      lines.push(`  - 單模組 MIG-*：共 ${inv.modules.moduleMigrationRules.length} 條（可評估是否抽為專案級 MIG-*）`);
    }
  }
  if (inv.guidanceFile.exists) {
    lines.push('');
    lines.push(`== 專案導引（${GUIDANCE_FILE}：${inv.guidanceFile.enabled}/${inv.guidanceFile.total} 啟用，${inv.guidanceFile.status || '無狀態'}）==`);
    if (!inv.gaps.guidancePromotionCandidates.length) lines.push('  （尚無被 2 個以上 Module 套用的導引）');
    for (const g of inv.gaps.guidancePromotionCandidates) lines.push(`  - ${g.id}（${g.position}）已被 ${g.moduleCount} 個 Module 套用（${g.modules.join(', ')}）：評估是否升格為 DEV-*／MIG-* 或 Hook`);
  }
  if (inv.gaps.platformRisks.length || inv.gaps.ciGovernanceGaps.length) {
    lines.push('');
    lines.push('== 風險與治理缺口 ==');
    for (const p of inv.gaps.platformRisks) lines.push(`  [跨平台] ${p.id}：${p.issue}`);
    for (const g of inv.gaps.ciGovernanceGaps) lines.push(`  [CI治理] ${g}`);
  }
  return lines.join('\n');
}

function parseCli(argv) {
  const opts = {project: null, modules: [], standards: [], limit: DEFAULT_LIMIT, json: false};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--module') {
      const v = argv[++i];
      if (!v) throw new Error('--module 缺少參數');
      opts.modules.push(...v.split(',').map(s => s.trim()).filter(Boolean));
    } else if (a === '--standard') {
      const v = argv[++i];
      if (!v) throw new Error('--standard 缺少參數');
      opts.standards.push(...v.split(',').map(s => s.trim()).filter(Boolean));
    } else if (a === '--limit') {
      const v = Number(argv[++i]);
      if (!Number.isInteger(v) || v < 0) throw new Error('--limit 必須是大於等於 0 的整數');
      opts.limit = v;
    } else if (a.startsWith('-')) {
      throw new Error(`未知參數：${a}`);
    } else if (!opts.project) {
      opts.project = a;
    } else {
      throw new Error(`多餘參數：${a}`);
    }
  }
  if (!opts.project) throw new Error('用法：node rule-inventory.mjs <project> [--module <id>...] [--standard <ID>...] [--limit <n>] [--json]');
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseCli(process.argv.slice(2));
    const inv = buildInventory(opts.project, {
      modules: opts.modules.length ? opts.modules : null,
      standards: opts.standards.length ? opts.standards : null,
      limit: opts.limit,
    });
    console.log(opts.json ? JSON.stringify(inv, null, 2) : formatText(inv));
  } catch (e) {
    console.error(`[rule-inventory] ${e.message}`);
    process.exit(2);
  }
}
