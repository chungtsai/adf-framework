---
name: adf-standard-impact-analysis
description: 唯讀分析 Standard 新增或升版對各 Module 的影響。
hooks:
  PreToolUse:
    - matcher: "Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell"
      hooks:
        - type: command
          command: 'node "${CLAUDE_PROJECT_DIR}/.claude/skills/adf-project-install/scripts/guard.mjs" pre adf-standard-impact-analysis'
          timeout: 15
  Stop:
    - hooks:
        - type: command
          command: 'node "${CLAUDE_PROJECT_DIR}/.claude/skills/adf-project-install/scripts/guard.mjs" stop adf-standard-impact-analysis'
          timeout: 60
        - type: agent
          once: true
          timeout: 120
          prompt: |
            你是 ADF Skill adf-standard-impact-analysis 的唯讀稽核員。Hook 輸入：$ARGUMENTS
            1. 輸入的 stop_hook_active 為 true 時直接回傳 {"ok": true}。
            2. 以 Grep／Read 讀取 transcript_path（JSONL），只看最後一則使用者輸入之後的紀錄；這段期間沒有呼叫 adf-standard-impact-analysis（Skill 工具或使用者輸入 /adf-standard-impact-analysis）時回傳 {"ok": true}。
            3. 逐項確認這段期間：
               - 只寫入 standards/impact/ 下的影響分析紀錄，沒有修改 modules/ 下的任何檔案（manifest、spec/standards.md、比對報告）。
               - 已存在的影響分析紀錄沒有被覆蓋或刪除。
               - 「Human 決策」只填入使用者在對話中明確表示的決定，沒有替 Human 決定。
            4. 全部符合回傳 {"ok": true}；任何一項不符合回傳 {"ok": false, "reason": "<以繁體中文列出不符合的項目與 transcript 中的證據>"}。不得修改任何檔案。
---

# ADF Standard Impact Analysis

## 目的
不得自動修改 Module；依 REQUIRED、RECOMMENDED、NEW_WORK_ONLY 與目前 Stage 回報影響、嚴重度及下一步。多人協作時，新增或升版的規範必須讓每個 Module 都被判斷到，不靠口頭通知。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸入

| 來源 | 最低要求 | 缺少時 |
|---|---|---|
| 規範檔 | 專案 `standards/` 中 `APPROVED`、有 `version` 的 `DEV-*`／`MIG-*` | 停止，先依 authoring Skill 補 frontmatter（`S-02`）並由 Human 核准 |
| Module | 專案 `modules/*/manifest.yaml` | 沒有 Module 時回報「沒有受影響的 Module」 |

## 步驟
1. 執行 `node <skill-root>/scripts/standards-impact.mjs <project> --standard <ID>`（不指定時分析全部 `APPROVED` 規範），取得每個 Module 的結果、建議處理與最早受影響 Stage；exit `2` 時停止並回報原因。
2. 檢視結果後執行 `--write` 產生 `standards/impact/<ID>-<version>.md`（已存在不覆蓋）。
3. 依下方 Change Policy 向 Human 逐一說明需處理與交 Human 的 Module；`MIG-*` 另說明「Migration 差異分類」，請 Human 判斷是放寬、收緊或兩者。
4. Human 的決定寫入影響分析紀錄的「Human 決策」；進行中 Module 的處理交給該 Module 的 `adf-develop`，已完成 Module 需要時另建 `CHANGE`。

## 輸出
- `standards/impact/<ID>-<version>.md`：受影響 Module、建議處理、最早受影響 Stage、Human 決策。
- 不修改任何 Module Artifact 或 manifest。

## 完成條件
- 指定規範的現行版本都有影響分析紀錄。
- 每個「需處理」或「交 Human」的 Module 在「Human 決策」都有決定。

## Change Policy
- 進行中：回到最早受影響 Stage 重新驗證。
- Completed + `REQUIRED`：建議建立 `CHANGE`，trigger=`STANDARD_CHANGE`。
- Completed + `RECOMMENDED`：回報給 Human 決定。
- `NEW_WORK_ONLY`：不得強迫已完成 Module 回補；進行中的 Work Item 只有在開始時（`base_ref`）規範已核准才要求評估。
- 最早受影響 Stage：`DEV-*` 為 `standards`（再依評估結果重新驗證設計、開發與測試）；`MIG-*` 為 `standards` → `normalization` → `comparison`。

## 禁止事項
- 不得替其他 Module 修改 `spec/standards.md`、manifest 或比對報告。
- 不得以「影響分析已完成」取代各 Module 的重新評估；各 Module 結案時仍由 `module-check.mjs --gate` 的 `G-12`／`G-08` 判定。
