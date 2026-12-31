---
name: adf-business-rule
description: 建立或更新 Business Rule 與 Validation Rule。
---

# ADF Business Rule

## 目的
在 spec/rules.md 維護 BR-*、VAL-*，記錄 Evidence、條件、預期行為與 Boundary。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 格式與自檢
- 依 `core/module-format.md` 將規則寫入 `spec/rules.md` 對應章節表格（`BR-*`、`VAL-*`、`Q-*`、`UI-*` 前綴須與章節相符），填齊 `Source` 與 `Status`。
- 先依 `glossary.md` 確認規則中業務名詞的定義；規則引入新的狀態、代碼或計算名詞時登記為 `DRAFT` 術語（來源 ID 填 `BR-*`／`VAL-*`），與既有定義衝突時標 `CONFLICT` 並提問，不改寫已 `APPROVED` 的術語。
- 寫入規則文件後執行 `module-check.mjs` 自檢章節前綴（`L-06`）、引用存在性（`R-01`）與 `Status` 合法值。

## 輸出
- `spec/rules.md`：`BR-*`、`VAL-*`。
- 專案根目錄 `glossary.md`：新增或改變定義的術語。

## 本 Skill 官方資源
- `template/spec/rules.md` → `assets/rules.md`。
