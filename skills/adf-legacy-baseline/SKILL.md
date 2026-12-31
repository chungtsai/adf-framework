---
name: adf-legacy-baseline
description: 執行或取得 Legacy Golden Baseline。
---

# ADF Legacy Baseline

## 目的
保存 Legacy Raw Result 與必要 DB/Side Effect；Legacy 無法執行時標記 BLOCKED，不得人工捏造 Expected Result。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 基準權威
只在 `module.baseline.authority` 為 `LEGACY` 時執行（沒有該欄位的舊 Module 視為 `LEGACY`）。Module 已切換為 `APPROVED_BASELINE` 後，舊程式不再是比對基準，不要重建 Legacy baseline；需要追查舊行為時用 `cutover.legacy_ref` 取回舊程式（`core/module-format.md` 第 18 節）。

## 輸出
- `verification/compare/legacy/`：依 `TC-*` 保存 Legacy 原始結果、輸入、資料快照與執行時間。
