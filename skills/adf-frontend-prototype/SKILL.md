---
name: adf-frontend-prototype
description: 依 UI Rule 與 Standard 建立 Frontend Prototype。
---

# ADF Frontend Prototype

## 目的
Prototype 用於確認流程與互動，可使用 Mock Data；不是 Production Code，若無 UI Impact 可記錄理由後跳過。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸出
- `design/prototype/`：可操作的 Prototype 與 Mock Data，不放進 Production 原始碼目錄。
- `manifest.yaml`：`prototype.status`，沒有 UI Impact 時記錄理由。
