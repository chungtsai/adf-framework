---
name: adf-development-complete
description: 只有所有適用 Gate、Test、Traceability 與 Blocker 都完成後才能結案。
---

# ADF Development Complete

## 目的
確認必要 Human Approval、測試、Traceability 與 Verification；MIGRATION 另需 Semantic Comparison 通過。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## Module 檢查預檢（強制）

- 進入任何結案判斷前，必須先執行 `node <skill-root>/scripts/module-check.mjs modules/<module-id> --gate`，並依 `core/module-format.md` 處置結果：
  - `exit 2`（工具無法執行或 YAML 超出子集）：立即停止，修正路徑或 `manifest.yaml` 語法後重跑。
  - `exit 1`（`BLOCKED`）：強制阻擋結案，逐項列出 `G-01～G-18` 阻擋原因、問題分類（A 類純格式／B 類追溯未對齊／C 類實質缺漏）與建議回退 Skill；AI 不得自行繞過。
  - `exit 3`（`HUMAN_REQUIRED`）：列出所有 `HUMAN` 項目，交由 Human 逐項確認適用性或補做決策。
  - `exit 0`（`READY`）：呈現覆蓋率與預檢摘要後，進入最終 Human Completion Gate。
- `G-18`（基準切換）：切換時結案的 MIGRATION／RETROFIT_VERIFY Work Item，G-08 通過後由 Human 決定是否切換基準（`baseline-cutover.mjs`，見 `adf-migrate`）；切換不是結案的前置條件，未切換時 `G-18` 為 `PASS` 或 `NOT_APPLICABLE`；`B-04`、`B-06` 為 `HUMAN`，請 Human 確認後改走 `CHANGE`。
- `--gate` 會重新執行專案 `standards/hooks.md` 登記的必要指令型 Hook（`G-13`，見 `core/module-format.md` 第 8 節）；`before:completion` 的流程型 Hook 需先依流程檔執行並記錄。
- 呈現給 Human Completion Gate 前，以 `node <skill-root>/scripts/report.mjs <project> snapshot --label "結案 <module-id>"` 建立一份有標籤的報表資料（`core/module-format.md` 第 10 節，存於 `.adf/reports/snapshots/`，不會被自動清理），作為簽核證據與日後比較的基準點；需要附件時以 `--out <file.html>` 匯出離線單檔。報表不重新執行 Hook，結案判斷仍以上面的 `--gate` 結果為準。
- 工具結論不等於核准；`L-08`（非 SELECT SQL）、`L-09`（Secret）、`G-02`/`G-05`/`G-06`/`G-14`/`G-15`（未核准／未定案／測試失敗／測試報告與 E2E 未通過／自動駕駛決策未確認或 Stage 仍為先行）一律不得豁免。
- `G-12` 會比對專案規範的現行版本：其他人在本 Work Item 期間新增或升版的規範（`S-03`／`S-04`／`S-06`）依 `change_policy` 阻擋或交 Human；MIGRATION 的 `G-08` 另檢查比對依據的 `MIG-*` 版本（`S-07`／`S-08`）。阻擋時依 `core/module-format.md` 9.5 回到最早受影響 Stage，不得只改版本欄。

## Functional Scenario Gate

- 若 Module 有使用者操作流程，Completion 前應確認主要流程已有 `FS-*`，且可追溯到 Test 與 Result。
- 純技術型 Module 或沒有 User Flow 的變更，可以標示 Functional Scenario 為 not applicable。
- 透過 CHANGE 補做 Scenario 時，只要 Scenario / Test / Traceability 完整且沒有發現需要修改 Business Behavior 的差異，即可完成此 Documentation Retrofit CHANGE。
- 若 Scenario 補建過程發現真正的 Behavior Gap，不得用文件掩蓋；應保留 `REVIEW_REQUIRED` 並另開行為修正 CHANGE。

## Human-readable Specification Gate

- 有 Human-visible / Business Behavior 的 Module，Completion 前應確認 `specification.md`（或 Module 根目錄的 `srs.md`）已建立且與本次已核准 Artifact 同步。
- 確認核心層（摘要、流程圖、業務規則表、範例）在最上方，且只讀這部分就能說明功能在做什麼；只有 ID 清單、空白段落或殘留範本註解時，退回 `adf-develop` 補寫。`G-10` 檢查規格書是否存在（`R-10`）與引用的 ID（`R-08`），不判斷內容品質；結果只有 `PASS` 或 `HUMAN`，不阻擋結案，`HUMAN` 時逐項請 Human 確認並留紀錄。
- `specification.md` 僅是 Human-readable Read Model；Completion 不得以它取代 Requirement、Rule、Design、Verification 或 Traceability Gate。
- CHANGE 若影響 Requirement、Rule、UI、Design、Functional Scenario 或其他 Human 可理解行為，應同步規格書。
- 純技術重構且 Human-visible / Business Behavior 未改變時，可以不改寫規格內容。
- 若規格書與正式 Artifact 不一致，不得結案為已同步；應標記 `REVIEW_REQUIRED`。

## Acceptance Gate

- Completion 前確認 `verification/acceptance-<work_item.id>.md` 存在，且 manifest `status.verification.acceptance` 為 `passed`；清單由 `adf-acceptance-checklist` 產生，結論只能由 Human 簽核。
- `in_review` 或 `failed` 時不得結案；`有條件通過` 只有在 Human 明確核准例外、且條件已寫入 `blockers` 與後續 Work Item 時才能結案。
- 只有 Human 可以把此 Gate 標示為 `not_applicable`（例如純技術變更且沒有任何可操作或可觀察的行為），理由寫入 manifest。
- manifest 沒有 `status.verification.acceptance`（5.5.0 之前建立的 Work Item）時，提醒可執行 `adf-acceptance-checklist`，由 Human 決定是否補做；未補做時不得宣稱已完成驗收。

## Glossary Gate

- Completion 前確認專案 `glossary.md` 已有本 Work Item 的變更紀錄（沒有新增或修改術語也要有一列 `NONE`），`G-16` 不得為 `BLOCKED`。
- 本次新增或修改、仍為 `DRAFT` 的術語（`G-16` 為 `HUMAN`）逐條請 Human 確認定義後才改為 `APPROVED`；AI 不得自行改狀態。

## Guidance Gate

- 專案有 `APPROVED` 的 `standards/guidance.md` 時，確認適用本 Work Item 的「逐項回應」導引都已以 `guidance.mjs record` 記錄（`G-17`，見 `core/module-format.md` 第 16 節）。
- `G-17` 為 `HUMAN`（缺少回應、回應後導引被修改、`NOT_APPLICABLE`／`UNAVAILABLE`、本次停用或縮小導引）時逐項交 Human 確認是否補做；缺少回應不阻擋結案，但不得代替 Human 判斷或自行補寫 Evidence。

## Test Report & E2E Gate

- Completion 前確認 `verification/test-report-<work_item.id>.md` 存在，並通過 `module-check.mjs --gate` 的 `G-14` 檢核（無 `T-01～T-12` 錯誤）。
- 結案時提醒使用者把測試報告與 `verification/evidence/<work_item.id>/` 一起 commit：下一個 Work Item 開始時會以 `base_ref` 封存，沒有提交的檔案不能封存（`core/module-format.md` 12.7）。
- 不得以編譯、建置、Lint 或跳過測試參數的結果宣稱測試通過（`T-06`）；產品功能模組必須包含實際執行且 `PASS` 的 `E2E` 測試紀錄（`T-08`）。
- 測試報告引用的 log、截圖與報告檔必須真實存在、格式正確且於「證據檔案清單」填寫具體檔案內容說明（`T-11`、`T-12`），嚴禁以不存在檔案、空檔或偽造格式充數。
- 僅純技術、無使用者操作流程且無前端異動之模組可將 `E2E 測試適用性` 標為 `不適用` 並寫明具體理由，於結案時交 Human 確認（`G-14` 為 `HUMAN`），AI 不得自行豁免；若 `status.verification.execution` 標為 `not_applicable` 但仍有有效 `TC-*`，同樣阻擋結案。

## 輸出
- `manifest.yaml`：Human 確認結案後的狀態與核准紀錄。
- `.adf/reports/snapshots/`：標籤為「結案」的報表資料。
