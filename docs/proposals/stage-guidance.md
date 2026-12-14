# 提案：專案導引（Stage Guidance，`standards/guidance.md` 與 `guidance.mjs`）

> 狀態：**已實作（v5.10.0，自 `v5.10.0-beta.1` 起）**。正式規範是 `core/module-format.md` 第 16 節，實作為 `adf-project-install/scripts/guidance.mjs`、`module-check.mjs`（`I-01～I-08`、`G-17`）與 `tests/guidance.test.mjs`；本文件保留為設計紀錄，與正式規範不同時以正式規範為準。Q1～Q4 已確認（Q3：由 `adf-standard-authoring` 負責，判斷方式見 6.2）。
>
> 已確認方向（討論結論）：
> 1. 不另外寫死「Legacy 分析補強規則」。各專案的框架、共用程式與寫法不同，固定規則會一直被要求修改；改由專案自己累積**導引**。
> 2. 導引**依行為設計，不是每個步驟都要有**。ADF 只提供插入機制與推薦範例，第一版只推薦 Legacy 分析一處。
> 3. 導引可以**自由插在任何階段之前**（沿用 Hook 插入點），例如「測試一定要涵蓋某類情境」就插在 `before:test_generation`。
> 4. 建立或修正導引時，先判斷是修改既有導引、新增導引，還是其實應該寫成規範或 Hook。

---

## 0. 目的與範圍

使用者對某個步驟的產出不滿意而修正時，修正的理由目前只留在對話中，下一個 Module 執行同一步驟時又會犯同樣的錯。現有機制都不適合承接這類修正：

| 現有機制 | 不適合的原因 |
|---|---|
| `DEV-*`／`MIG-*` 規範 | 太重：每次修改都要升版、做影響分析；分析類 Skill 在 `standards` 階段之前執行，讀不到規範 |
| 流程型 Hook | 設計目的是「執行後檢查」，每次都要以 `record` 記錄通過與否，不適合放「怎麼做比較好」 |
| 指令型 Hook | 只適用能機械判定的規則 |
| `glossary.md` | 只管名詞 |

Legacy 分析的漏項是最典型的情況：8 類必查清單是跨專案共通的，但「本專案的日期都經過 `DateUtil.toRoc()`」「權限條件寫在 `sec-config.xml`」「Trigger 一律以 `TRG_` 開頭」這類專案特有的追查重點，ADF 無法事先定義。

本提案新增**專案導引**：專案在 `standards/guidance.md` 登記導引，選擇插在哪個階段之前；Skill 進入該階段前先讀適用的導引，需要時逐條回應。

### 0.1 設計原則

1. **專案擁有內容，ADF 擁有規格**：ADF 只規定登記格式、插入點、讀取時機、回應紀錄與檢查代碼；導引內容由專案累積。
2. **沒有登記就沒有影響**：專案沒有 `standards/guidance.md`，行為與現在完全相同。
3. **導引只在執行前**：只允許 `before:<階段>`。執行後是否做到是 Hook 的職責，兩者不重疊。
4. **導引不能放寬任何規定**：不得與 `core/invariants.md`、Skill 的「禁止事項」、`APPROVED` 規範衝突；衝突時以後者為準，並回報給 Human。
5. **輕量**：導引不升版、不做影響分析；修改歷程靠 git，回應紀錄以內容雜湊偵測「回應後導引被改」。需要版本與影響分析時應升格為規範。
6. **AI 不能自己核准或關掉導引**：AI 寫入的導引一律 `DRAFT`；本次範圍內停用、刪除或縮小導引交 Human 確認（比照 `H-07`／`H-08`）。
7. **可逐級升格**：導引 → 流程型 Hook → 指令型 Hook → `DEV-*`／`MIG-*` 規範 → 回饋 ADF 修改 Skill。

---

## 1. 整體架構

| 元件 | 位置 | 維護者 | 用途 |
|---|---|---|---|
| 導引登記檔 | 專案 `standards/guidance.md` | Human | frontmatter `status: APPROVED` 才生效；「導引清單」表格 |
| 導引內容檔 | 專案 `standards/guidance/<名稱>.md` | Human（AI 可起草 `DRAFT`） | 給 AI 的說明與範例 |
| 回應紀錄 | Module `verification/guidance.md` | `guidance.mjs record` | 每個 Work Item 對「逐項回應」導引的回應；只新增 |
| 工具 | `adf-project-install/scripts/guidance.mjs` | ADF | `list`、`record`、`sample`；檢查函式供 `module-check.mjs` 匯入 |
| 推薦範例 | `adf-project-install/assets/guidance/` | ADF | 預設不安裝，指定才寫入，一律 `DRAFT`、停用 |

```
standards/guidance.md ──┐
standards/guidance/*.md ┤
                        ▼
   guidance.mjs list --at before:<階段> --skill <id>   ← Skill 進入階段前
                        │ 印出適用導引全文
                        ▼
                 AI 執行該 Skill
                        │ 逐項回應 Y 的導引
                        ▼
   guidance.mjs record → verification/guidance.md
                        │
                        ▼
   module-check.mjs（I-*、G-17）／report.mjs／adf-ask
```

---

## 2. 導引登記檔：`standards/guidance.md`

```markdown
---
status: APPROVED          # DRAFT 時整份不生效
---

# 專案導引

## 導引清單

| 導引 | 位置 | 啟用 | 逐項回應 | 適用 Skill | 適用 | 內容 | 說明 |
|---|---|---|---|---|---|---|---|
| GD-LEGACY-01 | before:analysis | Y | Y | adf-legacy-analysis | MIGRATION | guidance/legacy-tracing.md | 本專案 Legacy 特有的追查重點 |
| GD-TEST-01 | before:test_generation | Y | Y | | 全部 | guidance/test-musts.md | 查詢功能必含的 TC 類型 |
| GD-BE-01 | before:development.backend | N | N | | NEW, CHANGE | guidance/backend-notes.md | 後端慣用寫法（尚未寫成 DEV-*） |
```

欄位（粗體為必要）：

| 欄位 | 值 | 說明 |
|---|---|---|
| **導引** | `GD-<名稱>-<nn>` | 專案內唯一 |
| **位置** | `before:<階段>` | 階段沿用 `hooks.mjs` 的 `STAGES`（`core/module-format.md` 8.2）；不接受 `after:` 與 `before:completion` |
| **啟用** | `Y`／`N` | |
| **逐項回應** | `Y`／`N` | `Y`：該 Work Item 必須以 `record` 留下回應；`N`：只要求讀取 |
| 適用 Skill | Skill ID，可多個（`, ` 分隔） | 空白＝該階段的所有 Skill；填寫時必須是 8.2 表中對應該階段的 Skill |
| **適用** | `NEW`、`CHANGE`、`MIGRATION` 的組合或 `全部` | 與 Hook 相同 |
| **內容** | 相對於 `standards/` 的路徑 | 必須在 `standards/guidance/` 下，不得經 symlink 或 `..` |
| **說明** | 一句話 | 顯示在報表與 `list` 摘要 |

---

## 3. 導引內容檔：`standards/guidance/<名稱>.md`

建議結構（不強制章節，`guidance.mjs` 原樣印出）：

```markdown
---
status: APPROVED   # 選填；DRAFT 時即使登記檔已啟用也不生效（I-08）
---

# 本專案 Legacy 特有的追查重點

## 何時適用
所有 MIGRATION 的 Legacy 分析。

## 要做什麼
1. 追到 `com.xxx.util.DateUtil` 時，逐一確認 `toRoc()`／`fromRoc()` 的轉換規則，登錄為「隱含行為」。
2. 權限除了 Action 內的檢查，還要讀 `WEB-INF/sec-config.xml` 中對應 URL 的設定。
3. Trigger 名稱以 `TRG_` 開頭，依入口用到的 Table 查詢 `ALL_TRIGGERS`。

## 範例
（修正前／修正後的 LB-* 節錄）

## 怎麼回應
逐條寫明對應的 LB-* 或「不適用」與原因。

## 來源
- 2026-11 `account-query` Human Gate 補漏（LB-021、LB-022）
```

---

## 4. 讀取時機：Skill 如何使用導引

在 `core/invariants.md` 新增一節「專案導引」（不需要逐支修改 Skill，比照 Hook 與通用語言）：

- 專案有 `standards/guidance.md` 且為 `APPROVED` 時，每支 Skill 進入其階段前執行
  `guidance.mjs list <project> --module <module> --at before:<階段> --skill <skill-id>`，讀完印出的每條導引再開始。
- 產出時遵守導引；導引與 `core/invariants.md`、Skill 禁止事項或 `APPROVED` 規範衝突時，以後者為準並向 Human 回報衝突。
- 「逐項回應」為 `Y` 的導引，完成該階段前以 `guidance.mjs record` 記錄回應。

`list` 的行為：

- 依位置、啟用、適用 Skill、適用 Work Type（取 Active Work Item）篩選，印出每條導引的 ID、說明、內容全文。
- 階段為 `not_applicable` 時不列出。
- exit code：`0` 沒有適用導引或都已列出；`3` 有「逐項回應」導引尚未記錄（提醒，不阻擋）；`2` 工具無法執行（登記檔格式錯誤等，同時列出 `I-01`／`I-02`）。
- 同一位置的導引總長度超過上限（建議 8,000 字）時另印 `WARN`，提醒整併或升格，避免把 context 塞滿。

---

## 5. 回應紀錄：Module `verification/guidance.md`

```bash
node <skill-root>/scripts/guidance.mjs record <project> --module modules/<id> --guide GD-LEGACY-01 \
  --result APPLIED|NOT_APPLICABLE|UNAVAILABLE --evidence "LB-021, LB-022；sec-config.xml 無對應 URL"
```

| 欄位 | 說明 |
|---|---|
| **Work Item** | Active Work Item |
| **導引** | `GD-*` |
| **位置** | 記錄當下的位置 |
| **Result** | `APPLIED`（已依導引檢查或套用）、`NOT_APPLICABLE`（本 Module 不適用）、`UNAVAILABLE`（來源無法取得） |
| **內容雜湊** | 記錄當下內容檔的 SHA-256 前 12 碼，由工具計算 |
| 時間 | |
| **Evidence** | `APPLIED` 時列出對應的 Artifact ID（`LB-*`、`TC-*` 等）或 `檔案:行號`；其他結果寫原因 |

- 只新增；同一 Work Item、同一導引以最後一列為準。
- 第一次記錄時自動建立檔案。

---

## 6. 建立與修正導引

### 6.1 何時觸發

- 使用者在任一 Skill 中修正產出、指出漏項或不滿意時，AI 修正後**詢問一次**：「要不要把這次調整記成導引，讓之後的 Module 在這個步驟先參考？」
- Legacy 分析在 Human Gate 補漏，或到比對、測試階段才發現 Legacy 漏項時，一律詢問。
- 使用者不需要時不再追問同一件事。

### 6.2 規範還是導引

**一句話：規範規定「產出必須是什麼」，導引說明「這一步要怎麼做、要注意哪裡」。**

| | 規範（`DEV-*`／`MIG-*`） | 導引（`GD-*`） |
|---|---|---|
| 規定的對象 | 產出（程式、規格、測試）的結果 | AI 執行步驟的做法、要看的地方、線索 |
| 不符合時 | 產出是錯的（缺陷、不合規），審查或測試會退回 | 做得不夠好或可能漏看，但產出本身不一定錯 |
| 適用範圍 | 跨 Module 必須一致 | 專案特有的經驗，可以只限某個步驟或某支 Skill |
| 修改時 | 升版、做影響分析，已完成的 Module 可能要回到受影響的 Stage | 直接修改（git 留歷程），已完成的 Module 不用回頭 |
| 能不能驗證 | 能寫出判定條件，由審查、測試或 Hook 驗證 | 通常只能寫成說明與範例，由逐項回應留下證據 |
| 何時讀 | 適用性評估（`standards` 階段）後，開發、測試、結案都會檢查 | 只在登記的那個步驟之前讀 |
| 例子 | 日期一律以 ISO 8601 傳遞；SQL 不可串接參數；Legacy 的民國年在新系統改存西元（`MIG-*`） | Legacy 的日期轉換都在 `DateUtil.toRoc()`，追到時要逐一確認；權限條件也要讀 `sec-config.xml` |

**判斷時依序問三個問題**，第一個回答「是」就停：

1. **違反時，產出是不是錯的？**（會被當成缺陷或不合規退回）→ 是：**規範**。
2. **改了以後，已完成的 Module 要不要回頭檢查？** → 要：**規範**。
3. **能不能寫成「產出要符合什麼」的判定條件，而且每個 Module 都要一樣？** → 能：**規範**（能機械判定的再交 `adf-rule-automation` 做成 Hook）。

三個都不是：**導引**。

**拿不準時先寫成導引**：導引成本低、可以隨時修改，不會讓已完成的 Module 回頭重做。之後符合下列任一情況，再升格為規範：

- 多個 Module 都回應了同一條導引，而且回應內容都在確認同一個結果。
- 有人開始把「沒照導引做」當成缺陷退回。
- 需要讓已完成的 Module 也跟著改。

**同一件事可以兩者都有**：規範定義結果，導引補充怎麼做到。例如 `MIG-*` 規定「Legacy 的民國年在新系統改存西元」，導引寫「本專案民國年的轉換集中在 `DateUtil.toRoc()`，Legacy 分析時從這裡追」。導引只能補充做法，不能改變或放寬規範的要求。

**使用者不需要自己判斷**：AI 依上面三個問題提出建議（規範、導引、Hook 或其他），寫明理由與例子，由使用者選擇。

### 6.3 先判斷該放在哪

AI 先查既有的 `standards/guidance.md`、`DEV-*`／`MIG-*` 規範、`standards/hooks.md`、`glossary.md`，提出判斷與差異，由 Human 選擇：

| 判斷 | 處理 |
|---|---|
| 已有規範或導引寫了，這次沒做到 | 不新增；依既有內容重做。同一條反覆沒做到時，建議把導引改為「逐項回應」或升格為 Hook |
| 與既有導引相關 | 修改該導引（補範例、擴大適用範圍），不另開新的 |
| 新的情況、屬於做法或追查重點 | 新增導引（`DRAFT`、啟用 `N`），並**推薦位置**：修正發生在哪個階段就推薦 `before:<該階段>`；Legacy 漏項推薦 `before:analysis` + `adf-legacy-analysis` + 逐項回應 `Y` |
| 依 6.2 判斷屬於規範 | 建議改走 `adf-standard-authoring`（`DEV-*`）或 `adf-migration-rule-authoring`（`MIG-*`） |
| 能機械判定 | 建議交 `adf-rule-automation` 做成 Hook |
| 只對本 Module 有意義 | 不寫導引，記在本 Module 的 Artifact（規則、Q&A） |
| 與 `core/invariants.md`、禁止事項或 `APPROVED` 規範衝突 | 不記錄，說明原因 |
| 名詞或說法的問題 | 更新 `glossary.md` |

### 6.4 誰寫入

- 寫入 `standards/guidance.md` 與 `standards/guidance/` 由 `adf-standard-authoring` 負責（新增「專案導引」一節），維持「`standards/` 只有一個撰寫入口」。其他 Skill 只提出建議與草稿內容，經使用者同意後交給它（見 Q3）。
- AI 寫入一律 `DRAFT`／啟用 `N`；改為 `APPROVED`、啟用 `Y` 由 Human 手動修改。
- 修改既有 `APPROVED` 導引的內容時，AI 列出差異交 Human 確認；已記錄的回應會因內容雜湊不同而出現 `I-04`，提醒進行中的 Module 重新檢視。

---

## 7. 推薦範例與安裝（預設不安裝）

`adf-project-install/assets/guidance/` 提供範例，分「建議」與「選填」（比照起始規範的 `category`）：

| 範例 | 位置 | 適用 Skill | 逐項回應 | 分類 |
|---|---|---|---|---|
| `GD-LEGACY-01` Legacy 專案特有追查重點（共用 Util、框架設定檔、Trigger／SP 命名、例外處理慣例的填寫骨架） | `before:analysis` | `adf-legacy-analysis` | `Y` | 建議 |
| `GD-TEST-01` 測試必含的 TC 類型（示範如何插在測試前） | `before:test_generation` | — | `Y` | 選填 |

```bash
node <skill-root>/scripts/guidance.mjs sample <project>                       # 只列出
node <skill-root>/scripts/guidance.mjs sample <project> GD-LEGACY-01 --dry-run
node <skill-root>/scripts/guidance.mjs sample <project> GD-LEGACY-01          # 寫入前詢問 [y/N]；--yes 或 ADF_YES=1 略過
```

- 寫入的 `guidance.md` 一律 `status: DRAFT`、啟用 `N`；只新增，已存在時只印出登記列。
- 範例只是骨架（帶 `<填寫>` 佔位），Human 依專案實況填寫後才啟用；`list` 遇到仍含佔位字的內容回報 `I-08`。
- 第一版只有這兩個範例；開發、規格等其他階段的範例依實際回饋再加。

---

## 8. 檢查代碼與結案預檢

`module-check.mjs` 匯入 `guidance.mjs` 的 `guidanceChecks`（代碼前綴 `I-`，Instruction）：

| 代碼 | 條件 | 等級 |
|---|---|---|
| `I-01` | `guidance.md` 格式錯誤（缺欄、ID 重複、位置不是 `before:<階段>`、`Y`／`N`、適用、適用 Skill 不存在或不屬於該階段） | `ERROR` |
| `I-02` | 內容檔不存在、不在 `standards/guidance/` 下或經過 symlink | `ERROR` |
| `I-03` | 階段已到達、適用、`APPROVED` 且「逐項回應」為 `Y` 的導引沒有本 Work Item 的回應。導引在 `base_ref` 時已登記為 `WARN`；本 Work Item 期間才登記為 `INFO` | `WARN`／`INFO` |
| `I-04` | 回應紀錄的內容雜湊與目前內容檔不同（回應後導引被修改） | `WARN` |
| `I-05` | `APPLIED` 沒有 Evidence 或 Evidence 引用的 ID 在 Module 中不存在；`NOT_APPLICABLE`／`UNAVAILABLE` 沒有原因 | `WARN` |
| `I-06` | 本次範圍內刪除或停用導引、逐項回應改為 `N`、適用範圍縮小、位置變更，或 `guidance.md` 不再是 `APPROVED` | `WARN`（交 Human） |
| `I-07` | 回應紀錄中有未登記的導引 | `WARN` |
| `I-08` | 有 `DRAFT` 的內容檔被啟用、內容仍含範例佔位字，或同一位置的導引總長度超過上限 | `INFO` |

`G-17 專案導引`（`--gate`）：沒有 `standards/guidance.md` 或不是 `APPROVED` 為 `NOT_APPLICABLE`；有 `I-01`／`I-02` 為 `BLOCKED`；有 `I-03`（`WARN`）／`I-04`／`I-05`／`I-06` 為 `HUMAN`；其餘 `PASS`。**第一版不因缺少回應而阻擋**，見 Q4。

其他整合：

- `report.mjs`：結案預檢欄加 `G-17`；Module 詳細頁列出適用導引與回應狀態。`report-cache.mjs` 的全域特徵已含 `standards/`，不需新增。
- `adf-ask`：可回答「這個步驟有哪些導引」（`guidance.mjs list` 唯讀）。
- `rule-inventory.mjs`：把導引列為候選來源，「同一導引被多個 Module 回應」的列為升格成規範或 Hook 的候選。

---

## 9. 繞過手法與對策

| 手法 | 對策 |
|---|---|
| AI 跳過讀取導引 | `I-03` 只能偵測「逐項回應」導引；需要確保的導引必須設為 `Y` |
| AI 為了省事停用、刪除或縮小導引 | `I-06` 交 Human；`standards/guidance*` 建議列入 CODEOWNERS |
| 回應後才修改導引 | `I-04` 以內容雜湊偵測 |
| 回應只寫「已檢查」沒有證據 | `I-05` 要求 Evidence 引用存在的 ID |
| 用導引放寬規範 | 原則 4；`adf-standard-authoring` 審查時比對衝突 |
| 導引越積越多 | 長度上限 `I-08`；`rule-inventory` 提示整併或升格 |

導引是給 AI 的說明，不是保護；需要強制的規則依原則 7 升格為 Hook。

---

## 10. 工具（`guidance.mjs`）

```bash
node <skill-root>/scripts/guidance.mjs list   <project> [--module modules/<id>] [--at before:<階段>] [--skill <id>] [--json]
node <skill-root>/scripts/guidance.mjs record <project> --module modules/<id> --guide <GD-*> --result APPLIED|NOT_APPLICABLE|UNAVAILABLE --evidence <說明>
node <skill-root>/scripts/guidance.mjs sample <project> [<GD-*>,...|--all] [--dry-run] [--yes]
```

- 匯出 `GUIDE_FIELDS`、`RECORD_FIELDS`、`I_CODES`、`loadGuidance`、`guidanceChecks`；位置清單直接引用 `hooks.mjs` 的 `STAGES`，不另抄。
- `list` 完全唯讀；`record` 只寫 Module `verification/guidance.md`；`sample` 只新增 `standards/` 下的檔案。
- 接受選填 `cache`（`run-cache.mjs`），與其他檢查一致。
- 子程序（取 `base_ref` 時的登記檔）一律 `windowsHide: true`。

---

## 11. 驗證方式

`tests/guidance.test.mjs`：

- 沒有 `guidance.md` 時 `module-check` 結果與目前逐位元組相同。
- `list` 的篩選：位置、啟用、適用 Skill、Work Type、階段 `not_applicable`、`DRAFT` 登記檔。
- `I-01`～`I-08` 各自的觸發與不觸發；`I-03` 依 `base_ref` 判斷 `WARN`／`INFO`；`I-06` 比對 `base_ref` 時的登記檔。
- `record` 只新增、內容雜湊正確；`sample` 只新增、`DRAFT`、啟用 `N`、`--dry-run` 不寫入。
- `G-17` 各狀態；`report-cache` 增量結果與完整重算逐位元組相同。

`scripts/validate.js`：`I_CODES` 與 `core/module-format.md` 新章節表一致；`GUIDE_FIELDS` 與範例表頭一致；範例 `DRAFT`、全部停用。

---

## 12. 採用時要一起改的地方

- `core/module-format.md` 新增第 16 節（本提案第 2～5、8 節的正式規格）；第 6.1 節 `G-01～G-16` 改為 `G-17`。
- `core/invariants.md` 新增「專案導引」一節（第 4 節）與「使用者修正產出時詢問是否記錄導引」一條。
- `adf-standard-authoring` 新增「專案導引」一節（第 6 節的判斷與寫入）；`adf-legacy-analysis` 的「完成條件」補一句「適用的逐項回應導引都已記錄」。
- `resources.json`：登錄範例資源（例如 `template/guidance/*`，owner `adf-project-install`）。
- `adf-rule-automation`、`rule-inventory.mjs`：導引作為候選來源。
- 版本號（依 Q1）、`docs/releases/`、README、操作台網站（`terms`、`files`、`checkpoints`、`scenarios`、提示詞範例）與 `npm run sync-site`。

---

## 13. 待決問題

| # | 問題 | 建議 |
|---|---|---|
| Q1 | 目標版本：納入進行中的 v5.9.0（下一個 beta），還是 v5.10.0？ | **已確認：v5.10.0** |
| Q2 | Legacy 分析的逐項回應要細到「每個入口 × 每條導引」嗎？ | **已確認：每條導引一列，Evidence 列出 `LB-*`**；導引內容可自行要求逐入口。實際使用後再評估是否在 `legacy-behavior.md` 加欄位 |
| Q3 | 寫入導引由 `adf-standard-authoring` 負責，還是新增 Skill（例如 `adf-guidance`，Skill 增為 39 支）？ | 由 `adf-standard-authoring` 負責，不增加 Skill 數量；觸發時機寫在 `core/invariants.md`。規範與導引的判斷依 6.2，同一個 Skill 依判斷結果寫成規範或導引（`MIG-*` 仍交 `adf-migration-rule-authoring`） |
| Q4 | 缺少逐項回應（`I-03`）要不要阻擋結案？ | **已確認：第一版 `HUMAN`，不阻擋**；穩定後可讓專案在登記檔加欄位「必要」自行選擇阻擋 |
| Q5 | 導引要不要開放 `after:` 位置？ | 不開放。執行後檢查用流程型 Hook，避免兩種機制重疊 |
| Q6 | `GD-TEST-01` 是否保留為選填範例？ | 保留，作為「插在其他階段」的示範；內容只放骨架 |
