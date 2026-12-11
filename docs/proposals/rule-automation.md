# 提案：規則自動化與標準盤點（`adf-rule-automation` 與 `rule-inventory.mjs`）

> 狀態：**已實作（納入 v5.9.0，自 `v5.9.0-beta.3` 起）**。實作為 `skills/adf-rule-automation/SKILL.md`、`skills/adf-rule-automation/references/automation-guide.md`、`skills/adf-project-install/scripts/rule-inventory.mjs`、`tests/rule-inventory.test.mjs`，工具規格同步於 `core/module-format.md` 第 8.7 節；本文件保留為設計紀錄。
>
> 已確認決定：
> 1. Skill 命名：`adf-rule-automation`。
> 2. Hook 涵蓋範圍：以 ADF `standards/hooks.md` + CI `--gate` 為主（不納入 Git Hook／Agent Lifecycle Hook 為預設範圍）。
> 3. 無明確方向時的「抽標準」邊界：只產出候選標準清單與證據，由 Human 勾選後交由 `adf-standard-authoring`／`adf-migration-rule-authoring` 建立規範檔（方案 1）。
> 4. 盤點方式：新增小型 Node 唯讀盤點腳本 `rule-inventory.mjs`（比照 `standards-impact.mjs`），由程式計算覆蓋事實與索引，再由 AI 進行語意歸納與實作轉譯。

---

## 0. 目的與範圍

v5.8.0 已建立專案自訂 Hook（`standards/hooks.md`、`hooks.mjs`、`H-01～H-12`、`G-13`）與規範漂移分析（`standards-impact.mjs`），但團隊導入時仍有兩個實務斷層：

1. **規範與限制難以落地為機械檢查**：專案在 `standards/` 撰寫了多份 `DEV-*`、`MIG-*`（或有既有的開發規範限制），目前仍主要仰賴 AI 閱讀 Markdown 與人工 Code Review 遵守。團隊缺少系統性流程來判斷「哪些子規則能轉成 CLI／Lint／CI 檢查、該複用現有工具還是寫輕量腳本、應掛在哪個 ADF 插入點、如何符合跨平台與防繞過規格」。
2. **尚未收斂標準時不知從何盤點**：導入初期或累積多個 Module 後，團隊未必能指出明確要自動化的規範，需要能盤點目前專案的既有規範、跨 Module 需求與規則（`REQ-*`／`BR-*`／`VAL-*`／`Q-*`／`UI-*`／`LB-*`／單模組 `MIG-*`）以及既有建置／Lint 工具，抽出「可升格為標準（`DEV-*`／`MIG-*`）」或「可掛上 CLI／Hook／CI」的候選項目供選擇。

### 0.1 設計原則

1. **工具算事實、AI 做判斷、Human 做決策**：覆蓋矩陣、檔案與工具偵測、跨 Module 規則索引由 `rule-inventory.mjs` 確定性產出；規則可自動化分級與語意聚合由 AI 執行；抽標準與啟用 Hook 一律由 Human 確認。
2. **單一來源（Single Source of Truth）**：
   - 盤點工具直接匯入 `standards-impact.mjs`（`readStandards`）、`hooks.mjs`（`loadHooks`、`STAGES`、`POSITIONS`）與 `module-check.mjs`（`tables`、`parseYaml`），不重複實作解析邏輯。
   - 檢查規則本身只寫成一份 CLI 腳本或專案既有工具設定，由 ADF `standards/hooks.md` 與 CI `--gate` 共用同一入口。
3. **預設安全停用（Fail-Safe）**：新建立的 `standards/hooks.md` 一律為 `status: DRAFT`、新 Hook「啟用」一律為 `N`；絕不由 AI 自動改為 `APPROVED` 或啟用。
4. **職責分離、不取代 Authoring**：本 Skill 不建立或修改 `standards/development/`、`standards/migration/` 規範檔；盤點出的候選標準整理成證據摘要，交由 `adf-standard-authoring` 或 `adf-migration-rule-authoring` 處理（維持升版與影響分析的單一入口）。
5. **嚴禁繞過既有治理**：本 Skill 是 Project-level 治理工具，嚴禁在單一 Module 開發、測試或結案預檢受阻時被用來修改、停用或弱化既有 Hook。
6. **誠實標示不可機械化（反誤報原則）**：牽涉業務語意、權限或資料範圍的規則明確標示為 L4（不硬寫高誤報 Regex），改以流程型 Hook 或審查／測試處理。

---

## 1. 整體架構

### 1.1 元件配置

| 元件 | 位置 | 性質 | 用途 |
|---|---|---|---|
| Skill 本體 | `skills/adf-rule-automation/SKILL.md` | Model-invoked Skill | 雙模式流程（有方向直接轉譯／無方向先盤點給選）與安全護欄 |
| 漸進式參考 | `skills/adf-rule-automation/references/automation-guide.md` | 內部參考（按需讀取） | L1～L4 分級判準、插入點建議表、CLI 腳本安全範本、CI `--gate` 整合範本 |
| 盤點工具 | `skills/adf-project-install/scripts/rule-inventory.mjs` | Node 唯讀腳本（無外部相依） | 掃描 `standards/`、`standards/hooks.md`、`modules/*` 與專案技術棧／CI，輸出結構化事實 |
| 測試 | `tests/rule-inventory.test.mjs` | 離線單元測試 | 涵蓋覆蓋矩陣、Module 索引、工具偵測、跨平台風險與邊界條件 |

### 1.2 與現有 ADF 元件的協作關係

```
                    ┌── 既有 standards/DEV-*、MIG-*、hooks.md
                    ├── 既有 modules/*/spec/*、analysis/*
專案檔案 ──────────┼── 技術棧設定（package.json、pom.xml、workflows 等）
                    │
                    ▼
          rule-inventory.mjs（唯讀，確定性掃描）
                    │  --json / 文字摘要
                    ▼
          adf-rule-automation（Skill）
           ├── [Mode B 無明確方向] 盤點報告 → 候選清單 → Human 勾選
           │      ├── 勾選「抽標準」 ──► 交接 adf-standard-authoring / adf-migration-rule-authoring
           │      └── 勾選「自動化」 ──► 進入 Mode A
           └── [Mode A 指定規則/工具] 可自動化分級（L1～L4）
                  ├── L1/L2/L3：CLI 腳本（tools/adf/hooks/*）+ 流程檔 + hooks.md（DRAFT/啟用 N）+ CI --gate 範本
                  └── L4：流程型 Hook（standards/hooks/<name>.md）或建議留作審查／測試
                    │
                    ▼（Human 審查腳本、啟用、改 APPROVED）
          hooks.mjs run（各 Stage） ──► module-check.mjs --gate（G-13） ──► CI 強制把關
```

---

## 2. 雙模式流程設計（`adf-rule-automation`）

### 2.1 入口分支判斷

- **Mode A（指定方向）**：使用者指定了特定規範 ID（如 `DEV-SEC-SQL-001`、`MIG-DATE-001`）、特定限制條文、或既有檢查指令／工具（如 Checkstyle、ESLint、公司掃描腳本），要求轉為 CLI／CI 與 ADF Hook。
- **Mode B（無明確方向）**：使用者未指定明確對象（例如「幫我看看這個專案有哪些規則可以做成 Hook／CI」、「盤點目前專案有哪些共通需求可以抽成標準」），先執行唯讀盤點，產出分級候選清單供 Human 勾選。

### 2.2 Mode B：專案盤點與候選標準／自動化項目抽取

1. **執行確定性盤點**：執行 `node <skill-root>/scripts/rule-inventory.mjs <project> --json`，取得四類事實資料（規範覆蓋矩陣、Module 規則索引、技術棧與既有工具、結構風險提醒）。
2. **三類候選項目分析**：
   - **類別 1：既有規範缺口（Unenforced Standards）**
     對 `standards/` 中尚未有啟用 Hook 的 `DEV-*`／`MIG-*`（優先處理 `APPROVED` 且在多個 Module 套用者），逐條檢視子項（`<id>-R<n>`）判斷是否具機械可判定性（L1～L3）。
   - **類別 2：可抽標準的專案需求／規則（Candidate Standards）**
     依 `rule-inventory.mjs` 輸出的跨 Module 規則索引，找出在 **≥2 個 Module 重複出現**，或雖僅出現在單一 Module 但屬明顯跨系統共通限制（安全、日期、分頁、錯誤格式、Null/Empty、共用資料轉換）的規則群組，區分建議抽為 `DEV-*`（開發規範）或 `MIG-*`（跨 Module 移轉規則）。
   - **類別 3：既有工具未接軌（Unwired CLI / CI Tools）**
     對專案已存在的 Linter、靜態掃描、測試腳本、編譯檢查，但尚未登記於 `standards/hooks.md` 或未設定 CI `--gate` 者，列為低成本快速落地候選。
3. **產出候選清單並暫停（Human Gate）**：
   以統一表格呈現候選項目，**不先寫入任何檔案**：

   | 編號 | 建議類型 | 來源與證據 | 說明 | 自動化等級 | 建議插入點 | 落地方式 |
   |---|---|---|---|---|---|---|
   | `C-01` | 補 Hook（CLI） | `DEV-SEC-SQL-001-R3`（3 個 Module 套用） | MyBatis Mapper 禁 `${}` | L2 | `after:development.backend` | `.mjs`（可先檢查 `hooks.mjs sample` 是否已有同類範例） |
   | `C-02` | 接既有工具 | `package.json` `npm run lint` | 前端 ESLint 規則檢查 | L1 | `after:development.frontend` | 薄層 `.mjs` 包裝既有 lint 指令 |
   | `C-03` | 抽 `DEV-*` 標準 | `mod-a/spec/rules.md` `VAL-004`、`mod-b/spec/rules.md` `VAL-002` | 金額小數位數與四捨五入規則重複 | L3（抽標準後可補測試 Hook） | — | 交 `adf-standard-authoring` |
   | `C-04` | 抽 `MIG-*` 標準 | `mod-a` `MIG-A-001`、`mod-c` `MIG-C-003` | Legacy 空字串與 NULL 比對正規化 | L2／L3 | — | 交 `adf-migration-rule-authoring` |

   同時另列「**不建議自動化（L4）**」清單與理由（例如權限資料範圍 `DEV-SEC-DATA-001`），避免誤報風險。
4. **依 Human 勾選分流**：
   - 勾選 `抽 DEV-*`／`抽 MIG-*`：輸出「候選標準交接摘要」（建議 ID 類型、目標適用範圍 `applies`、來源 Module 與規則 ID 清單、建議條文重點），引導 Human 呼叫 `adf-standard-authoring` 或 `adf-migration-rule-authoring` 建立規範；**本 Skill 不直接寫入 `standards/development/` 或 `standards/migration/`**。
   - 勾選 `補 Hook`／`接既有工具`／`補 CI`：帶著已勾選清單進入 **Mode A**。

### 2.3 Mode A：規則拆解與 CLI／Hook／CI 落地

1. **讀取目標規則與專案環境**：
   - 若目標為 `DEV-*`／`MIG-*`，讀取規範原文與其 `<id>-R<n>` 子項；同時執行 `rule-inventory.mjs --json` 確認目前技術棧、`standards/hooks.md` 現況、既有 `HK-*` 命名與 CI 狀態。
   - 先比對 `hooks.mjs sample <project>` 是否已有官方範例覆蓋相同規則（例如 `HK-MYBATIS-01`），避免重複造輪子。
2. **逐條進行 L1～L4 可自動化分級**：

   | 等級 | 判準 | 實作策略 | 對應 Hook 類型 |
   |---|---|---|---|
   | **L1 既有 Lint / SAST** | 專案現有 ESLint、Checkstyle、SpotBugs、PMD、Semgrep、tsc、Ruff 等原生或設定檔可檢查 | 優先新增／調整該工具規則，撰寫薄層 `.mjs`（或 `.bat`/`.sh`）呼叫該工具並轉出 exit code 與 format 1 JSON | 指令型 Hook |
   | **L2 輕量靜態掃描（`.mjs`）** | 檔案內容、設定檔、XML、目錄結構、命名、明確禁用 API／模式可 100% 機械判定且低誤報 | 產出跨平台零相依 `tools/adf/hooks/<name>.mjs`，支援 `ADF_CHANGED_FILES` 增量掃描與 `ADF-ALLOW <RULE-ID>` 例外註解 | 指令型 Hook |
   | **L3 編譯／AST／測試層** | 需編譯後 bytecode（ASM）、架構相依（ArchUnit）或自動化測試（如 MIG 轉換函式邊界測試） | 包裝專案建置／測試指令；耗時長者改掛 `before:completion` 避免開發過程卡頓 | 指令型 Hook |
   | **L4 語意／人工判斷** | 依賴業務脈絡、資料歸屬、權限設計或外部審查（如 DBA、資安架構確認） | 不寫脆弱 Regex；視風險建為「流程型 Hook」（無指令，僅流程檔）或維持 Code Review／測試驗證 | 流程型 Hook 或不建 Hook |

3. **選擇插入點與必要性（對齊 `core/module-format.md` §8.2）**：
   - 後端程式碼／SQL／API 規則 → `after:development.backend`
   - 前端元件／XSS／樣式／畫面規範 → `after:development.frontend`
   - 設計文件／資料表／API 契約規範 → `after:design`（或 `before:design` 供 DBA 等流程型審查）
   - MIG 轉換函式或比對前置規則 → `after:development.*` 或 `after:normalization`
   - 耗時長的編譯／SAST／ArchUnit／全量測試 → `before:completion`
   - **必要性（`必要` 欄）建議**：L1/L2 低誤報且對應 `REQUIRED` 規範者建議 `Y`；初期試行或易有正當例外者先建議 `N`（只出 `WARN`），待團隊驗證無誤報後再由 Human 調成 `Y`。
4. **產出檔案（遵循安全契約）**：
   - 指令型腳本：`tools/adf/hooks/<name>.mjs`（跨平台優先；若必須呼叫 OS 專用命令則產出 `.bat` + `.sh` 雙份，檢查邏輯置於跨平台程式，`.bat` 嚴格純 ASCII + CRLF）。
   - 流程說明檔：`standards/hooks/<name>.md`（寫明前置條件、違規修正方式、`ADF-ALLOW` 白名單規範與證據路徑）。
   - Hook 登記檔 `standards/hooks.md`：
     - 尚無檔案 → 建立新檔，`status: DRAFT`，所有新列 `啟用: N`。
     - 已有檔案 → **不修改既有列、不改 `status`**；依預設只印出待貼上的登記列，或經 Human 明確確認後僅在表尾追加 `啟用: N` 的新列（並提示若在 Work Item 範圍內會觸發 `H-07`）。
   - CI `--gate` 設定（可選，經 Human 確認才寫入）：見第 5 節。
5. **乾跑自檢（Dry-Run Verification）**：
   - 對每支新產出的指令型腳本，在暫存輸入或專案現況上驗證：
     1. 合法情境回傳 exit `0`
     2. 違規情境回傳 exit `1` 且 `ADF_RESULT` 符合 format 1 JSON（`findings[].rule` 對應實際存在的 `<id>-R<n>`）
     3. 異常參數（如專案外路徑）回傳 exit `2`
     4. 若有寫入 `standards/hooks.md`，以 `hooks.mjs list <project>` 確認無 `H-01`～`H-03` 格式錯誤。
6. **移交 Human 啟用**：列出所有新建／建議變更的檔案清單與「啟用步驟」（檢視腳本 → 視需要在 `.gitattributes` 補換行設定 → 把需要的列改成 `啟用: Y` → 把 `standards/hooks.md` 改為 `status: APPROVED` → 合併 CI 與 `CODEOWNERS`）。

---

## 3. 盤點工具設計：`rule-inventory.mjs`

位置：`skills/adf-project-install/scripts/rule-inventory.mjs`（與 `standards-impact.mjs`、`hooks.mjs`、`module-check.mjs`、`report.mjs` 同目錄，確保專案內安裝後 `adf-rule-automation` 可直接呼叫）。

### 3.1 CLI 介面

```bash
node <skill-root>/scripts/rule-inventory.mjs <project> [--module <id>[,<id>...]] [--standard <ID>[,<ID>...]] [--json]
```

- **完全唯讀**：不建立、不修改專案內任何檔案，不執行專案內的建置或外部工具（只讀設定檔文字）。
- **參數**：
  - `<project>`：專案根目錄路徑（必填）。
  - `--module <id>[,<id>...]`：只掃描指定 Module（可重複使用；預設掃描 `modules/*` 全部）。
  - `--standard <ID>[,<ID>...]`：只分析指定 `DEV-*`／`MIG-*`（預設全部）。
  - `--json`：輸出結構化 JSON（`tool: "adf-rule-inventory"`, `format: 1`），供 `adf-rule-automation` 使用；不加時輸出人類可讀摘要表。
- **Exit Code**：
  - `0`：掃描完成（即使專案尚無 `standards/` 或 `modules/` 也能正常回報空現況）。
  - `2`：參數錯誤、找不到專案目錄、或指定的 `--module`／`--standard` 不存在。

### 3.2 四大掃描內容（複用現有模組）

1. **Standards 與 Hook 覆蓋矩陣（`standards`、`hooks`）**：
   - 直接呼叫 `standards-impact.mjs` 的 `readStandards(root)` 與 `hooks.mjs` 的 `loadHooks(root)`。
   - 計算每份 `DEV-*`／`MIG-*`：
     - 基本資訊：`id`、`file`、`status`、`version`、`policy`、`applies`、`subRules`（`<id>-R<n>` 陣列）。
     - `appliedByModules`：在哪些 Module 的 `spec/standards.md` 被標為適用。
     - `hooks`：所有在 `standards/hooks.md` 的 `Standard` 欄引用此規範的 `HK-*`（含 `enabled`、`required`、`position`、`type: "command" | "process"`、`platforms: {win, unix}`）。
     - `coverageStatus`：`ENFORCED`（至少 1 個已啟用且必要的指令型 Hook）、`PARTIAL`（僅非必要／僅流程型／僅停用 Hook）、`UNCOVERED`（無對應 Hook）。
   - 同步標註既有 Hook 的跨平台風險（例如「只有 `.bat`、缺 Unix 指令，Linux CI 會回報 `H-10`」）。
2. **Module 需求與規則索引（`modules`、`ruleIndex`）**：
   - 掃描 `modules/*/manifest.yaml`（以 `parseYaml` 讀取 `work_item.type`、`status`）。
   - 以 `module-check.mjs` 的 `tables()` 讀取每個 Module 的：
     - `spec/requirements.md`（`REQ-*`）
     - `spec/rules.md`（`BR-*`、`VAL-*`、`Q-*`、`UI-*` 以及單模組 `MIG-*`）
     - `analysis/legacy-behavior.md`（`LB-*`）
     - `spec/standards.md`（已評估的 `DEV-*`／`MIG-*`）
   - 產出精簡的 `ruleIndex`：每條規則保留 `{module, file, kind, id, summary, status, standardRef}`（摘要截斷至合理長度，避免大型專案撐爆 AI context），並額外彙整：
     - `moduleMigrationRules`：跨 Module 的單模組 `MIG-<module>-NNN` 清單（常是抽跨模組 `MIG-*` 的高價值來源）。
     - `keywordBuckets`：依預定義領域關鍵詞（如日期／民國年、SQL／查詢、分頁、權限／資料範圍、錯誤訊息、Null／空白、檔案上傳／路徑、加密／遮罩、金額／精度）做輕量分桶，協助 AI 快速聚焦跨 Module 重複規則。
3. **專案技術棧與既有工具偵測（`tooling`）**：
   - 只讀專案根目錄與常見一級路徑的配置檔（不遞迴 `node_modules`/`.git`/`target`/`build`）：
     - **Node / Frontend**：`package.json`（讀取 `scripts` 名稱與 lint/test/typecheck 相依如 `eslint`、`stylelint`、`typescript`、`biome`、`vitest`、`jest`）、`.eslintrc*`、`eslint.config.*`、`tsconfig.json`。
     - **Java / JVM**：`pom.xml`、`build.gradle`、`build.gradle.kts`（偵測 `checkstyle`、`spotbugs`、`pmd`、`archunit`、`jacoco`、`mybatis`、`sonar` 等關鍵設定）。
     - **Python / Go / .NET**：`pyproject.toml`、`ruff.toml`、`go.mod`、`.golangci.yml`、`*.csproj` / `Directory.Build.props`。
     - **通用 SAST / 腳本**：`.semgrep*`、`sonar-project.properties`、`tools/adf/hooks/*`、既有 `scripts/`。
     - **CI 與治理防護**：`.github/workflows/*.yml`（偵測是否已有呼叫 `module-check.mjs --gate` 與使用的 runner OS：`ubuntu-*`／`windows-*`）、`.gitlab-ci.yml`、`.github/CODEOWNERS`（是否已涵蓋 `standards/hooks.md`、`tools/adf/hooks/`、`skills-lock.json`）、`.gitattributes`（是否已設定 `*.bat`/`*.sh` 換行）。
4. **確定性缺口摘要（`gaps`）**：
   - `uncoveredApprovedStandards`：已 `APPROVED` 但無啟用指令型 Hook 的規範 ID 清單。
   - `draftOrDisabledHooks`：已登記但 `status: DRAFT` 或 `啟用: N` 的 Hook。
   - `platformRisks`：缺跨平台指令的必要 Hook（例如僅有 `.bat` 且 CI 使用 Linux runner）。
   - `ciGovernanceGaps`：缺少 CI `--gate` workflow 或缺少 `CODEOWNERS` 保護。
   - `unwiredTools`：專案已配置 lint／靜態分析工具，但 `standards/hooks.md` 尚未呼叫。

### 3.3 JSON 輸出結構（format 1 示意）

```json
{
  "tool": "adf-rule-inventory",
  "format": 1,
  "generated_at": "2026-12-05T06:30:00Z",
  "project": "/abs/path/to/project",
  "adfInstalled": true,
  "hooksFile": {
    "exists": true,
    "status": "APPROVED",
    "total": 2,
    "enabled": 1,
    "problems": []
  },
  "standards": [
    {
      "id": "DEV-SEC-SQL-001",
      "file": "standards/development/security/sql-injection.md",
      "status": "APPROVED",
      "version": "1.1",
      "policy": "REQUIRED",
      "applies": ["NEW", "CHANGE", "MIGRATION"],
      "subRules": ["DEV-SEC-SQL-001-R1", "DEV-SEC-SQL-001-R2", "DEV-SEC-SQL-001-R3"],
      "appliedByModules": ["order-query", "account-mgmt"],
      "hooks": [{"id": "HK-MYBATIS-01", "enabled": true, "required": true, "position": "after:development.backend", "type": "command"}],
      "coverageStatus": "ENFORCED"
    }
  ],
  "modules": {
    "count": 4,
    "list": [{"id": "order-query", "workType": "MIGRATION", "ruleCount": 18, "localMigCount": 2}],
    "moduleMigrationRules": [],
    "keywordBuckets": {
      "date_calendar": [{"module": "order-query", "id": "VAL-002", "summary": "..."}]
    },
    "ruleIndexTruncated": false,
    "ruleIndex": []
  },
  "tooling": {
    "ecosystems": ["java-maven", "node"],
    "detectedTools": [{"name": "checkstyle", "source": "pom.xml", "wiredInHooks": false}],
    "ci": {
      "workflows": [".github/workflows/ci.yml"],
      "hasAdfGate": false,
      "runners": ["ubuntu-latest"],
      "hasCodeowners": false,
      "codeownersCoversHooks": false,
      "hasGitattributesEol": false
    }
  },
  "gaps": {
    "uncoveredApprovedStandards": ["DEV-DATE-001", "MIG-DATE-001"],
    "draftOrDisabledHooks": [],
    "platformRisks": [],
    "ciGovernanceGaps": ["missing_adf_gate_workflow", "missing_codeowners_for_hooks"],
    "unwiredTools": ["checkstyle"]
  }
}
```

> 安全與效能保護：檔案掃描遵循 `safeInside`（不跟隨指向專案外的 symlink）；`ruleIndex` 在超大專案預設上限（例如 500 筆，可用 `--limit` 調整）並標記 `ruleIndexTruncated: true`，避免輸出過大。

---

## 4. CLI 檢查腳本與 Hook 產出契約

`adf-rule-automation` 產出的所有腳本與設定必須完全符合 `core/module-format.md` 第 8 節規格：

1. **腳本位置與命名**：固定放 `tools/adf/hooks/<kebab-name>.mjs`（跨平台優先）；若需包裝 OS 專用指令則放同名的 `.bat` 與 `.sh`。
2. **輸入與增量掃描**：
   - 優先讀取 `process.env.ADF_CHANGED_FILES`（若存在且非空，僅掃描本次異動且符合副檔名的檔案，避免舊程式既有債務擋下新開發）；未提供時（例如全量掃描或非 ADF CI）才掃描預設／參數指定目錄。
   - 路徑一律以 `fs.realpathSync` 驗證在 `ADF_PROJECT` 專案根目錄內，拒絕 `..` 與逃逸 symlink。
3. **輸出與結束代碼**：
   - `0`：通過；`1`：發現違規；`2`：工具錯誤／參數非法／相依工具缺失。
   - 若環境變數 `ADF_RESULT` 存在，寫入 format 1 JSON（`{format: 1, summary, findings: [{rule, file, line, message}]}`），`findings[].rule` 優先填入對應規範子項 `<id>-R<n>`。
4. **白名單例外約定**：
   - 需要支援行內例外的 L2 腳本，統一使用與官方範例一致的標記 `ADF-ALLOW <RULE-ID>`（同一行或上一行註解），並在流程檔 `standards/hooks/<name>.md` 寫明何種情況才允許標記。
5. **安全限制**：
   - 只讀專案檔案（除 `ADF_RESULT` 外不修改任何檔案）、不連網、不下指令下載外部程式。
   - `.bat`/`.cmd` 嚴格純 ASCII 且以 CRLF 寫入（中文說明放流程檔 `standards/hooks/<name>.md`），若專案缺少 `.gitattributes` 對應三行規則則在結尾提示。
6. **流程檔 `standards/hooks/<name>.md`**：
   - 包含 `hook: HK-*` frontmatter、前置條件、違規修正指南、例外處理（`ADF-ALLOW` 或 `WAIVED` 須 Human 核准）與證據說明。

---

## 5. CI `--gate` 與防繞過整合設計

依據 [custom-hooks.md §8](file:///Users/andytsai/Documents/code/adf-framework/docs/proposals/custom-hooks.md#L311-L336)，本機執行只能偵測、無法防止繞過；**CI 是最終防線**。`adf-rule-automation` 在落地指令型 Hook 時，同步檢核並提供以下 CI 整合項目：

1. **ADF `--gate` 工作流範本**（依專案既有的 GitHub Actions 或 GitLab CI 提供對應片段）：
   - 讀取專案 `skills-lock.json` 的 `ref`，於 CI 拉取**固定 tag** 的官方 `module-check.mjs`／`hooks.mjs`（不信任 PR 內可能被改寫的副本）。
   - 以 `git merge-base` 計算受保護分支到 PR head 的異動 Module，對每個有異動的 Module 執行 `module-check.mjs <module-dir> --gate`（觸發 `G-13` 重新執行所有已到達插入點的必要指令型 Hook，並檢核 `H-01`～`H-12`）。
   - 依專案技術棧自動補上前置環境步驟（例如 Java 專案加 `actions/setup-java` 與快取、Node 專案加 `actions/setup-node`）。
2. **跨平台一致性防呆**：
   - 比對 `rule-inventory.mjs` 偵測到的 CI runner OS 與 `standards/hooks.md` 的指令欄；若 CI 為 Linux（`ubuntu-latest`）卻有 Hook 只有 `Windows 指令`，在設計階段就擋下並提出四選一方案（改寫 `.mjs`／核心抽跨平台程式＋雙份薄包裝／改 `.ps1`／加 `windows-latest` job）。
3. **非 ADF 變更的直接 CLI 檢查（選配）**：
   - 若專案部分 PR 不經過 ADF Module，CI 可另設一個 step 直接呼叫同一支 `tools/adf/hooks/<name>.mjs`（以 PR 異動檔案清單作為 `ADF_CHANGED_FILES`），確保規則不因流程外修改而破口。
4. **`CODEOWNERS` 防護建議**：
   - 檢查並建議將以下路徑加入 `.github/CODEOWNERS`（或對應平台的審核規則）：
     - `standards/hooks.md`
     - `standards/hooks/`
     - `tools/adf/hooks/`
     - `skills-lock.json`
   - 搭配 branch protection 設為必要檢查，使 `H-07`／`H-08`／`WAIVED` 變更必須經 Human review 才能合併。

---

## 6. `skills/adf-rule-automation/SKILL.md` 契約初稿

以下依 `core/skill-contract.md` 與漸進式揭露原則擬定（詳細 L1～L4 判準與範本置於本 Skill 的 `references/automation-guide.md`，保持 `SKILL.md` 精簡清晰）：

```markdown
---
name: adf-rule-automation
description: 分析專案常用規則、DEV-*、MIG-* 或開發規範限制並轉為可執行的 CLI／Lint／CI 檢查與 ADF Hook；未指定明確方向時，盤點專案既有規範、各 Module 需求與工具，抽出候選標準或自動化項目供選擇。在評估規則自動化、設計專案自訂 Hook 或盤點共通規範候選時使用；撰寫／升版 DEV-* 改用 adf-standard-authoring，撰寫 MIG-* 改用 adf-migration-rule-authoring，單一 Module 驗證失敗修正程式改用 adf-verification-fix（不得用本 Skill 修改或弱化既有 Hook）。
---

# ADF Rule Automation

## 目的
將專案的開發規範（`DEV-*`）、移轉規則（`MIG-*`）或共通限制中可機械判定的部分，轉為跨平台 CLI 檢查、ADF 自訂 Hook（`standards/hooks.md`）與 CI `--gate` 保護，減少僅靠人工審查或提示詞記憶的遺漏；在尚未確定目標時，先盤點專案現況與跨 Module 需求，提供結構化候選清單給 Human 選擇。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸入

| 來源 | 最低要求 | 缺少時 |
|---|---|---|
| 專案根目錄 | 已安裝 ADF（有 `.adf/migration.json`） | 停止，先安裝 ADF |
| 盤點資料 | 由 `rule-inventory.mjs <project> --json` 產生 | 工具回傳 exit `2` 時停止並回報原因 |
| 目標規則（Mode A） | 指定的 `DEV-*`／`MIG-*`、限制條文或既有 CLI 工具 | 未指定時自動進入 Mode B（專案盤點） |
| 參考指引 | 進入實作階段時讀取本 Skill 的 `references/automation-guide.md` | — |

## 步驟

1. **確定性盤點（唯讀）**：執行 `node <skill-root>/scripts/rule-inventory.mjs <project> --json`，取得規範覆蓋矩陣、Module 規則索引、技術棧與 CI 現況。
2. **模式分流**：
   - **未指定明確目標（Mode B）**：
     a. 整合三類候選：未受 Hook 保護的既有規範、跨 Module 重複或共通的需求／規則（可抽 `DEV-*`／`MIG-*`）、已安裝但未接軌的既有 Lint／CI 工具。
     b. 以候選表單呈現（含來源證據、建議動作、L1～L4 自動化等級、建議插入點），並單獨列出 L4（不建議機械化）項目與理由。
     c. **停止等待 Human 勾選**；不預先寫入任何檔案。
     d. 勾選「抽標準」的項目整理成候選標準交接摘要，引導交由 `adf-standard-authoring`（`DEV-*`）或 `adf-migration-rule-authoring`（`MIG-*`）建立規範；勾選「自動化／補 Hook／接 CI」的項目進入步驟 3。
   - **已指定目標或已完成勾選（Mode A）**：直接進入步驟 3。
3. **可自動化拆解與方案確認**：
   - 讀取 `references/automation-guide.md` 與目標規則原文；同時以 `hooks.mjs sample <project>` 檢查是否已有相符官方範例可複用。
   - 將每條子規則歸類為 L1（既有 Lint／SAST 包裝）、L2（跨平台 `.mjs` 靜態掃描）、L3（編譯／AST／測試包裝）或 L4（流程型 Hook 或審查），決定插入點、必要性與跨平台策略，向 Human 確認設計摘要後再寫檔。
4. **產出檢查腳本、流程檔與 Hook 登記草案**：
   - 在 `tools/adf/hooks/` 建立符合安全契約與 `core/module-format.md` 第 8 節的檢查腳本（跨平台 `.mjs` 優先；`.bat` 純 ASCII + CRLF）。
   - 在 `standards/hooks/<name>.md` 建立流程檔（含前置條件、修法、`ADF-ALLOW <RULE-ID>` 例外規則）。
   - 處理 `standards/hooks.md`：尚未存在時建立 `status: DRAFT` 且新列 `啟用: N`；已存在時不修改既有列與 `status`，輸出建議登記列（或經 Human 明確確認後僅追加 `啟用: N` 新列，並提醒 Work Item 範圍內會觸發 `H-07`）。
5. **CI `--gate` 與防繞過補強**：
   - 依 `rule-inventory.mjs` 的 CI 偵測結果，提供或經確認後產出 CI `--gate` workflow 片段、跨平台檢查說明與 `CODEOWNERS` 保護建議。
6. **乾跑驗證與移交**：
   - 以最小合法／違規案例乾跑新腳本，驗證 exit code（`0`／`1`／`2`）與 `ADF_RESULT` format 1 JSON（`findings[].rule` 對應既有子項）。
   - 若已寫入 `standards/hooks.md`，執行 `hooks.mjs list <project>` 確認無 `H-01`～`H-03` 錯誤。
   - 交付 Human 啟用檢核清單（審閱腳本 → 啟用 `Y` → `status: APPROVED` → 合併 CI 與 `CODEOWNERS`）。

## 輸出
- Mode B：專案規則與標準自動化盤點報告、候選標準交接摘要（供 authoring Skill 使用）。
- Mode A：
  - `tools/adf/hooks/<name>.mjs`（或 `.bat`／`.sh`）
  - `standards/hooks/<name>.md`
  - `standards/hooks.md`（新建時為 `DRAFT` 且全部 `啟用: N`；既有時為建議登記列或經確認追加的停用列）
  - CI `--gate` 與 `CODEOWNERS` 設定建議／片段

## 完成條件
- Mode B：已以 `rule-inventory.mjs` 結果為依據列出三類候選與 L4 排除說明，且未在 Human 勾選前寫入專案檔案。
- Mode A：
  - 每個選定項目都已明確分類為 L1～L4，且未對 L4 產出脆弱 Regex 腳本。
  - 所有新產出的指令型腳本皆通過合法（`0`）、違規（`1`）、異常（`2`）乾跑驗證，且符合跨平台與安全契約（只讀、無逃逸、format 1 JSON）。
  - `standards/hooks.md` 未被 AI 自動設為 `APPROVED` 或 `啟用: Y`，且通過 `hooks.mjs list` 格式檢查。
  - 已檢核 CI `--gate` 與跨平台相容性（不會造成 Linux CI `H-10`）。

## 禁止事項
- 不得在單一 Module 開發、驗證或結案預檢受阻時，透過本 Skill 修改、停用或弱化既有 `standards/hooks.md`、流程檔或 Hook 腳本。
- 不得自動將 `standards/hooks.md` 改為 `APPROVED` 或將任何 Hook 改為 `啟用: Y`。
- 不得直接建立或修改 `standards/development/`、`standards/migration/` 規範檔（抽標準項目一律交接 `adf-standard-authoring`／`adf-migration-rule-authoring`）。
- 不得為了追求自動化覆蓋率而對語意類規則（L4）產出高誤報 Regex。
- 腳本不得修改專案程式碼、不得連網、不得下載外部二進位檔。

## 範例
輸入：「盤點這個專案有哪些規範或需求可以抽成標準並用 CI／Hook 保護。」

輸出：
- 執行 `rule-inventory.mjs <project> --json`，列出 2 項未受 Hook 保護的 `APPROVED` 規範（`DEV-SEC-SQL-001`、`DEV-DATE-001`）、1 項已存在但未接軌的 `checkstyle`、2 組跨 3 個 Module 重複出現的金額與日期規則（建議抽 `DEV-*`／`MIG-*`），以及 1 項 L4 權限規則（不建議機械化）。
- 暫停等待 Human 勾選；Human 勾選 `checkstyle` 與 `DEV-SEC-SQL-001` 後，產出包裝腳本、流程檔、`DRAFT`/`啟用: N` 登記列、乾跑驗證報告與 GitHub Actions `--gate` 片段。
```

---

## 7. 風險與防禦對照

| 風險場景 | 防禦設計 |
|---|---|
| AI 在 Module 結案被 Hook 擋下時，觸發本 Skill 改鬆腳本或停用 Hook | `description` 與 `## 禁止事項` 明確禁止；既有 `standards/hooks.md` 不修改既有列；底層仍有 `H-07`／`H-08` 與 CI `CODEOWNERS` 把關 |
| 對語意規則硬寫 Regex，造成大量誤報讓團隊關閉整個 Hook | 強制 L1～L4 分級與 L4 排除表；試行期建議 `必要: N` 先觀察 |
| Windows 本機寫了 `.bat` 卻漏掉 Linux CI，造成 PR 全面 `H-10` | `rule-inventory.mjs` 偵測 CI runner OS，於設計階段即檢查跨平台一致性並優先產出 `.mjs` |
| 盤點時直接建立 `DEV-*`/`MIG-*` 繞過升版與影響分析 | 方案 1 嚴格邊界：本 Skill 只產候選證據摘要，規範建立交由 `adf-standard-authoring`／`adf-migration-rule-authoring` |
| 大型專案 Module 過多導致 AI 逐檔讀爆 context | `rule-inventory.mjs` 先離線壓縮索引、計算覆蓋矩陣與關鍵詞分桶，AI 只讀精簡 JSON 與目標規範原文 |
| 腳本執行時出現路徑逃逸、修改原始碼或相依第三方套件 | 沿用 `mybatis-dollar.mjs` 安全範本（Node 內建 API、`realpathSync` 檢查、只讀、禁連網）並以乾跑驗證 |

---

## 8. 驗證與測試計畫

1. **`tests/rule-inventory.test.mjs`**（離線 Node test，無外部相依）：
   - 空專案／無 `standards/`／無 `modules/` 正常回傳 exit `0` 與空結構。
   - Standards 與 Hook 覆蓋矩陣：`ENFORCED`／`PARTIAL`／`UNCOVERED` 分類、`subRules` 解析、Module 套用計數。
   - 跨平台風險偵測：必要 Hook 只有 `.bat` 且 CI 為 `ubuntu-latest` 時回報 `platformRisks`。
   - Module 規則索引與 `keywordBuckets`：正確解析 `REQ-*`、`BR-*`、`VAL-*`、單模組 `MIG-*`，不誤算 `REMOVED` 列；超量時正確設定 `ruleIndexTruncated`。
   - 技術棧與 CI 偵測：`package.json`、`pom.xml`、`.github/workflows/*`（含／不含 `--gate`）、`CODEOWNERS`、`.gitattributes`。
   - 安全性：拒絕指向專案外的 symlink；指定不存在的 `--module`／`--standard` 回傳 exit `2`。
2. **`scripts/validate.js` 同步更新**：
   - 宣告 Skill 數從 `35` 更新為 `36`（同步 `skills/adf-project-install/references/skills.json`）。
   - 確認 `adf-rule-automation` 通過共用區塊逐字檢查、單一來源資源檢查與跨 Skill 重複行檢查。
   - 若新增 `core/module-format.md` 或 `resources.json` 登錄資源，維持既有單一來源校驗。

---

## 9. 導入步驟與異動影響清單

建議分兩階段實作：

### 階段 1：工具與 Skill 核心（可先打 `-beta.N` 驗證）
- 新增 `skills/adf-project-install/scripts/rule-inventory.mjs` 與 `tests/rule-inventory.test.mjs`。
- 新增 `skills/adf-rule-automation/SKILL.md`、`skills/adf-rule-automation/references/release.json`、`skills/adf-rule-automation/references/automation-guide.md`。
- 更新 `skills/adf-project-install/references/skills.json`（加入 `adf-rule-automation`，35 → 36）。
- 更新 `skills/adf-project-install/references/resources.json`（若 `automation-guide.md` 或 CI 範本需供其他 Skill 解析，登錄資源鍵；否則保留於本 Skill 內部 `references/`）。
- 更新 `scripts/validate.js`（`dirs.length !== 36`）與 `skills/adf-project-install/scripts/project.mjs` 註解（35 → 36）。
- 檢視 `adf-standard-authoring/SKILL.md`「以 Hook 自動檢查規範」段，可視需要補一句指向 `adf-rule-automation`。
- 執行 `npm run validate` 與 `npm test` 全部通過。

### 階段 2：文件、操作台網站與升版發布（依 `CLAUDE.md` 規範）
- 升版（例如 `v5.9.0`）：同步 `package.json`、`resources.json`、36 支 `release.json`、4 支安裝／更新腳本預設 tag。
- 更新 `README.md`、`docs/releases/<版本>.md`、`docs/upgrades/` SOP。
- 同步更新操作台網站 `docs/workbench/index.html`（`scenarios`、`prompts`、`pbTypes`、`files`、「v5.9 改了什麼」）與 `docs/workbench/README.md`，並以 Playwright 檢查桌面與 390px 手機版面。

---

## 10. 待決問題（實作前確認）

| 編號 | 問題 | 草案預設做法 |
|---|---|---|
| Q1 | 專案**已經有** `status: APPROVED` 的 `standards/hooks.md` 時，Mode A 要直接追加 `啟用: N` 的列，還是比照 `hooks.mjs sample` 只印出登記列讓 Human 自行貼上？ | 預設**只印出建議登記列**（不碰 `APPROVED` 檔案，避免在 Work Item 期間意外觸發 `H-07`）；僅在 Human 明確要求寫入時才追加 `啟用: N` 新列 |
| Q2 | CI `--gate` workflow 範本（如 GitHub Actions `.github/workflows/adf-hooks.yml`）要作為 `adf-rule-automation` 的內部參考檔，還是同步登錄到 `resources.json` 成為官方範本資源？ | 先放在 `skills/adf-rule-automation/references/automation-guide.md`（單一檔易維護、不增資源鍵）；待實際專案回饋穩定後再考慮獨立成 `template/ci/*` |
| Q3 | `rule-inventory.mjs` 是否需要納入 `core/module-format.md` 新增一節規格（例如第 11 節），還是先以本提案與工具內註解為準？ | 建議先在 `core/module-format.md` 8.6 後簡短補「8.7 規則盤點工具（`rule-inventory.mjs`）」說明 CLI 與 JSON format 1，維持「所有工具規格都在 `core/module-format.md`」的一貫性 |
| Q4 | Mode B 的關鍵詞分桶是否要額外掃描原始碼目錄（如 `src/` 裡常見的註解／SQL／套件引用），還是先專注在 ADF Artifact（`standards/`、`modules/*`）與專案配置檔（`package.json`/`pom.xml` 等）？ | 第一版專注在 **ADF Artifact + 專案配置檔**（快、確定性高、不誤判）；進入 Mode A 針對單一規則實作腳本時才深入讀取對應原始碼 |
| Q5 | 預計納入的版本號？ | 新增 Skill 與盤點工具屬向下相容的功能新增，建議列為 **v5.9.0**（不影響既有專案） |
