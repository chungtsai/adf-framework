# ADF Skill 保護：唯讀檢查與導入範圍評估

> 狀態：**第一批已於 v5.9.0 採用**（`adf-ask`、`adf-tech`、`adf-report`、`adf-standard-impact-analysis`）。正式規範是 `core/module-format.md` 第 16 節，實作為 `adf-project-install/scripts/guard.mjs`；本文件保留設計理由與後續評估範圍，與正式規範不同時以正式規範為準。

## 1. 問題

多支 Skill 在「禁止事項」寫了「不得修改」「唯讀」，但目前只靠提示詞約束。模型在長對話、使用者順口要求（「順便幫我改一下」）或工具輸出誘導下，仍可能寫檔、執行有副作用的指令（`report.mjs` 不加 `--json` 開網頁、`module-check.mjs --gate` 重新執行 Hook 寫檔），事後也沒有紀錄可查。

`module-check.mjs --gate` 在結案時檢查 Artifact，但不知道「是哪支 Skill 在什麼時候改的」；唯讀 Skill 的違規要在執行當下攔下。

## 2. 設計

### 2.1 兩層 hook

| 層 | Claude Code hook | 做什麼 | 為什麼用這一層 |
|---|---|---|---|
| 確定性 | `PreToolUse` `command` | 寫檔路徑白名單、指令分類（拒絕／請使用者確認／不介入）、ADF 工具參數限制 | 每次工具呼叫都要檢查，必須快（毫秒級）且結果固定，不能交給模型判斷 |
| 確定性 | `Stop` `command` | 比對回合開始與結束的 `git status`／檔案雜湊 | 兜底：攔不到的寫入（例如 node 程式內部寫檔）在結束時一定看得到 |
| 語意 | `Stop` `agent`（`once: true`） | 讀 transcript 檢查 Skill 特有的禁止事項 | 「只建議一個下一步」「沒有代替 Human 決定」無法用指令判定；只在回合結束跑一次，成本可控 |

為什麼不把 agent hook 放在 `PreToolUse`：agent hook 預設逾時 60 秒、最多 50 輪，每次工具呼叫都啟動一個子代理會讓唯讀查詢變得很慢，而且判斷結果不固定。語意稽核放在回合結束一次即可。

### 2.2 關鍵限制：Skill hook 的生命週期

Claude Code 官方文件：Skill frontmatter 的 hook 在 Skill 被呼叫後註冊，直到離開對話（`/clear`、`/resume`）才移除，**不是只在 Skill 執行期間有效**。如果 guard 直接依 hook 是否觸發判斷，使用者先問 `adf-ask` 再請 AI 開發，開發的寫檔也會被擋。

因此 guard 每次從 transcript 找「最後一則使用者輸入之後最後呼叫的 Skill」，只有等於本 Skill 時才介入。代價：同一個 Skill 的 Q&A 跨回合時（使用者回答問題後），下一回合不受保護，需要時重新呼叫 Skill。agent hook 用 `once: true`，只稽核呼叫後第一次結束的回合。

### 2.3 失敗時的行為

| 狀況 | 行為 | 理由 |
|---|---|---|
| guard 判定違規 | `deny`，原因要求不得繞過 | 唯讀契約 |
| 無法判定的指令 | `ask`，交使用者確認 | 保守，但不讓所有未知指令都失敗 |
| transcript 讀不到、輸入格式錯誤 | 不介入 | hook 會一直註冊到 session 結束；fail closed 會讓之後的開發都被擋 |
| 找不到 `guard.mjs` | 不介入（Claude Code 視為非阻擋錯誤） | 同上；由 `project.mjs VERIFY` 的雜湊比對發現安裝不完整 |

guard 只回傳 `deny`／`ask`，從不回傳 `allow`，所以不會放行原本需要使用者確認的動作。

## 3. 導入範圍：評估順序

評估每支 Skill 時看四件事：

1. **寫入範圍能不能列舉**：輸出是否為固定路徑（例如 `verification/comparison.md`）。
2. **禁止事項能不能用路徑或指令表達**：例如「不得修改 Raw Result」需要知道 Raw Result 在哪裡。
3. **需要執行的指令多不多**：要跑專案測試、建置的 Skill，Bash 幾乎無法用白名單限制。
4. **誤擋的代價**：被擋時使用者能不能自然地改用別的 Skill。

### 3.1 第一批（v5.9.0 已導入）：唯讀或只寫一個目錄

| Skill | 理由 |
|---|---|
| `adf-ask` | 明文 READ ONLY；被呼叫頻率最高、最容易被順口要求「順便改」；有具體的工具參數限制（`--json`、`--no-rerun-hooks`） |
| `adf-tech` | 只開啟本地網頁，完全不寫檔 |
| `adf-report` | 不得建立報表資料（`snapshot`／`prune`）；開網頁的副作用只能經 `report.mjs` |
| `adf-standard-impact-analysis` | 只寫 `standards/impact/`；「不得替其他 Module 修改」影響多個 Module，違規擴散面大 |

### 3.2 第二批（建議下一步評估）：寫入範圍固定、禁止事項可用路徑表達

| Skill | 允許寫入（草案） | 要保護的對象 | 評估重點 |
|---|---|---|---|
| `adf-acceptance-checklist` | `verification/acceptance-<work_item.id>.md`、manifest | Requirement、Rule、Design、Test、程式；之前 Work Item 的清單 | manifest 只能改 `status.verification.acceptance` 與 `blockers`，需要「欄位層級」檢查，Write/Edit 白名單只能做到檔案層級 → 由 Stop 比對 manifest 差異的欄位補足 |
| `adf-result-comparison` | `verification/comparison.md`、`verification/compare/`、manifest | Legacy Baseline、Raw Result、Expected Result、Target 程式 | Raw Result 與 Baseline 的位置由專案決定，需要從 manifest 或 `standards/` 讀取保護路徑；比對腳本要執行（`node verification/compare/*.mjs`），Bash 需允許 Module 內的腳本 |
| `adf-traceability-check`、`adf-prototype-review`、`adf-standards-applicability` | 各自單一 Artifact | 被檢查／審查的 Artifact | 先盤點實際寫入的檔案；「審查不改被審查物」最容易以白名單表達 |
| `adf-legacy-analysis`、`adf-target-analysis` | `analysis/*.md`、manifest | Legacy 與 Target 原始碼（只能讀） | 原始碼位置在專案外或多個目錄；白名單只允許 Module 內寫入即可涵蓋 |

第二批共通的前置工作：在 `PROFILES` 支援「Module 相對路徑」（`modules/<id>/...`，從 transcript 或 manifest 判斷本次 Module）與「Write 只新增」的逐檔設定。

### 3.3 第三批（暫不以白名單保護）：需要寫程式或執行任意指令

| Skill | 原因 | 替代防線 |
|---|---|---|
| `adf-develop`、`adf-backend-development`、`adf-frontend-development`、`adf-verification-fix` | 本來就要改程式；可寫入範圍由 Design 決定，無法事先列舉 | 結案 `module-check.mjs --gate`；可評估 Stop agent hook 檢查「修改的檔案都在 Design 範圍內」 |
| `adf-new-test`、`adf-security-verification`、`adf-retrofit-verification`、`adf-legacy-baseline` | 必須執行專案測試、建置或 Legacy 系統，Bash 無法白名單 | 只保護「不得修改程式與 Expected Result」：Stop 比對時排除 `verification/` 與證據目錄，其餘有變更就阻擋 —— 這是第二批之後最值得做的一項 |
| `adf-autopilot` | 由子代理執行各 Stage；Skill hook 不一定作用在子代理 | 改用子代理 frontmatter hook（子代理結束即移除，生命週期正確）保護 `policy.yaml`、`plan.json` 與決策檔 Status |
| `adf-project-install`、`adf-feature-init`、authoring 類 Skill | 寫入是本職，且由安裝腳本或 Human Gate 控管 | 既有 `[y/N]` 確認、Review Gate |

### 3.4 導入前要先驗證的事

1. **實機確認**：在 Claude Code 實際呼叫 `/adf-ask` 後要求寫檔，確認被拒；下一回合要求寫檔，確認不受影響；`adf-report` 的背景伺服器與 `--out` 正常。（自動化測試以相同格式的 hook 輸入與 transcript 驗證，但 transcript 格式由 Claude Code 決定，版本更新後需要重跑實機確認。）
2. **Windows**：hook 指令以 Git Bash 展開 `${CLAUDE_PROJECT_DIR}`；PowerShell 工具的指令分類較粗，未知指令一律 `ask`。
3. **誤擋率**：第一批上線後收集 `ask`／`deny` 的實際指令，調整唯讀指令清單後再擴大到第二批。
