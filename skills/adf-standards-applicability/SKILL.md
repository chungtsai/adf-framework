---
name: adf-standards-applicability
description: 判斷目前 Module 適用哪些 Development / Migration Standards。
---

# ADF Standards Applicability

## 目的
NEW/CHANGE/MIGRATION 讀取 APPROVED DEV-*；MIGRATION 額外判斷 MIG-*，並在 spec/standards.md 記錄適用理由與評估時的版本。規範在 Work Item 進行中新增或升版時，依版本落差重新評估。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 格式與自檢
- 依 `core/module-format.md` 以標準表格維護 `spec/standards.md`（必要欄位：`Standard`、`適用`、`理由`；標示 `不適用` 或 `CONFLICT` 時 `理由` 必填）。
- 寫入適用性文件後執行 `module-check.mjs` 自檢引用的 `DEV-*`/`MIG-*` 規範是否存在且狀態為 `APPROVED`（`R-06`）。
- 每個適用本 Work Type（frontmatter `applies`）的 `APPROVED` 規範都要列一列，`不適用` 也要列並寫理由；「版本」欄填評估時規範 frontmatter 的 `version`。自檢不得有 `S-03`（未評估）、`S-04`（版本空白或落差）、`S-05`（適用範圍不符）。
- 因 `S-03`／`S-04` 重新評估時（manifest `revalidation.required: true`），逐條讀新版規範後才更新列與版本，並列出評估結果改變的規範，交 `adf-develop` 決定後續要重新驗證的 Stage；`MIG-*` 結果改變時提醒重跑 `adf-result-normalization`、`adf-result-comparison`。

## 輸出
- `spec/standards.md`：每個規範的適用性、理由與版本。

## 本 Skill 官方資源
- `template/spec/standards.md` → `assets/standards.md`。
