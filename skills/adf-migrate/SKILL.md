---
name: adf-migrate
description: 啟動與協調 Legacy 到 Target 的 MIGRATION 工作流程。
---

# ADF Migrate

## 目的
以 Legacy Evidence 為行為基線，經分析、規格、標準、設計、開發、Golden Test、Normalization、Comparison 與 Traceability 完成移轉。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 模組盤點
移轉多個 Legacy 作業、專案還沒有 `module-map.md` 時，建議先交 `adf-feature-init` 盤點（`module-map.mjs scan`），依選單作業與共用程式決定 Module 的切法與移轉順序；使用者不需要時直接開始，不強制。

## 基準切換
最後一個 MIGRATION 或 RETROFIT_VERIFY Work Item 結案、新系統切換上線後，比對基準的權威由 Legacy 改為 Approved Baseline（`core/module-format.md` 第 18 節）。
- 一次切換整個專案：用 `node <Skill 目錄>/adf-project-install/scripts/baseline-cutover.mjs plan <project> --all --by <Human> --legacy-ref <舊程式 commit 或 tag>` 預覽，Human 確認後執行 `apply`。部分切換則逐一用 `--module <id>`，沒切換的 Module 維持 Legacy 基準繼續比對。
- 切換只能由 Human 決定；不要替使用者填 `--by`，也不要手動改 `module.baseline`。`G-08` 待 Human 確認時，必須把 Human 對未涵蓋高風險 LB 的決策寫進 `--note`。
- 切換後 `verification/comparison.md` 凍結；新發現的行為差異一律交 `adf-feature-init` 開 `CHANGE`，不重新開 MIGRATION。依賴尚未切換的 Module 的關聯（Module Links `PENDING`）照原本流程處理。

## 輸出
- 各 Stage 依對應 Skill 寫入 Module 檔案，本 Skill 不另開檔案。
- `manifest.yaml`：Work Item 狀態與 Stage 進度。
