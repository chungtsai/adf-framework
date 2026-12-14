---
name: adf-feature-init
description: 初始化或重用 ADF Module 結構與 manifest。
---

# ADF Feature Init

## 目的
建立必要目錄與 manifest；CHANGE 必須重用既有 Module，並分開記錄 module.origin 與目前 work_item.type。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 本 Skill 官方資源
- `template/manifest.yaml` → `assets/manifest.yaml`。
- `template/glossary.md` → `assets/glossary.md`（專案層通用語言，見 `core/module-format.md` 第 15 節）。

先確認專案已導入；專案安裝由 adf-project-install 負責。從資源清單解析所有 Module 範本，來源缺少時提示安裝。只建立新的 Module；CHANGE 不覆寫既有文件或 manifest。

既有系統導入時，`work_item.type`、`work_item.intents`、`module.origin`、`behavior.change_allowed` 依 `core/invariants.md`「Work Model」的情境表填寫，並依 manifest 範本末端的註解調整 `status` 與 `review.approval.required`。使用者沒說清楚有沒有 Legacy 時先詢問，不自行選擇情境。

建立 Work Item（包含 CHANGE 重用既有 Module）時，`work_item.base_ref` 填目前的 git commit（`git rev-parse HEAD`；工作目錄有尚未 commit 的變更時先提醒使用者），`work_item.changes` 三個清單從空白開始，`status.verification.acceptance` 設為 `pending`。CHANGE 在既有 Module 開始新的 Work Item 時，只更新 `work_item` 區塊與本次需要重跑的 `status`，不清除 `behavior.preserve` 等既有紀錄；前一個 Work Item 的驗收清單與測試報告（`verification/test-report-*.md`）皆保留在 `verification/`，不得刪除或改寫。

專案根目錄沒有 `glossary.md` 時，以 `node <Skill 目錄>/adf-project-install/scripts/glossary.mjs init <project>` 由範本建立（已存在不覆寫）。建立或重用 Module 開始新的 Work Item 時，先讀適用本 Module 的術語（`glossary.mjs <project> --module <module>`），把使用者描述中與術語不一致的說法改用標準術語向使用者確認 Work Item 標題與範圍。
