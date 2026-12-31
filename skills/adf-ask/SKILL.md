---
name: adf-ask
description: 唯讀查看 ADF 專案進度、Blocker、Review Gate 與下一個建議 Skill，以文字回覆。在想知道 Module 卡在哪、下一步做什麼時使用；要開啟進度報表網頁時改由使用者輸入 /adf-report，adf-ask 不開網頁。
---

# ADF Ask

## 目的
讀取 manifest 與實際 Artifact，回報目前 Stage、完成/待辦、Blocker，並只推薦一個下一步；不得修改專案檔案。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 導航規則
支援 Module Summary、`next`、`blockers`、`all`。執行唯讀診斷時，優先呼叫 `node <skill-root>/scripts/module-check.mjs modules/<module-id> --gate --no-rerun-hooks --json`（規格見 `core/module-format.md`；`--no-rerun-hooks` 不重新執行專案 Hook、不寫檔，`G-13` 依既有紀錄）取得客觀的錯誤、覆蓋率與 `G-01～G-18` 阻擋狀態，再回覆目前 Work Type、Stage、Completed/Pending、Blockers，並只給一個建議的下一支 ADF Skill 或 Human Review。`adf-ask` 為 READ ONLY，不得執行建議 Skill 或直接修改 Artifact。

專案有進行中的自動駕駛或統籌（`.adf/autopilot/runs/`）時，另執行 `node <skill-root>/scripts/autopilot.mjs status <project> --json`（唯讀）回報 run 狀態；等待審查時建議使用者回覆 `review-packet.md`，有等待回答的問題（`questions --json`，唯讀）時建議輸入 `/adf-coordinator`，不代替回覆。

一次看多個 Module 或要「進度總覽」的數字時，執行 `node <skill-root>/scripts/report.mjs <project> [--module <id>] --json`（規格見 `core/module-format.md` 第 10 節，不寫檔）並以文字回覆；進度要連同目前版本與性質一起說明（`modules[].revisions`，10.11，例如「V3 結案後異動，本版 40%」），不把結案後異動說成原功能未完成。`adf-ask` **不得開啟報表網頁或啟動本機伺服器**（不執行不帶 `--json` 的 `report.mjs`）；使用者要看網頁、圖表、版本比較、趨勢或給團隊看時，回覆請輸入 `/adf-report` 開啟，並附上本次判斷的下一步供它以 `--next` 帶入。

詢問「某個步驟有哪些專案導引」時，執行 `node <skill-root>/scripts/guidance.mjs list <project> [--module modules/<id>] [--at before:<階段>] [--skill <skill-id>]`（唯讀，不執行 `record`、`sample`）回覆導引摘要。

詢問「某個規範會影響哪些 Module」時，執行 `node <skill-root>/scripts/standards-impact.mjs <project> --standard <ID>`（不加 `--write`）回報各 Module 的結果與建議處理。

## 輸出
- 不產生檔案：唯讀，只在對話中回覆狀態與下一步。
