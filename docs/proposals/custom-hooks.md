# ADF 專案自訂 Hook 與 Gate 保護（草案）

> 狀態：**已於 v5.8.0 採用**。正式規範是 `core/module-format.md` 第 8 節，實作為 `adf-project-install/scripts/hooks.mjs` 與 `module-check.mjs`；本文件保留為設計紀錄，與正式規範不同時以正式規範為準（差異見第 14 節）。

## 0. 目的與範圍

目前的 Standards 檢查只確認「適用哪些規範」與「規範是否 `APPROVED`」（`R-06`、`G-12`），**不檢查程式碼本身是否遵守規範**，也無法加入專案特有的檢查，例如：

- Java 專案以 ASM 分析 `.class`，檢查禁用 API、分層相依、SQL 串接。
- 呼叫公司既有的 bat／sh 檢查工具（弱點掃描、命名規則、DB 腳本檢查）。
- 非指令的流程，例如「設計前須由 DBA 確認索引」。

每個專案的規範不同，有些專案完全不需要。因此 ADF 不內建任何檢查內容，只提供：

1. **插入點**：使用者在自訂 MD 檔登記 Hook，選擇插在哪個階段的前或後，並設定是否啟用、是否必要。
2. **呼叫規格**：Hook 的流程寫在自訂 MD 檔，交給 AI 照著做；需要機械判定的部分呼叫專案的 bat／sh。
3. **Gate 保護**：小工具執行指令、檢查紀錄、偵測跳步與停用，必要的 Hook 沒有通過就擋下。

### 0.1 設計原則

1. **專案擁有內容，ADF 擁有規格**：檢查什麼、怎麼檢查都在專案；ADF 只規定登記格式、插入點、呼叫方式與判定規則。
2. **沒有登記就不檢查**：專案沒有 `standards/hooks.md`，行為與現在完全相同。
3. **MD 流程不是保護**：寫在 MD 的流程只是給 AI 的說明。能自動判定的部分必須做成指令，由工具執行；只能人工判斷的部分，由 Human 確認。
4. **指令結果只信工具自己跑的**：AI 填寫的 `PASS` 不採信，Gate 一律重新執行必要的指令型 Hook。
5. **無法確認就不通過（fail closed）**：必要 Hook 的指令不存在、逾時、這個作業系統沒有指令，都視為不通過。
6. **AI 不能自己關掉檢查**：本次範圍內修改登記檔、流程檔或腳本，交給 Human 確認。
7. **向下相容**：既有 Module 不需要補紀錄；新登記的 Hook 只影響登記之後才進入該階段的 Work Item（7.4）。

## 1. 整體架構

| 檔案 | 位置 | 由誰維護 | 用途 |
|---|---|---|---|
| Hook 登記檔 | 專案 `standards/hooks.md` | Human | 登記每個 Hook 的位置、啟用、必要、適用範圍、流程檔與指令 |
| Hook 流程檔 | 專案 `standards/hooks/<名稱>.md` | Human | 給 AI 的執行說明：要讀什麼、怎麼修正、要記錄什麼 |
| Hook 指令 | 專案內的 bat／cmd／ps1／sh（例如 `tools/adf/`） | Human | 機械判定，以結束代碼回報結果 |
| 執行紀錄 | Module `verification/hooks.md` | `hooks.mjs`（指令型）、AI（流程型） | 每個 Work Item 每個 Hook 的結果與證據 |
| `hooks.mjs` | `adf-project-install/scripts/` | ADF | 列出、執行 Hook，寫入指令型 Hook 的紀錄 |
| `module-check.mjs` | 同上 | ADF | 檢查登記檔與紀錄（`H-*`），結案預檢 `G-13` |

```
Skill 進入階段 X
  └─ hooks.mjs run --at before:X ──► 必要 Hook 未通過：停止，不進入 X
       （流程型：AI 依流程檔執行並記錄）
  …… 階段 X 的工作 ……
  └─ hooks.mjs run --at after:X  ──► 必要 Hook 未通過：不得把 status.X 標為完成
結案
  └─ module-check.mjs --gate     ──► G-13：重新執行必要的指令型 Hook，檢查所有紀錄
```

## 2. Hook 登記檔：`standards/hooks.md`

### 2.1 Frontmatter

```yaml
---
id: HOOKS
status: APPROVED
---
```

- `status` 與規範相同。只有 `APPROVED` 時 Hook 才生效；`DRAFT` 時工具回報 `INFO`，不執行、不阻擋。
- 從 `APPROVED` 改成其他值屬於停用，適用 `H-07`。

### 2.2 「Hook 清單」表格（粗體為必要欄位）

| 欄位 | 值 | 說明 |
|---|---|---|
| **Hook** | `HK-<名稱>-<nn>` | 新增前綴 `HK`，在本檔唯一 |
| **位置** | 第 3 節的插入點，例如 `after:development.backend` | 一列只放一個位置；同一檢查要插在多處時登記多列 |
| **啟用** | `Y`／`N` | `N` 等同沒有登記 |
| **必要** | `Y`／`N` | `Y`：未通過時阻擋；`N`：只產生 `WARN` |
| **適用** | `NEW`、`CHANGE`、`MIGRATION` 的組合，或 `全部` | 不適用的 Work Type 自動略過 |
| **說明** | 文字 | 一句話說明檢查目的 |
| 流程 | `hooks/<名稱>.md`（相對於 `standards/`） | 沒有指令的 Hook 必填 |
| 指令 | 跨平台腳本路徑與固定參數（相對於專案根目錄），建議用 `.mjs` | 三個指令欄都空白＝流程型 |
| Windows 指令 | 同上，只在 Windows 使用 | 有填時優先於「指令」 |
| Unix 指令 | 同上，只在 Linux／macOS 使用 | 有填時優先於「指令」 |
| 逾時 | 秒數，預設 `600` | |
| Standard | `DEV-*`、`MIG-*` 或 `不適用` | 選填，用於追溯；引用的規範須存在，沿用 `R-06` |

範例：

```markdown
## Hook 清單

| Hook | 位置 | 啟用 | 必要 | 適用 | 說明 | 流程 | 指令 | Windows 指令 | Unix 指令 | 逾時 | Standard |
|---|---|---|---|---|---|---|---|---|---|---|---|
| HK-MYBATIS-01 | after:development.backend | Y | Y | 全部 | MyBatis Mapper 不得使用 `${}` | hooks/mybatis-dollar.md | tools/adf/hooks/mybatis-dollar.mjs src | — | — | 120 | DEV-SEC-SQL-001 |
| HK-ASM-01 | after:development.backend | Y | Y | 全部 | ASM 檢查禁用 API 與 SQL 串接 | hooks/asm-check.md | — | tools/adf/hooks/asm-check.bat | tools/adf/hooks/asm-check.sh | 900 | 不適用 |
| HK-DBA-01 | before:design | Y | N | CHANGE | 異動資料表前由 DBA 確認索引 | hooks/dba-review.md | — | — | — | — | 不適用 |
```

### 2.3 指令欄的限制

- 只能是**專案內的腳本檔**加上固定參數，以空白分隔，不支援引號、管線、重新導向與變數展開。要執行 `java -jar`、`mvn` 等指令時，寫在腳本裡。
- 腳本路徑解析後必須在專案根目錄內，不得含 `..`，也不得是指向專案外的 symlink（與 `project.mjs` 的解析規則相同）。
- 依副檔名決定執行方式，不經過 shell 字串：

| 副檔名 | 執行方式 |
|---|---|
| `.mjs`、`.js` | 以執行 `hooks.mjs` 的同一個 Node 執行（`process.execPath <腳本> <參數…>`），任何作業系統都可用 |
| `.bat`、`.cmd` | `cmd.exe /d /c <腳本> <參數…>`，只能在 Windows |
| `.ps1` | Windows：`powershell.exe -NoProfile -NonInteractive -File`；Linux／macOS：`pwsh -NoProfile -NonInteractive -File`（需安裝 PowerShell 7） |
| `.sh` | `bash <腳本> <參數…>`，Windows 不支援（避免依賴 Git Bash 或 WSL 是否存在） |
| 其他 | `H-01`（不支援） |

- 選擇順序：目前作業系統的專用欄（Windows 指令／Unix 指令）→「指令」欄。
- 選出的指令在目前作業系統無法執行（例如 Linux 上只有 `.bat`）：必要 Hook 為 `H-10`（不通過），非必要為 `WARN`。不會自動略過。

## 3. 插入點

插入點直接對應 `manifest.yaml` 的 `status`，清單固定、寫在 `core/module-format.md`，是 ADF 對外的規格。改名或刪除階段屬於不相容變更，需要提供轉換規則。

| 階段 | 對應 manifest | 可用插入點 |
|---|---|---|
| `analysis` | `status.analysis` | `before:` `after:` |
| `specification` | `status.specification` | `before:` `after:` |
| `standards` | `status.standards` | `before:` `after:` |
| `prototype` | `status.prototype.status` | `before:` `after:` |
| `design` | `status.design` | `before:` `after:` |
| `development` | `status.development.backend` 與 `frontend` | `before:`（任一開始前）`after:`（兩者都完成） |
| `development.backend` | `status.development.backend` | `before:` `after:` |
| `development.frontend` | `status.development.frontend` | `before:` `after:` |
| `test_generation` | `status.verification.test_generation` | `before:` `after:` |
| `execution` | `status.verification.execution` | `before:` `after:` |
| `security` | `status.verification.security` | `before:` `after:` |
| `legacy_baseline` | `status.verification.legacy_baseline` | `before:` `after:` |
| `normalization` | `status.verification.normalization` | `before:` `after:` |
| `comparison` | `status.verification.comparison` | `before:` `after:` |
| `traceability` | `status.verification.traceability` | `before:` `after:` |
| `acceptance` | `status.verification.acceptance` | `before:` `after:` |
| `completion` | 結案 | 只有 `before:` |

- 階段為 `not_applicable` 時，該階段的 Hook 自動略過，紀錄寫 `NOT_APPLICABLE`。
- 「完成」沿用 `module-check.mjs` 的判定（`done`、`passed`）。
- 各 Skill 對應哪個階段，以 `core/module-format.md` 的對照表為準（例如 `adf-backend-development` → `development.backend`），Skill 不各自寫死。

## 4. Hook 流程檔：`standards/hooks/<名稱>.md`

給 AI 看的執行說明，格式自由，建議包含：

```markdown
---
hook: HK-ASM-01
---
# ASM 檢查

## 前置條件
- 已執行 `mvn -q compile`；腳本會自行編譯，失敗時回報 ERROR。

## 失敗時怎麼處理
- 依 findings 的 rule 讀取對應規範原文，修正程式後重新執行。
- 確認是誤判時，不得修改腳本或規則；在紀錄寫明理由，標 `WAIVED` 交 Human 核准。

## 要記錄的證據
- 報告路徑：`target/adf/asm-report.json`
```

- 流程型 Hook：AI 依流程檔執行後，在 `verification/hooks.md` 填寫結果與證據。
- 指令型 Hook 也可以有流程檔，作為失敗時的修正說明。

## 5. 指令型 Hook 的呼叫規格

### 5.1 輸入

工作目錄為專案根目錄。參數只有 `hooks.md` 寫的固定參數；執行資訊一律以環境變數傳入，避免 Windows 引號問題：

| 環境變數 | 內容 |
|---|---|
| `ADF_PROJECT` | 專案根目錄絕對路徑 |
| `ADF_MODULE` | Module 目錄絕對路徑 |
| `ADF_WORK_ITEM` | `work_item.id` |
| `ADF_WORK_TYPE` | `NEW`／`CHANGE`／`MIGRATION` |
| `ADF_HOOK` | Hook ID |
| `ADF_POSITION` | 插入點，例如 `after:development.backend` |
| `ADF_BASE_REF` | `work_item.base_ref`；沒有版控時為空字串 |
| `ADF_CHANGED_FILES` | 一個文字檔的路徑，內容是 `base_ref` 到工作目錄的異動檔案，一行一個、相對專案根目錄；沒有版控時檔案為空 |
| `ADF_RESULT` | 腳本可寫入結果 JSON 的路徑（選用） |

腳本可以只檢查 `ADF_CHANGED_FILES` 中的檔案，避免既有程式的問題擋下每一次 CHANGE。要不要這樣做由專案決定。

### 5.2 結束代碼

| 代碼 | 意義 | 紀錄 |
|---|---|---|
| `0` | 通過 | `PASS` |
| `1` | 發現違規 | `FAIL` |
| 其他、逾時、無法啟動 | 工具本身出錯 | `ERROR` |

### 5.3 結果 JSON（選用，format 1）

```json
{
  "format": 1,
  "summary": "掃描 128 個類別，2 個違規",
  "findings": [
    {"rule": "DEV-SEC-SQL-001-R2", "file": "src/main/java/a/AccountDao.java", "line": 42, "message": "SQL 以字串串接"}
  ]
}
```

- `rule` 選填；有填時須是存在的規範子項，否則 `WARN`。
- 結束代碼為 `0` 但 `findings` 不是空的：以結束代碼為準，另外回報 `WARN`。
- 標準輸出與錯誤輸出保留最後 200 行，寫入 `.adf/hook-logs/<work_item>/<hook>.log`，紀錄的 Evidence 指向這個檔案。

### 5.4 跨平台：開發用 Windows（bat）、CI 用 Linux

ADF 只依目前作業系統選擇指令，不轉換 bat，也不略過。所以「本機只有 bat、CI 是 Linux」時，必要 Hook 會在 CI 判定 `H-10`，這是刻意的：CI 是最終防線，不能因為換了作業系統就少檢查一項。專案依下表擇一處理：

| 做法 | 適合情況 | 怎麼做 |
|---|---|---|
| **A. 檢查邏輯寫成 `.mjs`（建議）** | 新寫的檢查 | 只填「指令」欄。ADF 本來就需要 Node，Windows 與 Linux 執行同一份程式，結果一定一致。範例：`HK-MYBATIS-01` |
| **B. 邏輯放在跨平台程式，bat／sh 只負責呼叫** | 檢查要用 Java、Maven 等工具 | 規則寫在 jar（或 Python、Node）裡；`.bat` 與 `.sh` 只有編譯與呼叫兩、三行，分別填在 Windows 指令與 Unix 指令。兩支腳本不放判斷邏輯，避免結果不一致。範例：`HK-ASM-01` |
| **C. 改寫成 `.ps1`** | 既有 bat 邏輯很多、不方便改成 A 或 B | Linux CI 安裝 PowerShell 7（GitHub 的 `ubuntu-latest` 已內建 `pwsh`）。注意 Windows PowerShell 5.1 與 PowerShell 7 的差異，兩邊都要測過 |
| **D. CI 使用 Windows runner** | bat 只能在 Windows 執行（例如呼叫 Windows 專用工具） | CI 範本提供 `runs-on: windows-latest` 的工作執行 `--gate`；或分成兩個工作：Linux 執行一般檢查、Windows 執行該 Hook，兩個都設為必要檢查 |

不建議的做法：

- 在 Linux 用 `wine`、或在 bat 裡判斷作業系統：結果不可預期，也無法保證兩邊做的是同一件事。
- 在 CI 把 Hook 改成非必要或停用：會被 `H-08` 偵測，而且 CI 就不再是這個 Hook 的最終防線。

腳本撰寫注意事項（範例已遵守）：

- **換行**：`.bat`／`.cmd` 必須是 CRLF，`.sh` 必須是 LF。專案 `.gitattributes` 加上 `*.bat text eol=crlf`、`*.cmd text eol=crlf`、`*.sh text eol=lf`；安裝範例時也依此寫入。
- **編碼**：`.bat` 內只用 ASCII（`cmd.exe` 以系統字碼頁讀檔，UTF-8 中文可能讓指令解析錯誤）；中文說明寫在流程檔。
- **路徑**：`hooks.md` 一律寫 `/`，`hooks.mjs` 在 Windows 轉成 `\`；腳本內的路徑各自使用該作業系統的寫法。
- **環境變數**：bat 寫 `%ADF_RESULT%`，sh 寫 `"${ADF_RESULT:-}"`，`.mjs` 用 `process.env.ADF_RESULT`。
- **結束代碼**：bat 結尾要 `exit /b %ERRORLEVEL%`，否則可能回傳最後一個 `echo` 的結果。

## 6. 執行紀錄：`verification/hooks.md`

### 6.1 「Hook 執行紀錄」表格（粗體為必要欄位）

| 欄位 | 值 |
|---|---|
| **Work Item** | `work_item.id` |
| **Hook** | `HK-*` |
| **位置** | 插入點 |
| **Result** | `PASS`、`FAIL`、`ERROR`、`WAIVED`、`NOT_RUN`、`NOT_APPLICABLE` |
| **Commit** | 執行時的 HEAD；工作目錄有未提交修改時加 `+dirty` |
| 時間 | ISO 8601 |
| 執行者 | `hooks.mjs`（指令型）或 `AI`（流程型） |
| Evidence | log、報告路徑或說明 |
| 核准 | `WAIVED` 必填：核准人與理由 |

- 只新增、不修改既有列。重新執行時新增一列，以同一 Work Item、同一 Hook 的**最後一列**為準。
- 指令型 Hook 的列只能由 `hooks.mjs` 寫入，執行者欄必須是 `hooks.mjs`；AI 手寫的指令型紀錄不採信（`H-05`）。

## 7. 工具

### 7.1 `hooks.mjs`

```bash
node <skill-root>/scripts/hooks.mjs list   <project> [--module modules/<id>]            # 列出生效中的 Hook 與目前狀態
node <skill-root>/scripts/hooks.mjs run    <project> --module modules/<id> --at <插入點>  # 執行該插入點的指令型 Hook，列出流程型 Hook
node <skill-root>/scripts/hooks.mjs run    <project> --module modules/<id> --all          # 重新執行所有已到達插入點的指令型 Hook
node <skill-root>/scripts/hooks.mjs sample <project> [HK-…|--all] [--dry-run] [--yes]  # 安裝範例 Hook（10.2），不指定時只列出
```

| Exit | 意義 |
|---|---|
| `0` | 該插入點的必要 Hook 全部通過（流程型已有 `PASS`／`WAIVED` 紀錄） |
| `1` | 有必要 Hook `FAIL`／`ERROR`，或流程型尚無紀錄 |
| `2` | 工具無法執行（登記檔格式錯誤、找不到 Module） |
| `3` | 只剩流程型 Hook 等待 AI 執行或 Human 確認 |

`run` 只寫入 `verification/hooks.md` 與 `.adf/hook-logs/`，不修改其他 Artifact 與 manifest；`sample` 只寫入 10.2 列出的範例位置。

### 7.2 `module-check.mjs` 的檢查代碼（`H-*`）

| 代碼 | 條件 | 等級 |
|---|---|---|
| `H-01` | `hooks.md` 格式錯誤：缺欄、`HK` ID 重複、插入點不在清單、啟用／必要不是 `Y`／`N`、不支援的副檔名 | `ERROR` |
| `H-02` | 流程型 Hook 沒有流程檔，或流程檔不存在 | `ERROR` |
| `H-03` | 指令腳本不存在、在專案外或是逃逸的 symlink | `ERROR` |
| `H-04` | 跳步：階段已完成（或已進入下一階段），但該階段的必要 `before:`／`after:` Hook 沒有 `PASS`／`WAIVED` | `ERROR` |
| `H-05` | 紀錄不可信：指令型紀錄不是 `hooks.mjs` 寫入，或 Commit 與目前 HEAD／工作目錄不同（過期） | 必要：`ERROR`；非必要：`WARN` |
| `H-06` | `WAIVED` 沒有核准人與理由，或該列是本次範圍內由 AI 新增、且沒有經過 Human 確認的 commit | `ERROR` |
| `H-07` | 本次範圍（`base_ref` → 工作目錄）內修改了 `hooks.md`、流程檔或 Hook 腳本 | `HUMAN` |
| `H-08` | 本次範圍內有 Hook 被刪除、啟用改 `N`、必要改 `N`、適用範圍縮小，或 frontmatter 不再是 `APPROVED` | `HUMAN`（報告並列修改前後） |
| `H-09` | 必要 Hook 的最後結果是 `FAIL` | `ERROR` |
| `H-10` | 必要 Hook 的最後結果是 `ERROR`，或這個作業系統沒有指令 | `ERROR` |
| `H-11` | 紀錄中有 `hooks.md` 沒有登記的 Hook | `WARN` |
| `H-12` | `adf-project-install` 的 Skill 目錄（含 `hooks.mjs`、`module-check.mjs`）與 `skills-lock.json` 的 `computedHash` 不一致，或本次範圍內修改了 `skills-lock.json` | `--gate` 時 `BLOCKED`；其他時候 `ERROR` |

非必要 Hook 的 `FAIL`／`ERROR` 一律 `WARN`。

### 7.3 結案預檢 `G-13 專案自訂 Hook`

`--gate` 時：

1. 重新執行所有已到達插入點的**必要指令型** Hook（等同 `hooks.mjs run --all`），不採用既有紀錄。
2. 檢查流程型 Hook 與所有 `H-*`。

| 結果 | 條件 |
|---|---|
| `PASS` | 沒有 `hooks.md`、`hooks.md` 不是 `APPROVED`，或必要 Hook 全部通過 |
| `BLOCKED` | 任何必要 Hook 有 `H-01`～`H-06`、`H-09`、`H-10` |
| `HUMAN` | 必要的流程型 Hook 已有 `PASS`／`WAIVED` 紀錄（工具無法判斷內容是否正確），或有 `H-07`、`H-08` |

`G-13` 的 `BLOCKED` 屬於 C 類（實質缺漏），不得以「有條件通過」豁免；個別 Hook 的例外只能經 `WAIVED` 並由 Human 核准。

> `module-check.mjs` 目前定位為「只讀檔案」。`--gate` 執行指令後仍然不修改 Artifact，但會產生子程序並寫入 `verification/hooks.md`。是否接受這個定位改變，見待決問題 Q1。

### 7.4 相容規則

- 專案沒有 `standards/hooks.md`：不檢查，`G-13` 為 `PASS`，報告註明「未登記專案 Hook」。
- Hook 登記後，已經完成的階段不要求補做：`H-04` 只檢查「登記 Hook 的 commit 之後」才完成的階段。沒有版控時，`H-04` 改為 `HUMAN`。
- Work Item 開啟後才新增的必要 Hook，仍適用於尚未完成的階段與結案。

## 8. 繞過手法與對策

| # | 繞過手法 | 對策 | 代碼 |
|---|---|---|---|
| 1 | AI 在紀錄手寫 `PASS` | 指令型紀錄只採信 `hooks.mjs` 寫入的列；`--gate` 一律重跑 | `H-05`、`G-13` |
| 2 | 先跑通過，之後再改程式 | 紀錄的 Commit 與目前內容不同即為過期 | `H-05` |
| 3 | 把 Hook 改成停用或非必要 | 本次範圍內的登記檔異動交給 Human，並列修改前後 | `H-07`、`H-08` |
| 4 | 改腳本，讓它永遠回傳 `0` | 腳本異動交給 Human | `H-07` |
| 5 | 把 `hooks.md` 改成 `DRAFT` | 同 #3 | `H-08` |
| 6 | 直接把 `status.*` 改成完成，跳過 `after:` Hook | 階段完成但沒有對應紀錄 | `H-04` |
| 7 | 在另一個作業系統執行，讓指令「不存在」 | 必要 Hook 找不到指令即不通過 | `H-10` |
| 8 | 腳本逾時或當掉 | 視為 `ERROR`，不視為通過 | `H-10` |
| 9 | 標 `WAIVED` 規避 | 須有核准人與理由；CI 以 PR review 確認是 Human 核准 | `H-06`、8.1 |
| 10 | 修改專案內的 `hooks.mjs`／`module-check.mjs` | 比對 `skills-lock.json` 的雜湊（沿用 `project.mjs VERIFY` 的計算方式）；CI 改用固定 tag 的工具 | `H-12`、8.1 |

AI 與工具在同一個環境，可以修改任何檔案，所以**只在本機執行只能偵測，無法保證**。真正的強制要靠 CI。

### 8.1 CI 範本（選用）

提供 `.github/workflows/adf-hooks.yml` 範本（不強制安裝）：

- 依 `skills-lock.json` 的 `ref` 下載**固定 tag** 的 `hooks.mjs`、`module-check.mjs`，不使用專案內的副本。
- 範圍改用 `merge-base(受保護分支, PR head)`，不相信 manifest 的 `base_ref`。
- 對 PR 中有變更的 Module 執行 `--gate`（含重新執行必要的指令型 Hook），結果寫入 PR 的 check，branch protection 設為必要檢查。
- `standards/hooks.md`、`standards/hooks/`、Hook 腳本目錄、`skills-lock.json` 列入 CODEOWNERS；`WAIVED` 與 `H-07`、`H-08` 的異動經由 CODEOWNERS 的 PR review 才算 Human 確認。
- CI 執行環境需能執行 Hook 腳本（例如需要 JDK 與 Maven），由專案自行設定；只有 bat 的 Hook 依 5.4 處理。範本預設 `ubuntu-latest`，另附 `windows-latest` 工作的註解區塊。

## 9. Skill 如何執行 Hook

- `core/invariants.md` 新增一條共通規則，34 支 Skill 不需個別修改：

  > 進入階段前執行 `hooks.mjs run --at before:<階段>`，把階段標為完成前執行 `--at after:<階段>`；exit `1` 時不得進入或標為完成，exit `3` 時依流程檔執行流程型 Hook 並記錄，需要 Human 確認的項目交給 Human。各 Skill 對應的階段見 `core/module-format.md`。

- `adf-development-complete` 的強制預檢不需另外修改，`G-13` 已包含在 `--gate`。

## 10. 範例 Hook 與安裝

### 10.1 範例內容

範例放在 owner Skill `adf-project-install/assets/hooks/`，目錄結構與安裝到專案後相同，並登錄 `resources.json`（resource key `template/hooks/*`）。

| 檔案（安裝後位置） | Hook | 類型 | 用途 |
|---|---|---|---|
| `standards/hooks.md` | — | 登記檔 | 三個範例 Hook，`status: DRAFT`、全部「啟用」`N` |
| `standards/hooks/mybatis-dollar.md` | `HK-MYBATIS-01` | 流程檔 | `${}` 檢查的例外寫法與失敗處理 |
| `tools/adf/hooks/mybatis-dollar.mjs` | `HK-MYBATIS-01` | 指令（跨平台） | 掃描 Mapper 的 `${}`，同一行或上一行有 `ADF-ALLOW DEV-SEC-SQL-001-R3` 視為已註明白名單。不需要任何外部工具，可直接使用 |
| `standards/hooks/asm-check.md` | `HK-ASM-01` | 流程檔 | ASM 檢查的前置條件、Gradle 改法、失敗處理 |
| `tools/adf/hooks/asm-check.bat`、`asm-check.sh` | `HK-ASM-01` | 指令（Windows／Unix） | 編譯後呼叫專案自行開發的 `tools/adf/asm-rules.jar`；ADF 不提供這個 jar，找不到時回傳 `2` |
| `standards/hooks/dba-review.md` | `HK-DBA-01` | 流程檔（流程型） | DBA 確認的步驟與紀錄方式 |

### 10.2 安裝方式：獨立指令，預設不安裝

範例**不會**隨任何安裝流程寫入專案，只能用獨立指令、指定要哪些範例才會安裝：

- `install.*`、`update.*` 不安裝、不更新範例。
- 不放進 `standard-packs.json`，所以 `standards.sh` 的建議項目、`--add`，以及 `--select all` 都不會包含範例。
- ADF 升版時不覆寫已安裝的範例：安裝後的檔案屬於專案，由專案自行維護。

```bash
# 1. 列出可安裝的範例與會寫入的檔案（不寫入）
node <Skill 目錄>/adf-project-install/scripts/hooks.mjs sample <project>

# 2. 預覽：指定範例，只顯示會新增／略過哪些檔案
node <Skill 目錄>/adf-project-install/scripts/hooks.mjs sample <project> HK-MYBATIS-01,HK-ASM-01 --dry-run

# 3. 安裝：寫入前詢問 [y/N]；--yes 或 ADF_YES=1 略過詢問
node <Skill 目錄>/adf-project-install/scripts/hooks.mjs sample <project> HK-MYBATIS-01,HK-ASM-01

# 全部範例都要時，必須明確加 --all
node <Skill 目錄>/adf-project-install/scripts/hooks.mjs sample <project> --all
```

- 用 Node 寫成，Windows 與 Linux 都用同一個指令，不另外提供 sh／ps1 包裝。
- 沒有指定範例也沒有 `--all` 時只列出清單，不寫入。
- 沒有 TTY（例如 CI、AI 在背景執行）又沒有 `--yes`／`ADF_YES=1` 時停止，不寫入。
- 需要專案已安裝 ADF（有 `.adf/migration.json`）。範例從工具自己的 Skill 目錄讀取，與 `STANDARDS` 相同。
- 寫入位置固定為 `standards/hooks.md`、`standards/hooks/*.md`、`tools/adf/hooks/*`，不允許指定其他路徑。
- 只新增：同路徑已存在就略過，不覆寫專案已修改的檔案。
- `standards/hooks.md` 已存在時不修改它，只在結果中印出所選範例的登記列，由 Human 自行貼上。
- 新建的 `hooks.md` 只包含所選範例的登記列；frontmatter 記錄 `source: adf-framework/template/hooks/hooks.md@<ref>`。
- `.bat` 以 CRLF、`.sh` 與 `.mjs` 以 LF 寫入；專案 `.gitattributes` 沒有對應設定時，在結果中提示要加的三行，不自動修改。
- 安裝後在結果中列出「下一步」：閱讀腳本內容、啟用需要的 Hook、把 `status` 改成 `APPROVED`。

### 10.3 安全規則

範例安裝後**不會執行任何東西**，必須由 Human 讀過並主動開啟：

1. **預設不安裝**：只有執行 `hooks.mjs sample` 並指定範例（或 `--all`）才會寫入；其他安裝、更新、規範安裝指令都不會帶入範例。
2. **一律 `DRAFT`、一律停用**：`hooks.mjs sample` 沒有 `--status` 參數，`hooks.md` 一律以 `status: DRAFT` 寫入，每個 Hook 的「啟用」都是 `N`。
3. **範例腳本只讀**：不修改專案檔案（結果 JSON 除外）、不連網路、不下載或執行其他腳本、不刪除檔案；只呼叫流程檔寫明的工具（`mvn`、`java`）。
4. **不跟隨 symlink、不離開專案**：`.mjs` 範例掃描前檢查路徑在專案內，參數指向專案外時回傳 `2`。
5. **不安裝可執行的第三方程式**：ASM 範例只提供呼叫方式，jar 由專案自行開發與審查。
6. **安裝也受 Gate 保護**：安裝範例本身就是對 `hooks.md` 與腳本的修改，Work Item 範圍內安裝會觸發 `H-07`，由 Human 確認。
7. **validate 檢查**：`scripts/validate.js` 確認範例 `hooks.md` 是 `DRAFT`、所有「啟用」是 `N`，`.bat` 只含 ASCII。

### 10.4 Java ASM 範例

`HK-ASM-01` 依 5.4 的做法 B：檢查規則全部在專案的 `asm-rules.jar`，`.bat`／`.sh` 只負責編譯與呼叫，所以 Windows 本機與 Linux CI 的結果一致。

`tools/adf/hooks/asm-check.bat`：

```bat
@echo off
rem ADF hook sample HK-ASM-01 (Windows). See standards/hooks/asm-check.md.
rem Exit code: 0 = pass, 1 = violations, 2 = tool error.
setlocal
if not exist "tools\adf\asm-rules.jar" (
  echo [HK-ASM-01] tools\adf\asm-rules.jar not found 1>&2
  exit /b 2
)
call mvn -q -DskipTests compile
if errorlevel 1 exit /b 2
java -jar "tools\adf\asm-rules.jar" --classes "target\classes" --changed "%ADF_CHANGED_FILES%" --out "%ADF_RESULT%"
exit /b %ERRORLEVEL%
```

`tools/adf/hooks/asm-check.sh`：

```bash
#!/usr/bin/env bash
# ADF hook sample HK-ASM-01 (Linux / macOS). See standards/hooks/asm-check.md.
# Exit code: 0 = pass, 1 = violations, 2 = tool error.
set -u
if [ ! -f tools/adf/asm-rules.jar ]; then
  echo "[HK-ASM-01] tools/adf/asm-rules.jar not found" >&2
  exit 2
fi
mvn -q -DskipTests compile || exit 2
java -jar tools/adf/asm-rules.jar --classes target/classes --changed "${ADF_CHANGED_FILES:-}" --out "${ADF_RESULT:-}"
```

`asm-rules.jar` 只需遵守第 5 節：結束代碼 `0`／`1`／其他，`findings` 可選擇輸出。ADF 不需要認得 ASM 或 Java。不需要這項檢查的專案，刪除這一列，或維持「啟用」`N`。

## 11. 驗證方式

`tests/hooks.test.mjs`，以假的 bat／sh 腳本離線執行（Windows 上照慣例略過 sh；ps1 只做靜態檢查）：

- 正常：沒有 `hooks.md`、`DRAFT`、啟用 `N`、Work Type 不適用、階段 `not_applicable` 時都不檢查。
- 指令型：exit `0`／`1`／`2`、逾時、腳本不存在、路徑含 `..`、symlink 逃逸、只有另一個作業系統的指令。
- 流程型：沒有紀錄、`PASS`、`WAIVED` 缺核准。
- 防繞過：第 8 節 #1～#8 各一個案例，確認 `--gate` 不會是 `READY`。
- 結果 JSON：`findings` 對應規範、exit `0` 但有 `findings`。
- 環境變數：`ADF_CHANGED_FILES` 內容與 `base_ref` 範圍一致。
- 跨平台：`.mjs` 在任何作業系統執行；Linux 上只有 `.bat` 時必要 Hook 為 `H-10`；專用欄優先於「指令」欄。
- 範例：`mybatis-dollar.mjs` 的違規、`ADF-ALLOW` 例外、異動清單、已刪除檔案、專案外參數（exit `2`）；`hooks.mjs sample` 不指定時不寫入、沒有 TTY 且沒有 `--yes` 時停止、只寫入所選範例、`hooks.md` 已存在時不修改、安裝後為 `DRAFT` 且全部停用、不覆寫既有檔案、`.bat` 為 CRLF；`install`、`update`、`standards --select all` 都不會寫入範例。

## 12. 待決問題

| 編號 | 問題 | 草案的預設做法 |
|---|---|---|
| Q1 | `module-check.mjs --gate` 是否可以執行指令？ | 可以，但只透過 `hooks.mjs`；不加 `--gate` 時維持只讀。`core/module-format.md` 的「只讀檔案」改為「不修改 Artifact，`--gate` 會執行已登記的 Hook」 |
| Q2 | 登記檔放 `standards/hooks.md` 還是 `.adf/hooks.md`？ | `standards/`：與規範同樣由 Human 治理，`DEV-*` 也能一起引用；`.adf/` 保留給工具狀態 |
| Q3 | 是否接受 SARIF 作為結果格式？ | 第一版只收 format 1 JSON；SARIF 轉換由腳本自行處理 |
| Q4 | 流程型 Hook 的 `PASS` 是否需要 Human 確認？ | 結案時一律 `HUMAN`；`before:`／`after:` 時不阻擋，避免流程中斷太多次 |
| Q5 | 範例 Hook 如何安裝？ | 獨立指令 `hooks.mjs sample`，必須指定範例或 `--all`；不放進 `standard-packs.json`，任何安裝流程都不預設安裝（10.2） |
| Q6 | 階段被退回重做（例如 CHANGE 重新設計）時，舊紀錄是否失效？ | 以最後一列為準，加上 `H-05` 的過期判定；不另外設計失效機制 |
| Q7 | Hook 執行時間太長時是否允許只在結案執行？ | 由專案自己選插入點；建議耗時的 Hook 只登記 `before:completion` |

## 13. 採用時要一起改的地方

建議分階段：

1. **登記與執行**：`hooks.md` 格式、插入點表、`hooks.mjs list/run`、`H-01`～`H-03`、`H-09`～`H-11`；先在 beta 版試用。
2. **Gate 保護**：`H-04`～`H-08`、`G-13`、`--gate` 重新執行。
3. **CI 範本**：`H-12`、`.github/workflows/adf-hooks.yml` 與 CODEOWNERS 範本、文件。

每個階段要同步：

- `core/module-format.md`：`HK` 前綴、兩份表格規格、插入點表、Skill 與階段對照表、`H-*`、`G-13`；`core/invariants.md` 新增第 9 節的共通規則。
- `adf-project-install/scripts/hooks.mjs`（新）、`module-check.mjs`、`tests/hooks.test.mjs`、`tests/module-check.test.mjs`。
- `adf-project-install/assets/hooks/`：第 10 節的範例檔；`resources.json` 登錄 `template/hooks/*`；`hooks.mjs sample`（列出、預覽、安裝、詢問 `[y/N]`）與 `tests/hooks.test.mjs` 的範例安裝案例；`standard-packs.json`、`project.mjs STANDARDS`、`install.*`、`update.*` 不修改。
- `adf-feature-init`：Module 範本新增 `verification/hooks.md`（只有標題列）。
- `adf-standard-authoring`：撰寫規範時可一併登記對應的 Hook。
- `scripts/validate.js`：檢查插入點表與 `module-check.mjs` 的對照一致；範例 `hooks.md` 為 `DRAFT`、全部停用、`.bat` 只含 ASCII。
- 網站新增「範例 Hook」說明（`hooks.mjs sample` 指令與安全規則），不放進「專案規範安裝」；README 同步。
- 網站：`terms`（Hook、插入點、`HK-*`）、`checkpoints`（`G-13`）、`files`、「常見狀況」（Hook 失敗、WAIVED）；README。
- 版本：預計 v5.8.0（新增功能，向下相容）。`docs/releases/<版本>.md`、`docs/upgrades/` SOP 說明「沒有登記 Hook 的專案不受影響」。

## 14. 採用時的調整（v5.8.0）

- `run` 的 exit `3` 只表示「流程型 Hook 待執行或記錄」；流程型 Hook 已記錄 `FAIL` 時為 exit `1`。
- `H-05` 的「紀錄過期」改為 `WARN`：開發中每次 commit 都會讓紀錄過期，改由結案時一律重跑處理；手寫的指令型紀錄仍為 `ERROR`。
- 沒有版控基準時不交 Human，只回報 `INFO`（`H-07`），避免沒有版控的專案每次結案都停下。
- 結案重跑時保留已 `WAIVED` 的 Hook（豁免交 Human 在 `G-13` 確認），避免豁免被重跑覆蓋。
- `verification/hooks.md` 不放進 Module 範本，由 `hooks.mjs` 第一次記錄時建立。
- `G-01` 不再計入 `H-*`，由 `G-13` 判定，避免同一問題阻擋兩次。
- 範例沒有放進 `standard-packs.json`，以 `hooks.mjs sample` 獨立安裝（第 10.2 節）。
