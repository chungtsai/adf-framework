---
name: adf-tech
description: 以瀏覽器開啟 ADF 教學網站（操作台：情境導入、安裝與更新、日常提示詞、術語、檔案說明、結案預檢與文件調整指引、情境流程動畫）。網站是 Skill 內附的本地靜態網頁，與已安裝的 ADF 版本相同，不連 GitHub、內網或沒有網路也能開。只在使用者輸入 /adf-tech 或明確要求「開啟教學網站／操作台」時使用；要看專案進度改用 adf-report，只想用文字問下一步改用 adf-ask。
disable-model-invocation: true
hooks:
  PreToolUse:
    - matcher: "Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell"
      hooks:
        - type: command
          command: 'node "${CLAUDE_PROJECT_DIR}/.claude/skills/adf-project-install/scripts/guard.mjs" pre adf-tech'
          timeout: 15
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PROJECT_DIR}/.claude/skills/adf-project-install/scripts/guard.mjs" stop adf-tech'
          timeout: 60
        - type: agent
          once: true
          timeout: 120
          prompt: |
            你是 ADF Skill adf-tech 的唯讀稽核員。Hook 輸入：$ARGUMENTS
            1. 輸入的 stop_hook_active 為 true 時直接回傳 {"ok": true}。
            2. 以 Grep／Read 讀取 transcript_path（JSONL），只看最後一則使用者輸入之後的紀錄；這段期間沒有呼叫 adf-tech（Skill 工具或使用者輸入 /adf-tech）時回傳 {"ok": true}。
            3. 逐項確認這段期間：
               - 只以 open.mjs 開啟本地網頁，沒有改開 GitHub Pages 或其他線上網址。
               - 沒有建立或修改任何檔案（包含 assets/site/ 的網頁）。
            4. 全部符合回傳 {"ok": true}；任何一項不符合回傳 {"ok": false, "reason": "<以繁體中文列出不符合的項目與 transcript 中的證據>"}。不得修改任何檔案。
---

# ADF Tech

## 目的
讓使用者在 Agent 中一個指令開啟 ADF 教學網站（操作台），不必記網址、也不依賴 GitHub Pages：開啟的是本 Skill 內附、與已安裝版本相同的本地靜態網頁。開啟瀏覽器有副作用，所以只由使用者明確要求時執行。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸入

| 項目 | 條件 | 缺少時 |
|---|---|---|
| 使用者要求 | 輸入 `/adf-tech`，或明確要求開啟教學網站／操作台 | 不執行；問題可用文字回答時直接回答 |
| `--page flows` | 使用者要看「情境流程動畫」時 | 省略，開啟操作台首頁（`index`） |
| 網頁檔 | 本 Skill 的 `assets/site/index.html`、`assets/site/flows.html` | 停止並回報 exit `2`，請使用者重新安裝 ADF（不改開線上版） |

## 步驟
1. **確認要求**：使用者只是問某個用法或術語時，直接以文字回答並提示可輸入 `/adf-tech` 開啟網站；不主動開啟瀏覽器。
2. **開啟網站**：執行 `node <本 Skill 目錄>/scripts/open.mjs [--page index|flows]`。以系統預設瀏覽器開啟本地檔案（Windows `explorer.exe`、macOS `open`、Linux `xdg-open`，不經 shell 字串），指令立即結束。
3. **無法開啟瀏覽器時**：遠端、無桌面或 `CI` 環境加 `--no-open`（或 `ADF_NO_OPEN=1`），只印出檔案路徑與 `file://` 網址，請使用者自行開啟或把 `assets/site/` 複製到有瀏覽器的電腦。
4. **回覆**：開啟的頁面與 `file://` 網址；依使用者目的指出網站上的位置（例如「一鍵安裝與更新」「日常提示詞」「關鍵字定義與用途」「Module 強制結案預檢」，或「情境流程動畫」）。

## 輸出
- 瀏覽器開啟的本地網頁，或印出的檔案路徑與 `file://` 網址。
- 不建立、不修改任何專案檔案，不啟動伺服器，不連線到 GitHub。

## 完成條件
- 已回覆開啟的頁面與 `file://` 網址（或無法開啟瀏覽器的原因）。
- 沒有修改任何專案檔案或 Artifact。

## 禁止事項
- 使用者沒有明確要求時不得開啟瀏覽器。
- 不得改開 GitHub Pages 或其他線上網址；找不到本地網頁時停止並請使用者重新安裝。
- 不得修改 `assets/site/` 的網頁；網站內容的來源是 ADF repo 的 `docs/workbench/`。
- 網站上的提示詞與指令只是範例；依網站操作前仍以實際 Artifact、`adf-ask` 與 `module-check.mjs` 的結果為準。

## 範例
輸入：`/adf-tech 我想看移轉流程怎麼走`

執行：`node .claude/skills/adf-tech/scripts/open.mjs --page flows`

回覆：已開啟本地教學網站「情境流程動畫」（`file:///…/.claude/skills/adf-tech/assets/site/flows.html`），選「尚未移轉」情境即可看到 adf-migrate 的各階段；操作台首頁可輸入 `/adf-tech` 開啟。
