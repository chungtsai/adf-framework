---
name: adf-retrofit-verification
description: 對已完成移轉且 Legacy 仍存在的 Target 補做事後語意驗證。
---

# ADF Retrofit Verification

## 目的
預設 VERIFY ONLY；分析 Legacy 與 Target，使用相同案例做 Golden/Dual Execution、Normalization、Comparison 與 Traceability，缺陷經 Human Review 後另開 CHANGE。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 啟動條件
Active Work Item 必須是 `type: MIGRATION` 且 `intents` 含 `RETROFIT_VERIFY`（填法見 `core/invariants.md`「Work Model」）。manifest 不存在時先交 `adf-feature-init` 依該表建立；`type` 或 `intents` 不符時停止並說明，不自行改寫既有 manifest。

基準權威必須仍是 `LEGACY`（`module.baseline.authority`，沒有該欄位的舊 Module 視為 `LEGACY`）。已切換為 `APPROVED_BASELINE` 的 Module 不再以 Legacy 為比對基準：停止並說明，後續的差異改開 `CHANGE`（`core/module-format.md` 第 18 節，`B-04`）。

## Verify Only
第一階段禁止自動修改 Target。發現差異先保存 Evidence 與分類；確認為 `MIGRATION_DEFECT` 後，經 Human Gate 決定是否建立獨立 `CHANGE` 進行修復與 Re-Verify。

## 輸出
- `analysis/legacy-behavior.md`、`analysis/target-observed.md`：Legacy 與 Target 的分析證據。
- `verification/comparison.md`、`verification/traceability.md`：比對分類與追溯結果。
