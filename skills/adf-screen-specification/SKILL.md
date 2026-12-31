---
name: adf-screen-specification
description: 建立或更新具有業務意義的 UI Rule。
---

# ADF Screen Specification

## 目的
維護 UI-*：Visible、Hidden、Required、Readonly、Disabled、Permission、Action、Message、Table 與重要畫面狀態。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 跨 Module 的操作
開啟、嵌入或呼叫其他 Module 功能的 Action（例如清單點擊開啟訂單維護明細）寫成 `UI-*`：觸發條件、帶入的參數、權限不足或目標資料不存在時的畫面行為。目標尚未移轉時，另寫過渡行為（隱藏、停用並提示，或開啟 Legacy 畫面的網址與參數）。關聯本身由 `adf-development-design` 記錄在 `design/design.md` 的 Module Links，並以這些 `UI-*` 為觸發（`core/module-format.md` 第 11 節）。

## 輸出
- `spec/rules.md`：`UI-*` 畫面規則。
