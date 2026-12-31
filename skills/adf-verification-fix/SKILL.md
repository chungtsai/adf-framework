---
name: adf-verification-fix
description: 追查測試失敗或驗證差異的 Root Cause 並修正正確的規格、設計或程式層，修正後交由 adf-new-test 重測並追加測試報告紀錄。在測試或比對出現 FAIL／MIGRATION_DEFECT／SPEC_GAP 時使用；一般新功能開發改用 adf-develop。
---

# ADF Verification Fix

## 目的
沿 Test → Rule → Standard → Requirement/Legacy Evidence → Design → Code 追查根本原因並修正正確 Layer；修正時優先刪除錯誤或冗餘邏輯、維持程式碼易讀性，禁止弱化 Expected Result 或以編譯通過取代重測。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸入

| 來源 | 最低要求 | 缺少時 |
|---|---|---|
| `verification/test-report-<work_item.id>.md` 或 `verification/comparison.md` | 含至少一筆 `FAIL`、`BLOCKED` 或 `MIGRATION_DEFECT` | 確認失敗來源後再進入修正 |
| `verification/test-cases.md` | 失敗對應的 `TC-*` 已定義 | 停止，補齊 `TC-*` 後再排查 |
| `design/design.md`、`spec/rules.md` | 可追溯受影響元件與規則 | 依斷鏈提示先補齊上游規格 |

## 步驟
1. **定位 Root Cause 層級**：對照失敗的 `TC-*`／`TR-*`、Stack Trace、實測輸出與已核准的 `REQ-*`／`BR-*`／`VAL-*`／`UI-*`／`Design`，判定錯誤屬於測試資料問題、實作缺陷、Design 遺漏或規格本身缺口（`UNKNOWN`／`CONFLICT`）。
2. **跨層處置**：若根本原因在 Requirement、Rule 或 Design，停止修改程式，標記 `REVIEW_REQUIRED` 並退回對應分析或設計 Stage 經 Human 確認。
3. **修正程式或測試**：確認屬實作或測試腳本錯誤後，遵循 `core/invariants.md`「實作與開發原則」進行最小且易讀的修正，優先消除造成錯誤的冗餘狀態或分支而非疊加特例修補。
4. **回測與更新報告**：修正完成後回到 `adf-new-test` 重新執行失敗案例及受影響的 `E2E`／`REGRESSION` 測試，並於 `verification/test-report-<work_item.id>.md` 追加新的 `TR-*` 紀錄列（保留先前失敗列）。

## 輸出
- 修正後的程式碼、測試腳本或退回上游 Stage 的 `REVIEW_REQUIRED` 紀錄。
- 交接 `adf-new-test` 產生重測 `TR-*` 紀錄並更新 `verification/traceability.md`。

## 完成條件
- Root Cause 層級明確且修正落於正確 Layer。
- 修正後已實際重跑測試（含受影響的 `E2E` 與 Regression），不再只有編譯通過。
- 重測結果已於測試報告追加紀錄並同步 `verification/traceability.md`。

## 禁止事項
- 不得為了取得 `PASS` 而放寬 Expected Result、刪除失敗測試案例或刪掉測試報告中的失敗 `TR-*` 列。
- 不得以編譯、型別檢查或局部單元測試通過取代受影響的 E2E 與 Regression 重測。
- 不得跳過上游核准直接改寫業務規則來配合錯誤實作。

## 範例
輸入：`TR-001`（`E2E`、`TC-031`）因後端未檢查已停用帳號狀態而 `FAIL`。

輸出：定位為後端實作漏掉 `BR-003` 判斷，於 `AccountService.disable()` 補上早退檢查後重新執行 `adf-new-test`，在測試報告追加 `TR-003`（`E2E`、`TC-031`、`PASS`）並更新結論為 `PASS`。
