---
name: adf-develop
description: ADF 統一開發 Orchestrator，依 NEW、CHANGE、MIGRATION 與 Intent 執行下一個合法 Stage。
---

# ADF Develop

## 目的
檢查真實 Artifact 與 Review 狀態，判斷下一個合法 Stage 並執行；不得因檔案存在就判定完成。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 執行模式
- 本 Skill 一次判斷並執行一個 Stage，遇到問題即時與 Human 一問一答。使用者希望少介入、連續執行多個 Stage 時改用 `adf-autopilot`（`core/module-format.md` 第 14 節），它沿用本 Skill 的路由，但把可回復的決定記錄為 `DEC-*`、把 Human Gate 延後到批次審查包。
- 使用者想持續參與、但不想讓對話塞滿細節時，可告知輸入 `/adf-coordinator`：由統籌派子代理執行並轉達問題。
- 專案有進行中的自動駕駛或統籌時（`autopilot.mjs status`），不另外執行同一個 Module 的 Stage，避免兩邊狀態不一致；Stage 狀態為 `provisional` 時表示等待審查包核准。

## Intent Routing
- `SECURITY_FIX`：`adf-security-analysis` → Design/Implementation → `adf-security-verification` + Regression → Traceability。
- `REFACTOR`：`adf-refactor-analysis` → Characterization/Regression Baseline → Design/Implementation → Regression/Behavior Comparison → Traceability。
- Combined Intents 必須組合所有必要 Gate。
- `STANDARD_CHANGE` 是 Framework-level Trigger；進行中 Module 從最早受影響 Stage Revalidate，已完成 Module 依 policy 決定是否建立新的 `CHANGE`。
- 路由前執行 `module-check.mjs`：已完成的階段出現阻擋等級的 `S-03`／`S-04`／`S-07`（其他人新增或升版的規範）時，依 `core/module-format.md` 9.5 在 manifest 設 `revalidation.required: true`、`reason`、`standards`，把最早受影響 Stage 改回 `pending` 後路由到 `adf-standards-applicability`；`HUMAN` 等級交 Human 決定。重新驗證完成並經 Human 確認後才把 `revalidation.required` 改回 `false`。
- 因規範建立的 `CHANGE` 填 `work_item.trigger.type: STANDARD_CHANGE` 與 `trigger.standards`（`S-09`）。

## Functional Scenario Routing

- NEW / CHANGE / MIGRATION 若有使用者操作流程，在 Verification 階段由 `adf-test-generation` 建立或更新 `functional-scenarios.md`。
- 已完成的既有 Module 若缺少 Functional Scenario，建立新的 `CHANGE` Work Item 補做。
- Retrofit CHANGE 僅補 Scenario、Test 關聯與 Traceability，不應重新走 Implementation；除非過程發現並經 Human 確認存在真正的 Behavior Change。
- 不新增 `FUNCTIONAL_SCENARIO` Work Type，不新增 Work Type。

## Module 檢查與結案前哨

- 專案有 `APPROVED` 的 `standards/hooks.md` 時，路由到下一個 Stage 前先確認該 Stage 的 `before:` Hook 已通過（`hooks.mjs run --at before:<階段>`）；未通過時先處理 Hook，不跳過。
- 進入 `adf-development-complete` 前的強制結案預檢（`module-check.mjs --gate`，規則見 `core/module-format.md`）統一由 `adf-development-complete` 執行一次（避免重複執行兩次指令型 Hook）；`BLOCKED` 時依問題分類退回對應 Stage，不得直接結案。
- 針對既有已完成 Module 僅需修正格式或拆列 `verification/traceability.md`（不改變行為）時，建立 `Documentation Retrofit CHANGE`（`behavior.change_allowed: false`），不進入實作 Stage。

## Acceptance Routing

- Traceability 完成後、`adf-development-complete` 之前，執行 `adf-acceptance-checklist` 產生本次 Work Item 的驗收清單；Human 填寫並簽核後再執行一次回收結果。
- 驗收不通過時依清單回報的 `AC-*` 回到對應 Stage，修正後重新產生清單。

## Human-readable Specification

- Module 使用 `modules/<module-id>/specification.md` 作為 Human 閱讀入口（專案習慣用 SRS 時可改用 `modules/<module-id>/srs.md`，內容結構相同，兩者擇一）；它是由正式 ADF Artifacts / Evidence 彙整出的 Read Model，不是新的 Source of Truth。
- NEW / CHANGE / MIGRATION 在 Requirement、Rule、UI、Design、Functional Scenario 等 Human-readable 行為形成或變更後，建立或同步 `specification.md`。
- 依 `template/specification.md` 分兩部分撰寫，順序不可對調：
  1. **核心層（給人看，放最上方）**：摘要 → 流程圖 → 業務規則表 → 範例 → 例外與待確認事項。
  2. **實作層（放下半部）**：畫面與欄位映射 → 資料處理與 SQL 邏輯 → API Schema → 驗證與追溯。
- 核心層以業務語言寫出「誰、在什麼情況、做什麼、得到什麼結果」；資料表、欄位、SQL、API 路徑與程式名稱只寫在實作層，不可用 ID 代替說明。
- 尚未完成 Design 時先完成核心層，實作層標示「待 Design 完成」；Design 核准後補齊。
- 寫完後只讀核心層自我檢查，任一項答不出來就補寫；Artifact 沒有依據時列為待確認，不可推測：
  - 這個功能解決什麼問題、誰在什麼時候使用？
  - 從開始到完成有哪些步驟，不通過時會怎樣？
  - 有哪些規則會擋下或改變結果？
  - 是否至少有一個成功、一個被擋下的具體範例？
- 既有的舊格式規格書在下次同步時改為新結構，原有內容與 ID 移到對應段落，不可遺漏；不必只為格式另開 Work Item。
- 產生規格書時必須保留 `REQ-*`、`BR-*`、`FS-*`、`TC-*` 等來源 ID，讓 Human 可回到正式 Artifact 查證。
- 不得直接修改 `specification.md` 取代 Requirement / Rule / Design / Verification 的正式變更流程。
- 若規格書與正式 Artifact 衝突，以 Approved Source Artifact / Evidence 為準並標記 `REVIEW_REQUIRED`。

## 系統層級 SRS（`srs.md`，選用）

- 使用者要求 SRS、系統需求規格書或整個系統的說明時，依 `template/srs.md` 在**專案根目錄**建立或更新 `srs.md`，整個專案一份；單一功能的說明仍寫在該 Module 的 `specification.md`，不在同一個 Module 同時維護 `specification.md` 與 `srs.md`。
- 標示「彙整」的段落由 `module-map.md`、各 Module 的 `specification.md` 與 `spec/requirements.md`、`standards/`、`glossary.md` 整理；來源缺少時照實標示，不可補寫。
- 標示「人工」的段落（目的與範圍、使用者角色、外部介面、非功能需求、限制與假設）向 Human 詢問；可先由現有 Artifact 整理草稿並附依據，沒有依據的寫「待確認」。
- 更新既有 `srs.md` 時只重整「彙整」段落，保留人工內容；兩者矛盾時列入待確認事項，不可直接覆寫。`status` 只有 Human 可以改為 `APPROVED`。
- `srs.md` 不定義 ID，也不是 Module 需求的 Source of Truth；非功能需求要落實時，寫成 `standards/` 規範或 Module 的 `REQ-*` 走正式流程。
- 沒有 `srs.md` 不影響任何 Stage 或結案。已有 `srs.md` 且本次變更影響功能摘要、範圍或外部介面時，提醒使用者同步。

## 輸出
- 本次路由到的 Stage 依該 Skill 寫入對應檔案。
- `specification.md`（或 Module 根目錄的 `srs.md`）：Human 閱讀用的彙整。
- 專案根目錄 `srs.md`：使用者要求系統層級需求規格書時。
- `manifest.yaml`：Stage 狀態與 `revalidation`。

## 本 Skill 官方資源
- `template/specification.md` → `assets/specification.md`。
- `template/srs.md` → `assets/srs.md`。
