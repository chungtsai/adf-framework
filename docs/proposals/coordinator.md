# 提案：統籌模式（`adf-coordinator`）

> 狀態：**P0 已隨 v5.17.2 發布；P1 已實作並納入 v5.19.0**。P2、P3 未開始。5.18.0「規範技術中立」已於 2026-12-26 擱置，不包含在內。規格以 `core/module-format.md` 14.7 與 `core/runtime-compat.md`「子代理」為準，本文件保留為設計紀錄。
>
> 已確認：新增 `adf-coordinator`；只在輸入 `/adf-coordinator` 時啟動；同一個 session 繼續時，同意一次、整個 run 有效，每個任務後停下。
>
> 一句話：使用者只跟「統籌」對話；統籌把每件工作交給獨立的 agent 執行，自己只讀工具算好的摘要。開不了 agent 時一定先提醒，由使用者選擇停止，或在同一個 session 繼續。

## 1. 結論

**可行，而且大部分機制已經有了。** v5.9.0 的 `adf-autopilot` 已具備任務拆解、交接檔、回報解析、決策分級與續跑，統籌應沿用同一個狀態機（`autopilot.mjs`），不另做一套。

缺的是三件事：

1. **對話入口**：自動駕駛的設計是「不要問使用者，最後看一次審查包」；統籌要能隨時對話、即時轉達問題、中途加派工作。
2. **開不了 agent 時的處理**：現況直接改成自己執行，沒有詢問；派發失敗還會被算成任務失敗。
3. **並行的正確性**：實測發現的既有錯誤（第 3 節）已先修正。

## 2. 現況、自動駕駛與統籌的差異

| | 現況：`adf-develop` | `adf-autopilot` | `adf-coordinator`（新） |
|---|---|---|---|
| 使用者跟誰對話 | 執行工作的 AI | 幾乎不對話 | 統籌 |
| 誰做事 | 同一個對話 | 子代理 | 子代理 |
| 主對話留下什麼 | 全部：文件、程式碼、測試輸出 | 進度摘要 | 進度摘要與使用者的問答 |
| 一次做多少 | 一個 Stage | 全部待辦 Stage | 使用者同意的範圍，中途可加派 |
| 並行 | 沒有 | 不同 Module 並行 | 相同 |
| 遇到高風險問題 | 立刻問 | **等所有執行中的任務結束**，寫進審查包 | 該任務一結束就問，其他任務繼續 |
| 中低風險問題 | 立刻問 | AI 先決定，審查包確認 | AI 先決定，該 Stage 核准時確認 |
| Human Gate | 當場確認 | 審查包批次核准，可先行 2 個 Stage | 當場確認，未回答前該 Module 不往下做 |
| 狀態存在哪裡 | manifest 與對話 | manifest 與 `runs/` | 與自動駕駛相同 |
| 不屬於 Stage 的工作 | 可以，直接說 | 不行，只跑 Stage | 可以，加派任務（P2） |
| 開不了 agent | 不受影響 | 直接改成自己做，沒有詢問 | 提醒並由使用者選擇 |
| 適合 | 小修改、單一步驟 | 需求清楚、想放著跑 | 想持續參與，但不想讓對話塞滿細節 |

### 2.1 真正的差異只有「使用者何時介入」

自動駕駛與統籌的派工、交接檔、回報檢查、決策分級都相同。子代理本來就不能直接問使用者，所以交接檔也不必改。差別都在任務收回**之後**：自動駕駛把問題累積起來，統籌馬上問。

因此修改原先的設計：**工具不區分模式，`plan.json` 不加 `mode`**。同一個 run 可以隨時換方式：

- 統籌進行到一半，使用者說「剩下的你先做完」→ 改用 `/adf-autopilot` 接續。
- 自動駕駛跑到一半，使用者想參與 → 改用 `/adf-coordinator` 接續。

### 2.2 只調整自動駕駛的設定，夠不夠？

`policy.yaml` 已有 `gate_mode: stage`，每個 Gate 都會停下，看起來很接近統籌，但還缺：

1. 問題只能透過審查包回覆，而 `packet` 在有任務執行中時會拒絕。三個 Module 並行時，一個有問題，要等另外兩個做完才能問。
2. 不能中途加派，也沒有查詢任務，使用者一追問細節就會讀進主對話。
3. 任何一個任務遇到 `D4` 或 `BLOCKED`，整個 run 都會停。統籌只需要停那個 Module，因為使用者就在旁邊。

第 1、3 點是工具要補的，第 2 點放在 P2。

評估過的做法：

| 做法 | 評估 |
|---|---|
| A. 新增 `adf-coordinator`，共用 `autopilot.mjs` | **建議**。對話方式不同，工具與檔案相同；既有使用者不受影響。代價是 Skill 變成 39 支 |
| B. 在 `adf-autopilot` 加互動模式 | 可行，工具完全相同。不建議的原因只有一個：同一支 Skill 同時寫「不要問」與「要問」，AI 容易做錯，使用者也難以預期會不會被打斷 |
| C. 把 `adf-develop` 改成統籌 | 不建議現在做。會改變所有人的預設行為，且小修改也要付開 agent 的成本。統籌穩定後再評估 |

## 3. 現況檢查

F1～F3 以臨時專案實測，F4 在修正 F1 時發現。

| # | 發現 | 影響 | 狀態 |
|---|---|---|---|
| F1 | 兩個 Module 都有 `DEC-001` 時，審查包只剩一個 | 高風險問題可能不會出現在審查包（結案預檢 `G-15` 逐 Module 讀決策檔，仍會擋） | **已修正**：以 `<module>/<DEC>` 識別；多個 Module 時審查包寫 `T-011_DEC-001` |
| F2 | 三個 agent 同時執行 `decide`，10 回中有 8 回 `plan.json` 遺失決策，且不報錯 | 任務的決策清單不完整；任務狀態也可能被舊值蓋回 | **已修正**：`file-lock.mjs` 檔案鎖，寫檔改為先寫暫存檔再改名 |
| F3 | `handoff` 先把任務標為 `RUNNING`。agent 沒開成時，`next` 回傳空清單但不說明原因；`record` 兩次後任務變成 `FAILED` | 環境問題被當成工作失敗 | P1：新增 `undispatch`（第 6 節） |
| F4 | 任務編號每次 run 都從 `T-001` 起，舊決策只憑任務編號就被算進新的 run | 新任務可能被舊問題擋住，審查包列出無關的決策 | **已修正**：連同 Module 與 Work Item 比對。同一個 Work Item 分成兩次 run 時仍可能對到不同任務，但那些決策本來就需要確認 |

F1、F2、F4 是 `adf-autopilot` 既有的錯誤，跟統籌做不做無關，可以單獨發布。

## 4. 架構

```
使用者 ⇄ 統籌（主對話）
           │  只讀：工具 JSON、progress.md（≤ 40 行）
           │  只做：釐清目標、派工、轉達問題、請使用者核准、回報
           ▼
      autopilot.mjs（狀態、鎖定、檢查；唯一寫入 plan.json）
           │  交接檔 handoff/T-003.md
     ┌─────┴─────┬───────────┐
     ▼           ▼           ▼
  agent A     agent B     agent C（唯讀查詢）
  Module X    Module Y    Module X
     │           │           │
     └── 正式 Artifact ／ 交接檔尾端的回報 ──┘
```

agent 之間**不直接對話**。後一個 agent 需要前一個的結果時，從正式 Artifact 讀取，這樣內容可以檢查，也不會把推測傳下去。

### 4.1 統籌可以做與不可以做

| 可以 | 不可以 |
|---|---|
| 讀 `progress.md` 與工具 JSON | 讀 Artifact、原始碼、測試 log、agent 的完整輸出 |
| 詢問目標、範圍、優先順序 | 自己回答 agent 提出的業務問題 |
| 轉達問題與答案（逐字） | 改寫使用者的答案，或代替使用者核准 |
| 派查詢 agent 找答案 | 「順便看一下檔案」 |

使用者問細節（例如「BR-003 為什麼這樣訂？」）時，統籌派一個**唯讀查詢 agent**，只收回 10 行以內的答案與檔案位置。沒有這條規則，使用者多問幾次，統籌的上下文一樣會塞滿。

### 4.2 任務種類

| 種類 | 用途 | 檢查方式 |
|---|---|---|
| `STAGE`（既有） | 執行一個 Stage | manifest 已完成、`module-check` 的 ERROR 沒有增加 |
| `SKILL`（新） | 沒有對應 Stage 的工作，例如 `adf-feature-init`、`adf-verification-fix` | 回報格式、`module-check` 的 ERROR 沒有增加 |
| `QUERY`（新） | 唯讀查詢 | 有答案與 Evidence 位置；不改變任何 Stage |

- 同一個 Module 同時只有一個會寫入的任務；`QUERY` 可以並行，但 Module 正在被修改時，答案要註明「內容可能變動」。
- 執行中可用 `add` 加派任務，不必等整個 run 結束。
- `adf-acceptance-checklist` 的簽核與 `adf-development-complete` 仍由 Human 啟動，不派給 agent。

### 4.3 避免上下文互相污染

| 污染來源 | 作法 |
|---|---|
| 統籌的對話流到 agent | 每個任務開新的 agent，不使用會繼承對話的 fork；提示只給交接檔路徑 |
| agent 的細節流回統籌 | 回覆只寫「已完成」；結果寫在交接檔，由 `record` 解析並截短 |
| 前一個任務影響下一個 | 不沿用舊 agent。問題回答後也開新的，答案寫在交接檔 |
| agent 同時改到同一個檔案 | Module 層級一次一個寫入者。共用程式碼與 `glossary.md` 見下 |
| 過期的 agent 晚回報 | P2：交接檔檔名帶次數（`T-003.a2.md`），`record` 只接受目前這一次。P1 由統籌在續跑時先確認 agent 是否仍在執行 |

**做不到的部分要說清楚**：Skill 是文字指示，無法從技術上禁止統籌讀檔，也無法限制 agent 只寫某個目錄。`record` 可以用版控差異列出「回報沒提到的修改」，但多個 agent 並行時分不出是誰改的，只能提醒。

共用檔案：`glossary.md` 或跨 Module 的程式碼會被兩個任務修改時，在派工時以 `--writes <路徑>` 宣告；路徑重疊的任務不並行。沒有宣告的不保證。

## 5. 對話流程

1. **開場**：`status` 檢查有沒有進行中的 run，有就續跑。沒有就確認目標與 Module，列出打算派的工作，使用者同意後開始。
2. **派工**：`next` → `handoff` → 開 agent。告訴使用者一行：「已派 T-003：order-query 的 Design」。
3. **收回**：`record` 後回報一行結果，接著派下一個。
4. **轉達問題**：agent 不能直接問使用者。它以 `decide` 登記問題，做完不受影響的部分後結束。統籌以 `questions` 取得問題，依 `review/question-schema.md` **一次問一題**，附 Evidence 與 2～3 個選項；答案以 `answer` 寫回，再派新的 agent 接手。
5. **核准**：Gate 完成時，統籌列出摘要、相關決策與要閱讀的檔案，請使用者核准或退回。核准規則與審查包相同，只是當場處理。
6. **離開**：使用者隨時可以停。狀態都在檔案，之後（或換一個 session）輸入 `/adf-coordinator` 接續。

決策分級沿用 `core/module-format.md` 14.2，差別只有：`D3` 立刻問，不等審查包；`D1`／`D2` 先採推薦答案，在該 Stage 核准時一併確認。

## 6. 開不了 agent 時

**原則：一定提醒，由使用者決定；沒有回答就停止。不可以默默改成自己做。**

### 6.1 判斷

工具程式不知道執行環境能不能開 agent，由統籌判斷：

| 情況 | 處理 |
|---|---|
| 沒有開 agent 的工具（被設定停用或環境不支援） | 開始派工前就提醒 |
| 開 agent 時被拒絕或回傳錯誤 | `undispatch` 後提醒，不重複嘗試 |
| 已達同時執行上限 | 不算開不了。等執行中的任務結束再派；沒有任何執行中的任務時才提醒 |
| agent 開了但中途結束、沒有回報 | 算任務失敗一次（既有 `retry` 規則），不算開不了 |

不為了測試另開一個空的 agent；第一個任務就是測試。

### 6.2 提醒內容

```
目前無法開啟獨立的 agent（原因：Agent 工具被權限設定停用）。
T-003（order-query 的 Design）還沒開始，進度已保存。

1. 停止（建議）：處理好設定後，輸入 /adf-coordinator 從 T-003 接續。
2. 在這個 session 繼續：由我直接執行。之後的內容會留在這個對話，
   任務越多越可能互相影響；每完成一個任務我會停下來讓你決定是否清空對話。
3. 再試一次。
```

恢復方式依環境提示：

- Claude Code：檢查 `permissions.deny` 是否包含 `Agent`。
- Codex：檢查 `agents.enabled` 是否為 `false`。

只告訴使用者怎麼改，**不代為修改權限設定**。

### 6.3 選擇「同一個 session 繼續」之後

- 以 `execution inline --by <使用者>` 記錄同意，寫入 `plan.json`（`execution: INLINE`）與 `journal.jsonl`，只對這一次 run 有效。
- 切換前確認沒有還在執行的 agent，避免兩邊同時修改同一個 Module。
- 一次一個任務，照樣產生交接檔、照樣 `record`，檢查標準不變。
- 每完成一個任務就停下來，建議清空對話後再續跑；使用者可以選擇直接繼續。
- 統籌此時會讀到 Artifact，4.1 的限制暫停。進度與審查資料標示「未隔離執行」。
- **沒有獨立驗收**：做事與檢查的是同一個 AI，所以 `D2` 決策一律逐條請使用者確認。
- 之後能開 agent 了，下一個任務就改回派工，並告知使用者。

`adf-autopilot` 的序列模式一併改用這套規則。無人值守時沒有人能回答，等於停止並保存進度。

## 7. 工具變更（`autopilot.mjs`）

| 子指令 | 作用 |
|---|---|
| `add --kind <STAGE\|SKILL\|QUERY> ...` | 執行中加派任務 |
| `undispatch <T-id> --reason <原因>` | agent 沒開成：`RUNNING` 改回 `TODO`，不計失敗，run 改為 `NO_AGENT` |
| `execution inline --by <名字>`／`execution agent` | 記錄使用者同意在同一個 session 執行 |
| `questions` | 等待回答的問題（JSON），一次給一題 |
| `answer <項目> --value <答案>` | 寫回一個決定或核准，其他任務執行中也可以使用；與 `apply-review` 共用同一段處理，不另寫規則。該 Module 還有執行中的任務時拒絕，避免與 agent 同時修改 `manifest.yaml` |
| `next --interactive` | 有問題或 Gate 未回答的 Module 不派工，其他 Module 繼續；自動駕駛維持 `D4` 停止整個 run |

既有的 `handoff`、`record`、`decide`、`packet` 介面不變。同一個專案同時只有一個進行中的 run，統籌與自動駕駛共用它，可以互相接續（2.1），但不能兩個 session 同時調度。檔案鎖只保證寫入不遺失，不能阻止兩個統籌各自派工。

交接檔增加一條：**不得再開子代理**。Claude Code 的子代理預設可以再往下開，放任會讓成本與寫入者失控。

## 8. 分階段

| 階段 | 內容 | 完成標準 |
|---|---|---|
| P0（已完成） | 修正 F1、F2、F4 | 兩個 Module 同號 `DEC-*` 都出現在審查包；15 個 `decide` 同時執行不遺失；新測試在舊程式上失敗 |
| P1（已實作，Claude Code 已試跑） | `adf-coordinator`、`undispatch`、`inline`、`questions`、`answer`、`next --interactive`；`adf-autopilot` 序列模式改為先詢問 | 開不了 agent 的三種選擇都有測試；拒絕或沒有回答時不寫入任何 Artifact |
| P2 | `add`、`SKILL`、`QUERY`、`--writes` | 對話中可加派與查詢，路徑重疊時不並行 |
| P3 | 報表顯示執行方式（隔離／未隔離）與任務進度 | 依實際使用情況決定 |

P1 完成後，在 Claude Code 與 Codex 各用一個真實 Module 走完 Requirement 到 Design，並各測一次停用 agent。**自動測試只能驗證工具，AI 是否遵守「統籌不讀檔」必須看實際對話紀錄。**

隨版本要改的位置：Skill 數 38 → 39（`skills.json`、`validate.js`、`project.mjs`、README、CLAUDE.md、網站）、`core/module-format.md` 第 14 節、`core/runtime-compat.md`、`adf-develop`／`adf-ask` 的指引、網站與 `sync-site`。

## 9. 代價與風險

- **小工作會變慢也更貴**：每個 agent 都要重讀規範與 Artifact。改一行文字請用 `adf-develop`，統籌的說明要主動這樣建議。
- **統籌判斷錯誤**：它只看摘要，可能不知道內容有問題。靠 `module-check`、獨立驗收與 Human Gate 補足，不靠統籌自己發現。
- **對話過長**：統籌的對話仍會慢慢累積。實測 1 個 Module 派工 28 次後，主對話到 367k token 並觸發自動壓縮。已加入交接點與使用者約定（`core/module-format.md` 14.6）；合併提問見 [coordinator-questions.md](coordinator-questions.md)（待確認）。
- **權限詢問**：背景 agent 需要授權時，提示會出現在主對話，使用者可能看到不熟悉的指令。

## 10. 待確認

1. **尚未試跑的範圍**：Codex、Design 之後的 Stage、真實專案的 Module。

### 10.1 試跑紀錄（2026-12-26，Claude Code 2.1.358、Sonnet、兩個小型 Module）

| 情境 | 結果 |
|---|---|
| 正常派工 | 兩個 Module 並行；一個先完成就先問，另一個繼續。金額權限登記為 `D3`，沒有自行決定 |
| 使用者追問程式細節 | 派唯讀 agent 查詢，統籌沒有讀原始碼 |
| 停用 Agent 工具 | 沒有修改 Module，列出三個選項後停止 |
| 同一個 session 繼續 | 做完一個任務就停下來問 |
| 全新對話接續 | 由檔案接續，未答的問題照樣問出；回答後重新派工並套用決定 |

試跑後修正：核准題目附上仍未確認的位置（`unresolved`）；開場不讀需求單與 manifest；能開 agent 時恢復派工（`execution_hint`）；未回答的題目不換題（此項只改 Skill 文字，尚未再試跑）。

## 11. 依據

- 既有設計：`docs/proposals/autopilot.md`、`core/module-format.md` 第 14 節、`skills/adf-project-install/scripts/autopilot.mjs`。
- [Claude Code 子代理文件](https://code.claude.com/docs/en/sub-agents)：非 fork 的子代理看不到主對話、不能使用 `AskUserQuestion`；`permissions.deny` 加入 `Agent` 會停用；預設最多往下三層。
- [Codex 子代理文件](https://learn.chatgpt.com/docs/agent-configuration/subagents)：預設啟用，可由使用者要求或 Skill 指示觸發；`agents.enabled: false` 會停用；達上限的設定為 `agents.max_concurrent_threads_per_session`。文件沒有說明子代理能否看到主對話，P1 需實測。
- 文件內容於 2026-12-26 以摘要方式查閱，實作前應再核對原文。
