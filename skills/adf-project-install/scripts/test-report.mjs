// ADF 測試報告紀錄與 E2E 必要驗證（core/module-format.md 第 12 節）：
// 解析 verification/test-report-<work_item.id>.md 的「測試摘要」、「測試執行紀錄」與「證據檔案清單」，
// 檢查格式與內容有效性、禁止以編譯／建置／Lint 成功充當測試通過、產品功能 E2E 必要測試、
// 證據檔案（log／圖片／報告）實體存在與格式防偽裝，以及與 test-cases／traceability 的一致性（T-01～T-12）。
// 不修改任何 Artifact，不執行外部指令。
import fs from 'node:fs';
import path from 'node:path';

export const REPORT_PREFIX = 'verification/test-report-';
export const reportFileFor = wiId => (wiId ? `${REPORT_PREFIX}${wiId}.md` : null);

export const E2E_POLICIES = ['必要', '不適用'];
export const VERDICTS = ['PASS', 'FAIL', 'BLOCKED'];
export const TEST_TYPES = ['E2E', 'INTEGRATION', 'UNIT', 'API', 'SECURITY', 'REGRESSION', 'MANUAL'];
export const FORBIDDEN_TEST_TYPES = [
  'BUILD', 'COMPILE', 'LINT', 'TYPECHECK', 'TYPE_CHECK', 'STATIC', 'FORMAT', 'CHECK', 'SYNTAX',
  '編譯', '建置', '靜態檢查', '型別檢查',
];
export const RUN_RESULTS = ['PASS', 'FAIL', 'NOT_RUN', 'BLOCKED'];
export const EVIDENCE_TYPES = ['LOG', 'IMAGE', 'REPORT', 'OTHER'];

// 欄位定義（單一來源；core/module-format.md 12.2～12.4 與 template/verification/test-report.md 由 validate 比對）
export const REPORT_META_FIELDS = [
  {key: 'module', name: 'Module', aliases: ['模組']},
  {key: 'work_item', name: 'Work Item', aliases: ['Work Item ID']},
  {key: 'executed_at', name: '測試時間', aliases: ['執行時間', 'Executed At', 'Date']},
  {key: 'commit', name: '測試版本（Commit）', aliases: ['測試版本', 'Commit', '版本']},
  {key: 'environment', name: '測試環境', aliases: ['環境', 'Environment']},
  {key: 'e2e_policy', name: 'E2E 測試適用性', aliases: ['E2E 適用性', 'E2E Policy']},
  {key: 'e2e_reason', name: 'E2E 不適用理由', aliases: ['不適用理由', 'E2E Reason'], optionalWhenRequired: true},
  {key: 'verdict', name: '測試結論', aliases: ['結論', 'Verdict', 'Result']},
];

export const REPORT_RUN_FIELDS = [
  {key: 'id', name: '紀錄 ID', aliases: ['Run ID', 'ID']},
  {key: 'type', name: '測試類型', aliases: ['類型', 'Test Type', 'Type']},
  {key: 'tcs', name: '對應 TC', aliases: ['Test Cases', 'TC']},
  {key: 'executed_at', name: '執行時間', aliases: ['時間', 'Executed At']},
  {key: 'environment', name: '測試環境', aliases: ['環境', 'Environment']},
  {key: 'command', name: '執行指令／方式', aliases: ['執行指令', '執行方式', 'Command']},
  {key: 'evidence', name: '實際結果與證據', aliases: ['執行證據', '證據', 'Evidence']},
  {key: 'result', name: '結果', aliases: ['Result']},
];

export const REPORT_EVIDENCE_FIELDS = [
  {key: 'run_id', name: '對應紀錄', aliases: ['紀錄 ID', 'Run ID', 'TR']},
  {key: 'kind', name: '類型', aliases: ['檔案類型', 'Type', 'Kind']},
  {key: 'path', name: '檔案路徑', aliases: ['路徑', 'Path', 'File']},
  {key: 'desc', name: '檔案內容說明', aliases: ['內容說明', '說明', 'Description']},
];

// 檢查代碼（core/module-format.md 12.5 的表格由 validate 比對）；T-13～T-15 由 test-archive.mjs 檢查
export const T_CODES = {
  'T-01': '缺少本次 Work Item 的測試報告，或報告缺少必要章節／表格',
  'T-02': '測試摘要或執行紀錄表格格式錯誤：缺必要欄位、欄數不符、必要欄位空白或不認得的欄位',
  'T-03': '測試摘要的 Module 或 Work Item 與 manifest.yaml 不符，或測試時間格式無效',
  'T-04': '執行紀錄格式錯誤：紀錄 ID（TR-*）無效或重複、測試類型或結果不在允許值、對應 TC 寫範圍或非 TC-*、執行時間格式無效',
  'T-05': '內容無效：欄位含未填佔位字，或實際結果與證據僅寫空泛字樣而無實測內容',
  'T-06': '禁止以編譯當作測試成功：測試類型、執行指令或證據僅為編譯／建置／Lint 或跳過測試',
  'T-07': '測試結果未通過或結論矛盾：沒有任何執行紀錄、測試結論非 PASS、存在未重測通過的 FAIL／NOT_RUN／BLOCKED，或摘要結論與明細矛盾',
  'T-08': 'E2E 必要測試未滿足：產品測試缺少 PASS 的 E2E 紀錄、不適用宣告缺理由或與 FS-*／前端異動矛盾，或純技術模組不適用須交 Human 確認',
  'T-09': '測試報告引用的 TC-* 在 test-cases.md 中不存在或已標 REMOVED',
  'T-10': '測試報告與測試案例／追溯紀錄不一致：已核准 TC-* 未取得 PASS，或與 traceability.md 結果矛盾',
  'T-11': '證據檔案不存在或偽造：引用的 log／圖片／報告檔不存在、為空檔、圖片格式不符、超出專案邊界、E2E 缺實體證據檔，或宣稱留存檔案卻未附檔',
  'T-12': '證據檔案清單格式或內容說明無效：缺必要欄位、對應紀錄不存在、類型與檔案不符、檔案內容說明空泛，或行內提及檔案未登錄清單',
  'T-13': '工作目錄仍有前一個 Work Item 的測試報告或證據資料夾（可封存，從 git 取回）',
  'T-14': '封存紀錄格式錯誤，或封存 Commit／記錄的檔案在 git 中找不到（無法取回）',
  'T-15': '本次 Work Item 的證據檔超過 5 MB',
};

const TR_ID_RE = /^TR-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const ANY_ID_RE = /(?<![A-Za-z0-9-])(?:REV-Q|REQ|LB|BR|VAL|Q|UI|FS|TC|AC|DEV|MIG)(?:-[A-Z0-9]+)+(?![A-Za-z0-9])/g;
const TC_RANGE_RE = /TC-[A-Z0-9]+(?:-[A-Z0-9]+)*\s*[~～]\s*TC-[A-Z0-9]+(?:-[A-Z0-9]+)*/i;
const DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const blank = v => v === '' || v === '—' || v === '-';
const naValue = v => /^(?:不適用|無|n\/a|na|—|-)$/i.test(String(v ?? '').trim());
const prefixOf = id => (id.startsWith('REV-Q-') ? 'REV-Q' : id.split('-')[0]);
const findIds = text => [...new Set(String(text ?? '').match(ANY_ID_RE) || [])];

function isValidDateTime(raw) {
  const m = DATE_TIME_RE.exec(String(raw ?? '').trim());
  if (!m) return false;
  const [, yy, mm, dd, hh, mi, ss] = m;
  const y = Number(yy), mo = Number(mm), d = Number(dd);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return false;
  if (hh !== undefined && (Number(hh) > 23 || Number(mi) > 59 || (ss !== undefined && Number(ss) > 59))) return false;
  return true;
}

export function isPlaceholder(v) {
  const s = String(v ?? '').trim();
  if (!s) return false;
  return /^(?:CHANGE_ME|TBD|TODO|待補|待填|待測|待確認|\.{3,}|…+|<[^>\n]{1,60}>|【[^】\n]{1,60}】)$/i.test(s)
    || /\bCHANGE_ME\b/.test(s);
}

const VAGUE_WORDS = new Set([
  'ok', 'pass', 'passed', 'success', 'succeeded', 'done', 'yes', 'true',
  '通過', '成功', '完成', '正常', '無誤', '沒問題', '已通過', '已測試', '測試通過', '測試成功', '測試完成',
]);

const VAGUE_FILE_WORDS = new Set([
  ...VAGUE_WORDS,
  '截圖', '圖片', '畫面截圖', '測試截圖', '執行截圖', 'log', '日誌', '執行log', '測試log',
  '紀錄', '測試紀錄', '報告', '測試報告', '附件', '檔案', '證據',
  'screenshot', 'image', 'picture', 'photo', 'report', 'file', 'attachment', 'evidence',
]);

export function isVagueEvidence(v) {
  const s = String(v ?? '').trim();
  if (!s) return true;
  const cleaned = s.replace(/[。.!！,，、;；:：()（）[\]【】\s`*_~-]/g, '').toLowerCase();
  return VAGUE_WORDS.has(cleaned);
}

export function isVagueFileDesc(desc, filePath = '') {
  const s = String(desc ?? '').trim();
  if (!s || blank(s) || isPlaceholder(s)) return true;
  const cleaned = s.replace(/[。.!！,，、;；:：()（）[\]【】\s`*_~-]/g, '').toLowerCase();
  if (!cleaned || VAGUE_FILE_WORDS.has(cleaned)) return true;
  if (filePath) {
    const base = path.basename(String(filePath).trim()).toLowerCase();
    const stem = base.replace(/\.[^.]+$/, '');
    const normBase = base.replace(/[\s._-]/g, '');
    const normStem = stem.replace(/[\s._-]/g, '');
    const normDesc = cleaned.replace(/[\s._-]/g, '');
    if (normDesc === normBase || (normStem && normDesc === normStem)) return true;
  }
  return false;
}

const EVIDENCE_EXTS = [
  'log', 'txt', 'png', 'jpe?g', 'gif', 'webp', 'bmp', 'svg', 'pdf',
  'xml', 'json', 'html?', 'csv', 'tap', 'ndjson', 'zip', 'webm', 'mp4', 'har', 'trace',
];
const EVIDENCE_EXT_RE = new RegExp(`\\.(?:${EVIDENCE_EXTS.join('|')})$`, 'i');
const INLINE_PATH_RE = new RegExp(
  `(?:^|[\\s(\`"':：，,、;；])((?:[A-Za-z]:[\\\\/]|\\/|\\.\\.?[\\\\/])?[\\w.\\-/\\\\]+\\.(?:${EVIDENCE_EXTS.join('|')}))(?=$|[\\s)\`"':：，,。.;；?!！\\]])`,
  'gi',
);
const MD_LINK_RE = /(!?)\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;

/** 從文字中擷取 Markdown 圖片／證據連結與行內提及的 log／圖片／報告檔案路徑。 */
export function extractEvidencePaths(text, {allLinks = false} = {}) {
  const found = new Set();
  const s = String(text ?? '');
  const cleanTarget = raw => raw.replace(/^<|>$/g, '').replace(/[?#].*$/, '').trim();
  for (const m of s.matchAll(MD_LINK_RE)) {
    const isImg = m[1] === '!';
    const target = cleanTarget(m[2]);
    if (!target || /^(?:https?:|mailto:|data:|#)/i.test(target)) continue;
    if (isImg || allLinks || EVIDENCE_EXT_RE.test(target)) found.add(target);
  }
  for (const m of s.matchAll(INLINE_PATH_RE)) {
    const target = cleanTarget(m[1]);
    if (target) found.add(target);
  }
  return [...found];
}

const CLAIMS_FILE_RE = /(?:截圖已留存|附截圖|詳見截圖|見截圖|已截圖|截圖保存|log\s*已留存|log\s*已保存|附\s*log|詳見\s*log|screenshot\s+(?:saved|attached|captured)|log\s+(?:saved|attached))/i;
export const claimsFileEvidence = text => CLAIMS_FILE_RE.test(String(text ?? ''));

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);
const TEXT_EVIDENCE_EXTS = new Set(['.log', '.txt', '.json', '.xml', '.csv', '.html', '.htm', '.md', '.tap', '.ndjson']);

const HEAD_BUF = Buffer.allocUnsafe(65536);
function checkFileFormat(realPath, ext, expectedKind) {
  if (expectedKind === 'IMAGE' && !IMAGE_EXTS.has(ext)) {
    return {ok: false, code: 'T-12', reason: `類型標示為 IMAGE，但「${path.basename(realPath)}」不是圖片副檔名`};
  }
  if (expectedKind === 'LOG' && IMAGE_EXTS.has(ext)) {
    return {ok: false, code: 'T-12', reason: `類型標示為 LOG，但「${path.basename(realPath)}」為圖片副檔名`};
  }
  const fd = fs.openSync(realPath, 'r');
  try {
    const buf = HEAD_BUF; // 同步讀取，共用一份緩衝區（只使用實際讀到的 n 位元組）
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const head = buf.subarray(0, n);
    if (ext === '.png') {
      const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      if (head.length < 8 || !sig.every((b, i) => head[i] === b)) {
        return {ok: false, code: 'T-11', reason: `圖片檔「${path.basename(realPath)}」標頭不是有效的 PNG（禁止以文字或其他檔案偽裝圖片）`};
      }
    } else if (ext === '.jpg' || ext === '.jpeg') {
      if (head.length < 3 || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) {
        return {ok: false, code: 'T-11', reason: `圖片檔「${path.basename(realPath)}」標頭不是有效的 JPEG`};
      }
    } else if (ext === '.gif') {
      if (head.length < 4 || head.subarray(0, 4).toString('ascii') !== 'GIF8') {
        return {ok: false, code: 'T-11', reason: `圖片檔「${path.basename(realPath)}」標頭不是有效的 GIF`};
      }
    } else if (ext === '.webp') {
      if (head.length < 12 || head.subarray(0, 4).toString('ascii') !== 'RIFF' || head.subarray(8, 12).toString('ascii') !== 'WEBP') {
        return {ok: false, code: 'T-11', reason: `圖片檔「${path.basename(realPath)}」標頭不是有效的 WEBP`};
      }
    } else if (ext === '.bmp') {
      if (head.length < 2 || head[0] !== 0x42 || head[1] !== 0x4d) {
        return {ok: false, code: 'T-11', reason: `圖片檔「${path.basename(realPath)}」標頭不是有效的 BMP`};
      }
    } else if (ext === '.svg') {
      if (!/<svg[\s>]/i.test(head.toString('utf8'))) {
        return {ok: false, code: 'T-11', reason: `圖片檔「${path.basename(realPath)}」缺少有效的 <svg> 標籤`};
      }
    } else if (ext === '.pdf') {
      if (head.subarray(0, 5).toString('ascii') !== '%PDF-') {
        return {ok: false, code: 'T-11', reason: `PDF 檔「${path.basename(realPath)}」標頭不是有效的 %PDF-`};
      }
    } else if (TEXT_EVIDENCE_EXTS.has(ext)) {
      const trimmed = head.toString('utf8').replace(/^\uFEFF/, '').trim();
      if (!trimmed || isPlaceholder(trimmed)) {
        return {ok: false, code: 'T-11', reason: `證據檔案「${path.basename(realPath)}」內容空白或僅含佔位字`};
      }
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 同一份測試報告的檢查期間共用的檔案查詢（realpath、lstat、格式檢查）。同一檔案常被證據清單與執行紀錄重複引用，
 * 而 realpathSync 每個路徑層級都要 lstat 一次；檢查期間不寫檔，結果可沿用。
 */
export function evidenceFsCache() {
  const m = new Map();
  const once = (k, fn) => {
    if (!m.has(k)) { try { m.set(k, {v: fn()}); } catch (e) { m.set(k, {e}); } }
    const r = m.get(k);
    if (r.e) throw r.e;
    return r.v;
  };
  return {
    realpath: p => once(`r\0${p}`, () => fs.realpathSync(p)),
    lstat: p => once(`l\0${p}`, () => lstatOrNone(p)),
    stat: p => once(`s\0${p}`, () => fs.statSync(p)),
    format: (real, ext, kind) => once(`f\0${real}\0${ext}\0${kind}`, () => checkFileFormat(real, ext, kind)),
  };
}
// 不存在時回傳 undefined、不建立例外物件（候選路徑多數不存在，例外的成本遠高於 lstat 本身）
const lstatOrNone = p => fs.lstatSync(p, {throwIfNoEntry: false});
const DIRECT_FS = {realpath: p => fs.realpathSync(p), lstat: lstatOrNone, stat: p => fs.statSync(p), format: checkFileFormat};

/** 驗證證據檔案是否真實存在於專案／Module 邊界內、非空檔且格式正確。fsCache：evidenceFsCache() 的結果（選填）。 */
export function verifyEvidenceFile(rawPath, {dir, project = null, expectedKind = null, track = null, fsCache = null} = {}) {
  const F = fsCache || DIRECT_FS;
  const raw = String(rawPath ?? '').trim().replace(/^`|`$/g, '');
  if (!raw) return {ok: false, code: 'T-11', reason: '證據檔案路徑不可空白'};
  if (path.isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw)) {
    return {ok: false, code: 'T-11', reason: `證據檔案不可使用絕對路徑（${raw}），請使用專案內相對路徑`};
  }
  if (raw.split(/[\\/]/).includes('..')) {
    return {ok: false, code: 'T-11', reason: `證據檔案路徑不可包含「..」（${raw}）`};
  }
  const boundary = F.realpath(project || dir);
  const roots = [dir, path.join(dir, 'verification'), ...(project ? [project] : [])];
  for (const base of roots) {
    const cand = path.resolve(base, raw);
    track?.(cand); // 報表的增量重算記錄查看過的路徑（含不存在的），檔案出現或改變時重算
    let lst;
    try { lst = F.lstat(cand); } catch { continue; }
    if (!lst) continue;
    let real;
    // 檔案本身不是 symlink 時，實際路徑＝上層資料夾的實際路徑＋檔名（上層資料夾的結果可共用）
    try { real = lst.isSymbolicLink() ? F.realpath(cand) : path.join(F.realpath(path.dirname(cand)), path.basename(cand)); }
    catch { return {ok: false, code: 'T-11', reason: `證據檔案「${raw}」是失效的 symlink`}; }
    if (real !== boundary && !real.startsWith(boundary + path.sep)) {
      return {ok: false, code: 'T-11', reason: `證據檔案「${raw}」經過 symlink 指向專案外，已拒絕`};
    }
    const st = lst.isSymbolicLink() ? F.stat(real) : lst;
    if (!st.isFile()) {
      return {ok: false, code: 'T-11', reason: `證據路徑「${raw}」不是一般檔案`};
    }
    if (st.size === 0) {
      return {ok: false, code: 'T-11', reason: `證據檔案「${raw}」為空檔（0 bytes），不得充當證據`};
    }
    const ext = path.extname(real).toLowerCase();
    const fmtErr = F.format(real, ext, expectedKind);
    if (fmtErr) return fmtErr;
    return {ok: true, realPath: real, ext};
  }
  return {ok: false, code: 'T-11', reason: `證據檔案「${raw}」不存在（不得用不存在的檔案偽裝）`};
}

const SKIP_TEST_FLAG_RE = /(?:^|\s)(?:-DskipTests(?!\s*=\s*false)|-Dmaven\.test\.skip(?!\s*=\s*false)|-x\s+test\b|--skip-tests?\b|--no-tests?\b)/i;
const MAVEN_CMD_RE = /^(?:env\s+\S+=\S+\s+)*(?:\.\/)?mvnw?(?:\.cmd)?\b/i;
const GRADLE_CMD_RE = /^(?:env\s+\S+=\S+\s+)*(?:\.\/)?gradlew?(?:\.bat)?\b/i;
const JS_PKG_BUILD_RE = /^(?:env\s+\S+=\S+\s+)*(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:build|compile|typecheck|type-check|lint|format|fmt|check)(?::[\w-]+)?(?:\s|$)/i;
const STANDALONE_BUILD_RE = /^(?:env\s+\S+=\S+\s+)*(?:(?:npx|pnpm\s+exec|bunx)\s+)?(?:tsc|vue-tsc|eslint|prettier|biome|stylelint|oxlint|vite\s+build|webpack|rollup|esbuild|tsup|swc|javac|go\s+(?:build|vet|fmt)|cargo\s+(?:build|check|clippy|fmt)|dotnet\s+(?:build|restore|clean|format)|python3?\s+-m\s+(?:py_compile|compileall|mypy|flake8|ruff)|py_compile|mypy|flake8|ruff)\b/i;

function isCompileOnlySegment(seg) {
  const s = seg.trim();
  if (!s) return false;
  if (MAVEN_CMD_RE.test(s)) {
    const hasTestGoal = /\b(?:test|verify|integration-test|failsafe:\w+|surefire:\w+)\b/i.test(s);
    const hasBuildGoal = /\b(?:compile|test-compile|validate|package|install|clean|resources)\b/i.test(s);
    return hasBuildGoal && !hasTestGoal;
  }
  if (GRADLE_CMD_RE.test(s)) {
    const hasTestTask = /\b(?:test|check|integrationTest|e2eTest|e2e|connectedCheck)\b/i.test(s);
    const hasBuildTask = /\b(?:compile\w*|assemble|classes|jar|war|clean|spotlessCheck|checkstyle\w*|pmd\w*)\b/i.test(s);
    return hasBuildTask && !hasTestTask;
  }
  if (JS_PKG_BUILD_RE.test(s) && !/\b(?:test|e2e|playwright|cypress|vitest|jest)\b/i.test(s)) return true;
  if (STANDALONE_BUILD_RE.test(s)) return true;
  if (/^(?:僅編譯|只編譯|純編譯|編譯通過|建置通過)$/i.test(s)) return true;
  return false;
}

const EXPLICIT_COMPILE_EVIDENCE_RE = /(?:僅編譯|只編譯|只有編譯|僅建置|只建置|compile[\s-]*only|build[\s-]*only|skip\s*tests?|skipTests|略過測試|跳過測試|未執行測試|未跑測試)/i;
const COMPILE_ONLY_EVIDENCE_RE = /^(?:僅|只)?(?:編譯|建置|構建|型別檢查|語法檢查|靜態檢查|build|compile|compilation|tsc|type[\s-]?check|lint(?:ing)?)\s*(?:成功|通過|完成|無誤|沒有錯誤|ok|pass(?:ed)?|succeeded|0\s*errors?)[。.!！\s]*$/i;

/** 判斷執行指令或證據是否屬於「僅編譯／建置／Lint 或跳過測試」；合法則回傳 null。 */
export function compileOnlyReason(command, evidence) {
  const cmd = String(command ?? '').trim();
  const ev = String(evidence ?? '').trim();
  if (SKIP_TEST_FLAG_RE.test(cmd)) return `執行指令含跳過測試參數（${SKIP_TEST_FLAG_RE.exec(cmd)[0].trim()}）`;
  const segs = cmd.split(/\s*(?:&&|\|\||;|\r?\n)\s*/).map(s => s.trim()).filter(Boolean);
  if (segs.length && segs.every(isCompileOnlySegment)) {
    return `執行指令僅包含編譯／建置／靜態檢查（${cmd}），未實際執行測試`;
  }
  if (EXPLICIT_COMPILE_EVIDENCE_RE.test(ev)) return `證據顯示未實際執行測試（${EXPLICIT_COMPILE_EVIDENCE_RE.exec(ev)[0]}）`;
  if (COMPILE_ONLY_EVIDENCE_RE.test(ev)) return `證據僅主張編譯／建置／靜態檢查通過（${ev}）`;
  return null;
}

function cells(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, ' ')
    .replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]*)`/g, '$1').trim());
}

function sectionTable(lines, headingRe) {
  const start = lines.findIndex(l => headingRe.test(l.trim()));
  if (start < 0) return null;
  const level = /^#+/.exec(lines[start].trim())[0].length;
  let fence = false;
  for (let i = start + 1; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (/^(```|~~~)/.test(raw)) { fence = !fence; continue; }
    if (fence) continue;
    const h = /^(#{1,6})\s/.exec(raw);
    if (h && h[1].length <= level) break;
    if (raw.startsWith('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const t = {line: start + 1, headLine: i + 1, head: cells(raw), rows: []};
      for (let j = i + 2; j < lines.length && lines[j].trim().startsWith('|'); j++) t.rows.push({line: j + 1, cells: cells(lines[j])});
      return t;
    }
  }
  return {line: start + 1, headLine: null, head: null, rows: []};
}

function mapColumns(t, fields, code, label, add) {
  const pos = {}, used = new Set();
  for (const f of fields) {
    const want = [f.name, ...f.aliases].map(norm);
    const i = t.head.findIndex((h, j) => !used.has(j) && want.includes(norm(h)));
    if (i >= 0) { pos[f.key] = i; used.add(i); }
  }
  t.head.forEach((h, j) => {
    if (!used.has(j)) add('WARN', code, t.headLine, null, `「${label}」有不認得的欄位「${h}」（此欄不會被讀取）`);
  });
  const missing = fields.filter(f => pos[f.key] === undefined).map(f => f.name);
  if (missing.length) {
    add('ERROR', code, t.headLine, null, `「${label}」缺少必要欄位：${missing.join('、')}（整張表未被讀取）`);
    return null;
  }
  return pos;
}

function normalizeE2ePolicy(raw) {
  const s = String(raw ?? '').trim();
  if (s === '必要' || /^required$/i.test(s)) return '必要';
  if (s === '不適用' || /^(?:not_applicable|not\s+applicable|n\/a|na)$/i.test(s)) return '不適用';
  return null;
}

function parseSummarySection(srcLines, add) {
  const t = sectionTable(srcLines, /^#{2,4}\s*(?:\d+\.\s*)?(測試摘要|Test Summary)(?:\s*[（(].*)?$/i);
  if (!t) {
    add('ERROR', 'T-01', null, null, '測試報告缺少「## 1. 測試摘要」章節');
    return {found: false, meta: {}, lines: {}};
  }
  if (!t.head) {
    add('ERROR', 'T-01', t.line, null, '「測試摘要」章節下沒有表格');
    return {found: true, meta: {}, lines: {}};
  }
  const keyCol = t.head.findIndex(h => /^(項目|欄位|item|field)$/i.test(norm(h)));
  const valCol = t.head.findIndex(h => /^(內容|值|content|value)$/i.test(norm(h)));
  if (keyCol < 0 || valCol < 0) {
    add('ERROR', 'T-02', t.headLine, null, '「測試摘要」表格缺少「項目」或「內容」欄');
    return {found: true, meta: {}, lines: {}};
  }
  const fieldLookup = new Map();
  for (const f of REPORT_META_FIELDS) {
    for (const alias of [f.name, ...f.aliases]) fieldLookup.set(norm(alias), f);
  }
  const meta = {}, lines = {};
  for (const r of t.rows) {
    if (r.cells.length !== t.head.length) {
      add('ERROR', 'T-02', r.line, null, `「測試摘要」這一列有 ${r.cells.length} 欄，表頭有 ${t.head.length} 欄`);
      continue;
    }
    const rawKey = r.cells[keyCol], rawVal = r.cells[valCol];
    if (blank(rawKey) && blank(rawVal)) continue;
    const f = fieldLookup.get(norm(rawKey));
    if (!f) {
      add('WARN', 'T-02', r.line, null, `「測試摘要」有不認得的項目「${rawKey}」`);
      continue;
    }
    if (f.key in meta) add('WARN', 'T-02', r.line, null, `「測試摘要」重複列出了「${f.name}」`);
    meta[f.key] = blank(rawVal) ? '' : rawVal;
    lines[f.key] = r.line;
  }
  const e2ePolicy = normalizeE2ePolicy(meta.e2e_policy);
  for (const f of REPORT_META_FIELDS) {
    if (!(f.key in meta)) {
      add('ERROR', 'T-02', t.headLine, null, `「測試摘要」缺少必要項目「${f.name}」`);
      continue;
    }
    const v = meta[f.key];
    const allowBlank = f.optionalWhenRequired && e2ePolicy === '必要';
    if (!v && !allowBlank) add('ERROR', 'T-02', lines[f.key], null, `「測試摘要」的「${f.name}」不可空白`);
    else if (v && isPlaceholder(v)) add('ERROR', 'T-05', lines[f.key], null, `「測試摘要」的「${f.name}」仍為未填佔位字「${v}」`);
  }
  if (meta.executed_at && !isPlaceholder(meta.executed_at) && !isValidDateTime(meta.executed_at)) {
    add('ERROR', 'T-03', lines.executed_at, null, `「測試時間」格式無效「${meta.executed_at}」（請填 YYYY-MM-DD 或 YYYY-MM-DD HH:mm）`);
  }
  if (meta.e2e_policy && !isPlaceholder(meta.e2e_policy) && !e2ePolicy) {
    add('ERROR', 'T-02', lines.e2e_policy, null, `「E2E 測試適用性」的值「${meta.e2e_policy}」必須是 ${E2E_POLICIES.join(' 或 ')}`);
  }
  if (meta.verdict && !isPlaceholder(meta.verdict) && !VERDICTS.includes(meta.verdict.toUpperCase())) {
    add('ERROR', 'T-07', lines.verdict, null, `「測試結論」的值「${meta.verdict}」不在允許值內：${VERDICTS.join('、')}`);
  }
  return {
    found: true,
    meta: {
      ...meta,
      e2e_policy: e2ePolicy,
      verdict: meta.verdict ? meta.verdict.toUpperCase() : '',
    },
    lines,
  };
}

function parseRunCellTcs(raw, line, id, add) {
  if (TC_RANGE_RE.test(raw)) {
    add('ERROR', 'T-04', line, id, `「對應 TC」不可寫範圍（${TC_RANGE_RE.exec(raw)[0]}），請逐一列出`);
    return [];
  }
  const ids = findIds(raw);
  const badPrefixes = ids.filter(x => prefixOf(x) !== 'TC');
  if (badPrefixes.length) {
    add('ERROR', 'T-04', line, id, `「對應 TC」只能引用 TC-*（不允許：${badPrefixes.join('、')}）`);
  }
  const tcIds = ids.filter(x => prefixOf(x) === 'TC');
  const rest = String(raw).replace(ANY_ID_RE, '').replace(/[、,，;；\s]+/g, ' ').trim();
  const isNa = naValue(raw) && !ids.length;
  if (!tcIds.length && !isNa) {
    add('ERROR', 'T-04', line, id, `「對應 TC」沒有任何有效 TC-*（若無對應案例請填「不適用」；目前：${raw}）`);
  } else if (!isNa && rest) {
    add('WARN', 'T-04', line, id, `「對應 TC」含有非識別碼文字「${rest}」`);
  }
  return tcIds;
}

function parseRunsSection(lines, add) {
  const t = sectionTable(lines, /^#{2,4}\s*(?:\d+\.\s*)?(測試執行紀錄|Test Execution Records?)(?:\s*[（(].*)?$/i);
  if (!t) {
    add('ERROR', 'T-01', null, null, '測試報告缺少「## 2. 測試執行紀錄」章節');
    return {found: false, runs: []};
  }
  if (!t.head) {
    add('ERROR', 'T-01', t.line, null, '「測試執行紀錄」章節下沒有表格');
    return {found: true, runs: []};
  }
  const pos = mapColumns(t, REPORT_RUN_FIELDS, 'T-02', '測試執行紀錄', add);
  if (!pos) return {found: true, runs: []};

  const runs = [], seenIds = new Map();
  for (const r of t.rows) {
    if (r.cells.length !== t.head.length) {
      add('ERROR', 'T-02', r.line, null, `「測試執行紀錄」這一列有 ${r.cells.length} 欄，表頭有 ${t.head.length} 欄`);
      continue;
    }
    const v = {};
    for (const f of REPORT_RUN_FIELDS) v[f.key] = r.cells[pos[f.key]];
    if (REPORT_RUN_FIELDS.every(f => blank(v[f.key]))) continue;
    const empty = REPORT_RUN_FIELDS.filter(f => blank(v[f.key])).map(f => f.name);
    if (empty.length) add('ERROR', 'T-02', r.line, null, `「測試執行紀錄」的 ${empty.join('、')} 不可空白`);

    const id = v.id;
    if (!blank(id)) {
      if (!TR_ID_RE.test(id)) add('ERROR', 'T-04', r.line, id, `紀錄 ID「${id}」格式無效（應為 TR-001 等大寫英數與 -）`);
      else if (seenIds.has(id)) add('ERROR', 'T-04', r.line, id, `紀錄 ID「${id}」重複（第一次在第 ${seenIds.get(id)} 行）`);
      else seenIds.set(id, r.line);
    }

    const typeUpper = v.type.toUpperCase();
    let typeValid = false;
    if (!blank(v.type)) {
      if (FORBIDDEN_TEST_TYPES.includes(typeUpper) || FORBIDDEN_TEST_TYPES.includes(v.type)) {
        add('ERROR', 'T-06', r.line, id || null, `測試類型不可填寫「${v.type}」：禁止以編譯、建置、Lint 或型別檢查當作測試成功`);
      } else if (!TEST_TYPES.includes(typeUpper)) {
        add('ERROR', 'T-04', r.line, id || null, `測試類型「${v.type}」不在允許值內：${TEST_TYPES.join('、')}`);
      } else {
        typeValid = true;
      }
    }

    const tcIds = blank(v.tcs) ? [] : parseRunCellTcs(v.tcs, r.line, id || null, add);

    if (!blank(v.executed_at) && !isPlaceholder(v.executed_at) && !isValidDateTime(v.executed_at)) {
      add('ERROR', 'T-04', r.line, id || null, `執行時間格式無效「${v.executed_at}」`);
    }
    for (const [k, label] of [['environment', '測試環境'], ['command', '執行指令／方式'], ['evidence', '實際結果與證據']]) {
      if (!blank(v[k]) && isPlaceholder(v[k])) {
        add('ERROR', 'T-05', r.line, id || null, `「${label}」仍為未填佔位字「${v[k]}」`);
      }
    }
    if (!blank(v.evidence) && !isPlaceholder(v.evidence) && isVagueEvidence(v.evidence)) {
      add('ERROR', 'T-05', r.line, id || null, `「實際結果與證據」過於空泛（「${v.evidence}」），請填寫具體實測輸出、筆數、狀態碼或 log 路徑`);
    }

    const compileMsg = compileOnlyReason(v.command, v.evidence);
    if (compileMsg) add('ERROR', 'T-06', r.line, id || null, compileMsg);

    const resUpper = v.result.toUpperCase();
    if (!blank(v.result) && !RUN_RESULTS.includes(resUpper)) {
      add('ERROR', 'T-04', r.line, id || null, `結果「${v.result}」不在允許值內：${RUN_RESULTS.join('、')}`);
    }

    runs.push({
      line: r.line,
      id: id || null,
      type: typeValid ? typeUpper : null,
      tcIds,
      isNaTc: naValue(v.tcs) && !tcIds.length,
      executed_at: v.executed_at,
      environment: v.environment,
      command: v.command,
      evidence: v.evidence,
      inlinePaths: extractEvidencePaths(v.evidence),
      result: RUN_RESULTS.includes(resUpper) ? resUpper : null,
      compileOnly: Boolean(compileMsg) || FORBIDDEN_TEST_TYPES.includes(typeUpper) || FORBIDDEN_TEST_TYPES.includes(v.type),
    });
  }
  return {found: true, runs};
}

function parseEvidenceSection(lines, add) {
  const t = sectionTable(lines, /^#{2,4}\s*(?:\d+\.\s*)?(證據檔案清單|Evidence Files|Test Evidence Files)(?:\s*[（(].*)?$/i);
  if (!t) return {found: false, evidences: []};
  if (!t.head) {
    add('ERROR', 'T-12', t.line, null, '「證據檔案清單」章節下沒有表格');
    return {found: true, evidences: []};
  }
  const pos = mapColumns(t, REPORT_EVIDENCE_FIELDS, 'T-12', '證據檔案清單', add);
  if (!pos) return {found: true, evidences: []};

  const evidences = [];
  for (const r of t.rows) {
    if (r.cells.length !== t.head.length) {
      add('ERROR', 'T-12', r.line, null, `「證據檔案清單」這一列有 ${r.cells.length} 欄，表頭有 ${t.head.length} 欄`);
      continue;
    }
    const v = {};
    for (const f of REPORT_EVIDENCE_FIELDS) v[f.key] = r.cells[pos[f.key]];
    if (REPORT_EVIDENCE_FIELDS.every(f => blank(v[f.key]))) continue;
    const empty = REPORT_EVIDENCE_FIELDS.filter(f => blank(v[f.key])).map(f => f.name);
    if (empty.length) add('ERROR', 'T-12', r.line, null, `「證據檔案清單」的 ${empty.join('、')} 不可空白`);

    const runIds = blank(v.run_id) ? [] : [...new Set(String(v.run_id).match(/TR-[A-Z0-9]+(?:-[A-Z0-9]+)*/g) || [])];
    if (!blank(v.run_id) && !runIds.length) {
      add('ERROR', 'T-12', r.line, null, `「對應紀錄」沒有有效的 TR-* 識別碼（目前：${v.run_id}）`);
    }
    const kindUpper = v.kind.toUpperCase();
    let kindValid = false;
    if (!blank(v.kind)) {
      if (!EVIDENCE_TYPES.includes(kindUpper)) {
        add('ERROR', 'T-12', r.line, runIds[0] || null, `證據類型「${v.kind}」不在允許值內：${EVIDENCE_TYPES.join('、')}`);
      } else kindValid = true;
    }
    const rawPath = extractEvidencePaths(v.path, {allLinks: true})[0] || v.path;
    if (!blank(v.path) && isPlaceholder(v.path)) {
      add('ERROR', 'T-12', r.line, runIds[0] || null, `「檔案路徑」仍為未填佔位字「${v.path}」`);
    }
    if (!blank(v.desc) && isVagueFileDesc(v.desc, rawPath)) {
      add('ERROR', 'T-12', r.line, runIds[0] || null, `「檔案內容說明」不可空白、僅重複檔名或只寫空泛字詞（目前：${v.desc}）`);
    }
    evidences.push({
      line: r.line,
      runIds,
      kind: kindValid ? kindUpper : null,
      path: blank(rawPath) ? '' : rawPath,
      desc: v.desc,
    });
  }
  return {found: true, evidences};
}

function collectMarkdownLinkPaths(rawLines) {
  const out = [];
  let fence = false, inEvidenceSec = false;
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; continue; }
    if (fence) continue;
    if (/^#{1,6}\s/.test(raw)) {
      inEvidenceSec = /^#{2,4}\s*(?:\d+\.\s*)?(證據檔案清單|Evidence Files|Test Evidence Files)/i.test(raw.trim());
      continue;
    }
    if (inEvidenceSec) continue;
    for (const p of extractEvidencePaths(raw)) out.push({line: i + 1, path: p});
  }
  return out;
}

/** 解析單一測試報告 Markdown（不依賴 manifest 與其他檔案）。 */
export function parseTestReport(md) {
  const problems = [];
  const add = (level, code, line, id, message) => problems.push({level, code, line: line ?? null, id: id ?? null, message});
  const cleaned = String(md).replace(/^\uFEFF/, '');
  const rawLines = cleaned.split(/\r?\n/);
  const lines = cleaned.includes('<!--') ? cleaned.replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, '')).split(/\r?\n/) : rawLines;
  const summary = parseSummarySection(lines, add);
  const runs = parseRunsSection(lines, add);
  const ev = parseEvidenceSection(lines, add);
  const inlineLinks = collectMarkdownLinkPaths(rawLines);
  return {
    summaryFound: summary.found,
    runsFound: runs.found,
    evidenceSectionFound: ev.found,
    meta: summary.meta,
    metaLines: summary.lines,
    runs: runs.runs,
    evidences: ev.evidences,
    inlineLinks,
    problems,
  };
}

function resolveLatestResults(runs) {
  const byTcType = new Map();
  const byTcOverall = new Map();
  const naByType = new Map();
  for (const r of runs) {
    if (!r.result) continue;
    const effectiveResult = r.compileOnly ? 'INVALID' : r.result;
    if (r.tcIds.length) {
      for (const tc of r.tcIds) {
        const key = `${tc}\u0001${r.type || ''}`;
        byTcType.set(key, {tc, type: r.type, result: effectiveResult, rawResult: r.result, line: r.line, id: r.id, compileOnly: r.compileOnly});
        byTcOverall.set(tc, {result: effectiveResult, rawResult: r.result, line: r.line, id: r.id, compileOnly: r.compileOnly});
      }
    } else if (r.isNaTc && r.type) {
      naByType.set(r.type, {type: r.type, result: effectiveResult, rawResult: r.result, line: r.line, id: r.id, compileOnly: r.compileOnly});
    }
  }
  return {byTcType, byTcOverall, naByType};
}

function checkReportEvidenceFiles({dir, project, parsed, add, track = null}) {
  const {runs, evidences, inlineLinks, evidenceSectionFound} = parsed;
  const fsCache = evidenceFsCache();
  const runIdSet = new Set(runs.map(r => r.id).filter(Boolean));
  const verifiedByRealPath = new Map(); // realPath -> {kind, runIds}
  const verifiedKindsByRun = new Map(); // runId -> Set<kind>

  for (const ev of evidences) {
    for (const rid of ev.runIds) {
      if (!runIdSet.has(rid)) add('ERROR', 'T-12', ev.line, rid, `「證據檔案清單」引用的紀錄 ${rid} 在「測試執行紀錄」中不存在`);
    }
    if (!ev.path || isPlaceholder(ev.path)) continue;
    const vr = verifyEvidenceFile(ev.path, {dir, project, expectedKind: ev.kind, track, fsCache});
    if (!vr.ok) {
      add('ERROR', vr.code, ev.line, ev.runIds[0] || null, vr.reason);
      continue;
    }
    verifiedByRealPath.set(vr.realPath, ev);
    for (const rid of ev.runIds) {
      if (!verifiedKindsByRun.has(rid)) verifiedKindsByRun.set(rid, new Set());
      verifiedKindsByRun.get(rid).add(ev.kind || 'OTHER');
    }
  }

  // 檢查報告中所有行內路徑／Markdown 連結（含測試執行紀錄）：必須實體存在且須登錄於「證據檔案清單」
  const seenInline = new Set();
  const checkInline = (rawPath, line, runId) => {
    const k = `${line}|${rawPath}`;
    if (seenInline.has(k)) return;
    seenInline.add(k);
    const vr = verifyEvidenceFile(rawPath, {dir, project, track, fsCache});
    if (!vr.ok) {
      add('ERROR', vr.code, line, runId || null, vr.reason);
      return;
    }
    if (!verifiedByRealPath.has(vr.realPath)) {
      add('ERROR', 'T-12', line, runId || null, `報告引用了檔案「${rawPath}」，但未登錄於「## 3. 證據檔案清單」並填寫檔案內容說明`);
    }
  };
  for (const r of runs) for (const p of r.inlinePaths) checkInline(p, r.line, r.id);
  for (const il of inlineLinks) checkInline(il.path, il.line, null);

  // 檢查宣稱留存截圖／log 卻無檔案，以及 E2E PASS 紀錄必須有實體證據檔
  const ALLOWED_E2E_KINDS = new Set(['LOG', 'IMAGE', 'REPORT']);
  let missingEvidenceSectionWarned = false;
  const ensureEvidenceSectionMsg = (line, rid) => {
    if (!evidenceSectionFound && !missingEvidenceSectionWarned) {
      missingEvidenceSectionWarned = true;
      add('ERROR', 'T-11', line, rid, '測試報告缺少「## 3. 證據檔案清單」章節，無法確認實測 log 或截圖檔案存在與內容說明');
    }
  };
  for (const r of runs) {
    const kinds = verifiedKindsByRun.get(r.id);
    if (claimsFileEvidence(r.evidence) && (!kinds || !kinds.size)) {
      ensureEvidenceSectionMsg(r.line, r.id);
      add('ERROR', 'T-11', r.line, r.id, `${r.id || '測試紀錄'} 宣稱留存 log 或圖片證據，但未於「證據檔案清單」提供實際存在的檔案`);
    }
    if (r.type === 'E2E' && r.result === 'PASS' && !r.compileOnly) {
      const hasE2eFile = kinds && [...kinds].some(k => ALLOWED_E2E_KINDS.has(k));
      if (!hasE2eFile) {
        ensureEvidenceSectionMsg(r.line, r.id);
        add('ERROR', 'T-11', r.line, r.id, `E2E 測試通過紀錄（${r.id || `第 ${r.line} 行`}）缺少實體證據檔案；請於「證據檔案清單」附上實際存在的 log、截圖或測試報告檔並說明內容`);
      }
    }
  }
}

/**
 * module-check 用：檢查本 Module 的測試報告與 E2E 驗證（T-01～T-12 與 G-14）。
 */
export function testReportChecks({dir, project = null, manifest, defs, rowsBy, gate = false, track = null}) {
  const wiId = manifest?.work_item?.id ?? null;
  const rel = reportFileFor(wiId);
  const execStatus = manifest?.status?.verification?.execution;
  const executionDone = ['done', 'passed'].includes(execStatus);
  const executionNa = execStatus === 'not_applicable';

  const liveTcs = [...defs].filter(([id, d]) => prefixOf(id) === 'TC' && !d.removed).map(([id, d]) => ({id, status: d.status}));
  const goodTcs = liveTcs.filter(t => ['APPROVED', 'VERIFIED'].includes(t.status)).map(t => t.id);
  const liveFs = [...defs].filter(([id, d]) => prefixOf(id) === 'FS' && !d.removed).map(([id]) => id);

  const findings = [];
  const add = (level, code, line, id, message) => findings.push({level, code, file: rel || 'verification/', line: line ?? null, id: id ?? null, message});

  const fullPath = rel ? path.join(dir, rel) : null;
  const exists = Boolean(fullPath && fs.existsSync(fullPath));

  if (!exists) {
    if (executionNa && !liveTcs.length) {
      return {
        findings,
        gate: gate ? {id: 'G-14', name: '測試報告與 E2E 驗證', state: 'NOT_APPLICABLE', reasons: ['status.verification.execution 為 not_applicable 且沒有任何有效 Test Case（僅純文件變更可由 Human 標示）']} : null,
      };
    }
    if (!gate && !executionDone) {
      return {findings: [], gate: null};
    }
    const msg = rel ? `缺少本次 Work Item 的測試報告紀錄：${rel}` : 'manifest.yaml 缺少 work_item.id，無法確認測試報告紀錄檔案';
    add('ERROR', 'T-01', null, null, msg);
    return {
      findings,
      gate: gate ? {id: 'G-14', name: '測試報告與 E2E 驗證', state: 'BLOCKED', reasons: [msg]} : null,
    };
  }

  const parsed = parseTestReport(fs.readFileSync(fullPath, 'utf8'));
  for (const p of parsed.problems) add(p.level, p.code, p.line, p.id, p.message);

  const {meta, metaLines, runs} = parsed;

  // T-03：Module 與 Work Item 比對
  const modId = manifest?.module?.id;
  if (modId && meta.module && !isPlaceholder(meta.module)) {
    const gotMod = meta.module.trim().split(/[\s（(]/)[0];
    if (gotMod !== String(modId)) add('ERROR', 'T-03', metaLines.module, null, `測試摘要的 Module「${meta.module}」與 manifest.yaml 的 module.id（${modId}）不符`);
  }
  if (wiId && meta.work_item && !isPlaceholder(meta.work_item)) {
    const gotWi = meta.work_item.trim().split(/[\s（(]/)[0];
    if (gotWi !== String(wiId)) add('ERROR', 'T-03', metaLines.work_item, null, `測試摘要的 Work Item「${meta.work_item}」與 manifest.yaml 的 work_item.id（${wiId}）不符`);
  }

  // T-07：執行結果與結論一致性（允許重測：同一 TC＋測試類型或同類型不適用列，以最後一筆為準）
  const {byTcType, byTcOverall, naByType} = resolveLatestResults(runs);
  if (parsed.runsFound && !runs.length) {
    add('ERROR', 'T-07', null, null, '測試報告沒有任何測試執行紀錄（必須有實際執行的測試紀錄才能結案）');
  }
  if (meta.verdict && VERDICTS.includes(meta.verdict) && meta.verdict !== 'PASS') {
    add('ERROR', 'T-07', metaLines.verdict, null, `測試報告結論為 ${meta.verdict}，必須重測至全部 PASS 後才可結案`);
  }
  const unresolvedFails = [];
  for (const entry of byTcType.values()) {
    if (!entry.compileOnly && entry.result !== 'PASS') unresolvedFails.push(`${entry.tc}（${entry.type || '未指定'}：${entry.result}）`);
  }
  for (const entry of naByType.values()) {
    if (!entry.compileOnly && entry.result !== 'PASS') unresolvedFails.push(`${entry.id || entry.type}（${entry.type}：${entry.result}）`);
  }
  if (unresolvedFails.length) {
    add('ERROR', 'T-07', null, null, `以下測試紀錄尚未重測通過：${unresolvedFails.join('、')}`);
  }

  // T-08：E2E 必要測試規則
  const hasPassE2e = runs.some(r => r.type === 'E2E' && r.result === 'PASS' && !r.compileOnly)
    && ![...byTcType.values(), ...naByType.values()].some(e => e.type === 'E2E' && !e.compileOnly && e.result !== 'PASS');
  const hasUiScope = liveFs.length > 0 || manifest?.impact?.ui === true || ['done', 'passed'].includes(manifest?.status?.development?.frontend);
  if (meta.e2e_policy === '不適用') {
    if (hasUiScope) {
      add('ERROR', 'T-08', metaLines.e2e_policy, null, 'Module 包含 Functional Scenario（FS-*）或前端／UI 異動，屬產品功能測試，E2E 測試適用性不可標示為「不適用」');
    } else if (!meta.e2e_reason || naValue(meta.e2e_reason) || isPlaceholder(meta.e2e_reason)) {
      add('ERROR', 'T-08', metaLines.e2e_reason ?? metaLines.e2e_policy, null, 'E2E 測試標示「不適用」時，「E2E 不適用理由」必須填寫具體理由');
    } else {
      add('WARN', 'T-08', metaLines.e2e_policy, null, `純技術／非 UI 模組標示 E2E 測試「不適用」（理由：${meta.e2e_reason}），結案時須交 Human 確認`);
    }
  } else if (meta.e2e_policy === '必要' && !hasPassE2e) {
    add('ERROR', 'T-08', metaLines.e2e_policy, null, '產品測試必須包含實際執行且通過的 E2E 測試紀錄（測試類型為 E2E、結果為 PASS）');
  }

  // T-09：引用的 TC-* 必須存在於 test-cases.md 且未 REMOVED
  const reportedMissing = new Set();
  for (const r of runs) {
    for (const tc of r.tcIds) {
      if (reportedMissing.has(tc)) continue;
      const d = defs.get(tc);
      if (!d) { reportedMissing.add(tc); add('ERROR', 'T-09', r.line, tc, `測試報告引用的 ${tc} 在 verification/test-cases.md 中不存在`); }
      else if (d.removed) { reportedMissing.add(tc); add('ERROR', 'T-09', r.line, tc, `測試報告引用的 ${tc} 已標為 REMOVED`); }
    }
  }

  // T-10：已核准 TC-* 覆蓋與 traceability.md 一致性
  const uncoveredTc = [], failedTc = [];
  for (const tc of goodTcs) {
    const latest = byTcOverall.get(tc);
    if (!latest) uncoveredTc.push(tc);
    else if (latest.result !== 'PASS') failedTc.push(tc);
  }
  if (uncoveredTc.length) add('ERROR', 'T-10', null, null, `以下已核准 Test Case 尚未納入測試報告：${uncoveredTc.join('、')}`);
  if (failedTc.length) add('ERROR', 'T-10', null, null, `以下已核准 Test Case 在測試報告中未通過有效測試：${failedTc.join('、')}`);

  const tracePassMismatch = new Set();
  for (const row of rowsBy?.Traceability || []) {
    if (row.vals?.result !== 'PASS') continue;
    for (const tc of row.vals?.test || []) {
      const latest = byTcOverall.get(tc);
      if (!latest || latest.result !== 'PASS') tracePassMismatch.add(tc);
    }
  }
  for (const tc of tracePassMismatch) {
    add('ERROR', 'T-10', null, tc, `${tc} 在 verification/traceability.md 標為 PASS，但測試報告中沒有有效的 PASS 紀錄`);
  }

  // T-11／T-12：證據檔案存在性、格式防偽裝與檔案內容說明
  checkReportEvidenceFiles({dir, project, parsed, add, track});

  if (!gate) return {findings, gate: null};

  const errFindings = findings.filter(f => f.level === 'ERROR');
  const humanWarns = findings.filter(f => f.level === 'WARN' && f.code === 'T-08');
  if (errFindings.length) {
    const codes = [...new Set(errFindings.map(f => f.code))];
    return {
      findings,
      gate: {id: 'G-14', name: '測試報告與 E2E 驗證', state: 'BLOCKED', reasons: [`有 ${errFindings.length} 個錯誤（${codes.join('、')}）：${errFindings.slice(0, 5).map(f => f.message).join('；')}`]},
    };
  }
  if (humanWarns.length) {
    return {
      findings,
      gate: {id: 'G-14', name: '測試報告與 E2E 驗證', state: 'HUMAN', reasons: humanWarns.map(f => f.message)},
    };
  }
  const e2eSummary = hasPassE2e ? '（含 E2E 實測通過）' : '';
  return {
    findings,
    gate: {id: 'G-14', name: '測試報告與 E2E 驗證', state: 'PASS', reasons: [`${rel} 已通過檢核，共 ${runs.length} 筆有效執行紀錄${e2eSummary}`]},
  };
}
