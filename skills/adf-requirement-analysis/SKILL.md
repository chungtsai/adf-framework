---
name: adf-requirement-analysis
description: 分析 NEW 或 CHANGE 的需求與需求差異。
---

# ADF Requirement Analysis

## 目的
將需求整理為可追蹤的 REQ-*；CHANGE 僅更新受影響範圍，缺少必要資訊時不得自行補假設。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 格式與自檢
- 依 `core/module-format.md` 以標準需求表格維護 `spec/requirements.md`（必要欄位：`ID`、`名稱`、`Status`）；刪除需求時保留該列並將 `Status` 改為 `REMOVED`。
- 撰寫需求前先預讀 `glossary.md` 中適用本 Module 的術語，需求名稱與描述使用標準術語；出現新的業務名詞或既有名詞的定義改變時，同步在 `glossary.md` 新增或修改該術語（`DRAFT`，來源 ID 填對應 `REQ-*`）並記錄本 Work Item 的變更紀錄。
- 寫入需求文件後執行 `module-check.mjs` 自檢 `REQ-*` 語法、重複定義與 `work_item.changes` 登記是否無誤。

## 輸出
- `spec/requirements.md`：`REQ-*`。
- 專案根目錄 `glossary.md`：本 Work Item 的術語變更紀錄。

## 本 Skill 官方資源
- `template/spec/requirements.md` → `assets/requirements.md`。
