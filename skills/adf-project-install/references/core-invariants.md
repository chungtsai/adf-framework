# ADF 共通不變條件

所有 ADF Skill 執行前都必須遵守本檔。本檔是唯一來源；各 Skill 不得複製或改寫本檔內容，只能引用。

## Work Model
- Work Type 僅使用 `NEW`、`CHANGE`、`MIGRATION`。
- `CHANGE` 可搭配 Intent：`FEATURE`、`BUGFIX`、`SECURITY_FIX`、`REFACTOR`、`PERFORMANCE`。
- 既有系統導入的兩種情境以 Intent 表示，不新增 Work Type。`manifest.yaml` 依下表填寫：

| 情境 | `work_item.type` | `work_item.intents` | `module.origin` | `behavior.change_allowed` |
|---|---|---|---|---|
| `RETROFIT_VERIFY`（已移轉、Legacy 仍在） | `MIGRATION` | `[RETROFIT_VERIFY]` | `MIGRATION` | `false` |
| `BASELINE_ADOPTION`（既有系統、沒有 Legacy） | `NEW` | `[BASELINE_ADOPTION]` | `NEW` | `false` |

- 判斷情境一律看 `work_item.intents`，不看 Module 名稱或對話內容。`type: MIGRATION` 但 `intents` 不含 `RETROFIT_VERIFY` 時是一般 Migration；`type: NEW` 且含 `BASELINE_ADOPTION` 時不得進入開發 Stage。
- 兩種情境都只驗證、不修改 Target。之後的修改另開 `CHANGE` Work Item 重用同一 Module，`module.origin` 保持不變。
- `STANDARD_CHANGE` 是 Framework-level Trigger，不是 Work Type。
- **基準權威**（`module.baseline`，規格見 `core/module-format.md` 第 18 節）：`LEGACY` 表示比對基準是舊程式的行為（MIGRATION／RETROFIT_VERIFY 流程）；`APPROVED_BASELINE` 表示比對基準是已核准的新系統。由 `LEGACY` 切換為 `APPROVED_BASELINE` 只能由 Human 決定，以 `baseline-cutover.mjs apply` 寫入；切換後 `comparison.md` 凍結，新的行為差異一律開 `CHANGE`，不重新比對 Legacy，也不再開 MIGRATION／RETROFIT_VERIFY Work Item。
- 每個 Module 同一時間只允許一個 Active Work Item；Module 是主要隔離邊界。

### 本次變更紀錄（`work_item.base_ref`、`work_item.changes`）
- `work_item.base_ref`：建立 Work Item 時的版控基準（git commit）；專案沒有版控時填 `null`。建立後不得改寫。
- `work_item.changes`：本次 Work Item 新增（`added`）、修改（`modified`）、刪除（`removed`）的穩定識別碼。任何 Skill 在本次新增、修改或刪除 `REQ-*`、`LB-*`、`BR-*`、`VAL-*`、`Q-*`、`UI-*`、`FS-*`、`TC-*` 時，必須在同一次寫入登記到對應清單；只改錯字或格式、行為不變時不登記。
- 同一個 ID 只出現在一個清單：本次新增後又修改仍算 `added`；本次新增後又刪除則從清單移除。
- `changes` 是驗收清單的範圍依據；與 `base_ref` 起的實際差異不一致時，以實際差異為準並標記 `REVIEW_REQUIRED`，不得自行刪除差異中的項目。
- 5.5.0 之前建立、沒有這兩個欄位的 Work Item 照常進行；需要驗收清單時由 `adf-acceptance-checklist` 依版控差異與 Artifact 重建範圍，逐項請 Human 確認。

## Compact Artifacts

Module 預設使用以下 Artifact（路徑相對於 Module 根目錄）：

| Artifact | 路徑 | 主要識別碼 |
|---|---|---|
| Requirement | `spec/requirements.md` | `REQ-*` |
| Legacy 行為清單（MIGRATION、RETROFIT_VERIFY） | `analysis/legacy-behavior.md` | `LB-*` |
| Target 現況分析 | `analysis/target-observed.md` | — |
| 行為盤點（REFACTOR） | `analysis/refactor-analysis.md` | — |
| 安全分析（SECURITY_FIX） | `analysis/security-analysis.md` | — |
| Rules | `spec/rules.md` | `BR-*`、`VAL-*`、`Q-*`、`UI-*` |
| Standards 適用性 | `spec/standards.md` | `DEV-*`、`MIG-*` |
| Design | `design/design.md` | — |
| Frontend Prototype（非 Production Code） | `design/prototype/` | — |
| Prototype 審查 | `design/prototype-review.md` | — |
| Functional Scenario | `verification/functional-scenarios.md` | `FS-*` |
| Test Case | `verification/test-cases.md` | `TC-*` |
| 比對腳本與正規化結果 | `verification/compare/` | — |
| Legacy 原始結果與 DB／Side Effect | `verification/compare/legacy/` | — |
| 結果比對（MIGRATION、RETROFIT_VERIFY） | `verification/comparison.md` | — |
| Traceability | `verification/traceability.md` | — |
| 測試報告紀錄（每個 Work Item 一份，工作目錄只保留目前的） | `verification/test-report-<work_item.id>.md` | `TR-*` |
| 測試證據檔（log、截圖、報告） | `verification/evidence/<work_item.id>/` | — |
| 測試報告封存紀錄（工具寫入） | `verification/test-history.md` | — |
| 驗收清單（每個 Work Item 一份） | `verification/acceptance-<work_item.id>.md` | `AC-*` |
| 決策紀錄（自動駕駛，每個 Work Item 一份） | `decisions/<work_item.id>.md` | `DEC-*` |
| 規格書（Read Model） | `specification.md`（或 `srs.md`，擇一放在 Module 根目錄） | 引用上列 ID |

- `specification.md` 是給 Human 閱讀的彙整，不是 Source of Truth；與正式 Artifact 衝突時以正式 Artifact 為準並標記 `REVIEW_REQUIRED`。
- 專案根目錄的 `srs.md`（選用）是整個系統的需求規格書，不定義 ID；其中彙整自 Module 的內容同樣以正式 Artifact 為準。
- 寫入 Module 的檔案一律用上表路徑；表中沒有的產出先詢問 Human 放哪裡，不自行另開目錄或檔名。程式與測試程式寫在專案原本的目錄。
- 沒有使用者操作流程的 Module，`functional-scenarios.md` 可標示 not applicable。

## 實作與開發原則
所有設計、開發、測試與修正 Stage 都必須遵守以下原則：
1. **能刪除就不要新增**：優先以刪除不再使用的程式碼、過時分支或重複邏輯達成目標；能移除或簡化解決時，不額外疊加新檔案、新層級或相容包裝。刪除規格項目仍須保留列標 `REMOVED` 並登記 `work_item.changes`。
2. **撰寫容易閱讀的程式碼**：命名直接表達業務語意、函式職責單一、提早返回減少深層巢狀；優先寫直覺可讀的實作，不炫技、不為假設的未來需求預建抽象。
3. **最小必要變更**：只修改已核准 Design 與本次 Work Item 範圍，不順手重構、改格式或升級無關相依套件；無法避開的連帶修改須說明理由。

## 證據與完成
- 檔案存在不代表 Stage 已完成；完成以 Review 狀態與 Evidence 為準。
- 無法由 Evidence 證明的行為必須標記 `UNKNOWN` 或 `REVIEW_REQUIRED`，不得把推測寫成事實。
- 不得為了取得 `PASS` 而弱化 Expected Result，也不得由 Target 現況反推 Expected Result。
- **不得將編譯／建置／型別檢查／Lint 成功當作測試通過或功能驗證完成**；Coding 階段的自檢不能取代 Verification 階段的實際測試與測試報告。
- **自動化測試程式放進專案既有的測試目錄與測試指令**（單元、整合、API、E2E、回歸皆同），讓之後的修改與 CI 能重複執行；不得只寫在 Module 內。`verification/` 只放測試案例、報告與證據（含執行紀錄，不含作為回歸依據的測試程式）。專案沒有測試框架或測試指令時，先詢問 Human 要放哪裡，不自行引入相依套件。
- **產品功能測試以 E2E（端對端）測試為必要測試**；僅非產品、無使用者流程之純技術模組可標示 `不適用`，且必須寫明理由並交 Human 確認，AI 不得自行豁免。
- **測試完成後必須產出納管的測試報告紀錄**（`verification/test-report-<work_item.id>.md`），內容與格式由 `module-check.mjs --gate`（`G-14`）檢查並作為結案必要條件；不得手動刪除或改寫任何 Work Item 的測試報告；前一個 Work Item 的報告與證據只能在基準切換時以 `test-archive.mjs` 封存（`core/module-format.md` 12.7，確認可從 git 取回後才移除）。報告引用的 log、截圖或測試報告檔必須實際存在於納管位置並說明檔案內容，嚴禁以不存在檔案、空檔或偽造格式充數。
- AI 不能自行核准；需要 Human Gate 的 Stage 只有 Human 明確確認後才能標記 `APPROVED`。
- AI 自行決定的事項必須依 `core/module-format.md` 第 14 節的決策分級登記為 `DEC-*`；`HIGH` Risk（`D3`）與不可回復的動作（`D4`）不得由 AI 決定或執行。自動駕駛先行完成的 Stage 標 `provisional`，不算完成。
- Module Artifact 格式、ID 連結與結案預檢依 `core/module-format.md` 執行 `module-check.mjs`；工具只報告事實與阻擋缺漏，不取代 Human 核准。讀取 `core/module-format.md` 時只按需讀取本步驟需要的章節，勿整份全文讀入：`project.mjs resolve <project> core/module-format.md --section <n,n.n>` 輸出指定章節，`--toc` 列出章節。
- 由自動駕駛交接檔派發且 Preflight 摘要已標示「無」的 Hook／導引／術語查詢，可直接略過不重複執行查詢腳本。

## 專案通用語言（`glossary.md`）
- 專案根目錄的 `glossary.md` 是跨 Module 共用的術語表；格式、檢查與結案預檢見 `core/module-format.md` 第 15 節。
- **分析前預讀**：開始分析、設計、撰寫規則或測試、提問前，先以 `glossary.mjs <project> --module <module>` 讀取適用的術語；Artifact 與討論一律使用「術語」欄的說法，不使用「避免使用」的說法。遇到表中沒有或與定義不一致的說法時提問確認，不自行認定。
- **每個 Work Item 都要更新**：新增、修改或停用術語時同步更新 `glossary.md` 並記一列變更紀錄；沒有異動也要記一列 `NONE`。AI 寫入的術語一律 `DRAFT`，只有 Human 能改為 `APPROVED`。

## 模組地圖（`module-map.md`）
- 專案初始化或後來導入、建立第一個 Module 前，先以 `module-map.mjs scan` 盤點專案，向使用者說明推薦的切分策略與理由，由使用者選擇後產生 `module-map.md` 草稿；格式與檢查見 `core/module-format.md` 第 17 節。
- 專案有 `module-map.md` 時，建立 Module 依地圖的 Module ID、名稱與情境；不在地圖中的 Module 先詢問是否加入地圖。AI 寫入的地圖一律 `DRAFT`，只有 Human 能改為 `APPROVED`。

## 專案自訂 Hook
- 專案有 `standards/hooks.md` 且為 `APPROVED` 時，每支 Skill 進入其階段前執行 `hooks.mjs run <project> --module <module> --at before:<階段>`，把階段標為完成前執行 `--at after:<階段>`；階段對應與規則見 `core/module-format.md` 第 8 節。
- exit `1` 時不得進入該階段或標為完成，依流程檔修正後重新執行；exit `3` 時依流程檔執行流程型 Hook，以 `hooks.mjs record` 記錄，需要 Human 判斷的交給 Human。
- 不得為了通過而修改 `standards/hooks.md`、流程檔或 Hook 腳本，也不得手寫指令型 Hook 的結果；確認是誤判時以 `WAIVED` 記錄並交 Human 核准。

## 專案導引
- 專案有 `standards/guidance.md` 且為 `APPROVED` 時，每支 Skill 進入其階段前執行 `guidance.mjs list <project> --module <module> --at before:<階段> --skill <skill-id>`，讀完印出的每條導引再開始；規格見 `core/module-format.md` 第 16 節。
- 產出時遵守導引；導引與本檔、Skill 的禁止事項或 `APPROVED` 規範衝突時，以後者為準並向 Human 回報衝突。「逐項回應」導引在把階段標為完成前以 `guidance.mjs record` 記錄，`APPLIED` 的 Evidence 寫對應的 Artifact ID 或 `檔案:行號`。
- 使用者修正產出、指出漏項或表示不滿意時，修正後詢問一次是否記成導引，讓之後的 Module 在這個步驟先參考；同意時交 `adf-standard-authoring` 判斷是修改既有導引、新增導引，或應寫成規範或 Hook。使用者不需要時不再追問同一件事。
- 不得為了省略回應而停用、刪除或縮小導引，也不得把導引改為 `APPROVED` 或啟用；這些由 Human 決定。

## 識別碼與語言
- 穩定識別碼維持英文：`REQ-*`、`LB-*`、`BR-*`、`VAL-*`、`Q-*`、`UI-*`、`FS-*`、`TC-*`、`TR-*`（測試報告執行紀錄 ID，單一報告檔內唯一）、`AC-*`、`DEC-*`（決策紀錄，Module 內唯一）、`DEV-*`、`MIG-*`。
- 刪除項目時保留該列並將 `Status` 改為 `REMOVED`（寫明原因與 Work Item ID），不重複使用已刪除 ID。
- 人看的內容使用繁體中文；Skill ID、檔名、YAML/JSON Key、Work Type、Intent、Status 與程式代碼維持英文。術語對照見 `review/terminology.md`。

## Standards
- Project-wide Standards 放在專案 `standards/`。
- 官方規範範例（authoring Skill 的 assets）不是專案核准規範，不自動套用。
- 規範 frontmatter 必須有 `id`、`version`、`status`、`change_policy`，可加 `applies`（未寫時 `DEV-*` 適用全部 Work Type、`MIG-*` 只適用 `MIGRATION`）；規則內容、適用範圍或判定方式改變時必須升版。
- 規範改為 `APPROVED` 或升版後，執行 `standards-impact.mjs <project> --standard <ID> --write` 產生 `standards/impact/<ID>-<version>.md`，由 Human 決定各 Module 的處理；格式與判定見 `core/module-format.md` 第 9 節。
- Module 的 `spec/standards.md` 必須依規範現行版本評估每個適用的 `APPROVED` 規範並記錄版本；`module-check.mjs` 回報 `S-03`／`S-04`／`S-07` 時依 `change_policy` 回到最早受影響 Stage 重新驗證（manifest `revalidation`），不得只改版本欄或刪列消除差異。
