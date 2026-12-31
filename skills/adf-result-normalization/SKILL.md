---
name: adf-result-normalization
description: 依核准 MIG-* 將不同表示轉成可比較的語意結果。
---

# ADF Result Normalization

## 目的
只允許 APPROVED Migration Rule 參與 Normalization；不得用 Normalization 隱藏真正 Business Difference。

## 套用紀錄
- 實際套用的每個 `MIG-*` 與版本（專案規範寫 frontmatter 的 `version`，Module `spec/rules.md` 的模組層規則寫 `—`）記在 `verification/comparison.md` 的「套用的 Migration Rule」，供 `module-check.mjs` 判斷比對是否過期（`S-07`）。
- `spec/standards.md` 標為適用的 `MIG-*` 都要處理；判斷不需要轉換時也列入表格，並在來源欄註明。
- 規範升版或新增適用的 `MIG-*`（`S-07`）時，依新版重新正規化，再交 `adf-result-comparison` 重新分類。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸出
- `verification/compare/`：正規化後的結果與轉換腳本。
- `verification/comparison.md`：「套用的 Migration Rule」。
