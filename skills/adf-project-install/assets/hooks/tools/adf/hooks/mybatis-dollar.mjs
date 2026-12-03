#!/usr/bin/env node
// ADF Hook 範例 HK-MYBATIS-01：MyBatis Mapper 不得使用 ${}（DEV-SEC-SQL-001-R3）。
// 說明見 standards/hooks/mybatis-dollar.md。
// 跨平台：由 hooks.mjs 以同一個 Node 執行，Windows 與 Linux CI 不需要 bat／sh 兩份。
// 安全：只讀檔案；不修改任何檔案（結果 JSON 除外）、不連網路、不執行其他程式。
// 參數：沒有異動檔案清單時要掃描的目錄（相對專案根目錄），預設 src。
// 結束代碼：0 通過、1 違規、2 工具錯誤。
import fs from 'node:fs';
import path from 'node:path';

const RULE = 'DEV-SEC-SQL-001-R3';
const ALLOW = `ADF-ALLOW ${RULE}`;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'target', 'build', 'dist', '.adf']);

function fail(message) {
  console.error(`[HK-MYBATIS-01] ${message}`);
  process.exit(2);
}

const root = fs.realpathSync(process.env.ADF_PROJECT || process.cwd());
const inside = p => {
  const rel = path.relative(root, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// 1. 決定要掃描的檔案：優先使用本次異動清單，沒有清單時掃描參數指定的目錄。
function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(full, out); }
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.xml')) out.push(full);
  }
  return out;
}

let files = [];
const listFile = process.env.ADF_CHANGED_FILES;
const listed = listFile && fs.existsSync(listFile)
  ? fs.readFileSync(listFile, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  : null;
if (listed && listed.length) {
  files = listed.filter(f => f.toLowerCase().endsWith('.xml')).map(f => path.resolve(root, f));
} else {
  const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ['src'];
  for (const d of dirs) {
    const full = path.resolve(root, d);
    if (!inside(full)) fail(`掃描目錄必須在專案內：${d}`);
    if (fs.existsSync(full)) walk(full, files);
  }
}

// 2. 逐行檢查 ${，同一行或上一行有 ADF-ALLOW 註解者視為已註明白名單。
const findings = [];
let scanned = 0;
for (const file of files) {
  if (!inside(file) || !fs.existsSync(file)) continue;          // 已刪除或在專案外的檔案略過
  if (!inside(fs.realpathSync(file))) continue;                 // 不跟隨指向專案外的 symlink
  const text = fs.readFileSync(file, 'utf8');
  if (!/<mapper[\s>]/.test(text)) continue;                    // 只檢查 MyBatis Mapper
  scanned++;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!line.includes('${')) return;
    if (line.includes(ALLOW) || (i > 0 && lines[i - 1].includes(ALLOW))) return;
    findings.push({
      rule: RULE,
      file: path.relative(root, file).split(path.sep).join('/'),
      line: i + 1,
      message: 'MyBatis 使用 ${}；值請改用 #{}，排序欄位請經後端白名單對應並加註 ADF-ALLOW'
    });
  });
}

// 3. 輸出結果。
const result = {format: 1, summary: `檢查 ${scanned} 個 Mapper，${findings.length} 個違規`, findings};
if (process.env.ADF_RESULT) {
  try { fs.writeFileSync(process.env.ADF_RESULT, JSON.stringify(result, null, 2) + '\n'); }
  catch (e) { fail(`無法寫入結果檔：${e.message}`); }
}
console.log(`[HK-MYBATIS-01] ${result.summary}`);
for (const f of findings) console.log(`  ${f.file}:${f.line} ${f.message}`);
process.exit(findings.length ? 1 : 0);
