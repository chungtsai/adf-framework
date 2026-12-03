---
name: adf-development-design
description: 建立或更新 Target Development Design 與 Traceability。
---

# ADF Development Design

## 目的
在 design/design.md 記錄 Architecture、Frontend、API、Backend、Database、Security、Validation、Error、Transaction 與相關 Rule ID。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 資料表使用（Table Usage）
`## Database` 必須維護 `### Table Usage` 表，每列一個「資料表 × 功能」：資料表、來源（`EXISTING` 現行／`NEW` 額外新增）、操作（`C`／`R`／`U`／`D`）、功能 ID、用途（例如「查詢使用者權限」）、限制（工具或權限限制，例如唯讀、不可刪除、需 DBA 執行 DDL）。現行資料表只要有讀寫就要列出；欄位定義見 `core/module-format.md` 10.5。進度報表的「網站地圖」依此表產生功能與資料表的 CRUD 關係。

## 本 Skill 官方資源
- `template/design/design.md` → `assets/design.md`。
