---
name: adf-migration-rule-authoring
description: 建立或修訂 Legacy 到 Target 的 Migration Rule。
---

# ADF Migration Rule Authoring

## 目的
建立 MIG-* 描述允許的語意/表示轉換、適用條件、Normalization 與驗證方式；重大變更需 Human Approval。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸出位置
- **只適用單一 Module 的 Migration Rule**：寫在該 Module `spec/rules.md` 的 `## Migration Rules` 章節表格，ID 用 `MIG-<module-id>-NNN`；欄位依 `core/module-format.md` §4（ID、依據 Standard、適用條件、Legacy 表示、Target 表示、規則或 Normalization、驗證方式、Source、Status）。
- **跨 Module 共用的轉換**：寫成專案 `standards/migration/` 的 MIG Standard（frontmatter `id`、`status`），由 `adf-standard-authoring` 管理。
- 兩者不可使用相同 ID；Module 內引用 `MIG-*` 時先找 Module 定義，找不到才找專案 `standards/`。

## 本 Skill 官方資源
- `standard/migration/frontend/page-to-dialog.md` → `assets/standards/migration/frontend/page-to-dialog.md`。
- `standard/migration/display-parity.md` → `assets/standards/migration/display-parity.md`。
- `standard/migration/legacy-vulnerability.md` → `assets/standards/migration/legacy-vulnerability.md`。
- `standard/migration/null-empty.md` → `assets/standards/migration/null-empty.md`。
- `standard/migration/roc-calendar.md` → `assets/standards/migration/roc-calendar.md`。

## 後續加入官方規範
`MIG-*` 官方範例的後續加入，依 `adf-standard-authoring`「後續加入官方規範」的步驟進行（同一支 `project.mjs STANDARDS`）。
