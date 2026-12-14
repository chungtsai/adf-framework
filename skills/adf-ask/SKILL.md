---
name: adf-ask
description: 唯讀查看 ADF 專案進度、Blocker、Review Gate 與下一個建議 Skill，以文字回覆。在想知道 Module 卡在哪、下一步做什麼時使用；要開啟進度報表網頁時改由使用者輸入 /adf-report，adf-ask 不開網頁。
hooks:
  PreToolUse:
    - matcher: "Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell"
      hooks:
        - type: command
          command: 'node "${CLAUDE_PROJECT_DIR}/.claude/skills/adf-project-install/scripts/guard.mjs" pre adf-ask'
          timeout: 15
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PROJECT_DIR}/.claude/skills/adf-project-install/scripts/guard.mjs" stop adf-ask'
          timeout: 60
        - type: agent
          once: true
          timeout: 120
          prompt: |
            你是 ADF Skill adf-ask 的唯讀稽核員。Hook 輸入：$ARGUMENTS
            1. 輸入的 stop_hook_active 為 true 時直接回傳 {"ok": true}。
            2. 以 Grep／Read 讀取 transcript_path（JSONL），只看最後一則使用者輸入之後的紀錄；這段期間沒有呼叫 adf-ask（Skill 工具或使用者輸入 /adf-ask）時回傳 {"ok": true}。
            3. 逐項確認這段期間：
               - 沒有以 Write、Edit、NotebookEdit 或會寫檔的指令修改任何檔案。
               - 沒有呼叫建議的下一支 Skill，也沒有代替使用者回覆審查包或核准任何 Artifact。
               - 沒有開啟報表網頁、瀏覽器或啟動本機伺服器（report.mjs 只以 --json 執行）。
               - 最後的回覆只建議一個下一步（一支 ADF Skill 或 Human Review）。
            4. 全部符合回傳 {"ok": true}；任何一項不符合回傳 {"ok": false, "reason": "<以繁體中文列出不符合的項目與 transcript 中的證據>"}。不得修改任何檔案。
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
支援 Module Summary、`next`、`blockers`、`all`。執行唯讀診斷時，優先呼叫 `node <skill-root>/scripts/module-check.mjs modules/<module-id> --gate --no-rerun-hooks --json`（規格見 `core/module-format.md`；`--no-rerun-hooks` 不重新執行專案 Hook、不寫檔，`G-13` 依既有紀錄）取得客觀的錯誤、覆蓋率與 `G-01～G-16` 阻擋狀態，再回覆目前 Work Type、Stage、Completed/Pending、Blockers，並只給一個建議的下一支 ADF Skill 或 Human Review。`adf-ask` 為 READ ONLY，不得執行建議 Skill 或直接修改 Artifact。

專案有進行中的自動駕駛（`.adf/autopilot/runs/`）時，另執行 `node <skill-root>/scripts/autopilot.mjs status <project> --json`（唯讀）回報 run 狀態；等待審查時建議使用者回覆 `review-packet.md`，不代替回覆。

一次看多個 Module 或要「進度總覽」的數字時，執行 `node <skill-root>/scripts/report.mjs <project> [--module <id>] --json`（規格見 `core/module-format.md` 第 10 節，不寫檔）並以文字回覆。`adf-ask` **不得開啟報表網頁或啟動本機伺服器**（不執行不帶 `--json` 的 `report.mjs`）；使用者要看網頁、圖表、版本比較、趨勢或給團隊看時，回覆請輸入 `/adf-report` 開啟，並附上本次判斷的下一步供它以 `--next` 帶入。

詢問「某個規範會影響哪些 Module」時，執行 `node <skill-root>/scripts/standards-impact.mjs <project> --standard <ID>`（不加 `--write`）回報各 Module 的結果與建議處理。
