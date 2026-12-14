---
name: adf-rule-automation
description: 分析專案常用規則、DEV-*、MIG-* 或開發規範限制並轉為可執行的 CLI／Lint／CI 檢查與 ADF 自訂 Hook；未指定明確方向時，盤點專案既有規範、各 Module 需求與工具，抽出候選標準或自動化項目供選擇。在評估規則自動化、設計專案 Hook／CI --gate 防線或盤點共通規範候選時使用；建立／升版 DEV-* 改用 adf-standard-authoring，建立 MIG-* 改用 adf-migration-rule-authoring，單一 Module 驗證失敗修正程式改用 adf-verification-fix（不得用本 Skill 修改或弱化既有 Hook）。
---

# ADF Rule Automation

## 目的
將專案的開發規範（`DEV-*`）、移轉規則（`MIG-*`）或共通限制中可機械判定的部分，轉為跨平台 CLI 檢查、ADF 自訂 Hook（`standards/hooks.md`）與 CI `--gate` 防線，降低僅靠人工審查或提示詞記憶的遺漏。未指定明確目標時，先以唯讀工具盤點專案現況與跨 Module 需求，產出分級候選清單供 Human 勾選。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸入

| 來源 | 最低要求 | 缺少時 |
|---|---|---|
| 專案根目錄 | 已安裝 ADF（有 `.adf/migration.json`） | 停止，請先安裝 ADF |
| 盤點事實 | 執行 `adf-project-install/scripts/rule-inventory.mjs <project> --json` | exit `2` 時停止並回報原因 |
| 目標規則（Mode A） | 指定的 `DEV-*`／`MIG-*`、限制條文或既有 CLI 工具 | 未指定時自動進入 Mode B（專案盤點） |
| 實作參考 | 進入規則分級與腳本設計時讀取本 Skill 的 `references/automation-guide.md` | — |

## 步驟

1. **確定性盤點（唯讀）**：執行 `node <skill-root>/scripts/rule-inventory.mjs <project> --json`（可依需求加 `--module`／`--standard`），取得規範覆蓋矩陣、Module 規則索引、技術棧與 CI 現況。
2. **模式分流**：
   - **Mode B（未指定明確目標）**：
     a. 整合三類候選：未受啟用指令型 Hook 保護的既有規範、跨 Module 重複或共通的需求／規則（可抽 `DEV-*`／`MIG-*`；含 `gaps.guidancePromotionCandidates` 列出、已被多個 Module 套用的專案導引）、已安裝但未接軌 Hook 的既有 Lint／靜態分析工具與 CI 治理缺口。
     b. 以候選表單呈現（編號、建議類型、來源與證據、自動化等級 L1～L4、建議插入點、落地方式），並單獨列出 **L4（不建議機械化）** 項目與理由。
     c. **停止等待 Human 勾選**，確認前不寫入任何檔案。
     d. 勾選「抽標準」者，產出「候選標準交接摘要」（建議類型 `DEV-*`／`MIG-*`、來源 Module 與規則 ID、適用 Work Type、建議條文重點），引導 Human 交給 `adf-standard-authoring` 或 `adf-migration-rule-authoring` 建立規範；勾選「自動化／補 Hook／補 CI」者進入步驟 3。
   - **Mode A（已指定目標或已完成勾選）**：直接進入步驟 3。
3. **可自動化拆解與設計確認**：
   - 讀取本 Skill 的 `references/automation-guide.md` 與目標規範原文（含 `<id>-R<n>` 子項），並以 `hooks.mjs sample <project>` 確認是否已有官方範例覆蓋相同規則。
   - 將每條子規則分類為 **L1（既有 Lint／SAST 包裝）**、**L2（跨平台 `.mjs` 靜態掃描）**、**L3（編譯／AST／測試包裝）** 或 **L4（語意／人工，採流程型 Hook 或審查）**，選定 `core/module-format.md` 第 8.2 節的插入點、必要性與跨平台方案，向 Human 確認設計後再寫檔。
4. **產出檢查腳本、流程檔與 Hook 登記草案**：
   - 在 `tools/adf/hooks/` 建立符合 `core/module-format.md` 第 8 節與安全契約的指令腳本（優先跨平台 `.mjs`；需呼叫 OS 專用指令時提供 `.bat` + `.sh`，`.bat` 嚴格純 ASCII 且 CRLF）。
   - 在 `standards/hooks/<name>.md` 建立流程檔（前置條件、失敗修法、`ADF-ALLOW <RULE-ID>` 白名單條件與證據）。
   - 處理 `standards/hooks.md`：尚未存在時新建 `status: DRAFT` 且所有列「啟用」為 `N`；已存在時不修改既有列與 `status`，預設只印出建議貼上的登記列（僅在 Human 明確要求寫入時才於表尾追加「啟用」為 `N` 的新列，並提醒 Work Item 範圍內會觸發 `H-07`）。
5. **CI `--gate` 與防繞過補強**：
   - 依盤點結果檢核跨平台相容（避免 Linux CI 觸發 `H-10`），提供或經 Human 確認後建立 CI `--gate` workflow 片段與 `CODEOWNERS`（涵蓋 `standards/hooks.md`、`standards/hooks/`、`tools/adf/hooks/`、`skills-lock.json`）及 `.gitattributes` 建議。
6. **乾跑驗證與移交 Human 啟用**：
   - 對每支新建指令型腳本以最小案例乾跑驗證：合法回 `0`、違規回 `1` 且 `ADF_RESULT` 符合 format 1 JSON（`findings[].rule` 對應實際子項）、非法參數或專案外路徑回 `2`。
   - 若已寫入 `standards/hooks.md`，執行 `hooks.mjs list <project>` 確認無 `H-01`～`H-03` 錯誤。
   - 交付 Human 啟用清單：逐檔審閱腳本 → 視需要啟用 `Y` → 將 `standards/hooks.md` 改為 `APPROVED` → 合併 CI 與 `CODEOWNERS`。

## 輸出
- **Mode B**：專案規則與標準自動化盤點表、L4 排除說明、候選標準交接摘要（不建立正式規範檔）。
- **Mode A**：
  - `tools/adf/hooks/<name>.mjs`（或 `.bat`／`.sh`）
  - `standards/hooks/<name>.md`
  - `standards/hooks.md`（新建時一律 `DRAFT` 且 `啟用: N`；既有時預設輸出建議登記列）
  - CI `--gate` 與 `CODEOWNERS` 設定建議或片段、乾跑驗證結果

## 完成條件
- Mode B：已依 `rule-inventory.mjs` 產出三類候選表與 L4 排除說明，且未在 Human 勾選前修改任何專案檔案。
- Mode A：
  - 所有選定子規則皆已完成 L1～L4 分類，且未對 L4 規則產出脆弱 Regex 腳本。
  - 所有新建指令型腳本已通過 `0`／`1`／`2` 乾跑驗證，符合只讀、無逃逸、跨平台與 format 1 JSON 契約。
  - `standards/hooks.md` 沒有被 AI 改為 `APPROVED` 或 `啟用: Y`，且通過 `hooks.mjs list` 檢查（無 `H-01`～`H-03`）。
  - 已檢核 CI `--gate`、跨平台相容性與 `CODEOWNERS` 缺口並回報給 Human。

## 禁止事項
- 不得在單一 Module 開發、測試或結案預檢受阻時，透過本 Skill 修改、停用或弱化既有 `standards/hooks.md`、流程檔或 Hook 腳本。
- 不得自動將 `standards/hooks.md` 設為 `APPROVED` 或將任何 Hook 設為 `啟用: Y`。
- 不得直接建立或修改 `standards/development/`、`standards/migration/` 規範檔；抽標準項目一律交接 `adf-standard-authoring` 或 `adf-migration-rule-authoring`。
- 不得為了提高自動化比例而對語意類規則（L4）硬寫高誤報 Regex。
- 產出的檢查腳本不得修改原始碼（`ADF_RESULT` 除外）、不得連網、不得下載或執行外部未審查二進位檔。

## 範例
輸入：「盤點這個專案有哪些規範或需求可以抽成標準並用 CI／Hook 保護。」

輸出：
- 執行 `rule-inventory.mjs <project> --json`，列出 2 份未覆蓋的 `APPROVED` 規範（`DEV-SEC-SQL-001`、`DEV-DATE-001`）、1 項未接軌的 `checkstyle`、2 組跨 3 個 Module 重複出現的日期與金額規則（建議抽標準），以及 1 項 L4 資料範圍規則（建議維持審查與測試）。
- 停止待 Human 勾選；Human 勾選 `checkstyle` 與 `DEV-SEC-SQL-001-R3` 後，產出腳本、流程檔、建議登記列（`啟用: N`）、乾跑驗證紀錄與 GitHub Actions `--gate` 片段。
