---
name: adf-ask
description: 唯讀查看 ADF 專案進度、Blocker、Review Gate 與下一個建議 Skill。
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
支援 Module Summary、`next`、`blockers`、`all`。執行唯讀診斷時，優先呼叫 `node <skill-root>/scripts/module-check.mjs modules/<module-id> --gate --json`（規格見 `core/module-format.md`）取得客觀的錯誤、覆蓋率與 `G-01～G-13` 阻擋狀態，再回覆目前 Work Type、Stage、Completed/Pending、Blockers，並只給一個建議的下一支 ADF Skill 或 Human Review。`adf-ask` 為 READ ONLY，不得執行建議 Skill 或直接修改 Artifact。

使用者要「報表」「進度總覽」「比較」「趨勢」或一次看多個 Module 時，執行 `node <skill-root>/scripts/report.mjs <project> [--module <id>] --next <module-id>=<建議 Skill>`（規格見 `core/module-format.md` 第 10 節）：只開啟報表網頁（背景啟動本機伺服器並以預設瀏覽器開啟），**不建立報表資料**；回覆網址、最新資料時間與重點數字，`--next` 帶入本次判斷的下一步。沒有資料或最新資料超過 24 小時時，提醒使用者在網頁上按「更新資料」，比較版本請到「比較」頁。只需要數字時改用 `--json`。報表工具不修改 Artifact，也不重新執行專案 Hook。

詢問「某個規範會影響哪些 Module」時，執行 `node <skill-root>/scripts/standards-impact.mjs <project> --standard <ID>`（不加 `--write`）回報各 Module 的結果與建議處理。
