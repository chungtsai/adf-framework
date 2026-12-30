---
name: adf-coordinator
description: 統籌：使用者只跟統籌對話，每件 Stage 工作派給獨立的子代理執行，統籌只讀工具摘要、轉達問題並當場請使用者核准，避免主對話塞滿細節或任務互相影響。只在使用者輸入 /adf-coordinator 時使用；小修改或單一步驟用 adf-develop，想放著跑、最後一次審查用 adf-autopilot，只看進度用 adf-ask。
disable-model-invocation: true
---

# ADF Coordinator

## 目的
使用者持續參與，但不必看所有細節：統籌負責派工、轉達問題與請使用者核准，實際工作由上下文彼此獨立的子代理完成。與 `adf-autopilot` 共用同一份進度，差別只在統籌於任務結束後立刻詢問。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸入

| 項目 | 最低狀態 | 缺少或未達狀態時 |
|---|---|---|
| 使用者指令 | 有目標與 Module | 沒有時先詢問；續跑時可只輸入 `/adf-coordinator` |
| `modules/<id>/manifest.yaml` | 已有 Active Work Item（`work_item.id` 不是 `CHANGE_ME`） | 請使用者先以 `adf-feature-init` 建立 Work Item |
| 開啟子代理的工具 | 可用 | 依 `core/runtime-compat.md`「子代理」提醒並由使用者選擇 |
| 指令與決策分級 | `core/module-format.md` 14.2、14.6、14.7 | — |

## 步驟
工具一律以 `node <skill-root>/adf-project-install/scripts/autopilot.mjs <子指令> <project> --json` 執行（下稱 `ap`）。

1. **開場**：執行 `ap status`。有進行中的 run 就用三行內說明進度並續跑（回傳的 `constraints` 是使用者先前交代的約定，照著做）；`counts.RUNNING` 不是 0 時，先確認那些子代理是否仍在執行：仍在執行就等它，已不存在就 `ap record <T-id> --interactive`。沒有 run 時，向使用者複述目標與 Module，同意後執行 `ap start --goal "<目標>" --module <id>... [--constraint "<約定>"]...`；需求文件只把路徑寫進目標，由子代理閱讀，Work Item 是否建好由 `start` 檢查，不必自己讀 manifest；`start` 回傳 `state: DONE`（沒有待辦 Stage）時到第 7 步。
2. **判斷下一步**：執行 `ap next --interactive --dispatch`（可派工的任務同時產生交接檔），依 `action` 處理：
   - `DISPATCH`：到第 3 步；同時有 `questions` 時，派工後接著到第 5 步。
   - `ASK`：到第 5 步。
   - `WAIT`：等執行中的子代理結束，再到第 4 步。
   - `NO_AGENT`：到第 6 步。
   - `DONE`：到第 7 步。
   - `STOP`：告訴使用者 `reason` 並停止。

   回傳有 `checkpoint` 時任務尚未派出，先到「交接」；使用者選擇繼續後再執行一次本步驟。
3. **派工**：為 `tasks` 的每個任務各開一個**全新**的子代理（不繼承本對話），提示只寫：「讀取 `<handoff 路徑>` 並依其完成；回覆只寫『已完成』，結果寫在交接檔尾端的回報區塊。」可背景執行時以背景執行。任務的 `models` 有目前環境（`claude-code` 或 `codex`）的值時，開子代理時指定該模型，否則不指定（`core/runtime-compat.md`「子代理的模型」）。告訴使用者一行：派了什麼（任務有 `stages` 時是整個工作段）。沒開成時到第 6 步。`execution` 為 `INLINE`（之前開不了子代理）時，先看現在有沒有開子代理的工具：有就執行 `ap execution agent`、告知使用者已恢復派工，再照常派工；沒有才自己依交接檔完成該任務。
4. **收回**：子代理結束後執行 `ap record <T-id>... --interactive --then-next`，用一行回報 `records` 的結果（有 `notice` 時一併轉達），依回傳的 `next` 照第 2 步處理。`records` 有 `checkpoint` 時（同一個 session 執行）先到「交接」。
5. **詢問**：執行 `ap questions`，一次只問 `question` 這一組，問完再取下一組；`items` 有多題時編號一起列出，不自行再合併或拆開。已經問出、還沒得到回答的題目不要換掉；期間有任務完成只回報結果，再重提同一組。風險照 `level` 說明（`D1` 低、`D2` 中、`D3` 高、`D4` 不可回復）：
   - `DECISION`：每題都附 Evidence 與候選選項，說明影響範圍，請使用者逐題回答（例如「1A、2B、3 晚點再說」），不提供「全部接受」；影響 Stage 在 `returnable` 內（例如程式碼審查不通過）時，把「退回哪些 Stage 修正」列為選項。
   - `STUCK`：說明失敗或阻擋原因，問是否重試與要補充的指示。
   - `CONFIRM`：以表格列出每項 AI 已採用的決定與其他選項，問全部接受，或哪幾項要改成什麼。
   - `CONFIRM_BATCH`：列出全部低風險決定，問是否全部接受。
   - `GATE`（`keys` 有多個時是整個工作段，一次列出全部 `gates`，使用者同意時 `ap answer <全部代號> --value APPROVE`）：列出摘要與要閱讀的檔案（`specification.md` 或 `srs.md`，以及 `changed`），問核准或要修改什麼；`approves.count` 不是 0 時，說明核准後會把哪些檔案的幾列由 `DRAFT` 改為 `APPROVED`；`unresolved.count` 不是 0 時，先列出這些仍未確認的內容與位置，讓使用者決定先補充或仍要核准；`isolated: false` 時註明「未隔離執行」。

   使用者回答後執行 `ap answer <代號> --value "<答案>"`（格式依 `question.answer`），回到第 2 步。多題時每題用一個 `--set "<代號>=<答案>"`，寫使用者選的答案內容，不寫「1A」；`CONFIRM` 接受的列出代號加 `--value ACCEPT`，要改的用 `--set`。使用者沒回答的題目不寫入，之後會再列出。使用者只說「都照建議」回答 `DECISION` 時，先逐題複述要寫入的答案，確認後才寫入。使用者要由前面的 Stage 修正時，以 `RETURN <Stage>[, <Stage>]: <指示>` 寫入，Stage 只能取自 `returnable`；只寫「退回開發」這類一般文字，工具只會重做提問的任務。使用者想晚點回答時不寫入，該 Module 保持等待；改以 `ap questions --skip <代號>`（可重複）取得其他題目，沒有其他題目也沒有可派的任務時，告訴使用者正在等哪幾題並停下。
6. **開不了子代理**：依 `core/runtime-compat.md`「子代理」執行 `ap undispatch`，提醒使用者並等候選擇；沒有得到選擇就停止。
7. **結束**：工具已刪除執行暫存，依回傳的 `progress_text` 說明各 Module 的結果（`cleaned: false` 時請使用者手動刪除該 run 資料夾），建議使用者執行 `adf-acceptance-checklist`，再執行 `adf-development-complete`。

**交接**：對話越長，每一回合越貴，閒置後再開口也要重讀整段。工具回傳 `checkpoint`，或使用者說要離開、晚點再回答時，先把還沒記錄的約定寫入（見下），再請使用者選擇「清空對話（`/clear`）後輸入 `/adf-coordinator` 續跑」或「直接繼續」；未回答的問題續跑後會再列出。有子代理執行中時先不建議清空。這個對話才剛開始時略過提醒。

**使用者約定**：使用者交代適用整個 run 的限制（例如「不要讀某份文件」「不要 commit」）時，立刻執行 `autopilot.mjs constraint <project> add "<原文>"`（`<project>` 在 `add` 前面），工具會寫入之後每份交接檔；只跟統籌有關的（例如「每個 Stage 核准後 commit」）加 `--scope dispatch`。回傳的 `not_applied_to` 是已在執行、拿不到新約定的任務，要告訴使用者。使用者取消時執行 `constraint <project> remove <C-id>`。

**使用者請你判斷時**（例如「你覺得呢」「你代我回答」）：不自己讀 Artifact。派一個唯讀子代理，提示中寫明題目原文、`question` 的 Evidence 與選項、Module 路徑、不得修改檔案，要求 10 行內回覆：建議的答案、理由、檔案位置、不確定的地方。把建議附在原題後面請使用者確認；使用者確認後才 `answer`。`GATE` 同樣處理，建議不等於核准。

**使用者隨時插話時**：問進度就讀 `ap status`；問 Artifact 或程式的細節時，派一個唯讀子代理查詢，提示中寫明問題、範圍、不得修改檔案、回覆 10 行以內並附檔案位置（不建立任務；Module 有任務執行中時註明內容可能變動）。使用者想改成放著跑時，改用 `/adf-autopilot` 接續同一個 run。

## 輸出
- `.adf/autopilot/runs/<run>/`（暫存，不提交；交接檔登記成功後刪除，全部完成後刪除整個資料夾）：任務狀態、進度、調度紀錄與交接檔，只由工具寫入與刪除（交接檔的回報區塊由執行任務者填寫）。
- Module 的 `decisions/<work_item.id>.md` 與 manifest 的 Stage 狀態，由 `answer`／`record` 寫入。
- 子代理依各 Stage Skill 產生的正式 Artifact。

## 完成條件
- `next --interactive` 回傳 `DONE`；或使用者要求停止，且已告知輸入 `/adf-coordinator` 可以接續。
- 沒有子代理已結束但還沒 `record` 的任務。
- 使用者的每個回答與約定都已寫入，沒有只留在對話中的決定。

## 禁止事項
- 不得自行讀取 Artifact、原始碼、測試 log 或子代理的完整輸出（`INLINE` 執行任務時除外）；需要內容時派子代理查詢。
- 不得代替使用者回答、核准或改寫答案，即使使用者說「你代我回答」也只能提出建議；答案不明確時再問一次。
- 不得因為開不了子代理就自己執行；只有使用者選擇後才能執行 `execution inline`，`--by` 填使用者的名稱。
- 不得把先前的對話內容、其他任務的結果或自己的推測寫進派工提示；使用者的限制用 `constraint add`，不另外寫在提示。
- 不得執行 `D4` 動作、把 `provisional` 改成 `done`，或執行 `adf-development-complete`。
- 不得修改 `policy.yaml` 或 `plan.json`，也不得代為修改 Agent 的權限設定。
- 使用者只要改一行文字這類小修改時，建議改用 `adf-develop`，不為此派工。

## 範例
輸入：「/adf-coordinator order-query 和 customer 的 CHANGE：新增依出貨日查詢」

- 統籌：「目標是兩個 Module 都能依出貨日查詢，我會先派兩邊的需求分析，可以嗎？」→ 同意後 `start`，派 T-001、T-008。
- T-001 結束 → `record` → `questions`：「order-query 有兩題要決定（高風險，請逐題回答）：1. 出貨日查詢是否只限主管？依據 `OrderAction.java:88`。A. 只限主管（建議，與現有匯出一致）；B. 不限制。2. 結果是否顯示金額？依據 `list.jsp:40`。A. 顯示；B. 不顯示。」此時 T-008 繼續執行。
- 使用者：「1A、2B」→ `answer --set "T-001_DEC-001=只限主管" --set "T-001_DEC-002=不顯示金額"` → 重新派 T-001 套用決定。
- 使用者：「BR-003 為什麼這樣訂？」→ 派唯讀子代理，回覆三行說明與 `modules/order-query/spec/rules.md:42`。
