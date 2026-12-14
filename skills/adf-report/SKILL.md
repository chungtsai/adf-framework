---
name: adf-report
description: 開啟 ADF 進度報表網頁（背景啟動本機伺服器並以瀏覽器開啟），給團隊或主管看所有 Module 的進度、結案預檢、需求與測試追溯圖、資料表雙向查詢、版本比較與趨勢，或匯出 Excel。只在使用者輸入 /adf-report 或明確要求「開啟報表網頁」時使用；只想用文字知道進度、Blocker 或下一步時改用 adf-ask，不開網頁。
disable-model-invocation: true
hooks:
  PreToolUse:
    - matcher: "Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell"
      hooks:
        - type: command
          command: 'node "${CLAUDE_PROJECT_DIR}/.claude/skills/adf-project-install/scripts/guard.mjs" pre adf-report'
          timeout: 15
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PROJECT_DIR}/.claude/skills/adf-project-install/scripts/guard.mjs" stop adf-report'
          timeout: 60
        - type: agent
          once: true
          timeout: 120
          prompt: |
            你是 ADF Skill adf-report 的唯讀稽核員。Hook 輸入：$ARGUMENTS
            1. 輸入的 stop_hook_active 為 true 時直接回傳 {"ok": true}。
            2. 以 Grep／Read 讀取 transcript_path（JSONL），只看最後一則使用者輸入之後的紀錄；這段期間沒有呼叫 adf-report（Skill 工具或使用者輸入 /adf-report）時回傳 {"ok": true}。
            3. 逐項確認這段期間：
               - 沒有執行 report.mjs snapshot 或 prune，也沒有修改 manifest.yaml 或任何 Artifact。
               - report.mjs 的 --out、--xlsx 只寫到使用者指定的位置。
               - 回覆包含報表網址（或離線檔路徑）與最新資料時間。
            4. 全部符合回傳 {"ok": true}；任何一項不符合回傳 {"ok": false, "reason": "<以繁體中文列出不符合的項目與 transcript 中的證據>"}。不得修改任何檔案。
---

# ADF Report

## 目的
以使用者明確要求為前提，開啟進度報表網頁；把「開啟網頁、啟動本機伺服器」這個有副作用的動作和唯讀的 `adf-ask` 分開，避免一般的進度詢問就打開瀏覽器。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸入

| 項目 | 條件 | 缺少時 |
|---|---|---|
| 使用者要求 | 輸入 `/adf-report`，或明確要求開啟報表網頁 | 不執行；只問進度時改用 `adf-ask` 文字回覆 |
| 專案 `modules/` | 至少一個 Module | 停止，回報 `report.mjs` 的錯誤（exit `2`） |
| `--module <id>` | 使用者指定只看某些 Module 時 | 省略，涵蓋全部 Module |
| `--next <module-id>=<skill>` | 本次對話已有 `adf-ask` 判斷的下一步時 | 省略，頁面顯示工具建議；不為了 `--next` 另做判斷 |

## 步驟
1. **確認要求**：使用者只想知道數字或下一步時，不開網頁，改用 `adf-ask`。
2. **開啟報表**：執行 `node <skill-root>/scripts/report.mjs <project> [--module <id>]... [--next <module-id>=<skill>]...`（規格見 `core/module-format.md` 第 10 節）。背景啟動只綁 `127.0.0.1` 的伺服器並以預設瀏覽器開啟，指令立即結束，不必等待。
3. **要 Excel 時**：提醒網頁頁首的「匯出 Excel」（匯出目前檢視的版本）；使用者要直接取得檔案時執行 `report.mjs <project> --xlsx <file.xlsx>`（當下計算，不建立報表資料，`core/module-format.md` 10.7）。
4. **無法開啟瀏覽器時**：遠端、無桌面或 `CI` 環境改用 `--no-open` 只取得網址，或 `--out <file.html>` 匯出離線單檔，並告知使用者原因。
5. **回覆**：網址、最新資料時間與重點數字（Stage 完成 %、結案預檢分布、Blockers）。沒有資料或最新資料超過 24 小時時，提醒使用者在網頁上按「更新資料」；需求與測試的連結看「追溯圖」頁，資料表與 Module 互查看「資料表」頁，比較版本請到「比較」頁，趨勢請到「趨勢」頁。

## 輸出
- 報表網址（或 `--out` 指定的離線單檔、`--xlsx` 指定的 Excel）。
- 不建立報表資料；資料由 Human 在網頁上按「更新資料」或 `report.mjs snapshot` 建立，存在 `.adf/reports/snapshots/`。

## 完成條件
- 已回覆網址或離線檔路徑，以及最新資料時間。
- 沒有修改任何 Artifact，也沒有建立報表資料。

## 禁止事項
- 使用者沒有明確要求時不得開啟網頁或啟動伺服器。
- 不得執行 `snapshot`、`prune`，不得修改 `manifest.yaml` 或任何 Artifact；`--out`、`--xlsx` 只寫到使用者指定的位置。
- 不重新執行專案 Hook；報表的結案預檢不取代 `module-check.mjs --gate`，「下一步」也不代表核准。

## 範例
輸入：`/adf-report`（前一輪 `adf-ask` 判斷 `S1610` 的下一步為 `adf-requirement-analysis`）

執行：`node <skill-root>/scripts/report.mjs . --next S1610=adf-requirement-analysis`

回覆：報表網址 `http://127.0.0.1:<port>/?t=…`；最新資料 2 天前（可能已過時，請按「更新資料」）；3 個 Module，Stage 完成 58%，結案預檢 READY 1、BLOCKED 2。
