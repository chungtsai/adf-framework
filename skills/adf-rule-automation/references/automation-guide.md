# 規則自動化參考指引（L1～L4 分級、腳本契約與 CI `--gate` 範本）

本檔供 `adf-rule-automation` 進入規則分級與落地實作（Mode A）時按需讀取。Hook 登記格式、插入點與檢查代碼以單一來源 `core/module-format.md` 第 8 節為準。

---

## 1. 可自動化分級矩陣（L1～L4）

| 等級 | 判定特徵 | 常見案例（`DEV-*`／`MIG-*`／專案限制） | 建議落地方式 |
|---|---|---|---|
| **L1 既有 Lint／SAST 包裝** | 專案既有的編譯器、Linter 或靜態掃描工具已具備對應規則（或設定即支援） | ESLint（禁 `eval`/`dangerouslySetInnerHTML`）、TypeScript strict、Checkstyle（命名／import 限制）、SpotBugs／PMD、Semgrep、Ruff | 優先開啟或補強該工具設定檔，再寫薄層包裝腳本接入 `standards/hooks.md` 與 CI，不重複造輪子 |
| **L2 輕量靜態掃描（`.mjs`）** | 純文字、XML、YAML、設定檔、命名規範或明確禁用 API／寫法可 100% 機械判定且低誤報 | MyBatis Mapper 禁 `${}`（`DEV-SEC-SQL-001-R3`）、禁硬編碼特定舊 API／民國年固定字串、檔名與目錄約定、設定檔必要鍵檢查 | 撰寫跨平台零相依 `tools/adf/hooks/<name>.mjs`，支援 `ADF_CHANGED_FILES` 與 `ADF-ALLOW <RULE-ID>` 白名單註解 |
| **L3 編譯／AST／測試層** | 需要語法樹、編譯後 bytecode、架構依賴分析或自動化測試案例驗證 | ArchUnit 分層相依、ASM bytecode 掃描、MIG 轉換函式邊界單元測試（如 `MIG-DATE-001` 閏年／兩位數民國年轉換） | 包裝專案建置或測試指令（跨平台 `.mjs` 或 `.bat` + `.sh` 雙份）；耗時較長者掛 `before:completion` |
| **L4 語意／人工判斷** | 依賴業務脈絡、資料歸屬、授權設計、UX 取捨或跨團隊簽核 | 資料範圍控管（`DEV-SEC-DATA-001`）、業務等價判斷、DBA 索引審查、複雜效能取捨 | **禁止硬寫高誤報 Regex**；必要時改建「流程型 Hook」（無指令，僅 `standards/hooks/<name>.md`），其餘維持 Code Review 與測試 |

---

## 2. 建議插入點與必要性

對齊 `core/module-format.md` 第 8.2 節插入點清單：

| 規則類型 | 建議插入點 | 預設必要性建議 |
|---|---|---|
| 後端程式、SQL、DAO、API 安全規則 | `after:development.backend` | L1／L2 低誤報且對應 `REQUIRED` 規範建議 `Y`；試行期先設 `N` |
| 前端元件、XSS、表單／樣式規則 | `after:development.frontend` | 同上 |
| 設計文件檢查、DBA／架構流程審查 | `before:design` 或 `after:design` | 流程型通常先設 `N`，高風險專案可由 Human 改 `Y` |
| 規格文件／命名約定 | `after:specification` | 視規範嚴格度 |
| MIG 轉換函式或比對前置規則 | `after:development.backend`、`after:development.frontend` 或 `after:normalization` | 視工具執行時間 |
| 全量編譯、SAST、ArchUnit、完整測試套件 | `before:completion` | 建議 `Y`（避免每個開發小步驟卡頓，結案與 CI 必跑） |

---

## 3. 指令型腳本安全與跨平台契約

### 3.1 必須遵守的安全與介面規則
- **只讀安全**：除 `process.env.ADF_RESULT` 外不修改專案任何檔案；不連網；不下載外部程式。
- **路徑防逃逸**：以 `fs.realpathSync` 驗證所有讀取路徑位於 `ADF_PROJECT` 根目錄內，拒絕 `..` 與指向專案外的 symlink。
- **增量優先**：若 `process.env.ADF_CHANGED_FILES` 存在且非空，優先僅檢查異動清單內的目標檔案；未提供時才掃描參數指定目錄（方便全量或獨立 CI 執行）。
- **結束代碼**：`0` 通過、`1` 違規、`2` 工具錯誤（參數非法、必要工具缺失、路徑逃逸）。
- **結果 JSON（format 1）**：寫入 `ADF_RESULT`：
  ```json
  {
    "format": 1,
    "summary": "掃描 N 個檔案，發現 M 個違規",
    "findings": [
      {"rule": "DEV-XXX-001-R1", "file": "src/path/File.java", "line": 42, "message": "具體違規與修正建議"}
    ]
  }
  ```
- **行內白名單約定**：需要支援白名單例外的 L2 腳本，統一辨識同一行或上一行的 `ADF-ALLOW <RULE-ID>` 註解，並在流程檔註明核准條件。

### 3.2 跨平台策略（避免 Linux CI 觸發 `H-10`）
1. **優先 `.mjs`（強烈建議）**：ADF 本身需要 Node >= 18，只填 `hooks.md` 的「指令」欄，Windows 與 Linux／macOS 執行同一支程式。
2. **包裝現有 CLI 工具（如 `npm`、`mvn`、`eslint`）**：
   - 可用 `.mjs` 透過 `spawnSync` 呼叫（注意 Windows 上 `npm`/`mvn` 可使用 `process.platform === 'win32' ? 'npm.cmd' : 'npm'`，不經未過濾 shell 字串，並加上 `windowsHide: true` 避免彈出主控台視窗）。
   - 或採 `.bat`（Windows 指令）＋ `.sh`（Unix 指令）雙份薄包裝：判斷邏輯留在跨平台程式內，`.bat` 嚴格只用 ASCII 且 CRLF、結尾加 `exit /b %ERRORLEVEL%`。
3. 若使用 `.bat`／`.sh`，檢查專案 `.gitattributes` 是否包含：
   ```gitattributes
   *.bat text eol=crlf
   *.cmd text eol=crlf
   *.sh text eol=lf
   ```

### 3.3 `.mjs` 腳本骨架（參照官方範例 `mybatis-dollar.mjs`）

```javascript
#!/usr/bin/env node
// ADF Hook HK-<NAME>-01：<一句話說明>（<RULE-ID>）。
// 結束代碼：0 通過、1 違規、2 工具錯誤。
import fs from 'node:fs';
import path from 'node:path';

const HOOK = 'HK-<NAME>-01';
const RULE = '<DEV-OR-MIG-ID>-R1';
const ALLOW = `ADF-ALLOW ${RULE}`;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'target', 'build', 'dist', '.adf']);

function toolError(msg) { console.error(`[${HOOK}] ${msg}`); process.exit(2); }

const root = fs.realpathSync(process.env.ADF_PROJECT || process.cwd());
const inside = p => {
  const rel = path.relative(root, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

function collectTargets(exts) {
  const listFile = process.env.ADF_CHANGED_FILES;
  const listed = listFile && fs.existsSync(listFile)
    ? fs.readFileSync(listFile, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    : null;
  if (listed && listed.length) {
    return listed.filter(f => exts.some(e => f.toLowerCase().endsWith(e))).map(f => path.resolve(root, f));
  }
  const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ['src'];
  const out = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, {withFileTypes: true})) {
      if (e.isSymbolicLink()) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full); }
      else if (e.isFile() && exts.some(ext => e.name.toLowerCase().endsWith(ext))) out.push(full);
    }
  };
  for (const d of dirs) {
    const full = path.resolve(root, d);
    if (!inside(full)) toolError(`掃描目錄必須在專案內：${d}`);
    if (fs.existsSync(full)) walk(full);
  }
  return out;
}
```

### 3.4 流程檔範本（`standards/hooks/<name>.md`）

```markdown
---
hook: HK-<NAME>-01
---
# <檢查名稱>

## 前置條件
- <例如：Node >= 18，或已安裝專案相依／執行 mvn compile>

## 失敗時怎麼處理
- 依 `findings` 的 `rule` 讀取對應規範原文，修正程式碼後重新執行 `hooks.mjs run`。
- 屬於規範明確允許的例外時，於同一行或上一行加上 `ADF-ALLOW <RULE-ID>` 並註明理由。
- 確認為工具誤判時，不得修改腳本或停用 Hook；改於紀錄標 `WAIVED` 並由 Human 核准。

## 證據
- 由 `hooks.mjs` 自動寫入 `verification/hooks.md` 與 `.adf/hook-logs/<work_item>/HK-<NAME>-01.log`。
```

---

## 4. 乾跑驗證檢查表

新腳本建立後，必須在暫存目錄或專案安全樣本上確認三種結果（完畢後清理暫存檔）：
1. **合法樣本** → exit `0`、`findings` 為空陣列。
2. **違規樣本** → exit `1`、`ADF_RESULT` 為合法 JSON 且 `format === 1`、`findings[].rule` 對應實際存在的規範子項、`file` 為相對專案根目錄的 POSIX 路徑。
3. **異常情境**（例如傳入 `../outside` 或缺少必要工具）→ exit `2`。

---

## 5. CI `--gate` 與 `CODEOWNERS` 防繞過範本

### 5.1 GitHub Actions（`.github/workflows/adf-hooks.yml`）

```yaml
name: ADF Gate & Hooks
on:
  pull_request:
    branches: [main]

jobs:
  adf-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      # 依專案技術棧補充（例如 Java 專案加 actions/setup-java）
      - name: 下載固定版本的 ADF 工具並對異動 Module 執行 --gate
        run: |
          set -euo pipefail
          ADF_REF=$(node -e "const l=JSON.parse(require('fs').readFileSync('skills-lock.json','utf8')); const s=l.skills?.['adf-project-install']||Object.values(l.skills||{})[0]; console.log(s?.ref||'');")
          if [ -z "${ADF_REF}" ]; then echo "找不到 skills-lock.json 的 ref" >&2; exit 2; fi
          git clone --depth 1 --branch "${ADF_REF}" https://github.com/chungtsai/adf-framework.git /tmp/adf-tool
          BASE=$(git merge-base "origin/${GITHUB_BASE_REF}" HEAD)
          MODS=$(git diff --name-only "${BASE}" HEAD -- modules/ | cut -d/ -f1-2 | sort -u)
          for m in ${MODS}; do
            if [ -f "${m}/manifest.yaml" ]; then
              echo "=== Checking ${m} ==="
              node /tmp/adf-tool/skills/adf-project-install/scripts/module-check.mjs "${m}" --gate
            fi
          done
```

### 5.2 GitLab CI（`.gitlab-ci.yml` 片段）

```yaml
adf-gate:
  image: node:20
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  script:
    - ADF_REF=$(node -e "const l=JSON.parse(require('fs').readFileSync('skills-lock.json','utf8')); const s=l.skills?.['adf-project-install']||Object.values(l.skills||{})[0]; console.log(s?.ref||'');")
    - git clone --depth 1 --branch "${ADF_REF}" https://github.com/chungtsai/adf-framework.git /tmp/adf-tool
    - git fetch origin "${CI_MERGE_REQUEST_TARGET_BRANCH_NAME}"
    - BASE=$(git merge-base "origin/${CI_MERGE_REQUEST_TARGET_BRANCH_NAME}" HEAD)
    - |
      for m in $(git diff --name-only "${BASE}" HEAD -- modules/ | cut -d/ -f1-2 | sort -u); do
        [ -f "${m}/manifest.yaml" ] && node /tmp/adf-tool/skills/adf-project-install/scripts/module-check.mjs "${m}" --gate
      done
```

### 5.3 `.github/CODEOWNERS` 保護範圍

```text
# 防止未經審查修改規範、Hook 登記、檢查腳本或 ADF 版本鎖定
/standards/hooks.md   @your-team/maintainers
/standards/hooks/     @your-team/maintainers
/tools/adf/hooks/     @your-team/maintainers
/skills-lock.json     @your-team/maintainers
```
