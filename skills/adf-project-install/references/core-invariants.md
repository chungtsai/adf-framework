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
| Rules | `spec/rules.md` | `BR-*`、`VAL-*`、`Q-*`、`UI-*` |
| Standards 適用性 | `spec/standards.md` | `DEV-*`、`MIG-*` |
| Design | `design/design.md` | — |
| Functional Scenario | `verification/functional-scenarios.md` | `FS-*` |
| Test Case | `verification/test-cases.md` | `TC-*` |
| 結果比對（MIGRATION、RETROFIT_VERIFY） | `verification/comparison.md` | — |
| Traceability | `verification/traceability.md` | — |
| 驗收清單（每個 Work Item 一份） | `verification/acceptance-<work_item.id>.md` | `AC-*` |
| 規格書（Read Model） | `specification.md` | 引用上列 ID |

- `specification.md` 是給 Human 閱讀的彙整，不是 Source of Truth；與正式 Artifact 衝突時以正式 Artifact 為準並標記 `REVIEW_REQUIRED`。
- 沒有使用者操作流程的 Module，`functional-scenarios.md` 可標示 not applicable。

## 證據與完成
- 檔案存在不代表 Stage 已完成；完成以 Review 狀態與 Evidence 為準。
- 無法由 Evidence 證明的行為必須標記 `UNKNOWN` 或 `REVIEW_REQUIRED`，不得把推測寫成事實。
- 不得為了取得 `PASS` 而弱化 Expected Result，也不得由 Target 現況反推 Expected Result。
- AI 不能自行核准；需要 Human Gate 的 Stage 只有 Human 明確確認後才能標記 `APPROVED`。
- Module Artifact 格式、ID 連結與結案預檢依 `core/module-format.md` 執行 `module-check.mjs`；工具只報告事實與阻擋缺漏，不取代 Human 核准。

## 專案自訂 Hook
- 專案有 `standards/hooks.md` 且為 `APPROVED` 時，每支 Skill 進入其階段前執行 `hooks.mjs run <project> --module <module> --at before:<階段>`，把階段標為完成前執行 `--at after:<階段>`；階段對應與規則見 `core/module-format.md` 第 8 節。
- exit `1` 時不得進入該階段或標為完成，依流程檔修正後重新執行；exit `3` 時依流程檔執行流程型 Hook，以 `hooks.mjs record` 記錄，需要 Human 判斷的交給 Human。
- 不得為了通過而修改 `standards/hooks.md`、流程檔或 Hook 腳本，也不得手寫指令型 Hook 的結果；確認是誤判時以 `WAIVED` 記錄並交 Human 核准。

## 識別碼與語言
- 穩定識別碼維持英文：`REQ-*`、`LB-*`、`BR-*`、`VAL-*`、`Q-*`、`UI-*`、`FS-*`、`TC-*`、`AC-*`、`DEV-*`、`MIG-*`。
- 刪除項目時保留該列並將 `Status` 改為 `REMOVED`（寫明原因與 Work Item ID），不重複使用已刪除 ID。
- 人看的內容使用繁體中文；Skill ID、檔名、YAML/JSON Key、Work Type、Intent、Status 與程式代碼維持英文。術語對照見 `review/terminology.md`。

## Standards
- Project-wide Standards 放在專案 `standards/`。
- 官方規範範例（authoring Skill 的 assets）不是專案核准規範，不自動套用。
- 規範 frontmatter 必須有 `id`、`version`、`status`、`change_policy`，可加 `applies`（未寫時 `DEV-*` 適用全部 Work Type、`MIG-*` 只適用 `MIGRATION`）；規則內容、適用範圍或判定方式改變時必須升版。
- 規範改為 `APPROVED` 或升版後，執行 `standards-impact.mjs <project> --standard <ID> --write` 產生 `standards/impact/<ID>-<version>.md`，由 Human 決定各 Module 的處理；格式與判定見 `core/module-format.md` 第 9 節。
- Module 的 `spec/standards.md` 必須依規範現行版本評估每個適用的 `APPROVED` 規範並記錄版本；`module-check.mjs` 回報 `S-03`／`S-04`／`S-07` 時依 `change_policy` 回到最早受影響 Stage 重新驗證（manifest `revalidation`），不得只改版本欄或刪列消除差異。
