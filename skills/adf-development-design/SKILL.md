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

## 設計精簡原則
- 依 `core/invariants.md`「實作與開發原則」，設計時優先重用既有元件並刪除冗餘或過時模組，不為假設的未來需求增設多餘介面或包裝層。
- 若本次修改可透過移除既有元件或簡化流程完成，於 Design 對應章節明確列出預計刪除的類別、API 或檔案。

## 資料表使用（Table Usage）
`## Database` 必須維護 `### Table Usage` 表，每列一個「資料表 × 功能」：資料表、來源（`EXISTING` 現行／`NEW` 額外新增）、操作（`C`／`R`／`U`／`D`）、功能 ID、用途（例如「查詢使用者權限」）、限制（工具或權限限制，例如唯讀、不可刪除、需 DBA 執行 DDL）。現行資料表只要有讀寫就要列出；欄位定義見 `core/module-format.md` 10.5。進度報表的「網站地圖」依此表產生功能與資料表的 CRUD 關係。

## 模組關聯（Module Links）
本 Module 使用其他 Module 的功能（清單點擊開啟其他 Module 的畫面、嵌入、呼叫 API、送事件）時，在 `## Module Relations` 的 `### Module Links` 逐列記錄；欄位、允許值與檢查代碼以 `core/module-format.md` 第 11 節為準，全部欄位必填（沒有參數填 `無`、不適用填 `不適用`）。
- 只由使用的一方記錄；目標以「目標 Module」＋「目標功能」兩欄表示，不可只寫 ID。「觸發」引用本 Module 描述該操作的 `UI-*`／`FS-*`。
- 本 Module 開放給其他 Module 使用的功能，可選填 `### Entry Points`（類型與必填／選填參數）。
- 系統移轉時目標尚未移轉：Status 填 `PENDING`、選擇過渡處理（`HIDE`／`DISABLE`／`LEGACY`），目標功能未知填 `待定`，過渡行為交 `adf-screen-specification` 寫成 `UI-*`（11.5）。
- 寫入後執行 `module-check.mjs`，`X-*` 的 `ERROR` 必須修正；`X-10`、`X-11` 依 11.5 處理。

## 輸出
- `design/design.md`：設計、`Table Usage` 與 `Module Links`。

## 本 Skill 官方資源
- `template/design/design.md` → `assets/design.md`。
