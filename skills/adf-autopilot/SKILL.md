---
name: adf-autopilot
description: 連續自動執行 ADF Stage 的調度者：把 Module 的待辦 Stage 交給子代理依交接檔執行，AI 依決策分級自行決定可回復的事項並記錄 DEC-*，高風險問題與 Human Gate 延後到一份批次審查包，可中斷續跑。在使用者希望少介入、一次跑完多個 Stage 或多個 Module 時使用；想持續參與、逐題回答時由使用者改用 /adf-coordinator，要一次一步用 adf-develop，只想看進度用 adf-ask。
---

# ADF Autopilot

## 目的
讓使用者只需下指令與看一次審查包：可回復的決定由 AI 依 Evidence 先行並留下可推翻的紀錄，不可回復與高風險的事一律交 Human；調度者只讀程式產生的進度摘要，避免上下文撐爆。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸入

| 項目 | 最低狀態 | 缺少或未達狀態時 |
|---|---|---|
| 使用者指令 | 有目標與 Module（例如「order-query 的 CHANGE：新增出貨日查詢」） | 沒有目標時詢問一次；沒有 Module 時依目標建議，請使用者確認 |
| `modules/<id>/manifest.yaml` | 已有 Active Work Item（`work_item.id` 不是 `CHANGE_ME`） | 先以 `adf-feature-init` 建立 Work Item |
| `.adf/autopilot/policy.yaml` | 選填；`template/autopilot/policy.yaml` 為範本與預設值 | 不存在時使用預設值，不自行建立或修改 |
| 決策分級與檔案格式 | `core/module-format.md` 第 14 節 | — |

## 步驟
工具一律以 `node <skill-root>/adf-project-install/scripts/autopilot.mjs <子指令> <project> --json` 執行（下稱 `autopilot`）。

1. **續跑或建立**：執行 `autopilot status`。有進行中的 run 時從它續跑（不重做已完成或先行完成的任務，並遵守回傳的 `constraints`）；狀態為 `WAITING_REVIEW` 時，審查包已存在，不重新執行 `packet`，直接處理第 7 步的使用者回覆。沒有時執行 `autopilot start --goal "<目標>" --module <id>... [--constraint "<約定>"]...`，把使用者交代的限制（例如「不要讀某份文件」）逐條帶入；回傳 `state: DONE`（沒有待辦 Stage）時跳到第 8 步。
2. **取得任務**：執行 `autopilot next --dispatch`（同時產生交接檔）。`done: true` 時跳到第 8 步；`stop: true`（exit 3）時跳到第 6 步；否則取得最多 `parallel` 個可執行任務（同一個 Module 一次一個）。
3. **派發**：為本波次每個任務各派一個子代理（任務有 `stages` 時是整個工作段），提示只寫：「讀取 `<handoff 路徑>` 並依其完成；回覆只寫『已完成』，結果寫在交接檔尾端的回報區塊。」互不相依的任務並行派發。任務的 `models` 有目前環境（`claude-code` 或 `codex`）的值時，開子代理時指定該模型，否則不指定（`core/runtime-compat.md`「子代理的模型」）。開不了子代理時改到第 9 步。
4. **登記**：子代理結束後執行 `autopilot record <T-1> [T-2 ...] --then-next`。**只讀工具的 JSON 輸出**，不讀子代理的完整回覆、交接檔內容或 Artifact。回傳有 `notice` 時轉達使用者。
5. **循環**：依回傳的 `next` 照第 2、3 步繼續（需要總覽時才讀 `.adf/autopilot/runs/<run>/progress.md`）。`record` 回傳 `stop: true` 時等其他執行中的任務都 `record` 後跳到第 6 步。
6. **獨立驗收**：先以 `report.mjs <project> --json` 或 `module-check.mjs modules/<id> --gate --no-rerun-hooks --json` 取得各 Module 的唯讀預檢結果；若本次 run 有 `AUTO` 的 `D2` 決策，再派一個沒有參與執行的子代理逐一檢查那些 `D2` 決策與其 Evidence（不支持時以 `autopilot decide` 另登記 `D3`、`--conflict`），回覆 ≤10 行。沒有 `AUTO` `D2` 決策時可省去額外審查子代理。
7. **批次審查包**：執行 `autopilot packet`，回覆使用者一段摘要（完成、先行、等待決定、待核准 Gate 與各等級決策的數量）與審查包路徑 `.adf/autopilot/runs/<run>/review-packet.md`，並建議使用者看審查包時先清空對話（`/clear`），看完再輸入 `/adf-autopilot` 續跑（對話閒置過久再繼續，要重讀整段內容），然後結束本次執行。使用者回覆後（在檔案填寫 `answers`，或在對話中回覆），把**使用者明確給的答案**逐字填入 `answers`（代號照審查包所列，多個 Module 時為 `T-011_DEC-001`；使用者只說 `DEC-001` 而有多個符合時先問是哪一個），執行 `autopilot apply-review`，回報結果；使用者要由前面的 Stage 修正時，填 `RETURN <Stage>[, <Stage>]: <指示>`；回傳 `state: DONE` 時跳到第 8 步，否則從第 2 步續跑。
8. **結束**：全部任務完成時，工具已刪除執行暫存，依回傳的 `progress_text` 回報各 Module 的狀態（`cleaned: false` 時請使用者手動刪除該 run 資料夾），建議使用者執行 `adf-acceptance-checklist`（Human 簽核驗收）後再執行 `adf-development-complete`；兩者不由本 Skill 執行。
9. **開不了子代理**：依 `core/runtime-compat.md`「子代理」執行 `autopilot undispatch`，提醒使用者並等候選擇；沒有得到選擇就停止。`next` 回傳 `execution_hint` 時先確認現在能不能開子代理，能就執行 `execution agent` 恢復派工。使用者同意在同一個 session 執行時（`execution inline`），自己依交接檔執行一個任務、填寫回報區塊後 `record`，再停下來請使用者選擇清空對話後輸入 `/adf-autopilot` 續跑，或直接繼續；省略第 6 步的獨立審查，並在摘要說明哪些任務未隔離執行。

## 輸出
- `.adf/autopilot/runs/<run>/`（暫存，不提交；全部完成後由工具刪除）：`plan.json`（任務狀態，只由工具寫入）、`progress.md`、`journal.jsonl`（調度與 D0 紀錄）、`handoff/T-*.md`（登記成功後刪除）、`review-packet.md`（列出核准後會改為 `APPROVED` 的列；套用後改名為 `review-packet-<時間>.applied.md`）。
- Module 的 `decisions/<work_item.id>.md`（`DEC-*`，範本 `template/autopilot/decisions.md`）。
- Module manifest 的 Stage 狀態：Human Gate 與上游未核准的 Stage 為 `provisional`，核准後為 `done`；退回或推翻時改回 `pending`。
- 子代理依各 Stage Skill 產生的正式 Artifact。

## 完成條件
- `autopilot next` 回傳 `done: true`，或已產生審查包並交給使用者。
- 每個 AI 自行決定的事項都有 `DEC-*`；`module-check.mjs --gate` 沒有 `P-*` 錯誤。
- 沒有任務停在 `RUNNING`（每個派發的任務都已 `record`）。

## 禁止事項
- 不得自行填寫或推測審查包的 `answers`；只能填入使用者明確給的答案。使用者說「全部照建議」時，只能套用 `D1_ALL: ACCEPT` 與逐條列出的 `D2` `ACCEPT`，不得代替 Human 核准 Gate 或回答 `D3`／`D4`。
- 不得把使用者的限制只寫在派工提示：執行中新增的限制用 `autopilot.mjs constraint <project> add "<原文>"` 記錄（只跟調度者有關的加 `--scope dispatch`），工具會寫入之後每份交接檔。
- 不得自行刪除 `.adf/autopilot/` 的檔案；清理只由工具執行。
- 不得修改 `policy.yaml`、`plan.json` 或決策檔的 Status 來讓流程繼續；`learned_overrides` 只由 `apply-review` 寫入。
- 不得把 `provisional` 改為 `done`、把 Review 標 `APPROVED`，或執行 `adf-acceptance-checklist` 的簽核與 `adf-development-complete`。
- 不得因為開不了子代理就自己執行任務；只有使用者選擇後才能執行 `execution inline`。
- 不得執行 `D4` 動作（刪除檔案或資料、推送、部署、寄送、修改 `standards/` 或 `hooks.md`、`WAIVED`、E2E 豁免）；子代理回報 `BLOCKED` 時停止並交 Human。
- 不得把子代理的完整輸出、Artifact 內容或交接檔貼回主對話；調度者只讀 `progress.md` 與工具 JSON。
- 同一任務失敗達 `retry` 次後不得自行再派發，留待審查包由 Human 決定 `RETRY`。

## 範例
輸入：「/adf-autopilot order-query 的 CHANGE：新增依出貨日查詢」

過程：`start` 建立 7 個任務 → T-001（Requirement）子代理登記 DEC-001（D2：出貨日為空不列出）、DEC-002（D1：日期格式）→ T-001、T-002 先行完成（Gate 待核准）→ T-003 Standards 完成 → T-004 Design 超過先行深度，`next` 停止 → 驗收子代理檢查 → `packet`。

回覆：「已完成 3 個 Stage（2 個待核准），AI 決定 2 項（D2 1、D1 1），沒有高風險問題。請看 `.adf/autopilot/runs/20261212T0830Z/review-packet.md`，核准 T-001、T-002 並確認 DEC-001 後我會繼續 Design。」

## 本 Skill 官方資源
- `template/autopilot/policy.yaml` → `assets/policy.yaml`。
- `template/autopilot/decisions.md` → `assets/decisions.md`。
