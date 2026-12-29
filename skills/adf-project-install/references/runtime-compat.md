# ADF 資源解析與舊專案相容性

所有 ADF Skill 在讀取官方資源或處理既有 Module 時遵守本檔。本檔是唯一來源，各 Skill 只引用不複製。

## 資源解析
- 官方資源唯一位置以 `adf-project-install/references/resources.json` 為準；不複製到專案 `.adf/templates/`，不使用客製範本。
- 從本專案 `.agents/skills/` 或 `.claude/skills/` 解析來源，使用 `node <adf-project-install>/scripts/project.mjs resolve <project> <resource-key>`；一次需要多個資源時可傳多個 `<resource-key>` 批次解析（只執行一次程式與雜湊檢查）。
- 兩處版本或內容衝突時停止，不回退到全域 Skill。
- 來源 Skill 未安裝或版本不相容時，提示透過 `npx skills` 在專案層級安裝適用正式版本；需要 Review 的 Stage 不可跳過，直接停止。

## 子代理
`adf-autopilot` 與 `adf-coordinator` 以子代理執行任務。能不能開由執行環境決定，工具程式無法得知，由調度者判斷；**開不了時一定提醒並由使用者選擇，不可直接改成自己執行**。

| 情況 | 處理 |
|---|---|
| 沒有開子代理的工具（環境不支援或被設定停用） | 派工前執行 `autopilot.mjs undispatch <project> --reason "<原因>"`，再提醒 |
| 開子代理時被拒絕或回傳錯誤 | `undispatch <project> <T-id>... --reason "<原因>"` 退回沒開成的任務，再提醒；不自行重試 |
| 已達同時執行上限 | 先 `undispatch` 沒開成的任務再執行 `execution agent`，等執行中的任務結束後重新派工；沒有任何執行中的任務時才提醒 |
| 子代理開始後中途結束、沒有回報 | 照常 `record`，算任務失敗一次 |

提醒內容：無法開啟的原因、哪些任務還沒開始、進度已保存，以及三個選項：

1. **停止（建議）**：處理好設定後，再輸入同一個指令接續（接續時先執行 `execution agent`）。可提示檢查位置：Claude Code 的 `permissions.deny` 是否有 `Agent`；Codex 的 `agents.enabled` 是否為 `false`。不代為修改設定。
2. **在同一個 session 繼續**：說明內容會留在這個對話、任務越多越可能互相影響，且沒有獨立驗收。使用者同意後執行 `execution inline --by <使用者>`，只對這次 run 有效；一次一個任務，每完成一個就停下來，請使用者選擇清空對話或直接繼續。
3. **再試一次**：執行 `execution agent` 後重新派工。

沒有得到回答（包含無人值守）就停止。在同一個 session 執行期間發現可以開子代理時，告知使用者並以 `execution agent` 恢復派工。

### 子代理的模型
`handoff` 的 `models` 來自專案 `.adf/autopilot/policy.yaml`（`core/module-format.md` 14.6），由 Human 維護，調度者不得自行修改或改用其他模型。

| 情況 | 處理 |
|---|---|
| 有目前環境的值 | 以開子代理工具的模型參數指定（Claude Code 的 `Agent` 工具為 `model`；Codex 在建立子代理時指定），不寫進派工提示 |
| 沒有值 | 不指定，由執行環境的設定決定 |
| 使用者在對話中另外指定 | 以使用者的指示為準，並記為 `--scope dispatch` 的約定 |
| 工具沒有模型參數 | 照常派工，並告訴使用者一次：設定的模型沒有套用 |
| `record` 的 `model_check.state` 是 `MISMATCH` | 用一行告訴使用者指定與實際的模型；任務結果照常採用，要不要重做由使用者決定。`UNKNOWN` 不必提醒 |
| 模型無法使用而開不成 | 依上表 `undispatch`，請使用者決定改用哪個模型 |

## 執行前讀取順序
1. 本 Skill 引用的 `core/*` 共用規範（`review/*` 僅在遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或進入 Human Review 時按需讀取，不必預先全部讀入）。
2. 專案 `standards/` 與已核准 Evidence。
3. 本 Module 的 manifest 與相關 Artifact。

## 舊專案相容性
- 保留既有 Module 文件、完成狀態與核准紀錄；新版缺少的欄位或文件列為補做建議，不自動撤銷核准。需要補做時另走 `CHANGE`。
- 尚未採用新版 Gate 的舊 Module，只列出 Functional Scenario / `specification.md` 差異；已明確採用新版的工作才檢查新版要求。
- 沒有標記版本的 v5.0 文件不是壞檔。
- 歷史完成 Module 的格式與 `traceability.md` 採「碰到才轉換（Touch-to-Migrate）」，維持既有核准狀態不動；無 git 環境下版控比對自動降級為 `INFO`，不阻擋流程。
