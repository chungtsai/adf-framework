# ADF Module 格式與強制檢核規範

所有產生、檢查或結案 Module Artifact 的 ADF Skill 必須遵守本檔。本檔是唯一來源，各 Skill 只引用不複製。

## 0. 目的與原則

閘門檢查由程式化的 `adf-project-install/scripts/module-check.mjs` 執行，確保同一 Module 的格式、ID 連結、覆蓋率與結案預檢結果一致且可重現。本規範只規範**程式需要讀取的部分**；表格以外的說明文字與補充章節不受限制。

1. **向下相容**：既有 Module 範本表格原樣有效，不自動撤銷已核准狀態。
2. **工具只報告事實**：`module-check.mjs` 不改寫任何 Artifact，也不將任何項目標記為 `APPROVED`。唯一例外是 `--gate` 會依專案 `standards/hooks.md` 重新執行必要的指令型 Hook，並把結果寫入 `verification/hooks.md`（第 8 節）；加 `--no-rerun-hooks` 時不執行、不寫檔，`G-13` 依既有紀錄判斷（`adf-ask` 等唯讀診斷使用）。
3. **單一解析器**：框架檢查工具與外部整合工具應依本規範或 `module-check.mjs --json`（format 1）解析。

## 1. 通用規則

### 1.1 檔案
- UTF-8（允許 BOM），換行 LF 或 CRLF 皆可。
- 路徑相對於 Module 根目錄，以 `core/invariants.md` 的 Compact Artifacts 表為準。

### 1.2 表格
- 辨識 GitHub 風格 pipe table：標題列下一行必須是分隔列（`|---|`，允許 `:` 對齊符號），結束於第一個不以 `|` 開頭的行。
- 儲存格正規化：`\|` 視為儲存格內的 `|` 不切欄；`<br>`、`<br/>` 視為換行；去除 `**粗體**` 與 `` `行內程式碼` `` 標記與頭尾空白。
- **空白值**：空字串或 `—` 視為未填；表示「不適用」須明確寫 `不適用`。

### 1.3 欄位與表格辨識
- 以**標題名稱**比對（忽略大小寫與空白），不看欄位順序；必要欄位缺少回報 `ERROR`，多出欄位忽略，資料列欄數與標題列不同回報 `ERROR`。
- 工具依「所在章節標題 + 必要欄位」辨識目標表格。表格內每一列皆視為真實資料，官方範本只保留標題列、不放範例列。
- 表格的 ID 欄（沒有 ID 欄時看第 1 欄）過半是本檔應定義的 ID、這些 ID 在其他地方都沒有定義，卻因缺必要欄位無法辨識時，回報 `L-02`（列出缺少的欄位並註明「整張表未被讀取」），不再靜默略過；`traceability.md` 第 1 欄是 Source、列中有 TC 的表格同樣適用。只引用既有 ID 的輔助表不回報。

## 2. 識別碼與刪除

### 2.1 語法
- 格式：`<前綴>-<段>(-<段>)*`，`<段> = [A-Z0-9]+`，一律大寫英數以 `-` 分段，不可有空白、底線或句點。
- 邊界：ID 前一個字元不可為英數字或 `-`，後一個字元不可為英數字（避免從 `REV-Q-005` 誤抓 `Q-005`）。
- 刪除後的 ID 不可重複指派給其他項目。

### 2.2 刪除規則（`REMOVED`）
- 刪除項目時**不刪該列**，將 `Status` 改為 `REMOVED`，並在備註或描述註明刪除原因與 Work Item ID。
- `REMOVED` 列仍算已定義（避免重複使用與歷史斷鏈），但不計入覆蓋率分子與分母。
- `analysis/legacy-behavior.md` 行為清單以選填 `Status` 欄標記 `REMOVED`（其餘留白）。
- 本次 Work Item 新增後又刪除的項目同樣標 `REMOVED`，並依 `core/invariants.md` 從 `work_item.changes` 移除。

### 2.3 前綴與唯一定義位置

| 前綴 | 意義 | 定義位置 | 定義形式 |
|---|---|---|---|
| `REQ` | Requirement | `spec/requirements.md` | 需求表格 `ID` 欄（相容：`## REQ-001 標題`） |
| `LB` | Legacy 行為 | `analysis/legacy-behavior.md` | 「行為清單」表格 `ID` 欄 |
| `BR` `VAL` `Q` `UI` | Rule | `spec/rules.md` | 各章節表格 `ID` 欄，前綴須與章節相符 |
| `MIG`（模組層） | Migration Rule | `spec/rules.md` | `## Migration Rules` 章節表格 `ID` 欄，建議 `MIG-<module-id>-NNN` |
| `FS` | Functional Scenario | `verification/functional-scenarios.md` | `Scenario Format` 表格 `ID` 欄 |
| `TC` | Test Case | `verification/test-cases.md` | 主表格 `ID` 欄 |
| `TR` | 測試執行紀錄 | `verification/test-report-<work_item.id>.md` | 「測試執行紀錄」表格 `紀錄 ID` 欄（該檔內唯一） |
| `AC` | 驗收項目 | `verification/acceptance-<work_item.id>.md` | 「驗收項目」表格 `AC ID` 欄（該檔內唯一） |
| `DEV` `MIG` | 規範 | 專案 `standards/**/*.md` | frontmatter 的 `id`（可加引號；行尾 ` # 註解` 不算值）；子項為 `<id>-R<n>`；其餘欄位見第 9 節 |
| `REV-Q` | Review 問題 | 依 `review/question-schema.md` | — |

- `MIG-*` 有兩種：只適用單一 Module 的寫在該 Module 的 `## Migration Rules`；跨 Module 共用的寫成專案 `standards/` 的 MIG Standard。引用 `MIG-*` 時先找 Module 內的定義，找不到才找專案 `standards/`；兩邊不可使用相同 ID。
- 每個 ID 在定義位置只能出現一次；`legacy-behavior.md` 的 Finding、`comparison.md`、`traceability.md`、`specification.md` 只能引用，不可定義新 ID。

## 3. 引用與狀態值

### 3.1 引用儲存格
- 建議以 `、` 分隔，接受 `,`、`，`、`;`、空白與 `<br>`；**不可寫範圍**（如 `TC-001~TC-005`，回報 `ERROR`）。
- 非 ID 文字只允許 `Approved Baseline` 與 `不適用`，其餘回報 `WARN`；前綴須在欄位允許清單內。

### 3.2 Artifact 列的 `Status`
允許值（大寫英文）：`DRAFT`、`APPROVED`、`VERIFIED`（僅 `FS`/`TC`）、`REVIEW_REQUIRED`、`UNKNOWN`、`CONFLICT`、`REMOVED`。
- 僅 `APPROVED`、`VERIFIED` 計入覆蓋率分子；除 `REMOVED` 外一律計入分母。
- 以自動駕駛或統籌執行時，Human 核准 Gate 後由工具把 `DRAFT` 改為 `APPROVED`（14.6「核准寫回」）。

### 3.3 執行結果與 manifest 狀態
- `traceability.md` 的 `Result`：`PASS`、`FAIL`、`NOT_RUN`、`BLOCKED`。
- `comparison.md` 的 `分類`：`PASS`、`MIGRATION_DEFECT`、`APPROVED_BEHAVIOR_CHANGE`、`SPEC_GAP`、`LEGACY_UNKNOWN`、`TEST_DATA_PROBLEM`、`REVIEW_REQUIRED`。
- `acceptance-*.md` 的 `結果`：`待驗收`、`通過`、`不通過`、`不適用`（`不適用` 時備註必填）。
- `manifest.yaml` 的 `status.*`：`pending`、`done`／`passed`（同義皆算完成）、`not_applicable`、`provisional`（自動駕駛先行、等待上游 Human 核准，不算完成，見第 14 節）；`in_review` 與 `failed` 僅用於 `status.verification.acceptance`。
- `review.status`：`IN_PROGRESS`、`QUESTIONS_PENDING`、`READY_FOR_REVIEW`、`APPROVED`、`CHANGES_REQUESTED`。

## 4. 各 Artifact 表格規格（粗體為必要欄位）

- **`spec/requirements.md`**：**ID**（`REQ`）、**名稱**、描述、Source、**Status**（相容標題寫法，混用回報 `WARN`）。
- **`spec/rules.md`**：`## Business Rules`（`BR`）、`## Validation Rules`（`VAL`）、`## Query Rules`（`Q`）、`## UI Rules`（`UI`），欄位：**ID**、**規則**、條件、**預期行為**、Boundary、Evidence、**Source**（`REQ`/`LB`/`Approved Baseline`）、**Status**（相容標題寫法，混用回報 `WARN`）。
- **`spec/rules.md` 的 `## Migration Rules`**（MIGRATION、RETROFIT_VERIFY）：**ID**（`MIG`）、依據 Standard（`DEV`/`MIG`，可寫原決議文字）、適用條件、Legacy 表示、Target 表示、**規則**（或 `Normalization`，寫正規形）、驗證方式、Source（`REQ`/`LB`/`Approved Baseline`）、**Status**。章節標題後可接括號說明（例如「Migration Rules（Normalization 依據）」）；只有「ID／規則／依據」的舊寫法照常讀取，不強制 Source、Status。
- **`spec/standards.md`**：**Standard**（`DEV`/`MIG`，可含 `-R<n>`）、版本（評估時規範 frontmatter 的 `version`；空白或與現行不同回報 `S-04`）、**適用**（`適用`/`不適用`/`CONFLICT`）、**理由**（`不適用`/`CONFLICT` 必填）。專案每個適用本 Work Type 的 `APPROVED` 規範都要有一列（`S-03`），`不適用` 也要列出。
- **`analysis/legacy-behavior.md`**：行為清單含 **ID**（`LB`）、**入口**、**類別**、**行為**、**證據位置**（`CONFIRMED` 必填）、**確定度**（`CONFIRMED`/`UNKNOWN`）、**風險**（`HIGH`/`NORMAL`）、規則、Status（選填，僅填 `REMOVED`）；盤點 8 類限填 `已檢查`/`不適用`/`無法取得`。
- **`verification/functional-scenarios.md`**：**ID**（`FS`）、**Source**、Preconditions、Test Input、**User Flow**、**UI Expected**、Data Verification、Expected Data、**Related Test**（`TC`）、**Status**。
- **`verification/test-cases.md`**：**ID**（`TC`）、名稱（別名 `Title`、`Name`、`測試名稱`、`標題`）、**Source**、Scenario（`FS`）、Preconditions、Test Input、Steps（別名 `步驟`、`操作步驟`）、**Expected Result**、Verification（SQL 限 `SELECT`）、**Status**。`名稱` 寫這個測試要驗證什麼（不重複寫 ID、同一個 Module 內不重複），`Steps` 以「1. 2. 3.」編號；上傳到 ALM 等測試管理系統時分別成為測試名稱與設計步驟（第 13 節）。沒有這兩欄的舊表格照常讀取：未刪除的 TC 沒有名稱（空白、只寫 ID 或欄位不存在）或名稱重複回報 `L-15`，`Steps` 空白且 `Scenario` 的 FS 也沒有 `User Flow` 回報 `L-16`，兩者都是 `WARN`、不阻擋結案。
- **`verification/traceability.md`**：**Source**（單一 ID）、Rule、Standard、Design、Functional Scenario、**Test**（單一 `TC` 或 `不適用`）、**Result**、Evidence（選填；依拆列轉換規則填寫時必填）。每列只放一個 Source 與一個 Test；舊寫法一列多 Test 回報 `WARN`（`L-10`）。
- **`verification/test-report-<work_item.id>.md`**：測試報告紀錄（每個 Work Item 一份），含「測試摘要」、「測試執行紀錄」（`TR-*`）與「證據檔案清單」；禁止以編譯充數、產品測試必含 E2E、log／圖片檔案須真實存在並附內容說明，詳細欄位與檢核規則見第 12 節。
- **`verification/comparison.md`**：差異清單含單一 `TC`、`LB`、`分類`、依據（`APPROVED_BEHAVIOR_CHANGE` 必須引用 `APPROVED` 的 `MIG-*`，`S-08`）；「套用的 Migration Rule」表格含 **MIG**、版本（`S-07`）；未涵蓋 Legacy 行為的 `LB` 須存在於 `legacy-behavior.md`。
- **`verification/acceptance-<work_item.id>.md`**：`AC ID`（功能 `AC-001` 起、回歸 `AC-101` 起）、`類型`（`功能`/`回歸`）、`來源 ID`、`對應測試與目前結果`、`結果`。
- **`specification.md` 或 `srs.md`**（規格書）：放在 Module 根目錄（`modules/<module-id>/specification.md` 或 `modules/<module-id>/srs.md`），有其中一個即可，預設用 `specification.md`；都沒有或放在子目錄時回報 `INFO`（`R-10`，v5.17.0 起）。Read Model，不定義 ID；上半部為核心層（摘要、流程圖、業務規則、範例），下半部為實作層（欄位映射、SQL 邏輯、API Schema），結構見 `template/specification.md`，工具不檢查段落；引用不存在或 `REMOVED` 的 ID 回報 `WARN`（`R-08`）。兩者都不阻擋結案，`G-10` 為 `HUMAN` 交 Human 確認。專案根目錄的 `srs.md` 是整個系統的說明，不能代替 Module 規格書。

## 5. `manifest.yaml` 規格

- YAML 子集：縮排固定 2 空白（不用 Tab），支援巢狀 mapping、單行 `{...}`、區塊與單行清單、純量與區塊多行字串（`|`/`>`/`|-`/`>-`，內容比欄位多縮排即可，不受 2 空白與 Tab 限制）、`#` 註解；不支援 anchor/alias（`&`/`*`）與多文件（`---`）。
- 檢查項目：`M-01` 欄位完整性（比對 `template/manifest.yaml`，缺 5.5.0 欄位降為 `INFO`）、`M-02` `CHANGE_ME`、`M-03` Work Type／Intent／Origin、`M-04` `RETROFIT_VERIFY`/`BASELINE_ADOPTION` 組合、`M-05` 狀態值、`M-06` 問題數加總、`M-07` 核准狀態矛盾、`M-08` `changes` 重複 ID、`M-09` `base_ref` 建立後不得改寫（建立時為 `null` 導入 git 後補一次允許）。

## 6. 檢查代碼、覆蓋率與結案預檢

### 6.1 執行方式
```bash
node <skill-root>/scripts/module-check.mjs modules/<module-id>          # 產出階段自檢與覆蓋率
node <skill-root>/scripts/module-check.mjs modules/<module-id> --gate   # 結案預檢（G-01～G-18）
node <skill-root>/scripts/module-check.mjs modules/<module-id> --gate --no-rerun-hooks   # 唯讀預檢：不重新執行 Hook、不寫檔（adf-ask）
node <skill-root>/scripts/module-check.mjs modules/<module-id> --json   # 機器可讀 JSON（format 1）
node <skill-root>/scripts/standards-impact.mjs <project> [--standard <ID>]   # 規範對所有 Module 的影響（第 9 節）
```

- **格式（`L-01～L-16`）**：欄數、缺欄、ID 語法／重複、狀態值、前綴與章節、範圍寫法、`L-08` 非 `SELECT` 的 Verification SQL、`L-09` 疑似 Secret、`L-10` 單值欄多 ID、`L-11` 非 ID 文字、`L-12` 不允許前綴、`L-13` 混用寫法、`L-14` 必要欄空白、`L-15` TC 沒有名稱或名稱重複、`L-16` TC 沒有操作步驟。
- **連結（`R-01～R-10`）**：ID 不存在、TC↔FS 不一致、孤兒 REQ/Rule/TC、`changes` 定義矛盾、`changes` 與 `base_ref` 實際差異不一致（`REVIEW_REQUIRED`）、引用未核准規範、狀態矛盾、規格書失效引用、有效列引用 `REMOVED`、Module 沒有規格書（`R-10`，不阻擋結案）。
- **專案自訂 Hook（`H-01～H-12`）**：見第 8 節；專案沒有 `standards/hooks.md` 或不是 `APPROVED` 時不檢查。
- **規範漂移與版本落差（`S-01～S-09`）**：見第 9 節；找不到專案 `standards/` 時不檢查。
- **ALM 對照表（`A-01～A-06`）**：見第 13 節；Module 沒有 `verification/alm-mapping.md` 時不檢查，全部不阻擋結案。
- **模組關聯（`X-01～X-11`）**：見第 11 節；`design/design.md` 沒有 `### Module Links`／`### Entry Points` 時只檢查其他 Module 是否在等待或使用本 Module 本次變更的功能。
- **測試報告與 E2E（`T-01～T-12`）**：見第 12 節；檢查 `verification/test-report-<work_item.id>.md` 的存在性、格式、有效證據、禁止編譯充數、產品 E2E 必要測試、證據檔案（log／圖片／報告）實體存在與內容說明，以及 `TC-*`／`traceability.md` 一致性。
- **專案通用語言（`U-01～U-06`）**：見第 15 節；專案根目錄沒有 `glossary.md` 時不檢查。
- **覆蓋率**：計算 Requirement、Rule（BR/VAL/Q/UI）、Scenario、本次變更、Legacy 行為、驗收、執行結果；只計已核准（`APPROVED`/`VERIFIED`）TC；分母為 0 寫「不適用」，百分比無條件捨去。
- **結案預檢（`G-01～G-18`）**：依序檢查格式與連結、Review/Approval、Blockers、Stage 狀態、未定案項目（含等待移轉的模組關聯，11.5）、測試執行結果、Traceability、Legacy 比對（含比對依據的 `MIG-*` 版本，`S-07`／`S-08`）、Functional Scenario、規格書、驗收、Standards 適用性與版本（`CONFLICT` 與 `S-01～S-06`、`S-09`）、專案自訂 Hook、測試報告與 E2E 驗證、自動駕駛決策與先行 Stage（第 14 節）、通用語言（第 15 節）、專案導引（第 16 節）。`G-01` 不計 `H-*`（由 `G-13` 判定）、`T-*`（由 `G-14` 判定）與 `I-*`（由 `G-17` 判定）。

### 6.2 強制檢核與 Exit Code 處置

| Exit Code | `--gate` 結論 | 強制處置 |
| :---: | --- | --- |
| `2` | 工具無法執行 | **立即 STOP**，不可宣告完成或進 Gate；修正路徑或 manifest YAML 語法後重跑。 |
| `1` | `BLOCKED` | **強制阻擋結案**，逐項輸出阻擋代碼、檔案行號、問題分類（A/B/C）與回退 Skill；AI 不得自行繞過。 |
| `3` | `HUMAN_REQUIRED` | 列出所有 `HUMAN` 項目進入 Human Gate 逐項確認並留紀錄。 |
| `0` | `READY` | 進入最終 Human Completion Gate 確認語意同步並簽核（**工具結論不等於核准**）。 |

## 7. 文件未達標準時的調整策略

當 `module-check.mjs` 回報錯誤或警告時，依問題性質分三類處理：

| 分類 | 典型代碼 | 調整作法 | 紅線（禁止事項） |
| --- | --- | --- | --- |
| **A 類：純格式／寫法問題** | `L-01～L-03`、`L-06`、`L-13`、`L-14`、`L-15`、`L-16`、`M-01`、`H-01～H-03`、`S-02`、`X-01`、`X-02`、`X-06`、`T-02`、`T-03`、`T-04`、殘留範本範例列 | 內容與行為未變時直接修正排版、補標題欄或刪範例列；依 `core/invariants.md` 不登記 `work_item.changes`，不撤銷核准。 | 不得藉格式修正偷改需求或預期行為；補 `L-15` 名稱與 `L-16` 步驟只能整理該 TC 既有欄位與所屬 FS 已寫的目的與操作，不得改變 `Expected Result`，寫不出來的交 Human 確認。 |
| **B 類：追溯／紀錄未對齊** | `L-10`、`R-02`、`R-04`、`R-05`、`R-08`、`R-10`、`M-06`、`M-07`、`H-06`、`H-07`、`H-08`、`S-05`、`S-06`、`X-07`、`X-10`、`X-11`、`T-09`、`T-10` | 依可查證證據對齊並填寫 `Evidence` 欄；`R-05` 維持 `REVIEW_REQUIRED` 交 Human 確認。已完成 Module 走 Documentation Retrofit CHANGE。 | 嚴禁將舊列單一 Result 複製給拆開的多個 TC（查無證據填 `NOT_RUN`）；不得自動修正 `changes` 掩蓋 `R-05`。 |
| **C 類：實質缺漏／合規風險** | `L-08`、`L-09`、`R-01`、`R-03`、`R-06`、`R-09`、`H-04`、`H-05`、`H-09`、`H-10`、`H-12`、`S-01`、`S-03`、`S-04`、`S-07`、`S-08`、`S-09`、`X-03`、`X-04`、`X-05`、`X-08`、`X-09`、`T-01`、`T-05`、`T-06`、`T-07`、`T-08`、`T-11`、`T-12`、`P-04`、`G-02/G-05/G-06/G-11/G-13/G-14/G-15/G-16` | **強制阻擋**，退回對應 Skill 補測、移除 Secret、修正 SQL 或補齊 Q&A，重走對應 Human Gate。 | 嚴禁刪列洗綠報告（刪除須保留列並標 `REMOVED`）；嚴禁弱化 Expected Result。 |

### 既有 Module 的漸進轉換
- **新建 Module**：套用無範例列範本，各 Stage 自檢，結案前 `--gate` 不得為 `BLOCKED`。
- **升版前 Active Work Item**：缺 5.5.0 欄位維持 `INFO`/`HUMAN`；A 類格式債務可經 Human 以「有條件通過」記入 `blockers` 轉後續 `CHANGE`，但 **`L-08`、`L-09`、`G-02`、`G-05`、`G-06`、`G-13`、`G-14`、`G-15` 一律不得豁免**（個別 Hook 的例外只能經 `WAIVED` 由 Human 核准；`T-06` 不得以編譯充當測試通過、`T-08` 產品 E2E 必要規則不得由 AI 自行豁免、`T-11` 不得以不存在檔案／空檔／偽造圖片充當證據）。
- **已完成歷史 Module**：採「碰到才轉換（Touch-to-Migrate）」，維持既有核准不動，下次 `CHANGE` 修改該檔時順手正規化；或另開 **Documentation Retrofit CHANGE**（`behavior.change_allowed: false`），依序採信 `comparison.md`、自動化測試報告（含 TC ID）、測試管理系統紀錄、Human 簽核紀錄拆列並填入 `Evidence`，查無紀錄填 `NOT_RUN`，經 Traceability Human Gate 確認完成。

## 8. 專案自訂 Hook（v5.8.0 起）

專案可以在任一階段的前後插入自己的檢查。ADF 只規定登記格式、插入點、呼叫方式與判定規則；檢查內容（例如以 ASM 檢查 `.class`、呼叫公司既有的 bat／sh 工具、DBA 確認）由專案擁有。**沒有 `standards/hooks.md` 的專案行為與 v5.7.0 完全相同。**

工具：`adf-project-install/scripts/hooks.mjs`（執行、記錄、安裝範例）與 `module-check.mjs`（`H-*`、`G-13`）。

### 8.1 檔案

| 檔案 | 位置 | 維護者 | 用途 |
|---|---|---|---|
| Hook 登記檔 | 專案 `standards/hooks.md` | Human | frontmatter `status: APPROVED` 才生效；「Hook 清單」表格 |
| Hook 流程檔 | 專案 `standards/hooks/<名稱>.md` | Human | 給 AI 的執行說明：要讀什麼、失敗怎麼修正、要記錄什麼 |
| Hook 腳本 | 專案內（建議 `tools/adf/hooks/`） | Human | 機械判定，以結束代碼回報 |
| 執行紀錄 | Module `verification/hooks.md` | `hooks.mjs` | 第一次記錄時自動建立；只新增、不修改既有列 |
| 執行 log | 專案 `.adf/hook-logs/<work_item>/` | `hooks.mjs` | 輸出最後 200 行、結果 JSON、異動檔案清單、流程型 Hook 記錄當時的程式狀態（`<HK-*>.code.json`） |

「Hook 清單」欄位（粗體為必要）：**Hook**（`HK-<名稱>-<nn>`）、**位置**（8.2）、**啟用**（`Y`／`N`）、**必要**（`Y`：未通過即阻擋；`N`：只產生 `WARN`）、**適用**（`NEW`、`CHANGE`、`MIGRATION` 的組合或 `全部`）、**說明**、流程（相對於 `standards/`）、指令（跨平台）、Windows 指令、Unix 指令、逾時（秒，預設 600）、Standard。三個指令欄都空白的是**流程型** Hook，`流程` 必填；其餘是**指令型**。

### 8.2 插入點

| 階段 | manifest `status` | 主要對應的 Skill |
|---|---|---|
| `analysis` | `analysis` | `adf-requirement-analysis`、`adf-business-rule`、`adf-query-analysis`、`adf-legacy-analysis`、`adf-target-analysis`、`adf-refactor-analysis`、`adf-security-analysis` |
| `specification` | `specification` | `adf-screen-specification` |
| `standards` | `standards` | `adf-standards-applicability` |
| `prototype` | `prototype.status` | `adf-frontend-prototype`、`adf-prototype-review` |
| `design` | `design` | `adf-development-design` |
| `development` | `development.backend` 與 `development.frontend` | 兩者都完成才算完成 |
| `development.backend` | `development.backend` | `adf-backend-development` |
| `development.frontend` | `development.frontend` | `adf-frontend-development` |
| `test_generation` | `verification.test_generation` | `adf-test-generation` |
| `execution` | `verification.execution` | `adf-new-test` |
| `security` | `verification.security` | `adf-security-verification` |
| `legacy_baseline` | `verification.legacy_baseline` | `adf-legacy-baseline` |
| `normalization` | `verification.normalization` | `adf-result-normalization` |
| `comparison` | `verification.comparison` | `adf-result-comparison` |
| `traceability` | `verification.traceability` | `adf-traceability-check` |
| `acceptance` | `verification.acceptance` | `adf-acceptance-checklist` |
| `completion` | 結案 | `adf-development-complete`（只有 `before:completion`） |

- 插入點寫成 `before:<階段>` 或 `after:<階段>`。階段為 `not_applicable` 時該階段的 Hook 略過。
- 階段完成（`done`／`passed`）時，其 `before:` 與 `after:` 都視為「已到達」；`before:completion` 只在 `--gate` 時到達。

### 8.3 指令型 Hook 的呼叫規格

- 指令欄是**專案內的腳本**加上固定參數（空白分隔，只允許英數與 `. _ / : = @ + , -`）；不經過 shell 字串，不支援引號、管線、重新導向。路徑不得含 `..` 或 symlink。
- 依目前作業系統選擇：專用欄（Windows 指令／Unix 指令）優先，其次「指令」欄。依副檔名執行：`.mjs`／`.js` 以同一個 Node（任何作業系統）、`.bat`／`.cmd` 以 `cmd.exe /d /c`（只限 Windows）、`.ps1` 以 `powershell.exe`（Windows）或 `pwsh`（Linux／macOS）、`.sh` 以 `bash`（不支援 Windows）。**選出的指令在目前作業系統無法執行時為 `ERROR`，不會略過**；本機用 bat、CI 用 Linux 時，檢查邏輯改寫成 `.mjs`，或把邏輯放在 jar 等跨平台程式、bat／sh 只負責呼叫。
- 工作目錄為專案根目錄；環境變數：`ADF_PROJECT`、`ADF_MODULE`、`ADF_WORK_ITEM`、`ADF_WORK_TYPE`、`ADF_HOOK`、`ADF_POSITION`、`ADF_BASE_REF`、`ADF_CHANGED_FILES`（`base_ref` 到工作目錄的異動檔案清單檔，一行一個、相對專案根目錄；沒有版控時為空檔）、`ADF_RESULT`（可寫入結果 JSON 的路徑）。
- 結束代碼：`0` 為 `PASS`、`1` 為 `FAIL`，其他、逾時或無法啟動為 `ERROR`。
- 結果 JSON（選用）：`{"format": 1, "summary": "…", "findings": [{"rule": "DEV-…-R1", "file": "…", "line": 1, "message": "…"}]}`；以結束代碼為準。

### 8.4 執行與記錄

```bash
node <skill-root>/scripts/hooks.mjs run    <project> --module modules/<id> --at <插入點>   # 執行該插入點的指令型 Hook，列出流程型 Hook
node <skill-root>/scripts/hooks.mjs run    <project> --module modules/<id> --all           # 所有已到達插入點
node <skill-root>/scripts/hooks.mjs record <project> --module modules/<id> --hook <HK-*> --result PASS|FAIL|WAIVED|NOT_APPLICABLE --evidence <說明> [--approval <核准人與理由>]
node <skill-root>/scripts/hooks.mjs list   <project> [--module modules/<id>]
```

- `run` 的 exit code：`0` 必要 Hook 都通過；`1` 有必要 Hook `FAIL`／`ERROR`（不得進入或標為完成）；`3` 有流程型 Hook 待執行或記錄；`2` 工具無法執行。
- 指令型 Hook 的結果只能由 `run` 寫入；`record` 只用於流程型 Hook，以及經 Human 核准的豁免（`WAIVED`，`--approval` 必填）。
- 執行紀錄欄位：**Work Item**、**Hook**、**位置**、**Result**（`PASS`、`FAIL`、`ERROR`、`WAIVED`、`NOT_RUN`、`NOT_APPLICABLE`）、**Commit**（HEAD；有未提交修改時加 `+dirty`）、時間、**執行者**（`hooks.mjs` 或 `AI`）、Evidence、核准。同一 Work Item、同一 Hook 以最後一列為準。
- **流程型 Hook 的有效範圍**（v5.19.0 起）：`record` 同時保存 `base_ref` 起異動程式檔的內容雜湊。`PASS` 之後程式又變更時，`run` 回傳 `NOT_RUN`（exit 3）並列出檔案，要求重新執行。不計 `modules/`、`standards/`、`.adf/`、Skill 目錄與 `.md`；單純提交或換行差異不算變更。`before:development*` 與更早的插入點與程式無關，不檢查；`after:development.backend`／`frontend` 只看記錄當時已有的檔案。舊版紀錄或沒有 `base_ref` 時無法判斷，由結案預檢交 Human。其他 Module 在同一個專案修改程式也會列出，由 Human 判斷是否相關。

### 8.5 檢查代碼與結案預檢

| 代碼 | 條件 | 等級 |
|---|---|---|
| `H-01` | `hooks.md` 格式錯誤（缺欄、ID 重複、插入點不在清單、`Y`／`N`、適用、腳本類型、參數字元、逾時） | `ERROR` |
| `H-02` | 流程型 Hook 沒有流程檔，或流程檔不存在 | `ERROR` |
| `H-03` | 腳本不存在、在專案外或經過 symlink | `ERROR` |
| `H-04` | 跳步：階段已完成但必要 Hook 沒有通過紀錄。Hook 在 `base_ref` 時已登記、或位置是 `before:completion` 時為 `ERROR`；本 Work Item 期間才登記時為 `WARN`（交 Human） | `ERROR`／`WARN` |
| `H-05` | 指令型 Hook 的紀錄不是 `hooks.mjs` 寫入（`ERROR`）；紀錄的 Commit 不是目前 HEAD（`WARN`，結案時會重跑）；流程型 Hook 通過後程式又變更（`WARN`，交 Human） | 依情況 |
| `H-06` | `WAIVED` 沒有核准人與理由（`ERROR`）；有寫明時交 Human 確認（`WARN`） | 依情況 |
| `H-07` | 本次範圍（`base_ref` → 工作目錄）內修改了 `hooks.md`、流程檔或 Hook 腳本 | `WARN`（交 Human） |
| `H-08` | 本次範圍內 Hook 被刪除、啟用或必要改為 `N`、適用範圍縮小、位置或指令變更，或 `hooks.md` 被刪除、不再是 `APPROVED` | `WARN`（交 Human） |
| `H-09` | 最後結果是 `FAIL` | 必要：`ERROR`；非必要：`WARN` |
| `H-10` | 最後結果是 `ERROR`（含逾時、這個作業系統沒有指令） | 必要：`ERROR`；非必要：`WARN` |
| `H-11` | 紀錄中有未登記的 Hook | `WARN` |
| `H-12` | `--gate` 時 `adf-project-install` 的檔案與 `skills-lock.json` 的 `computedHash` 不同（`ERROR`）；本次範圍內修改了 `skills-lock.json`（`WARN`） | 依情況 |

`G-13 專案自訂 Hook`：`--gate` 先重新執行所有已到達插入點（含 `before:completion`）的必要指令型 Hook，不採用既有紀錄；已核准豁免（`WAIVED`）的除外。有任何 `H-*` 的 `ERROR` 為 `BLOCKED`；有 `H-04`／`H-06`／`H-07`／`H-08`／`H-12` 的 `WARN`、必要流程型 Hook 的 `PASS`（通過後程式又變更時列出檔案）或 `NOT_APPLICABLE`（工具無法判斷內容）時為 `HUMAN`；其餘為 `PASS`。

只在本機執行只能偵測、無法保證：AI 與工具在同一個環境。需要強制時，在 CI 以 `skills-lock.json` 的 `ref` 對應的正式版工具執行 `--gate`，並把 `standards/hooks.md`、`standards/hooks/`、Hook 腳本目錄與 `skills-lock.json` 列入 CODEOWNERS。

### 8.6 範例 Hook（預設不安裝）

`adf-project-install/assets/hooks/` 提供三個範例：`HK-MYBATIS-01`（跨平台 `.mjs`，檢查 MyBatis `${}`）、`HK-ASM-01`（bat／sh 呼叫專案自行開發的 ASM 規則 jar）、`HK-DBA-01`（流程型，DBA 確認）。範例**不會**隨 `install`、`update`、`standards` 安裝，只能以獨立指令並指定範例安裝：

```bash
node <skill-root>/scripts/hooks.mjs sample <project>                                     # 只列出，不寫入
node <skill-root>/scripts/hooks.mjs sample <project> HK-MYBATIS-01,HK-ASM-01 --dry-run   # 預覽
node <skill-root>/scripts/hooks.mjs sample <project> HK-MYBATIS-01,HK-ASM-01             # 寫入前詢問 [y/N]；--yes 或 ADF_YES=1 略過
node <skill-root>/scripts/hooks.mjs sample <project> --all
```

- 寫入的 `hooks.md` 一律 `status: DRAFT`、每個 Hook「啟用」為 `N`；Human 讀過腳本、啟用需要的 Hook、改成 `APPROVED` 後才生效。
- 只新增：同路徑已存在就略過；`standards/hooks.md` 已存在時不修改，只印出所選範例的登記列。`.bat` 以 CRLF、其他以 LF 寫入；缺少 `.gitattributes` 設定時提示要加的行。
- 沒有互動終端又沒有 `--yes` 時停止，不寫入。需要專案已安裝 ADF（有 `.adf/migration.json`）。

### 8.7 規則盤點工具（`rule-inventory.mjs`，v5.9.0 起）

`adf-project-install/scripts/rule-inventory.mjs` 是完全唯讀的盤點工具，供 `adf-rule-automation` 與 Human 盤點專案規範覆蓋現況、跨 Module 需求／規則索引與既有技術棧／CI 防護缺口：

```bash
node <skill-root>/scripts/rule-inventory.mjs <project> [--module <id>[,<id>...]] [--standard <ID>[,<ID>...]] [--limit <n>] [--json]
```

- **單一來源**：直接匯入 `standards-impact.mjs`（`readStandards`、`STD_ID`）、`hooks.mjs`（`loadHooks`、`commandFor`、`launcher`、`safeInside`）與 `module-check.mjs`（`tables`、`parseYaml`），不另訂解析規則。
- **輸出（`--json`，`tool: adf-rule-inventory`，format 1）**：包含 `hooksFile`、`standards`（`ENFORCED`／`PARTIAL`／`UNCOVERED`、子項與套用 Module）、`modules`（規則索引、單模組 `MIG-*` 與關鍵詞分桶）、`tooling`（技術棧、既有 Lint／靜態分析工具、CI `--gate`、`CODEOWNERS`、`.gitattributes`）與 `gaps`。
- **唯讀與安全**：不修改任何專案檔案、不執行外部指令、拒絕指向專案外的 symlink；exit `0` 完成、`2` 參數錯誤或找不到專案／指定項目。

## 9. 規範漂移與版本落差（v5.8.0 起）

多人協作時，規範可能在其他人的 Work Item 進行中被新增或升版。工具以 Module 的 `spec/standards.md`、`comparison.md` 與專案 `standards/` 的現況比對，找出「沒有評估」與「依舊版本評估」的規範；誰先結案就由誰的結案預檢攔下，不依賴新增規範的人記得通知。

工具：`adf-project-install/scripts/standards-impact.mjs`（跨 Module 影響分析、影響分析紀錄）與 `module-check.mjs`（`S-*`、`G-12`、`G-08`）。

### 9.1 規範檔 frontmatter

| 欄位 | 必要 | 說明 |
|---|---|---|
| `id` | 是 | `DEV-*` 或 `MIG-*`，專案內唯一（重複為 `S-01`） |
| `version` | 是 | 數字分段（例如 `1.2`）；規則內容、適用範圍或判定方式改變時升版 |
| `status` | 是 | 只有 `APPROVED` 參與檢查與適用性評估 |
| `change_policy` | 是 | `REQUIRED`、`RECOMMENDED`、`NEW_WORK_ONLY`；空白或其他值視為 `REQUIRED` |
| `applies` | 否 | `[NEW, CHANGE, MIGRATION]` 的子集或 `全部`；未寫時 `DEV-*` 適用全部、`MIG-*` 只適用 `MIGRATION` |

缺少 `version`、`change_policy` 不合法、`applies` 有不允許的值，或檔案標題是規範 ID 卻沒有 frontmatter，回報 `S-02`。`standards/impact/` 與 `standards/hooks/` 不是規範；`standards/hooks.md` 與 `standards/guidance.md` 是登記檔，即使有 `id` 也不當成規範。

### 9.2 判定

「適用」指 `status: APPROVED` 且 `applies` 含 Module 的 `work_item.type`。未評估（`S-03`）與版本落差（`S-04`、`S-07`）依 `change_policy` 決定結案預檢：

| `change_policy` | 結案預檢 | 說明 |
|---|---|---|
| `REQUIRED` | `BLOCKED` | 不論規範何時核准，都必須依現行版本評估 |
| `RECOMMENDED` | `HUMAN` | 由 Human 決定是否重新評估 |
| `NEW_WORK_ONLY` | 依 `base_ref` | 本 Work Item 開始時（`base_ref`）已核准為現行版本：`BLOCKED`；開始後才核准或升版：不要求（`INFO`）；沒有版控或 `base_ref` 為 `null`：`HUMAN` |

- `S-03` 在 `status.standards` 尚未完成時為 `INFO`（評估時一併處理）；標為 `not_applicable` 時交 Human。
- 記錄的版本比現行版本新為 `ERROR`（規範退版或寫錯）。
- 比對報告（`S-07`）只在 `status.verification.comparison` 完成後影響 `G-08`；進行中為 `INFO`。
- `G-12`：有 `CONFLICT`、`S-01`、`BLOCKED` 等級的 `S-03`／`S-04`、`revalidation.required: true` 或 `S-09` 錯誤時為 `BLOCKED`；有 `HUMAN` 等級項目、`S-02`（適用或已引用的規範）、`S-05`、`S-06` 時為 `HUMAN`；專案沒有適用的 `APPROVED` 規範時為 `PASS`；找不到專案 `standards/` 且沒有 `spec/standards.md` 時為 `HUMAN`。

### 9.3 檢查代碼

| 代碼 | 條件 | 等級 |
|---|---|---|
| `S-01` | 兩個檔案的 frontmatter `id` 相同 | `ERROR` |
| `S-02` | 規範 frontmatter 缺 `version`、`change_policy` 不合法、`applies` 有不允許的值、標題是規範 ID 卻沒有 frontmatter | `WARN` |
| `S-03` | 適用的 `APPROVED` 規範沒有列在 `spec/standards.md` | `WARN`（未到 `standards` 階段或不要求時 `INFO`） |
| `S-04` | `spec/standards.md` 的版本空白或與規範現行版本不同（含 `不適用` 列，適用範圍可能已改變）；版本比現行新為 `ERROR` | `WARN`／`ERROR` |
| `S-05` | 標為適用的規範，其 `applies` 不含本 Module 的 Work Type | `WARN` |
| `S-06` | 適用的規範在 `base_ref` 之後新增、改為 `APPROVED` 或升版，卻沒有 `standards/impact/<ID>-<version>.md` | `WARN` |
| `S-07` | `comparison.md` 沒有「套用的 Migration Rule」表格、套用的 `MIG-*` 版本空白或與現行不同、標為適用的 `MIG-*` 沒有套用（`WARN`）；套用未核准的 `MIG-*` 或版本比現行新（`ERROR`） | `WARN`／`ERROR` |
| `S-08` | `APPROVED_BEHAVIOR_CHANGE` 沒有「依據」欄、沒有引用 `MIG-*` 或引用未核准的 `MIG-*`（`ERROR`）；引用的 `MIG-*` 沒有在 `spec/standards.md` 標為適用（`WARN`） | `ERROR`／`WARN` |
| `S-09` | `revalidation.required: true`（`WARN`，`G-12` 阻擋）；`revalidation.standards`、`work_item.trigger.standards` 的 ID 無效或不存在、`trigger.type: STANDARD_CHANGE` 卻沒有列出規範（`ERROR`） | `WARN`／`ERROR` |

### 9.4 影響分析

```bash
node <skill-root>/scripts/standards-impact.mjs <project>                                      # 全部 APPROVED 規範，只讀
node <skill-root>/scripts/standards-impact.mjs <project> --standard DEV-PAGE-001 --json        # 指定規範
node <skill-root>/scripts/standards-impact.mjs <project> --standard DEV-PAGE-001 --write       # 另寫入 standards/impact/DEV-PAGE-001-<version>.md；寫入前詢問 [y/N]，--yes 或 ADF_YES=1 略過
```

- 掃描專案 `modules/*/manifest.yaml`，逐一以 `module-check.mjs` 相同規則判定；Module 所有 `status` 都完成或不適用時視為「已完成」，其餘為「進行中」。
- 建議處理：進行中且為阻擋等級 → 回到最早受影響 Stage（`DEV-*`：`standards`；`MIG-*`：`standards` → `normalization` → `comparison`），manifest 設 `revalidation.required: true`、`revalidation.standards` 列入規範；已完成 + `REQUIRED` → 建議建立 `CHANGE`（`work_item.trigger.type: STANDARD_CHANGE`、`trigger.standards`）；已完成 + `RECOMMENDED` → 交 Human；已完成 + `NEW_WORK_ONLY` → 不回補。
- `MIG-*` 另列各 MIGRATION Module 的差異分類數量：放寬時 `MIGRATION_DEFECT`／`SPEC_GAP`／`REVIEW_REQUIRED` 可能改判 `APPROVED_BEHAVIOR_CHANGE`，收緊時 `PASS` 可能需要修正。
- exit code：`0` 沒有需要處理的 Module；`1` 有需要處理的 Module；`3` 只有交 Human 的項目；`2` 工具無法執行。
- `--write` 只新增、不覆蓋；影響分析紀錄的「Human 決策」由 Human 填寫。規範核准或升版後必須產生紀錄，否則其他 Module 結案時回報 `S-06`。

### 9.5 版本落差的處理

1. `adf-develop` 路由前執行 `module-check.mjs`；已完成的階段出現 `S-03`／`S-04`／`S-07` 時，依 9.2 判定，阻擋等級在 manifest 設 `revalidation.required: true`、`reason`、`standards`，並把最早受影響 Stage 改回 `pending`。
2. `adf-standards-applicability` 依現行版本重新評估並更新「版本」欄；`MIG-*` 另重跑 `adf-result-normalization`、`adf-result-comparison`，更新「套用的 Migration Rule」。
3. 後續受影響的 Stage 依評估結果重新驗證；完成後由 Human 確認，`revalidation.required` 改回 `false`。
4. 不得只把「版本」欄改成新版本而不重新評估；不得刪除 `spec/standards.md` 的列來消除 `S-04`。

只在本機執行只能偵測、無法保證；需要強制時，在 CI 對所有進行中的 Module 執行 `--gate`，並把 `standards/**` 列入 CODEOWNERS，讓新增或修改規範一定經過審查。

## 10. 進度報表（v5.8.0 起）

`adf-project-install/scripts/report.mjs` 彙整專案所有 Module 的進度。**資料與畫面分開**：資料（JSON，`tool: adf-report`，format 2）依產生時間存在專案 `.adf/reports/snapshots/`；畫面是 Skill 內的固定檔 `adf-project-install/assets/report/viewer.html`（不複製到專案），由本機伺服器提供，可切換歷次版本、比較兩個版本與查看趨勢。數字全部來自 `module-check.mjs`（第 6 節）與 `manifest.yaml`，不另訂規則。

```bash
node <skill-root>/scripts/report.mjs <project> [--module <id>] [--next <module>=<skill>]...   # 開啟報表（背景啟動本機伺服器），不建立資料；只由 adf-report 或 Human 執行
node <skill-root>/scripts/report.mjs <project> serve                  # 同上，但在前景執行（Ctrl+C 結束）
node <skill-root>/scripts/report.mjs <project> snapshot [--label <文字>] [--full]   # 建立一份資料（只重算有變的 Module，10.9；--full 完整重算）
node <skill-root>/scripts/report.mjs <project> list                   # 列出資料
node <skill-root>/scripts/report.mjs <project> prune --keep <n>       # 手動清理（只刪沒有標籤的舊資料）
node <skill-root>/scripts/report.mjs <project> --out <file.html>      # 匯出離線單檔（內嵌所有資料，無法更新）
node <skill-root>/scripts/report.mjs <project> --json                 # 當下計算的 JSON，不寫檔
node <skill-root>/scripts/report.mjs <project> --xlsx <file.xlsx>     # 當下計算並匯出 Excel（10.7），不建立資料
```

### 10.1 資料（快照）

- **位置**：`.adf/reports/snapshots/<id>.json`，`id` 為 UTC 時間 `YYYYMMDDTHHmmssZ`（同秒重複加 `-2`、`-3`）。檔案本身就是目錄，不另存索引檔，多人提交時不會衝突。`.adf/reports/` **提交到 git**，團隊共用同一條趨勢線。
- **內容**：format 2 = format 1 去掉檔案樹（`sitemap`，改由伺服器即時提供）加上 `snapshot: {id, trigger, label, git: {commit, branch, dirty}}`。每個 Module 另有 `tables`（10.5）與 `trace`（10.6）；舊資料沒有這兩個欄位時，畫面提示按「更新資料」，比較不受影響。`trigger`：`web`（網頁更新）、`cli`（`snapshot` 指令）、`export`（匯出時當下計算、未保存）。`dirty` 不計 `.adf/reports/` 本身。`--json` 的 `snapshot` 為 `null`。
- **一律涵蓋全部 Module**，且不含 `--next`（`adf-ask` 的建議由 `adf-report` 帶入，只在當次開啟的頁面、最新一份資料上顯示），不同版本才能比較。
- **內容沒變不新增**：除 `generated_at`、`snapshot` 外與最新一份相同且沒有標籤時，不寫檔，沿用最新一份。有標籤時一律建立（里程碑）。
- **保留**：每次建立後自動保留最新 **10** 份沒有標籤的資料，較舊的刪除；有標籤（例如「結案 <module-id>」）與無法讀取的檔案一律保留。`prune --keep <n>` 手動清理同樣只刪沒有標籤的資料。
- 寫入範圍只有 `.adf/reports/`（含本機快取 `.adf/reports/cache/`，10.9）與 `--out` 指定的檔案；不修改任何 Artifact。結案預檢**不重新執行**專案 Hook，`G-13` 依既有紀錄判斷；正式結案仍以 `module-check.mjs --gate` 為準。

### 10.2 本機伺服器

- 只綁 `127.0.0.1`；不指定 `--port` 時由作業系統配置隨機高位埠，**不使用常用服務埠**（80、443、3000、5000、5173、8000、8080、8443、8888、9000 等）；`--port` 指定 1024 以下或常用服務埠時拒絕。
- 啟動時產生一次性 token 放在網址；所有請求都要帶 token（`POST` 只接受 `X-ADF-Token` header），並檢查 `Host`（防 DNS rebinding）與 `Origin`。頁面加上 CSP，不載入外部資源。
- 路由：`/`（畫面）、`/api/info`、`/api/snapshots`、`/api/snapshots/<id>`、`/api/sitemap`、`POST /api/refresh`（建立資料，`trigger: web`；body `{full: true}` 為完整重算，10.9）、`POST /api/ping`、`POST /api/next`、`POST /api/shutdown`（結束伺服器）、`/api/docs`、`/api/doc?path=<path>`（文件閱讀，10.12）、`/api/items`、`/api/item?module=<id>&id=<ID>`（規格查詢，10.13）、`/api/search?q=<關鍵字>`、`/api/knowledge`（10.14）、`/files/<path>`（以純文字顯示 `modules/`、`standards/`、`.adf/` 內的檔案，以及專案根目錄的 `glossary.md`、`module-map.md`；拒絕 `..` 與 symlink 逃逸，上限 5MB）。
- **閒置 30 分鐘**（沒有任何請求；頁面開著時每 60 秒送 ping）自動結束，可用 `--idle <分鐘>` 調整；前景模式也可 Ctrl+C。同一專案已有伺服器在跑時直接沿用（狀態檔在系統暫存資料夾，不在專案內），並更新 `--next`／`--module`；但伺服器的程式識別（`/api/info` 的 `code`：`scripts/*.mjs` 與 `viewer.html` 的雜湊，各測試版版號相同所以不比版號）與目前安裝的不同、或沒有回報 `code`（`v5.8.0-beta.8` 以前）時，視為更新前的程式：先以 `/api/shutdown` 結束（舊版沒有時結束其程序），再啟動新的伺服器，避免「更新資料」用舊程式計算（例如資料沒有 `trace`）。
- **誰可以開啟**：開啟網頁與啟動伺服器只由 `adf-report`（使用者輸入 `/adf-report`，不由模型自行觸發）或 Human 直接執行；`adf-ask` 只用 `--json`。
- 開啟網頁以系統預設程式執行（Windows `explorer.exe`、macOS `open`、Linux `xdg-open`，不經 shell 字串）；`--no-open`、`ADF_NO_OPEN=1` 時只印出網址。環境變數 `CI` 存在時不啟動伺服器（改用 `snapshot`、`--out` 或 `--json`）。
- **Windows 不彈出主控台視窗**：背景伺服器以 `detached` 加 `windowsHide` 啟動（拿到隱藏的主控台），所有子程序（`git`、Hook、開啟瀏覽器）也各自設 `windowsHide`，所以 `--out`、`--xlsx`、`snapshot` 或 Agent 從沒有主控台的環境（IDE、桌面 App）執行 `module-check.mjs` 時同樣不會閃出視窗。`validate` 檢查 Skill 腳本的每個子程序呼叫都設定 `windowsHide: true`。

### 10.3 畫面

- **頁首**：資料時間與相對時間（超過 24 小時標示「可能已過時」）、標籤、來源、git commit；版本選單（切換後整個畫面換成該版本，記在網址 `#view@<id>`）；「更新資料」按鈕（只在伺服器模式可用，只重算有變化的 Module）與「完整重算」按鈕（有資料後顯示，10.9）；「匯出 Excel」按鈕（10.7）。
- **頁籤分組**：進度（總覽、Module 進度、變更紀錄、移轉進度、比較、趨勢）、關聯（追溯圖、模組關聯、資料表）、文件（規格查詢、全文搜尋、文件閱讀、網站地圖）、知識庫（規範、術語、決策）；各頁網址不變。
- **規格查詢**：跨 Module 查詢需求、規則、情境、測試與 Legacy 行為，並開啟 ID 詳細頁，見 10.13。
- **文件閱讀**：在網頁上閱讀 Module、規範與專案共用文件，見 10.12。
- **全文搜尋、規範、術語、決策**：見 10.14。
- **總覽／Module 進度／Module 詳細／網站地圖**：沿用 v5.8.0 的內容（Stage 流程、Review、Blockers、覆蓋率、測試執行、`G-01～G-18`、ID 狀態分布、檢查發現、檔案清單）。Module 詳細另有「資料表（Table Usage）」與「追溯圖」連結。Work Type 不需要的檔案不存在時，檔案清單標示「<Work Type> 不需要」而不是「尚未建立」，覆蓋率分母為 0 時同樣標示（`report.mjs` 的 `NOT_NEEDED`：MIGRATION 不需要 `spec/requirements.md` 與 Requirement 覆蓋率；NEW／CHANGE 不需要 `analysis/legacy-behavior.md`、`verification/comparison.md`）；檔案已存在時照常列出。
- **變更紀錄**：每個 Module 的版本號、是否結案後異動與重複異動的功能，見 10.11；Module 進度可依版本性質篩選，總覽與 Module 詳細另有摘要。
- **移轉進度**：移轉類 Module 的 Legacy 行為涵蓋、比對分類與模組地圖的建立／完成情形，見 10.10；總覽與 Module 詳細另有移轉進度摘要。
- **追溯圖**：需求與測試的連結圖，見 10.6。
- **模組關聯**：Module 之間的關聯圖與「被誰使用」，見 10.8；Module 詳細另有「模組關聯」區塊。
- **資料表**：資料表與 Module 雙向查詢與 CRUD 矩陣，見 10.5。
- **比較**：選基準 A 與比較 B（預設最新與前一份），顯示總覽數字的增減（Stage 完成 %、完成 Stage 數、結案預檢各結論、錯誤、警告、Blockers；改善綠、退步紅，另有 ▲▼ 與文字）、結案預檢分布與結論變化、各 Stage 完成度、Module 差異（新增／移除／有變化；完成或退回的 Stage、Gate 狀態、覆蓋率、檢查發現增減）、新出現與已解決的檢查發現（以等級＋代碼＋檔案＋訊息比對，不用行號）。兩個版本的 Work Item 不同時標示「開始新的一版」，該 Module 的完成 % 下降不標為退步。比較邏輯只有 `report.mjs` 的 `compareReports` 一份，由畫面注入使用。
- **趨勢**：整體 Stage 完成 %、結案預檢分布、錯誤／警告／Blockers、單一 Module 進度；點任一點切換到該版本；資料清單可直接「與前一份比較」。圖表為內嵌 SVG，離線可用。
- **Stage 進度**：完成（`done`／`passed`）÷ 適用 Stage（排除 `not_applicable`），無條件捨去；`in_review` 與 `provisional`（自動駕駛先行）顯示待簽核、`failed` 顯示不通過，都不算完成。覆蓋率與執行結果沿用第 6 節。
- **下一步**：`--next <module>=<skill>` 由 `adf-report` 帶入 `adf-ask` 判斷的下一步（標示 adf-ask）；未提供時顯示工具提示（未解決問題 → Human Review；第一個未完成 Stage 的對應 Skill；各 Stage 完成 → `adf-development-complete`）。工具提示不取代 `adf-ask` 的判斷。

### 10.4 Exit Code

`0` 完成；`2` 找不到專案、`modules/` 或指定的 Module、參數錯誤、CI 環境要求啟動伺服器。單一 Module 的 `manifest.yaml` 無法解析時不中斷，該 Module 標示「無法檢查」。

### 10.5 資料表與功能（v5.8.0-beta.4 起）

設計 Stage 在 `design/design.md` 的 `## Database` 下維護 `### Table Usage` 表（範本 `template/design/design.md`），報表據此產生功能與資料表的關係：

| 欄位 | 內容 |
|---|---|
| 資料表 | 實際名稱，例如 `SYS_USER_ROLE` |
| 來源 | `EXISTING`（現行資料表）或 `NEW`（本次額外新增）；也接受「現行」「新增」「額外」 |
| 操作 | `C`（新增）、`R`（查詢）、`U`（修改）、`D`（刪除）的組合，例如 `R`、`CU`、`CRUD`；也接受「新增／查詢／修改／刪除」 |
| 功能 | 使用此資料表的 `REQ-*`／`FS-*`／`UI-*`／`API-*`，多個以「、」分隔 |
| 用途 | 這個功能為什麼使用此資料表，例如「查詢使用者權限」 |
| 限制 | 工具或權限限制，例如「唯讀，由權限系統維護」「不可刪除，只能標記停用」「需 DBA 執行 DDL」；沒有填「—」 |

- 每列一個「資料表 × 功能」；同一資料表被不同功能以不同方式使用時分列。現行資料表只要本功能有讀寫就要列出，不能只列新增的資料表。
- 「資料表」頁依全部 Module 彙整，可**雙向查詢**：
  - **依資料表**（CRUD 矩陣：資料表 × 新增／查詢／修改／刪除，格內為 Module 與功能 ID）：查出使用某資料表的 Module。
  - **依 Module**：查出某 Module 使用的資料表、來源、操作、功能、用途與限制。
  - 點資料表名稱切到「依資料表」並篩選該資料表；點 Module 名稱切到「依 Module」並篩選該 Module（Module 詳細的資料表名稱也可點）。
  - 篩選：Module、資料表、來源（現行／額外新增）、操作（C／R／U／D）、關鍵字（資料表、Module、功能、用途、限制）。
  - 另列出尚未填寫的 Module 與格式問題（無法辨識的操作、來源不是 `EXISTING`／`NEW`、未填用途，含檔案與行號）。格式問題只在報表顯示，不列入 `module-check` 的檢查發現或結案預檢。
- **工具限制**：只讀 `design/design.md` 中寫明的內容，不掃描程式碼、SQL 或資料庫權限，也不判斷表內容是否與實作一致；實際存取以程式與 DB 權限為準，一致性由 Code Review 與測試確認。舊的報表資料沒有此欄位，按「更新資料」後才會顯示。

### 10.6 追溯圖（需求與測試的連結）

每個 Module 一張圖，四欄由左到右：需求／Legacy（`REQ-*`、`LB-*`）→ 規則（`BR-*`、`VAL-*`、`Q-*`、`UI-*`、`MIG-*`）→ 情境（`FS-*`）→ 測試（`TC-*`）。資料（`modules[].trace`：`nodes` 與 `edges`）由 `report.mjs` 的 `traceGraph` 從 `module-check.mjs` 已解析的表格取得，不另訂規則：

- 連結一律由上游指向下游：Rule／Migration Rule 的 `Source`；Functional Scenario 的 `Source` 與 `Related Test`；Test Case 的 `Source` 與 `Scenario`；`traceability.md` 同一列的 Source → Rule → Functional Scenario → Test（依序連接有值的欄位）。同層或反向的引用不畫。
- `REMOVED` 的列與指向它的連結不列入；被引用但找不到定義的 ID 以虛線框標示「未定義」（`module-check` 另回報 `R-01`）。
- 測試節點顯示 `traceability.md` 的執行結果（PASS／FAIL／NOT_RUN／BLOCKED）。
- **缺口**（紅點）：需求、規則、情境往下游找不到 `APPROVED`／`VERIFIED` 的 TC（與第 6 節覆蓋率相同的認定，只有 DRAFT 的測試不算）；測試沒有任何上游。
- 操作：選 Module、以 ID 或說明搜尋（顯示符合項目的所有上下游）、只看缺口；點節點標示所有上下游，並列出上游、下游、相關測試與已核准數量。圖下方的「連結清單」以表格列出每個需求的規則、情境、測試與是否涵蓋。
- **大型追溯**（v5.13.0 起；關聯多時，例如上千條）：Module 的項目超過 150 個或連結超過 300 條時，選取項目只畫它的上下游（焦點模式），不再整張圖標示；要畫的項目超過同樣上限時先不畫圖，提示以「查詢清單」、搜尋或篩選縮小範圍，可按「仍要畫出全部」強制繪製。篩選另有「測試 FAIL／BLOCKED」（顯示失敗測試的上下游）。
- **查詢清單**（取代原本只列需求的「連結清單」）：可切換需求／規則／情境／測試為主欄，每列列出其他層的相關 ID（每格最多 5 個，其餘顯示總數）與涵蓋（已核准／相關測試數）或執行結果；每頁 50 筆分頁，篩選與搜尋沿用上方條件。點 ID 進入焦點模式並捲到圖。上下游與相關測試的查詢結果依節點記住（`traceIndex`），上千條連結也不重複計算。完整資料以 Excel 的「需求追溯」「追溯連結」工作表查看。
- 圖為內嵌 SVG，離線可用；寬度不足時圖表本身左右捲動。舊的報表資料沒有 `trace`，按「更新資料」後才會顯示。

### 10.7 匯出 Excel

網頁「匯出 Excel」把**目前檢視的版本**（比較與趨勢頁為最新一份）在瀏覽器產生 `.xlsx` 下載，不經伺服器、不寫入專案；`--xlsx <file>` 以當下計算的資料寫出同樣的檔案，不建立報表資料。檔案不需外部套件產生（`reportSheets` 組工作表、`xlsxBytes` 寫 Office Open XML，畫面與 CLI 共用同一份程式）。

| 工作表 | 內容 |
|---|---|
| 總覽 | 專案、資料時間、標籤、commit、總數與結案預檢分布 |
| Module | 每個 Module 的 Work Item、完成 %、目前 Stage、結案預檢、錯誤／警告／Blockers、下一步 |
| Stage | Module × Stage 狀態 |
| 結案預檢 | Module × `G-01～G-18` 的狀態與說明 |
| 覆蓋率 | Requirement、各 Rule、FS、本次變更、Legacy、驗收的涵蓋數與未涵蓋 ID |
| 移轉進度 | 每個移轉類 Module 的移轉狀態、Stage 完成 %、LB 涵蓋（整體、高風險、通過率）、UNKNOWN、比對 TC 與各分類數、MIGRATION_DEFECT 的 TC、未涵蓋的 LB；模組地圖中尚未建立與不做的作業（10.10）。總覽工作表另列移轉摘要 |
| 需求追溯 | 追溯圖的每個節點：類型、說明、狀態、上游、下游、相關測試、已核准數、是否缺口、執行結果、檔案位置 |
| 追溯連結 | 追溯圖的每條連結（上游 ID → 下游 ID） |
| 資料表 | 資料表 × Module 的來源、C／R／U／D、功能、用途、限制、檔案位置 |
| 模組關聯 | 每個 Module Links 列（含過渡處理、Status、目標本次變更、`X-*` 問題）與共用資料表的關係 |
| 開放入口 | 每個 Entry Points 列與實際使用的 Module |
| 變更紀錄 | 每個 Module 的每一版：版本號、Work Item、標題、版本性質、狀態、完成 %、重開次數、開始與完成時間、新增／修改／刪除的 ID（10.11） |
| 重複異動功能 | 在 2 個以上版本被修改或刪除的功能與所在版本 |
| 檢查發現 | `module-check` 的每一筆發現（無法檢查的 Module 也列入） |

- 每張表凍結標題列並加上篩選；文字一律以字串寫入（以 `=` 開頭的內容不會成為公式）。下載檔名只用 ASCII（`ADF-report_<專案>_<資料時間>.xlsx`）。
- 舊的報表資料沒有 `trace`、`tables`、`links` 或 `migration` 時，對應工作表只有標題列。

### 10.8 模組關聯圖（v5.9.0 起）

資料（`modules[].links`：`links`、`entries`，每列附 `module-check` 對該列的 `X-*` 發現 `issues`）由 `report.mjs` 讀 `design/design.md`（第 11 節）取得；畫面與 Excel 共用 `moduleGraph`（自足函式，由 `renderViewer` 注入）。

- **圖**：每個 Module 一個節點，箭頭由使用的一方指向被使用的一方，顏色區分類型（`NAVIGATE`、`EMBED`、`API`、`EVENT`）。另以點線畫出**共用資料表**（Table Usage 中一方 C／U／D、另一方 R 同一張表，10.5），不需另外填寫。同一張表的寫入 × 讀取超過 100 對時不逐對畫線，改列在「大量共用的資料表」（`moduleGraph` 的 `hubs`，v5.15.0 起），避免連線數隨 Module 數平方成長。
- **標示**：紅線＝有 `ERROR` 或目標 Module 不存在；長虛線與虛線框＝`PENDING`（目標尚未移轉，虛線框為尚未建立的 Module）；橘點＝目標 Module 本次修改或刪除了關聯指向的功能（與 `X-10` 相同認定，資料欄位 `affected`）。
- **操作**：點 Module 標示它使用與被使用的關聯，並列出「使用的 Module」「被哪些 Module 使用」與它的 Entry Points（含實際使用的 Module）；篩選類型、有錯誤、等待移轉、目標本次變更與關鍵字；滑過連線顯示觸發、目標功能、參數與過渡處理。
- **關聯清單**：每個 Module Links 列的類型、觸發、目標、參數、說明（連到檔案行號）與狀態（`X-*` 問題、等待移轉、目標本次變更）。
- 只讀設計文件，不掃描程式碼；實際呼叫是否一致由 Code Review 與測試確認。舊的報表資料沒有 `links`，按「更新資料」後才會顯示。

### 10.9 產生速度：共用查詢與只重算有變的 Module（v5.9.0 起）

Module 多時，產生資料的時間主要花在每個 Module 重複執行 `git`。報表以兩層方式縮短，**資料內容與完整重算完全相同**（測試逐位元組比對）：

- **共用查詢**（`run-cache.mjs`，一律啟用）：同一份報表內，相同的 `git` 查詢只執行一次（同一 repo 的 top、`HEAD`、`git status`、`base_ref` 是否存在與檔案清單），`manifest.yaml` 的歷史版本與 `base_ref` 時的檔案以一次 `git cat-file --batch` 讀取；規範（`standards/`）、Module Links 與其他 Module 的 ID 只解析一次。只用於不寫入專案的流程；`module-check.mjs --gate` 會重新執行 Hook，不使用。
- **只重算有變的 Module**（`report-cache.mjs`）：每個 Module 的計算結果連同「輸入的特徵」存在本機快取 `.adf/reports/cache/modules.json`（自帶 `.gitignore`，不提交；特徵含檔案時間，只在同一台電腦有效）。下次輸入都相同時沿用，否則重算該 Module。輸入包括：
  - **全域**（任一項改變全部重算）：工具程式（`CODE_ID`）、`resources.json` 版本、`skills-lock.json`、是否檢查版控、Module 清單、`standards/` 全部檔案。
  - **Module 自己**：資料夾內全部檔案的路徑、大小與修改時間（新增、刪除、修改都會偵測）。
  - **關聯**：Module Links 目標 Module 的資料夾、其他 Module 指向自己的 Module Links（`X-*` 依這些判斷）。
  - **證據檔**：測試報告引用、位於 Module 外的專案檔案（`module-check` 實際查看過的路徑，含當時不存在的）。
  - **版控**（有檢查版控時）：`HEAD` 時 Module 資料夾的 tree（commit 後有變才重算）、`base_ref` 是否存在。專案 Hook 生效（`standards/hooks.md` 為 `APPROVED`）時另加 `HEAD`、`git status` 與 `base_ref` 起的異動檔案，工作目錄新增或刪除任何檔案（包括新的報表資料）都會全部重算；Hook 生效但不在版控內時不沿用。
- **誰沿用**：網頁「更新資料」與 `snapshot` 預設沿用並寫回快取；網頁「完整重算」按鈕、`--full` 與**有標籤的資料（例如「結案 <module-id>」）**全部重算，並以結果更新快取；`--json`、`--xlsx`、`--out` 只讀快取、不寫入專案；`--full` 完整重算（`serve`／開啟網頁時加上，該伺服器的「更新資料」都完整重算）。`snapshot` 與網頁的完成訊息顯示重新計算與沿用的 Module 數（`POST /api/refresh` 回傳 `build: {reused, computed, reasons}`）。
- **單一 Module 的檢查**：`module-check.mjs` 不帶 `--gate`，或帶 `--gate --no-rerun-hooks`（`adf-ask` 的唯讀預檢）時，同樣使用共用查詢；`--gate` 會重新執行 Hook，不使用。
- **測試報告（`G-14`）**：同一份測試報告的證據檔檢查共用 `realpath`、`lstat` 與檔案格式判斷（證據清單與執行紀錄常引用同一檔案），只讀每個檔案開頭 64KB；結果與逐一檢查相同。
- **限制**：只改寫 git 歷史（rebase、amend）而 Module 內容不變時，`M-09` 依的 `manifest.yaml` 歷史可能已不同，請以 `--full` 重算或刪除 `.adf/reports/cache/`。快取損壞或格式不符時視為沒有快取。

### 10.10 移轉進度（v5.13.0 起）

資料（`modules[].migration` 與專案的 `migration`）由 `report.mjs` 的 `migrationOf`／`migrationTotals` 取得，數字沿用 `module-check` 的 Legacy 覆蓋率（第 6 節、`adf-result-comparison` 步驟 5）與 `verification/comparison.md` 的差異清單，不另訂規則。

- **適用**：Work Type 為 `MIGRATION`、`RETROFIT_VERIFY`，或有 `analysis/legacy-behavior.md` 行為清單的 Module；其他 Module 的 `migration` 為 `null`。
- **LB 涵蓋**：`lb: {total, compared, high, high_compared, passed, unknown}` 與未涵蓋的 `LB-*`（`uncovered`、`high_uncovered`），定義與 G-08 相同：整體涵蓋＝已比對 ÷ 總數、高風險涵蓋＝已比對 HIGH ÷ HIGH 總數、通過率＝通過 ÷ 已比對；分母為 0 顯示「不適用」。
- **比對分類**：`classes` 以 TC 為單位，同一 TC 有多筆差異時取最嚴重的一個（`COMPARE_ORDER`：`MIGRATION_DEFECT` → `REVIEW_REQUIRED` → `TEST_DATA_PROBLEM` → `SPEC_GAP` → `LEGACY_UNKNOWN` → `APPROVED_BEHAVIOR_CHANGE` → `EQUIVALENT` → `PASS`），各分類加總等於比對 TC 數（`tc`）；另列 `MIGRATION_DEFECT`（`defects`）與 `REVIEW_REQUIRED`（`review`）的 TC。
- **移轉狀態**（`state`）：`DONE`＝適用 Stage 全部完成；`COMPARED`＝結果比對 Stage 完成；`COMPARING`＝已有比對結果；`NOT_STARTED`＝還沒有比對結果。
- **專案加總**（`migration`）：移轉類 Module 數、各狀態數、LB 與分類加總。專案有 `module-map.md`（第 17 節）時另有 `map`：只計情境為 `MIGRATION`、`RETROFIT_VERIFY` 的作業，`DROPPED` 不在分母；`modules/` 沒有的為「尚未建立」（`PLANNED`）；「移轉完成」＝狀態 `DONE` 的作業 ÷ 不含不做的作業數。`--module` 只看部分 Module 時不比對模組地圖（`map` 為 `null`）。
- **畫面**：「移轉進度」頁有總摘要（移轉完成、LB 整體／高風險涵蓋、通過率、比對 TC、`MIGRATION_DEFECT`、`REVIEW_REQUIRED`）、移轉狀態分布、LB 涵蓋與分類加總，以及各 Module（含模組地圖中尚未建立與不做的作業）的狀態、Stage、涵蓋、分類與缺陷，可依狀態篩選；總覽有摘要卡，Module 詳細有「移轉進度」區塊（含未涵蓋的 LB 與缺陷 TC）。Excel 見 10.7。
- 舊的報表資料沒有 `migration`，按「更新資料」後才會顯示。

### 10.11 變更紀錄與版本號（v5.15.0 起）

一個 Module 結案後會以 `CHANGE` 繼續異動，每次開始新的 Work Item 時 Stage 重新計算；只看完成 % 會分不出是「首次開發還沒做完」還是「已結案、正在做功能異動」。資料（`modules[].revisions` 與專案的 `revisions`）由 `revisions.mjs` 的 `revisionsOf`／`revisionTotals` 從 `manifest.yaml` 的版控歷史取得，**不需要另外填寫版本號**。

- **版本號**：每個 `work_item.id` 是 Module 的一版，依第一次 commit 的順序為 `V1`、`V2`…；工作目錄目前的 Work Item 一律是最後一版（尚未 commit 也算）。版本號只供閱讀，不是核准 Artifact，也不寫回 manifest。
- **版本性質**（`phase`）：

| 值 | 顯示 | 判定 |
|---|---|---|
| `INITIAL` | 首次開發 | Module 的第一版 |
| `POST_CLOSE` | 結案後異動 | 前一版已完成，之後才開的 Work Item |
| `OVERLAP` | 前版未完成又異動 | 前一版沒有完成就開了新的 Work Item |
| `UNKNOWN` | 異動（無前版紀錄） | 找得到的第一版就是 `CHANGE`，或有無法排序的舊 Work Item |

- **狀態**（`state`）：`CLOSED`＝該版最後一次 commit（目前版本為工作目錄）的適用 Stage 全部完成；`IN_PROGRESS`＝目前進行中；`SUPERSEDED`＝未完成即被下一版取代。這是依 manifest 判斷，不代替 Human Completion Gate。5.5.0 之前建立、沒有 `status.verification.acceptance` 的 Work Item，被下一版取代後不因缺少這個欄位視為未完成。結案時的 manifest 沒有先 commit 就開新的 Work Item 時，前一版會被判為未完成。
- **完成後重開**（`reopened`）：同一個 Work Item 全部完成後又退回未完成的次數。
- **重複異動的功能**（`repeated`）：依各版 `work_item.changes`，列出在 2 個以上版本被修改或刪除的 `REQ`／`LB`／`BR`／`VAL`／`Q`／`UI`／`FS` 與所在版本；「新增」不計入次數，`TC` 不列入。沒有登記在 `changes` 的異動不會出現（由 `R-05` 提示）。
- **時間**：`started_at`、`closed_at` 為 commit 時間，尚未 commit 時為 `null`。
- **效能**：`manifest.yaml` 的歷史、內容與 commit 時間沿用 10.9 的批次查詢，`git` 呼叫次數固定，計算量與（Module × 版本）成正比，不做 Module 或版本間的兩兩比對；沒有變化的 Module 沿用快取。「變更紀錄」頁每頁 50 個 Module、每個列最近 5 版，完整版本在 Module 詳細與 Excel。
- **限制**：沒有版控（或 `--no-git`）時只有目前版本；`verification/`、`decisions/` 與封存紀錄提到、但版控歷史找不到的 Work Item 列在 `unordered`，不猜測順序。shallow clone 標示 `shallow`，較舊的版本可能沒有列入。只改寫 git 歷史時與 10.9 的限制相同，以 `--full` 重算。
- 舊的報表資料沒有 `revisions`，按「更新資料」後才會顯示。

### 10.12 文件閱讀（v5.16.0 起）

報表網頁的「文件閱讀」把專案文件轉成網頁閱讀，不必看 Markdown 原始檔。只顯示內容，**不檢查格式、不修改檔案**；正確與否仍以 `module-check.mjs` 為準。程式為 `doc-view.mjs`（`listDocs` 列出文件，`renderMarkdown` 轉換並注入畫面）。

- **範圍**：`modules/**`、`standards/**` 的 `.md`／`.yaml`／`.yml`，以及專案根目錄的 `glossary.md`、`module-map.md`、`srs.md`（v5.17.0 起；其他根目錄檔案不當成文件；文件中提到的檔案見 10.15）。沒有列入 Module 檔案清單的文件（`decisions/`、Hook 與導引紀錄、專案自訂文件等）也會列出；略過 symlink 與隱藏檔。
- **內容是目前的檔案**：每次開啟即時讀取，不是報表版本當時的內容，頁首固定標示並隱藏版本選單。內文**不寫入快照**（快照提交到 git，會重複膨脹並留下已刪除的內容）；還沒有報表資料時也能閱讀。
- **離線單檔（`--out`）不含內文**，也不顯示這一頁，避免規格與測試資料隨檔案外流；檔案清單仍是連到專案檔案的連結。
- **ID 連結**：文件中的 Module ID（`REQ`／`LB`／`BR`／`VAL`／`Q`／`UI`／`MIG`／`FS`／`TC`）連到 ID 詳細頁（10.13），其他（`DEV-*`、`DEC-*`、`TR-*`、`AC-*`）連到定義位置（2.3）。不同 Module 可以有相同 ID，所屬 Module 依序看 `<module>:<ID>` 寫法、表格同一列的「目標 Module」（「目標功能」欄）、文件所在的 Module、「Module」欄（專案共用文件）；判斷不出來或沒有該文件時不加連結。`DEV-*`／`MIG-*` 先找 `standards/` 的 frontmatter `id`。
- **行號連結**：「檢查發現」等位置連結開啟文件並捲動到該行。
- **表格**：7 欄以上，或手機寬度下 3 欄以上時，每列改以卡片顯示；可切換「自動／表格／卡片」。
- **Mermaid**（v5.17.1 起）：` ```mermaid ` 區塊畫成圖，可切換原始碼與放大檢視，配色跟隨系統的深淺色。使用隨 Skill 安裝的 mermaid（`assets/report/vendor/`，不連外部網站），頁面有圖時才載入。語法錯誤或無法載入時顯示原始碼與原因。只負責顯示，不檢查圖與步驟表是否一致；規格書的步驟表仍要保留，供不能顯示圖的工具使用。
- **安全**：文件內容一律跳脫，HTML 不會執行（只有 `<br>` 轉成換行，註解不顯示）；連結只接受 `http`、`https`、`mailto` 與專案內檔案；只顯示專案內圖片，不載入外部圖片。

### 10.13 規格查詢與 ID 詳細頁（v5.16.0 起）

「規格查詢」跨 Module 列出 `REQ`、`LB`、`BR`、`VAL`、`Q`、`UI`、Module 層 `MIG`、`FS`、`TC`；點 ID 開啟詳細頁（`#i/<module>/<ID>`，不同 Module 的相同 ID 各自一頁）。程式為 `spec-items.mjs`，**不另訂規則**：定義、狀態與連結沿用 `module-check.mjs` 與追溯圖（10.6），測試結果沿用 13.3。與 10.12 相同，即時讀取目前的檔案、不寫入快照、離線單檔不提供。

- **查詢**：依 Module、類型、狀態篩選；關鍵字比對定義的所有欄位（含條件、Boundary、步驟等），以空白分隔時須全部符合；另可只看「沒有已核准測試／沒有上游」（與追溯圖的缺口相同）、「測試 FAIL／BLOCKED」與「本次變更」（`work_item.changes`）。每頁 50 筆。
- **詳細頁**：定義的完整欄位與原文位置、狀態、本次變更、`LB` 的風險與確定度、`TC` 的結果與採用的 `TR-*`；所有上下游與各自的狀態；前後一個同類 ID。
- **其他文件中的紀錄**：列出 Module 文件、其他 Module 與專案共用文件中提到這個 ID 的表格列與段落（測試執行、結果比對、驗收、決策在前），每份文件最多 30 處；直接上下游的定義列不重複列出。本 Module 以外的文件只認 `<module>:<ID>`、同列「目標 Module」的「目標功能」與同列「Module」欄，不把其他 Module 的同名 ID 算進來。
- **找不到定義**：被引用但沒有定義的 ID 仍可開啟，標示「未定義」並列出引用位置。
- **速度**：見 10.14「讀取速度」。

### 10.14 全文搜尋與知識庫（規範、術語、決策，v5.16.0 起）

程式為 `knowledge.mjs`，解析沿用 `standards-impact.mjs`、`glossary.mjs` 與 `decisions.mjs`，**只彙整顯示，不做檢查**；是否符合結案條件仍以 `S-*`、`U-*`、`P-*` 與結案預檢為準。與 10.12 相同，即時讀取、不寫入快照、離線單檔不提供。

- **全文搜尋**：範圍同 10.12。多個關鍵字以空白分隔，須出現在同一行或同一表格列，不分大小寫。結果依文件分組，可依 Module 與文件類型篩選；搜尋 ID 時，定義它的文件排在最前。每份文件列 5 處，最多 300 份文件。
- **規範**：專案 `standards/` 的規範（ID、版本、狀態、`change_policy`、`applies`）與各 Module 在 `spec/standards.md` 的評估、版本與理由，子項（`-R<n>`）併入所屬規範。`APPROVED` 規範另標示「尚未評估」（適用該 Module 的 Work Type 但沒有列，同 `S-03` 的條件，但不論 Stage 是否已進行到）與「評估的版本不是現行版本」（同 `S-04`）。
- **術語**：`glossary.md` 的術語、定義、同義詞、避免使用、適用 Module 與來源 ID，可依 Module 篩選（含「全部」）；另列變更紀錄。
- **決策**：各 Module `decisions/` 的 `DEC-*`，可依 Module、等級、狀態與關鍵字查詢；`AUTO`（待確認）與 `DEFERRED`（等待 Human）分開標示，不算定案。

**讀取速度**（10.12～10.14 共用；內文只存在記憶體，不寫入專案）：

- 伺服器啟動後在背景並行讀取文件、解析 Module 並建立搜尋索引，不擋住其他請求。之後每次請求只列目錄並比對檔案的大小、修改與變更時間，內容有變的檔案才重讀、有變的 Module 才重新解析。
- 規格查詢只取 ID 定義與表格列（`checkModule` 的 `definitionsOnly`），結果與完整檢查相同，但不查看證據檔，也不產生檢查結果。
- 文件沒有變化時回 `304`（以全部文件的特徵為 `ETag`）。畫面先顯示已載入的內容，同時在背景確認，有變才自動更新；**顯示的內容仍以目前檔案為準**。
- 大型文件只排版看得到的列，內容仍全部在頁面中，瀏覽器的頁內搜尋照常可用；規範與決策的明細在展開時才產生，全文搜尋結果每頁 30 份文件。

### 10.15 檔案連結與預覽（圖片、文字檔，v5.16.1 起）

文件中提到的圖片與文字檔（測試截圖、log、程式碼位置等）自動加上連結，點了在頁面內預覽。程式為 `file-refs.mjs`；與 10.12 相同，只讀取、不寫入專案，離線單檔不提供。

- **辨識**：一般文字與行內程式碼中，有圖片或文字類副檔名的檔名或路徑，可接 `:行號` 或 `:起-迄`。
- **對應順序**：專案根目錄的完整路徑 → 所屬 Module 內的相對路徑 → 文件所在資料夾 → 所屬 Module 內路徑結尾相同的檔案 → `modules/` 以外路徑結尾相同的檔案。因此 `LoginServlet.java:21` 可連到 Legacy 或 Target 的程式。不猜測其他 Module 的檔案；有多個候選時由使用者選擇（最多列 10 個），找不到就維持文字。
- **預覽**：圖片可切換原始大小，並以上一張／下一張瀏覽同一頁的其他圖片；文字檔顯示行號、標示並捲動到指定行，不是合法 UTF-8 時以 Big5 顯示。HTML、SVG 以原始碼顯示，不執行。按住 Ctrl／Cmd 點選仍開新分頁。單檔上限 5MB。
- **行號指的是目前的檔案**：程式修改後可能與文件記錄時不同；檔案行數不足時會提示。
- **開放範圍**：`modules/`、`standards/`、`.adf/` 以外的檔案，**只有文件提到、存在且副檔名屬於圖片或文字類的才提供**；移除引用後不再提供。一律排除隱藏檔（例如 `.env`）、symlink、`node_modules` 與建置產出資料夾，以及名稱以 `secret`／`credential` 開頭或金鑰類的檔案。

## 11. 模組關聯（v5.9.0 起）

Module 之間的操作（例如 A 的清單點擊後開啟 B 的明細畫面、呼叫 B 的 API）記錄在使用的一方的 `design/design.md`。工具：`adf-project-install/scripts/module-links.mjs`（由 `module-check.mjs` 匯入，檢查代碼 `X-*`；由 `report.mjs` 匯入，產生「模組關聯」頁，10.8）。

### 11.1 原則

- **只由使用的一方記錄**：A 使用 B，寫在 A 的 `### Module Links`；「B 被誰使用」由工具反查，B 不重複記錄。
- **跨 Module 的 ID 以「目標 Module」＋「目標功能」兩欄表示**：每個 Module 的 ID 各自編號（A 與 B 都有 `UI-002`），不可只寫 ID。這兩欄只由 `X-*` 檢查，不參與 `R-01` 等本 Module 的引用檢查。
- **行為仍寫在規格**：跳轉的條件、帶入的值、權限不足或資料不存在時的處理寫成 A 的 `UI-*`（`spec/rules.md` 的 UI Rules），以 `FS-*`／`TC-*` 驗證；Module Links 只記錄關聯本身，「觸發」欄引用這些 ID。
- **Entry Points 為選填**：B 可在 `### Entry Points` 宣告開放的功能、類型與參數；有宣告時 A 的關聯必須符合（`X-07`、`X-08`），沒有宣告時不比對。
- 同一 Module 內的畫面切換寫在 UI Rules，不寫 Module Links（目標是本 Module 為 `X-04`）。

### 11.2 `### Module Links` 欄位

範本 `template/design/design.md` 的 `## Module Relations`。表頭必須有下列**全部欄位**（以名稱比對，順序不限，也接受英文名稱）；每列每欄都要填，沒有參數填 `無`，不適用填 `不適用`。缺欄位時整張表不讀取（`X-01` `ERROR`），不認得的欄位（例如拼錯）回報 `X-01` `WARN`。

| 欄位 | 英文名稱 | 內容 |
|---|---|---|
| `類型` | `Type` | `NAVIGATE`、`EMBED`、`API`、`EVENT` 擇一 |
| `觸發` | `Trigger` | 本 Module 觸發這個關聯的 `UI-*`／`FS-*`／`REQ-*`／`API-*`，可多個；`API-*` 以外必須已定義且不是 `REMOVED` |
| `目標 Module` | `Target Module` | `modules/` 下的資料夾名稱（Module ID），必須存在且不是本 Module |
| `目標功能` | `Target Feature` | 目標 Module 的單一 `UI-*`／`FS-*`／`REQ-*`／`API-*`；`API-*` 以外必須已定義且不是 `REMOVED`。`PENDING` 且目標尚未定義 ID 時填 `待定` |
| `參數` | `Params`、`Parameters` | 傳給目標的參數名稱，以「、」分隔（英數、`_`、`.`，英文字母或 `_` 開頭）；沒有參數填 `無` |
| `說明` | `Description` | 使用情境，例如「清單點擊開啟明細」 |
| `過渡處理` | `Interim` | `PENDING` 時填 `HIDE`、`DISABLE`、`LEGACY` 擇一（目標尚未移轉時入口怎麼處理）；其他 Status 填 `不適用` |
| `Status` | `狀態` | `DRAFT`、`APPROVED`、`PENDING`（目標尚未移轉或尚未建立）、`REMOVED`；刪除關聯時不刪列，改為 `REMOVED` |

- 類型：`NAVIGATE`（畫面跳轉（例如清單點擊開啟其他 Module 的畫面））、`EMBED`（嵌入或彈出其他 Module 的畫面）、`API`（呼叫其他 Module 的 API）、`EVENT`（送出事件或訊息給其他 Module）。
- 每列一個「觸發 × 目標功能」；使用目標的多個功能時分列。類型、觸發、目標 Module 與目標功能都相同的列視為重複（`X-06`）。
- 刪除關聯時不刪列，Status 改為 `REMOVED`；`REMOVED` 的列只檢查寫法，不檢查目標，也不畫在關聯圖。

### 11.3 `### Entry Points` 欄位（選填）

| 欄位 | 英文名稱 | 內容 |
|---|---|---|
| `功能` | `Feature` | 本 Module 開放的單一 `UI-*`／`FS-*`／`REQ-*`／`API-*`；`API-*` 以外必須已定義且不是 `REMOVED`，同一功能只列一次 |
| `類型` | `Type`、`Types` | 允許的關聯類型，可多個（`NAVIGATE`、`EMBED`、`API`、`EVENT`） |
| `參數` | `Params`、`Parameters` | 接受的參數；必填直接寫名稱，選填在名稱後加 `?`（例如 `orderNo、mode?`）；沒有參數填 `無` |
| `說明` | `Description` | 開放用途與限制，例如「需有訂單查詢權限」 |
| `Status` | `狀態` | `DRAFT`、`APPROVED`、`REMOVED`（不使用 `PENDING`） |

- 有宣告且至少一列不是 `REMOVED` 時：A 的目標功能必須列在 B 的 Entry Points（`X-07`），類型必須在允許的類型內（`X-07`），B 的必填參數 A 都要傳（`X-08` `ERROR`），A 傳了 B 沒宣告的參數為 `X-08` `WARN`。
- `API-*` 沒有其他定義位置，只能由 Entry Points 確認；目標沒有 Entry Points 時為 `X-07` `INFO`。

### 11.4 檢查代碼

| 代碼 | 條件 | 等級 |
|---|---|---|
| `X-01` | 表格格式：缺欄位、欄數不符、欄位值空白或不認得的欄位 | `ERROR`（不認得的欄位 `WARN`） |
| `X-02` | 類型、過渡處理或 Status 不是允許值 | `ERROR`（非 PENDING 留有過渡處理值 `WARN`） |
| `X-03` | 觸發 ID 不合法、不存在或已 REMOVED | `ERROR` |
| `X-04` | 目標 Module 不合法、不存在或是本 Module | `ERROR` |
| `X-05` | 目標功能不合法、在目標 Module 不存在或已 REMOVED | `ERROR`（無法讀取目標時 `WARN`） |
| `X-06` | 參數寫法錯誤、參數重複或關聯重複 | `WARN` |
| `X-07` | 目標 Module 的 Entry Points 沒有開放此功能或此類型 | `WARN`（`API-*` 無 Entry Points 可確認時 `INFO`） |
| `X-08` | 缺少 Entry Points 的必填參數，或傳了未宣告的參數 | `ERROR`（缺必填）／`WARN`（未宣告） |
| `X-09` | Entry Points 的功能不合法、不存在、已 REMOVED 或重複 | `ERROR` |
| `X-10` | 本次變更修改或刪除了其他 Module 正在使用的功能 | `WARN` |
| `X-11` | 等待目標移轉的關聯（PENDING）：目標尚未建立、目標已可使用，或其他 Module 正在等待本 Module | `INFO`／`WARN`（見 11.5） |

- `X-*` 的 `ERROR` 計入 `G-01`（阻擋結案）；`PENDING` 關聯計入 `G-05` 為 `HUMAN`（11.5）。
- 其他 Module 的 ID 以不含關聯、Hook、規範與版控的檢查取得（不遞迴）。

### 11.5 目標尚未移轉（`PENDING`）

系統移轉時，A 已移轉、B 還在 Legacy 或尚未建立 Module，A 的入口（例如清單點擊）沒有目標可指。處理方式：

1. **A 的 Module Links 填 `PENDING`**：目標 Module 填預定的 Module ID（尚未建立也可以）；目標功能已知就填 ID，B 尚未定義 ID 時填 `待定`（只有 `PENDING` 可以填）。
2. **選擇過渡處理並寫成規格**：`HIDE`（隱藏入口（不顯示連結或按鈕））、`DISABLE`（入口停用並提示「功能尚未開放」）、`LEGACY`（暫時開啟 Legacy 系統的對應畫面）。過渡行為寫成 A 的 `UI-*` 並有 `TC-*` 驗證（例如 `LEGACY`：開啟哪個 Legacy 網址、帶哪些參數、Legacy 停用時的處理）；MIGRATION 時 Legacy 的原行為仍以 `LB-*` 記錄，過渡處理造成的差異依 `core/invariants.md` 列為 Behavior Change 交 Human 核准。
3. **A 結案**：`PENDING` 不阻擋，`G-05` 為 `HUMAN`，由 Human 確認過渡處理已核准、有測試，且接受在目標移轉前以過渡方式上線。
4. **B 移轉時**：檢查 B 會回報 `X-11` `WARN`「A 正在等待本 Module」，B 依此在 Entry Points 開放功能（建議）並通知 A。
5. **A 改回正式關聯**：B 定義了目標功能後，檢查 A 會回報 `X-11` `WARN`；A 開 `CHANGE` Work Item，把 Status 改為 `DRAFT`／`APPROVED`、過渡處理改為 `不適用`、目標功能填入 ID，並修改過渡用的 `UI-*` 與測試（列入 `work_item.changes`）。非 `PENDING` 的列留著過渡處理值為 `X-02` `WARN`。

| 情況 | 目標 Module | 目標功能 | 過渡處理 | Status | 檢查 |
|---|---|---|---|---|---|
| B 已移轉且已定義功能 | `order-maint` | `UI-002` | `不適用` | `APPROVED` | 一般檢查（`X-04`、`X-05`、Entry Points） |
| B 尚未建立 Module | `order-report` | `待定` | `LEGACY` | `PENDING` | `X-11` `INFO`；`G-05` `HUMAN` |
| B 已建立、功能尚未定義 | `order-report` | `UI-003` 或 `待定` | `DISABLE` | `PENDING` | `X-11` `INFO`；`G-05` `HUMAN` |
| B 已定義功能，A 尚未改回 | `order-report` | `UI-003` | `LEGACY` | `PENDING` | `X-11` `WARN`（請開 `CHANGE`） |
| B 不會移轉（功能取消） | — | — | — | `REMOVED` | 同時修改 A 的 `UI-*`，移除入口 |

### 11.6 範例：A 的清單點擊開啟 B 的明細

- A（`order-list`）`spec/rules.md`：`UI-005` 清單點擊資料列，開啟訂單維護明細並帶入 `orderNo`；沒有權限時提示「無權限」。
- A `verification/`：`FS-004` 從清單點擊到明細顯示同一筆；`TC-*` 驗證參數、權限不足與資料已刪除。
- A `design/design.md`：

  | 類型 | 觸發 | 目標 Module | 目標功能 | 參數 | 說明 | 過渡處理 | Status |
  |---|---|---|---|---|---|---|---|
  | NAVIGATE | UI-005、FS-004 | order-maint | UI-002 | orderNo | 清單點擊開啟明細 | 不適用 | APPROVED |

- B（`order-maint`）`design/design.md`（選填）：

  | 功能 | 類型 | 參數 | 說明 | Status |
  |---|---|---|---|---|
  | UI-002 | NAVIGATE、EMBED | orderNo、mode? | 訂單明細，需有訂單查詢權限 | APPROVED |

- B 之後修改 `UI-002`（列入 `work_item.changes.modified`）時，檢查 B 回報 `X-10`，提醒確認 A 仍可正常運作；報表的關聯圖在該連線標示橘點。

## 12. 測試報告紀錄與 E2E 必要測試

每個 Work Item 完成測試執行後，由 `adf-new-test` 依 `template/verification/test-report.md` 產出並納管 `verification/test-report-<work_item.id>.md`。工具：`adf-project-install/scripts/test-report.mjs`（由 `module-check.mjs` 匯入，檢查代碼 `T-01～T-12`，並決定 `G-14`）；封存舊報告與證據由 `adf-project-install/scripts/test-archive.mjs` 負責（12.7，檢查代碼 `T-13～T-15`）。

### 12.1 原則

- **每個 Work Item 一份，工作目錄只保留目前 Work Item 的**：檔名為 `verification/test-report-<work_item.id>.md`，證據在 `verification/evidence/<work_item.id>/`。前一個 Work Item 的報告與證據在基準切換（新 Work Item 寫入 `base_ref`）時以 `test-archive.mjs archive` 封存：確認檔案都在 git 中後從工作目錄移除，取回位置記在 `verification/test-history.md`（12.7）。不得手動刪除、覆寫或改寫任何 Work Item 的測試報告。
- **禁止以編譯成功當作測試通過**：編譯、建置、型別檢查、Lint 或加上跳過測試參數（`-DskipTests`、`-x test`、`--skip-tests`）只能確認靜態／建置狀態，不得填入測試類型、執行指令或證據充當測試成功（`T-06`）。
- **產品功能測試以 E2E 為必要測試**：凡具產品功能或使用者流程（`FS-*`、`impact.ui: true` 或前端異動）之 Module，必須包含實際執行並通過的 `E2E` 測試紀錄；僅非產品、無使用者流程之純技術模組可標示 `E2E 測試適用性: 不適用` 並寫明具體理由，交由 Human 確認（`T-08` `WARN`、`G-14` `HUMAN`），AI 不得自行豁免。
- **實體證據檔案防偽裝與內容說明**：報告產出或引用的 log、截圖、測試報告檔建議存放於 `verification/evidence/<work_item.id>/`，並於 `## 3. 證據檔案清單` 逐一登錄與說明檔案內容。工具檢查檔案必須真實存在於專案邊界內（禁絕對路徑、`..` 與外部 symlink）、不可為 0-byte 空檔或佔位檔，且圖片／PDF 檔案頭必須符合對應格式，嚴禁以不存在檔案或文字改副檔名偽裝（`T-11`、`T-12`）。`E2E` 通過紀錄必須至少關聯 1 份實際存在的 `LOG`、`IMAGE` 或 `REPORT` 檔案。
- **保留重測歷程**：測試失敗（`FAIL`／`BLOCKED`／`NOT_RUN`）修正重測時，保留原 `TR-*` 列並追加新的 `TR-*` 紀錄列，同一 `(TC, 測試類型)` 以最後一筆為準；所有問題均須重測至 `PASS` 且摘要結論為 `PASS` 方可結案（`T-07`）。

### 12.2 測試摘要欄位

章節標題為 `## 1. 測試摘要`（表格欄位：`項目`、`內容`）。除「E2E 不適用理由」於 `E2E 測試適用性` 為 `必要` 時可填 `無`、`不適用` 或留空外，其餘項目皆為必填：

| 欄位 | 英文別名 | 內容 |
|---|---|---|
| `Module` | `模組` | Module ID（必須與 `manifest.yaml` 的 `module.id` 相符） |
| `Work Item` | `Work Item ID` | Work Item ID（必須與 `manifest.yaml` 的 `work_item.id` 相符） |
| `測試時間` | `執行時間`、`Executed At`、`Date` | `YYYY-MM-DD` 或 `YYYY-MM-DD HH:mm`（或 ISO-8601 時間） |
| `測試版本（Commit）` | `測試版本`、`Commit`、`版本` | 執行測試時的 git commit hash（沒有版控填 `無版控`） |
| `測試環境` | `環境`、`Environment` | 實際執行測試的環境說明（例如 `local`、`staging`、瀏覽器／DB 版本） |
| `E2E 測試適用性` | `E2E 適用性`、`E2E Policy` | `必要`（`REQUIRED`）或 `不適用`（`NOT_APPLICABLE`） |
| `E2E 不適用理由` | `不適用理由`、`E2E Reason` | `E2E 測試適用性` 為 `不適用` 時必填具體理由；為 `必要` 時可填 `無`、`不適用` 或留空 |
| `測試結論` | `結論`、`Verdict`、`Result` | `PASS`、`FAIL`、`BLOCKED` 擇一；僅 `PASS` 可通過結案預檢 |

### 12.3 測試執行紀錄欄位

章節標題為 `## 2. 測試執行紀錄`，表頭必須包含下列**全部欄位**（名稱比對，順序不限），每列每欄皆不可空白：

| 欄位 | 英文別名 | 內容 |
|---|---|---|
| `紀錄 ID` | `Run ID`、`ID` | `TR-001` 起之唯一識別碼（`TR-[A-Z0-9]+(-[A-Z0-9]+)*`），本檔內不可重複 |
| `測試類型` | `類型`、`Test Type`、`Type` | `E2E`、`INTEGRATION`、`UNIT`、`API`、`SECURITY`、`REGRESSION`、`MANUAL` 擇一；禁止填 `BUILD`、`COMPILE`、`LINT`、`TYPECHECK` 等 |
| `對應 TC` | `Test Cases`、`TC` | 逐一列出 `TC-*`（以 `、` 分隔，禁寫範圍）或 `不適用` |
| `執行時間` | `時間`、`Executed At` | `YYYY-MM-DD` 或 `YYYY-MM-DD HH:mm`（或 ISO-8601 時間） |
| `測試環境` | `環境`、`Environment` | 本次執行的測試環境（不可為佔位字） |
| `執行指令／方式` | `執行指令`、`執行方式`、`Command` | 實際執行的測試指令或人工驗證步驟；禁止僅編譯／建置／Lint 或 `-DskipTests`／`-x test` |
| `實際結果與證據` | `執行證據`、`證據`、`Evidence` | 實測輸出、筆數、狀態碼、截圖或 log 路徑；禁止空泛字樣或僅寫編譯成功 |
| `結果` | `Result` | `PASS`、`FAIL`、`NOT_RUN`、`BLOCKED` 擇一 |

### 12.4 證據檔案清單欄位

章節標題為 `## 3. 證據檔案清單`，表頭必須包含下列**全部欄位**（名稱比對，順序不限），每列每欄皆不可空白：

| 欄位 | 英文別名 | 內容 |
|---|---|---|
| `對應紀錄` | `紀錄 ID`、`Run ID`、`TR` | `## 2. 測試執行紀錄` 中存在的 `TR-*`（多個以 `、` 分隔） |
| `類型` | `檔案類型`、`Type`、`Kind` | `LOG`、`IMAGE`、`REPORT`、`OTHER` 擇一，且須與檔案格式相容 |
| `檔案路徑` | `路徑`、`Path`、`File` | 專案或 Module 內之相對路徑（建議 `verification/evidence/<work_item.id>/...`）；必須真實存在、非空檔、通過圖片／PDF 檔案頭檢查 |
| `檔案內容說明` | `內容說明`、`說明`、`Description` | 具體說明該檔案呈現的實測內容、關鍵輸出或驗證重點；不可僅重複檔名或填「截圖」「log」等空泛詞 |

### 12.5 檢查代碼

| 代碼 | 條件 | 等級 |
|---|---|---|
| `T-01` | 缺少本次 Work Item 的測試報告，或報告缺少必要章節／表格 | `ERROR` |
| `T-02` | 測試摘要或執行紀錄表格格式錯誤：缺必要欄位、欄數不符、必要欄位空白或不認得的欄位 | `ERROR`（不認得欄位 `WARN`） |
| `T-03` | 測試摘要的 Module 或 Work Item 與 manifest.yaml 不符，或測試時間格式無效 | `ERROR` |
| `T-04` | 執行紀錄格式錯誤：紀錄 ID（TR-*）無效或重複、測試類型或結果不在允許值、對應 TC 寫範圍或非 TC-*、執行時間格式無效 | `ERROR`（非 ID 文字 `WARN`） |
| `T-05` | 內容無效：欄位含未填佔位字，或實際結果與證據僅寫空泛字樣而無實測內容 | `ERROR` |
| `T-06` | 禁止以編譯當作測試成功：測試類型、執行指令或證據僅為編譯／建置／Lint 或跳過測試 | `ERROR` |
| `T-07` | 測試結果未通過或結論矛盾：沒有任何執行紀錄、測試結論非 PASS、存在未重測通過的 FAIL／NOT_RUN／BLOCKED，或摘要結論與明細矛盾 | `ERROR` |
| `T-08` | E2E 必要測試未滿足：產品測試缺少 PASS 的 E2E 紀錄、不適用宣告缺理由或與 FS-*／前端異動矛盾，或純技術模組不適用須交 Human 確認 | `ERROR`（純技術模組交 Human `WARN`） |
| `T-09` | 測試報告引用的 TC-* 在 test-cases.md 中不存在或已標 REMOVED | `ERROR` |
| `T-10` | 測試報告與測試案例／追溯紀錄不一致：已核准 TC-* 未取得 PASS，或與 traceability.md 結果矛盾 | `ERROR` |
| `T-11` | 證據檔案不存在或偽造：引用的 log／圖片／報告檔不存在、為空檔、圖片格式不符、超出專案邊界、E2E 缺實體證據檔，或宣稱留存檔案卻未附檔 | `ERROR` |
| `T-12` | 證據檔案清單格式或內容說明無效：缺必要欄位、對應紀錄不存在、類型與檔案不符、檔案內容說明空泛，或行內提及檔案未登錄清單 | `ERROR`（不認得欄位 `WARN`） |
| `T-13` | 工作目錄仍有前一個 Work Item 的測試報告或證據資料夾（可封存，從 git 取回） | `INFO` |
| `T-14` | 封存紀錄格式錯誤，或封存 Commit／記錄的檔案在 git 中找不到（無法取回） | `WARN` |
| `T-15` | 本次 Work Item 的證據檔超過 5 MB | `INFO` |

### 12.6 結案預檢（`G-14`）

`G-14 測試報告與 E2E 驗證` 由 `module-check.mjs --gate` 執行並獨立判定（不併入 `G-01`）：

- **`NOT_APPLICABLE`**：`status.verification.execution` 為 `not_applicable` 且 Module 沒有任何有效 `TC-*`（僅純文件變更可由 Human 標示）。
- **`BLOCKED`**：有任何 `T-*` 的 `ERROR`（含缺少報告、格式或佔位字錯誤、以編譯充當測試通過、產品測試缺少有效 `E2E PASS`、未重測通過或 `TC-*`／`traceability.md` 覆蓋矛盾）。
- **`HUMAN`**：無 `ERROR`，且純技術／非 UI 模組依規定標示 `E2E 測試適用性: 不適用` 並填寫具體理由（`T-08` `WARN`），結案時交 Human 確認。
- **`PASS`**：所有 `T-*` 檢查無誤且無未解決項目（產品功能模組含有效 `E2E PASS` 紀錄）。

`T-13～T-15` 不影響 `G-14`，也不計入 `G-01`。

### 12.7 封存舊報告與證據（v5.12.0 起）

Module 每做一次 `CHANGE` 就多一組測試報告與證據（截圖、log 多為大檔）。工作目錄只保留目前 Work Item 的，前一個 Work Item 的封存。**封存＝確認可從 git 取回後，從工作目錄移除並記錄取回位置**；檔案仍在 git 歷史中，`.git` 本身不會變小（需要時另以 Git LFS 管理 `verification/evidence/`，ADF 不強制）。

```bash
node <Skill 目錄>/adf-project-install/scripts/test-archive.mjs archive <project> --module modules/<id> --dry-run   # 列出要封存的檔案與大小，不寫檔
node <Skill 目錄>/adf-project-install/scripts/test-archive.mjs archive <project> --module modules/<id> [--ref <commit>] [--yes]
node <Skill 目錄>/adf-project-install/scripts/test-archive.mjs history <project> --module modules/<id>
node <Skill 目錄>/adf-project-install/scripts/test-archive.mjs restore <project> --module modules/<id> --work-item <WI> [--to <dir>]
```

- **時機**：`adf-feature-init` 建立新的 Work Item、寫入 `base_ref` 之後，先 `--dry-run` 給使用者看清單，同意才封存（不加 `--yes` 時會詢問 `[y/N]`，沒有互動終端時不刪除）。也可以之後隨時執行；`T-13` 會提示。
- **範圍**：`verification/test-report-<WI>.md` 與 `verification/evidence/<WI>/`，`<WI>` 不是目前的 `work_item.id`。驗收清單、`traceability.md` 與其他紀錄不封存；`verification/evidence/` 下不屬於任何 Work Item 的散檔不處理。
- **封存 Commit**：預設 `work_item.base_ref`（`null` 時以 `--ref HEAD` 指定，先 commit）。
- **全部符合才刪除，否則一個都不刪**（exit 1）：每個檔案都在封存 Commit 中、內容相同（git blob 雜湊一致，即沒有未提交的修改）、不是 symlink；封存 Commit 在目前分支的歷史中；本次 Work Item 的報告沒有引用要封存的檔案（仍需要的證據先移到 `verification/evidence/<本次 WI>/`）。封存 Commit 尚未推送到遠端時只提醒。
- **不在版控內不封存**：無法保證取回，檔案一律保留，`T-13` 也不提示。
- **取回**：`restore` 從封存 Commit 取出檔案，預設放在系統暫存資料夾、不得放進 Module 內（避免被當成本次證據）；也可直接 `git archive <封存 Commit> <Module 路徑>/<路徑> | tar -x -C <資料夾>`。
- 封存後把 `verification/test-history.md` 與檔案移除一起 commit。

`verification/test-history.md` 由工具寫入、不是核准 Artifact（沒有 Status、不經 Human Gate），不得手動修改。`## 封存紀錄` 表格欄位：

| 欄位 | 內容 |
|---|---|
| `Work Item` | 被封存的 Work Item ID |
| `測試結論` | 該報告「測試摘要」的 `測試結論`；沒有報告時為 `無報告` |
| `測試版本（Commit）` | 該報告記錄的測試 commit（原樣抄錄） |
| `封存 Commit` | 檔案最後存在的 commit（完整雜湊），取回用 |
| `報告` | 報告的 Module 相對路徑，沒有時 `無` |
| `證據` | 證據資料夾的 Module 相對路徑，沒有時 `無` |
| `檔案數` | 封存的檔案數（報告＋證據） |
| `大小` | 封存檔案的總大小 |
| `封存時間` | `YYYY-MM-DD HH:mm` |

`traceability.md` 的 `Evidence` 指向已封存的報告時連結會失效，以封存紀錄為準（Work Item ＋ 封存 Commit 即可取回），不另檢查。

## 13. ALM 對照表（v5.9.0 起，選用）

Module 上傳到外部測試管理系統（HP ALM 等）時，由上傳工具（例如 ALM-Desktop）維護 `verification/alm-mapping.md`：記錄 ADF ID 與 ALM ID 的對照、上傳時的 git commit 與內容摘要。這份檔案**不是核准 Artifact**：不需要 Status、不經 Human Gate，ADF Skill 不建立也不修改它；沒有這份檔案時一切照常。工具：`adf-project-install/scripts/alm-mapping.mjs`（由 `module-check.mjs` 匯入，檢查代碼 `A-01～A-06`，只讀取、不連線 ALM）。

### 13.1 原則

- **ADF 是來源、ALM 是副本**：需求、測試、步驟只在 ADF 修改，再上傳到 ALM；ALM 上直接修改的內容下次上傳會被覆蓋。上傳只新增與修改、不刪除；ADF 刪除（`REMOVED`）的項目由人在 ALM 處理（`A-02`）。
- **依 git 判斷是否過期**：每列記錄上傳時的 commit。`module-check` 取出該 commit 時的 Module，與目前內容比對（不含 Status，與 `R-05` 相同的內容摘要）；TC 一併比對其 `Scenario` 的 FS。有差異即為「上傳後已修改」（`A-03`）。上傳時有未提交的修改時 commit 加 `+dirty`，比對結果可能不準（`A-06`）。
- **只上傳核准的項目**：需求（含當作需求上傳的規則）與測試只上傳 `APPROVED`／`VERIFIED`（上傳工具可讓使用者選擇試匯入 `DRAFT`）；`REVIEW_REQUIRED`、`UNKNOWN`、`CONFLICT`、`REMOVED` 一律不上傳。
- **執行紀錄來自既有結果，不另建 ADF 文件**：TC 的執行結果依 13.3 的規則取自本次 Work Item 的測試報告（第 12 節），沒有時取自 `traceability.md`；`NOT_RUN` 不上傳。

### 13.2 欄位

| 欄位 | 內容 |
|---|---|
| `ADF ID` | `需求`為 `REQ-*`，或把規則當作需求上傳時的 `BR-*`／`VAL-*`／`Q-*`／`UI-*`（沒有 REQ 的 MIGRATION Module；`MIG-*` 不上傳）；`測試`與`執行紀錄`為 `TC-*`；`測試集`為上傳工具自訂的代號（例如 `SET-<work_item.id>`） |
| `ALM 類型` | `需求`、`測試`、`測試集`、`執行紀錄` 擇一；同一個 ADF ID 與 ALM 類型只能有一列（執行紀錄只保留最近一次上傳） |
| `ALM ID` | ALM 的項目 ID（數字）；執行紀錄為 Run ID |
| `名稱` | ALM 上的名稱（上傳工具以「ADF ID + ADF 的名稱」組成：需求取 `requirements.md` 的 `名稱`、規則取 `規則`、測試取 `test-cases.md` 的 `名稱`）；`執行紀錄`填上傳時的 ADF 結果（`PASS`、`FAIL`、`BLOCKED`） |
| `Commit` | 上傳時 Module 所在的 git commit（7～40 位十六進位，有未提交的修改加 `+dirty`）；沒有版控時空白 |
| `摘要` | 上傳工具自訂的內容摘要（ADF 不解讀，供上傳工具判斷內容是否改變） |
| `上傳時間` | `YYYY-MM-DD HH:mm` |

舊格式（只有 `ADF ID`、`ALM 類型`、`ALM ID`、`名稱`）照常讀取，沒有 `Commit` 的列不做 `A-03` 比對（`A-06`）。

### 13.3 TC 的執行結果

上傳執行紀錄與 `A-05` 使用同一條規則（`alm-mapping.mjs` 的 `testResults`）：

1. 本次 Work Item 的測試報告（`verification/test-report-<work_item.id>.md`）有執行紀錄時以它為準：同一個 TC、同一種測試類型以**最後一列** `TR-*` 為準，再取各類型中最差的結果（`FAIL` ＞ `BLOCKED` ＞ `NOT_RUN` ＞ `PASS`）；只做編譯／建置的紀錄（`T-06`）不算。執行紀錄的說明與附件來自採用的 `TR-*` 與其證據檔案。
2. 沒有時以 `traceability.md`：同一個 TC 的多列取最差的 `Result`。

### 13.4 檢查代碼

| 代碼 | 條件 | 等級 |
|---|---|---|
| `A-01` | 對照表格式錯誤：缺 `ALM 類型`／`ALM ID` 欄、類型不在允許值、ADF ID 前綴與類型不符、ALM ID 不是數字、Commit 格式錯誤、同一個 ADF ID 與類型重複 | `WARN` |
| `A-02` | 對照的 `REQ`／`TC` 在 Module 中不存在或已標 `REMOVED`（ALM 上的項目要由人處理） | `WARN` |
| `A-03` | 依該列的 Commit 比對，上傳後 ADF 內容已修改（TC 含所屬 FS），ALM 需要重新上傳 | `INFO` |
| `A-04` | 已核准（`APPROVED`／`VERIFIED`）的 `REQ`／`TC` 尚未上傳（對照表有規則時，`BR`／`VAL`／`Q`／`UI` 也算） | `INFO` |
| `A-05` | TC 目前的執行結果與上傳的執行紀錄不同，或已上傳的 TC 有結果卻沒有執行紀錄 | `INFO` |
| `A-06` | 無法依 git 比對：不在版控內、`--no-git`、Commit 空白、`+dirty` 或找不到 commit | `INFO` |

`A-*` 不併入任何結案預檢（`G-01` 只計 `ERROR`）：ALM 是否同步不影響 Module 能否結案。

## 14. 自動駕駛：決策分級、決策紀錄與先行 Stage（v5.9.0 起，選用）

`adf-autopilot` 連續執行多個 Stage 時，AI 依本節自行決定可回復的事項並留下紀錄，Human Gate 延後到一份批次審查包，**不取消**。工具：`adf-project-install/scripts/autopilot.mjs`（調度狀態機）與 `decisions.mjs`（決策紀錄，由 `module-check.mjs` 匯入做 `P-01～P-05` 與 `G-15`）。沒有使用自動駕駛的 Module 檢查結果不變（`G-15` 為 `NOT_APPLICABLE`）。

### 14.1 原則

- **AI 不能自行核准**：Human Gate 的 Stage 與上游尚未核准的 Stage 標 `provisional`（先行），只有 Human 在審查包核准後才改為 `done`；`provisional` 不算完成（`G-04`、`G-15` 阻擋結案，報表顯示為等待簽核）。
- **執行紀錄是暫存**（v5.19.0 起）：run 只供續跑，完成後自動刪除；需要保存的結果都在 manifest、`decisions/` 與正式 Artifact（14.6「暫存與清理」）。
- **每個 AI 決定都有紀錄且可推翻**：寫在 Module 的 `decisions/<work_item.id>.md`（`DEC-*`，Module 內連續編號），記錄 Evidence、影響 ID 與影響 Stage；受影響的 Artifact 列在說明中寫「依 DEC-xxx」。Human 推翻時從最早受影響的 Stage 重做。
- **狀態在檔案，不在對話**：調度者只讀 `progress.md` 與工具 JSON；子代理依交接檔工作、產出寫入正式 Artifact，回報寫在交接檔尾端。中斷後以同一指令續跑。

### 14.2 決策分級

| 等級 | 定義 | 處理 | 紀錄 |
|---|---|---|---|
| `D0` | 機械判定：工具輸出就是答案（下一個 Stage、`module-check` 指出的格式錯誤） | AI 直接處理 | `journal.jsonl`（暫存） |
| `D1` | `LOW` Risk，Evidence 指向唯一合理答案 | AI 採推薦答案（`AUTO`），審查包整批確認 | `DEC-*` |
| `D2` | `MEDIUM` Risk，有推薦答案但有其他合理選項 | AI 採推薦答案（`AUTO`），審查包逐條確認 | `DEC-*` |
| `D3` | `HIGH` Risk（Security、Permission、金額、交易、刪除資料、關鍵 Business Rule、Migration Semantic Mismatch） | 不決定（`DEFERRED`），受影響列標 `REVIEW_REQUIRED`，只暫停該任務與其下游 | `DEC-*` |
| `D4` | 不可回復：刪除檔案或資料、推送、部署、寄送、修改 `standards/` 或 `hooks.md`、`WAIVED`、E2E 豁免 | 不執行（`DEFERRED`），任務 `BLOCKED`，自動駕駛停止 | `DEC-*` |

`autopilot.mjs decide` 依下列條件自動升級（不由 AI 臨場判斷）：Evidence 互相衝突（`--conflict`）升一級；類別在 `policy.yaml` 的 `learned_overrides`（曾被 Human 推翻）升一級；影響 ID 超過 `max_affected_ids`、影響 `behavior.preserve` 列出的 ID、或 `behavior.change_allowed: false` 卻需要改變行為時升為 `D3`。`auto_decide.LOW`／`MEDIUM` 為 `false` 時該等級改為 `DEFERRED`，推薦答案寫入「其他選項」（`建議：…`）。

### 14.3 決策紀錄欄位（`decisions/<work_item.id>.md`）

範本：`template/autopilot/decisions.md`（表頭依下表順序）。

| 欄位 | 說明 |
|---|---|
| `ID` | **必填**。`DEC-` 加數字，Module 內唯一（跨 Work Item 連續編號） |
| `等級` | **必填**。`D1`～`D4`（`D0` 只記在調度紀錄，不寫入本表） |
| `類別` | 決策類別的短標籤（例如「狀態碼語意」）；Human 推翻後，同類別的決策自動升一級 |
| `問題` | **必填**。要決定的事 |
| `決定` | 目前採用的決定；`DEFERRED` 時留 `—` |
| `原決定` | `OVERRIDDEN` 時填 AI 原本的決定 |
| `其他選項` | 沒有採用的候選答案 |
| `Evidence` | **必填**。支持決定的檔案與行號或文件段落 |
| `影響 ID` | 受影響的 `REQ-*`／`BR-*`／`UI-*`／`FS-*`／`TC-*` 等，逗號分隔 |
| `影響 Stage` | **必填**。manifest `status` 的鍵（例如 `specification`、`verification.test_generation`），逗號分隔 |
| `決定者` | `AI` 或 `HUMAN`；`DEFERRED` 時留 `—` |
| `Status` | **必填**。`AUTO`（AI 決定、未確認）、`CONFIRMED`、`OVERRIDDEN`（Human 推翻）、`DEFERRED`（等待 Human） |
| `任務` | 自動駕駛的任務 ID（`T-*`） |

- `Status` 與欄位的關係：`AUTO` 決定者為 `AI` 且有決定；`CONFIRMED` 有決定（AI 決定、Human 確認，或 Human 直接決定）；`OVERRIDDEN` 決定者為 `HUMAN`，「決定」為 Human 的新決定、「原決定」為 AI 原本的決定；`DEFERRED` 決定與決定者留 `—`。
- `D3`／`D4` 的決定者只能是 `HUMAN`；`D0` 不寫入本表。
- 決策紀錄不是 Source of Truth：正式內容仍在 Requirement、Rule、Design 等 Artifact；推翻決策後由對應 Stage 修改 Artifact。

### 14.4 檢查代碼

| 代碼 | 條件 | 等級 |
|---|---|---|
| `P-01` | 決策紀錄格式錯誤（缺欄位、ID 無效或重複、等級／決定者／Status 不在允許值） | `ERROR` |
| `P-02` | Artifact 引用不存在的 DEC-* | `ERROR` |
| `P-03` | 決策的影響 ID 不存在或已 REMOVED | `WARN` |
| `P-04` | D3／D4 由 AI 決定（高風險與不可回復事項只能由 Human 決定） | `ERROR` |
| `P-05` | 決策欄位與 Status 不一致（OVERRIDDEN 缺原決定或決定者不是 HUMAN、DEFERRED 已填決定、AUTO 的決定者不是 AI） | `ERROR` |

`P-*` 的 `ERROR` 併入 `G-01`。

### 14.5 結案預檢（`G-15`）

| 條件 | 結果 |
|---|---|
| Module 沒有 `decisions/*.md` 屬於本 Work Item，也沒有 `provisional` Stage | `NOT_APPLICABLE` |
| 本 Work Item 有 `DEFERRED` 決策，或 manifest 有 `provisional` Stage | `BLOCKED` |
| 本 Work Item 有 `AUTO` 決策（AI 決定、尚未經 Human 確認） | `HUMAN` |
| 其他（決策都已 `CONFIRMED` 或 `OVERRIDDEN`） | `PASS` |

### 14.6 調度工具（`autopilot.mjs`）

```bash
node <Skill 目錄>/adf-project-install/scripts/autopilot.mjs <子指令> <project> [...] [--json]
```

| 子指令 | 作用 |
|---|---|
| `start --goal <目標> --module <id>... [--constraint <約定>]...` | 依各 Module manifest 未完成的 Stage（`done`、`passed`、`not_applicable` 以外）建立任務，一個任務＝一個 Module 的一個 Stage＝一支 Skill；同 Module 的任務依 Stage 順序相依。驗收（`verification.acceptance`）與結案由 Human 執行，不建任務。同時只能有一個進行中的 run。 |
| `constraint <project> [add <內容> [--scope task\|dispatch] \| remove <C-id>]` | 列出、新增或移除使用者約定（見下方「使用者約定」）。 |
| `status` | 進行中 run 的狀態、`progress.md` 內容與使用者約定；沒有時 `run: null`（舊版留下已完成的 run 時顯示最近一次）。 |
| `next` | 可執行的任務：相依都已 `DONE`／`PROVISIONAL`、上游先行任務數不超過 `provisional_depth`、同一個 Module 沒有執行中的任務，最多 `parallel` 個。沒有可執行任務、有 `D4`／`BLOCKED`、`policy.yaml` 被修改或等待審查時 `stop: true`（exit 3）。 |
| `stage-done <T-id> [--note] [--changed] [--needs-approval]` | 工作段內完成一個 Stage 時由子代理執行：檢查同 `record`，通過才登記並回傳 `continue`（下一個 Stage）或 `stop`（原因）；沒通過回傳 `failure`（exit 3），不算失敗次數，修正後重跑。 |
| `next --dispatch`、`record <T-id>... --then-next` | 直接為可執行的任務產生交接檔（`tasks[].handoff`、`tasks[].models`），省去個別呼叫 `handoff`；`--then-next` 在登記後回傳 `records` 與 `next`。兩者都可加 `--interactive`。回傳有 `checkpoint` 時不派工，使用者選擇繼續後再取一次。 |
| `handoff <T-id>` | 產生交接檔 `handoff/<T-id>.md`（目標、Preflight、輸入檔、決策規則、限制、完成標準、回報區塊），記錄開始時 `module-check` 的 ERROR 數，任務改 `RUNNING`。Preflight 依 8.2 的階段對照列出本 Stage 適用的 Hook 與導引插入點，沒有時才標示可略過。回傳 `models`：派工時要指定的模型。不符合 `next` 的條件時拒絕。 |
| `decide --task --level --question --decision --evidence --stages [--options --ids --category --conflict --changes-behavior]` | 依 14.2 分級與升級後寫入一列 `DEC-*`，回傳 `AUTO` 或 `DEFERRED` 與給子代理的指示；`D4` 時 exit 3。 |
| `record <T-id>` | 解析交接檔尾端的回報（`result: DONE|BLOCKED|FAILED`、`needs_approval`、`changed`、`blocked_reason`、`note`）。回報格式錯誤、`DONE` 但 manifest 未完成、`module-check` 的 ERROR 比開始時多，或本 Stage 的必要 Hook 沒有有效通過紀錄（見下方「必要 Hook」）都算失敗一次，達 `retry` 次後 `FAILED`。成功時：有 `DEFERRED` 決策 → `DEFERRED`；Human Gate（或回報 `needs_approval: true`，或本 Stage 產出的列仍為 `DRAFT`，例如測試案例）或上游先行 → `PROVISIONAL`（manifest 改 `provisional`）；其他 → `DONE`。 |
| `packet` | 產生 `review-packet.md`：1 必須先處理（`BLOCKED`、`FAILED`、`D4`）、2 等待決定的問題（`DEFERRED`）、3 待核准 Gate（依 Stage 順序）、4 `D2` 決策、5 `D1` 決策，文末 `answers` YAML 區塊。run 改為 `WAITING_REVIEW`，並回傳 `checkpoint`（見下方「交接點」）。已有填寫的回覆時拒絕重新產生，須先 `apply-review`。 |
| `apply-review` | 套用 `answers`：Gate `APPROVE`（上游需已核准，依順序處理，非 Gate 的先行任務隨上游一併完成）或 `CHANGES: <說明>`（該任務與下游改回待辦，manifest 改 `pending`）；決策 `ACCEPT`、`OVERRIDE: <新決定>`（從決策任務與影響 Stage 中最早者起重做，類別加入 `learned_overrides`）；`DEFERRED` 決策填答案即由 Human 決定；`D1_ALL: ACCEPT`；`BLOCKED`／`FAILED` 任務 `RETRY[: 指示]`；要由前面 Stage 修正時用 `RETURN`（見下方「退回前面的 Stage」）。套用後審查包改名為 `review-packet-<時間>.applied.md`。 |

**工作段**（v5.21.0 起，`policy.yaml` 的 `dispatch_unit: phase`，預設）：任務仍是一個 Stage 一筆，同一個 Module 同一段的任務交給同一個子代理。

| 工作段 | Stage |
|---|---|
| `design`（設計） | `analysis`、`specification`、`standards`、`prototype`、`design` |
| `develop`（開發） | `development.backend`、`development.frontend` |
| `test`（測試） | `verification.*` |

| 規則 | 說明 |
|---|---|
| 交接 | `handoff <第一個任務>` 產生涵蓋整段的一份交接檔；段內同時只有目前的任務是 `RUNNING` |
| 段內進度 | 除最後一個 Stage 外，每完成一個執行 `stage-done`；任務成為 `DEFERRED`／`BLOCKED`／`FAILED` 或下一個 Stage 不能做時段即結束，其餘任務維持待辦，之後從該處重新派工 |
| 結束 | `record <第一個任務>` 讀回報（描述目前的 Stage）並回傳 `stages`；子代理沒用 `stage-done` 就做完後面 Stage 時一併登記。`stage-done`、`decide`、`record`、`undispatch` 都以第一個任務代號呼叫 |
| 先行 | 段內先行不限深度；前面的工作段有 `PROVISIONAL` 任務時不做下一段，`provisional_depth` 不適用 |
| Gate | 整段沒有待辦任務後才問，同一段的 Gate 合併成一題，可一次 `APPROVE`；要修改時回答該任務 `CHANGES` 或 `RETURN` |

`dispatch_unit: stage` 是一個 Stage 一個子代理；`gate_mode: stage` 固定使用它。`dispatch_unit` 在 `start` 時寫入 `plan.json`，沒有此欄位的舊 run 沿用逐 Stage。在同一個 session 執行（`INLINE`）時一次做一個 Stage。

`answers` 的決策代號：run 只有一個 Module 時為 `DEC-001`；有多個 Module 時加上任務編號，寫成 `T-011_DEC-001`，因為 `DEC-*` 只在 Module 內唯一。只寫 `DEC-001` 而有多個 Module 符合時不套用，並列出可用的代號。

會寫入狀態的子指令以 `.adf/autopilot/.lock` 依序執行，多個子代理可以同時 `decide`。持有鎖的程序已結束時自動接手；等待超過 30 秒時停止並說明是哪個程序（exit 2），不強制寫入。`.lock` 不提交到 git。

`answers` 只能填入 Human 明確給的答案。檔案位置：`.adf/autopilot/policy.yaml`（選填，範本 `template/autopilot/policy.yaml`；`models` 以外的欄位在執行中被修改時停止，只有 `apply-review` 會更新）、`.adf/autopilot/runs/<run>/`（`plan.json`、`progress.md`、`journal.jsonl`、`handoff/`、審查包）。

**核准寫回**（v5.19.0 起）：Human 對 Gate 回覆 `APPROVE` 時，工具把該 Stage 與更早 Stage 的產出中 `Status` 為 `DRAFT` 的列改為 `APPROVED`，並把 `review.status` 由 `READY_FOR_REVIEW` 改為 `APPROVED`（仍有未解決問題時不改；`review.approval` 由 Human 另行處理）。範圍：`spec/requirements.md`（`analysis`）、`spec/rules.md`（`specification`）、`design/design.md`（`design`）、`verification/functional-scenarios.md` 與 `verification/test-cases.md`（`verification.test_generation`）。`REVIEW_REQUIRED`、`UNKNOWN`、`CONFLICT` 不改，須先處理。核准前由 `questions` 的 `approves` 或審查包列出會改的列。子代理不得自行標 `APPROVED`；唯一例外是決定者為 `HUMAN` 的 `DEC-*` 已明確核准該列。

**退回前面的 Stage**（v5.19.0 起）：Human 對 `DEFERRED` 決策、`BLOCKED`／`FAILED` 任務或待核准 Gate 回覆 `RETURN <Stage>[, <Stage>]: <指示>`（例如 `RETURN development.backend, development.frontend: 修正 CR-1、CR-2`）。只能退回同一個 Module 在這次 run 中更早的 Stage；從最早的一個起全部重做，指示寫入每個被點名任務的交接檔。決策記為 `CONFIRMED`，決定寫「退回 <Stage>：<指示>」，不加入 `learned_overrides`。格式錯誤時不套用。一般文字的答案只會讓提問的任務自己重做。

**使用者約定**（v5.20.0 起）：使用者在對話中交代、適用整個 run 的限制，記在 `plan.json` 的 `constraints`（`C-*`），清空對話後仍有效，隨 run 結束刪除；需要長期保留的限制應寫進 `standards/`。

| 範圍 | 用途 |
|---|---|
| `TASK`（預設） | 寫入之後產生的每份交接檔，例如「不要讀 `docs/x.md`」。新增時正在執行的任務拿不到，列在 `not_applied_to` |
| `DISPATCH` | 只給調度者，不寫入交接檔，例如「每個 Stage 核准後 commit」 |

約定只記錄使用者原文，只能讓限制更嚴格：與 `core/invariants.md`、Skill 禁止事項或已核准規範衝突時以後者為準，也不能當作 Human 核准。

**交接點**（v5.20.0 起）：對話越長，每一回合重讀的內容越多，因此在適當時機以 `checkpoint` 提醒使用者清空對話再續跑。只是提醒，使用者可以選擇直接繼續。

| 時機 | 處理 |
|---|---|
| 自動駕駛 `packet` | 回傳 `checkpoint`：等待審查通常會閒置很久，看完審查包再以新對話續跑 |
| 統籌 `next --interactive` | 累積派工達 `policy.yaml` 的 `checkpoint_every`（預設 6，`0` 不提醒）且沒有執行中的任務時回傳一次，之後重新累計。多個 Module 並行而一直沒有空檔時，達兩倍次數後先不派新任務，等執行中的任務結束 |
| 同一個 session 執行（`INLINE`） | 每次 `record` 都回傳（14.7） |

**子代理模型**（v5.20.0 起，選用）：`policy.yaml` 的 `models` 決定每個 Stage 的子代理用哪個模型，`handoff` 回傳該任務的模型（`models`），由調度者在開子代理時指定。

```yaml
models:
  tiers:                 # 等級 → 模型名稱；等級名稱自訂，Claude Code 與 Codex 分開對應
    claude-code: {strong: opus, light: sonnet}
    codex: {strong: <模型名稱>, light: <模型名稱>}
  stages:                # Stage → 等級，兩種 Agent 共用
    default: light
    design: strong
    development: strong
    verification:
      security: strong
```

| 規則 | 說明 |
|---|---|
| `stages` 只寫等級 | 模型換名時只改 `tiers`。等級必須定義在每個有設定的 Agent，否則停止並說明 |
| `phases` | 依工作段派工時用哪個等級（`design`、`develop`、`test`、`default`）；沒有設定時用 `stages.default` |
| 有子階段的 Stage | 寫一個等級時套用到全部子階段；也可以逐一列出，其中的 `default` 是該組的預設 |
| `inherit` 或沒有設定 | 不指定，沿用執行環境的預設；只使用一種 Agent 時，另一種不必列 |
| Claude Code 只接受別名 | 需要固定版本或接到其他模型時，在 Claude Code 的設定調整別名對應，這裡不變 |

`models` 不影響決策分級與核准，因此執行中可以修改，下一次派工生效；其他欄位仍不可在執行中修改。唯讀查詢與獨立審查的子代理不套用此設定；在同一個 session 執行（`INLINE`）時也不適用。

有指定模型時，`record` 回傳 `model_check` 並顯示在 `progress.md`，**只供提醒，不影響任務成敗**：

| `state` | 意思 |
|---|---|
| `MATCH` | 子代理實際使用的模型與指定相符 |
| `MISMATCH` | 不相符，`actual` 列出實際的模型（例如執行環境強制使用其他模型）；另回傳 `notice`，由調度者轉達使用者 |
| `UNKNOWN` | 無法確認：不是 Claude Code、派工與登記不在同一個 session、紀錄格式改變，或別名無法對應 |

核對只讀目前 Claude Code session 的子代理紀錄（`<Claude 設定目錄>/projects/*/<session>/subagents/`），只取模型名稱。實作在 `subagent-model.mjs`。

**必要 Hook**（v5.19.0 起）：回報 `DONE` 時，本 Stage 對應的 `before:`／`after:` 必要 Hook 都要有有效的 `PASS`、`WAIVED` 或 `NOT_APPLICABLE`。指令型必須在這次派工後執行過；流程型可沿用派工前的結果，但之後程式不得變更（8.4）。`after:development` 等前後端都完成才檢查。任務有 `DEFERRED` 決策時不檢查，重新派發後再檢查。

**暫存與清理**（v5.19.0 起）：`runs/` 是本機暫存，由 `start` 建立 `.adf/autopilot/.gitignore` 排除（已有該檔時不改寫；`policy.yaml` 不排除）。

| 時機 | 處理 |
|---|---|
| `record` 登記成功（`DONE`、`PROVISIONAL`、`DEFERRED`、`BLOCKED`） | 刪除該任務的交接檔；摘要、修改的檔案與決策代號已寫入 `plan.json` |
| `record` 登記失敗 | 保留交接檔供查原因，重新派發時覆寫 |
| 執行中、等待審查、停止或開不了子代理 | 保留 run，供續跑 |
| 全部任務 `DONE`（`next`、`next --interactive` 或 `apply-review`） | 刪除整個 `runs/<run>/`，回傳 `cleaned` 與最後的 `progress_text`；沒刪成時 `cleaned: false`，可手動刪除 |

刪除後不再保留：調度過程、`D0` 紀錄、審查包原文與 `APPROVE`／`CHANGES` 的回覆時間。Gate 核准的結果在 manifest 的 Stage 狀態，決策與決定者在 `decisions/<work_item.id>.md`。舊版留下的已完成 run 不會自動刪除。因為不提交到 git，換一台電腦不能接續同一個 run。

### 14.7 統籌：即時問答與開不了子代理

`adf-coordinator` 與自動駕駛共用同一個 run、任務、交接檔與決策分級，差別只在任務結束後立刻詢問使用者。工具不區分模式，兩者可以互相接續；同一時間只能由一個 session 調度。

| 子指令 | 作用 |
|---|---|
| `next --interactive` | 回傳 `action`：`DISPATCH`（可派工，可同時有待回答的問題）、`ASK`、`WAIT`、`DONE`、`NO_AGENT`、`STOP`（後兩者 exit 3）。有問題、阻擋、失敗或待核准 Gate 的 Module 不派工，其他 Module 繼續；`D4` 只停該 Module。接手尚未填寫的審查包時，將它改名為 `review-packet-<時間>.superseded.md`；已填寫的必須先 `apply-review`。達到交接點時附 `checkpoint`（14.6「交接點」）。 |
| `record <T-id> --interactive` | 與 `record` 相同，但不判斷整個 run 是否停止（由 `next --interactive` 判斷）。 |
| `questions [--skip <代號>]...` | 下一組要問的項目（唯讀），分組見下方「合併提問」；`remaining` 是之後還有幾組。使用者說晚點再回答的題目以 `--skip` 先跳過，不改變狀態，該 Module 仍不派工。順序：`DECISION`（`DEFERRED`，`D4` 先於 `D3`）、`STUCK`（`BLOCKED`／`FAILED`）、`CONFIRM`（`D2`）、`CONFIRM_BATCH`（`D1`）、`GATE`。`D1`／`D2` 等到該 Module 要核准 Gate 或沒有待辦任務時才問。`waiting` 是該 Module 仍有任務執行中、暫時不能回答的項目數。`GATE` 附 `unresolved`：該任務修改的 Module 文件中仍有 `UNKNOWN`／`REVIEW_REQUIRED`／`CONFLICT` 的位置（最多列 8 處），以及 `approves`：核准後會由 `DRAFT` 改為 `APPROVED` 的列。`DECISION`、`STUCK`、`GATE` 附 `returnable`：可以退回的 Stage。 |
| `answer [<代號>... --value <答案>] [--set <代號>=<答案>]...` | 寫入 Human 的回答，規則與 `apply-review` 相同。共用 `--value` 的多個代號只限 `D1`、`D2` 的 `ACCEPT`；`--set` 各自回答，兩者可並用。一次多項只限同一個 Module 的決策，寫入前先檢查全部，任一項有錯就全部不套用；該 Module 有執行中的任務時拒絕，避免與子代理同時修改。 |
| `undispatch [T-id]... --reason <原因>` | 子代理沒有開成：任務退回待辦、不算失敗，run 改為 `NO_AGENT`，在使用者選擇前不能派工。已有回報的任務拒絕退回。 |
| `execution agent` | 恢復派工（再試一次）。 |
| `execution inline --by <使用者>` | 使用者同意在同一個 session 執行（`plan.json` 的 `execution: INLINE`），只能在 `NO_AGENT` 且沒有執行中的任務時使用。之後一次一個任務，`next` 回傳 `execution_hint` 提醒先確認能否恢復派工，`record` 回傳 `checkpoint` 要求先停下來詢問；審查包與 Gate 標示未隔離執行的任務。 |

**合併提問**（v5.20.0 起）：

| 種類 | 分組 | 回答 |
|---|---|---|
| `DECISION`（`D3`） | 同一個任務，最多 4 題 | 每題各自回答，可以只答一部分；沒有「全部接受」 |
| `DECISION`（`D4`） | 單獨問 | 單獨回答 |
| `CONFIRM`（`D2`） | 同一個 Module，最多 8 項 | 可全部接受，或只改其中幾項；接受的代號要逐一列出 |
| `CONFIRM_BATCH`（`D1`） | 同一個 Module 全部 | 同上，與 `D2` 分開列 |
| `STUCK`、`GATE` | 單獨問（依工作段派工時，同一段的 Gate 為一題） | 單獨回答，不與決策合併；同一段的 Gate 可一次 `APPROVE` |

同一個任務在重新派工前收到多個指示（例如兩題都退回同一個 Stage）時，全部寫入交接檔。

使用者請統籌判斷或代為回答時，由唯讀子代理閱讀後提出 10 行內的建議，仍由使用者確認後才 `answer`；統籌不自行讀 Artifact，建議也不等於核准。

開不了子代理時的判斷、提醒內容與選項見 `core/runtime-compat.md`「子代理」。

## 15. 專案通用語言（Ubiquitous Language，v5.9.0 起）

跨 Module 共用的術語表放在**專案根目錄 `glossary.md`**（範本 `template/glossary.md`，由 `adf-feature-init` 在專案還沒有時建立）。目的是讓 Human 與 AI、各 Module 之間用同一個詞指同一件事：分析前先讀、每個 Work Item 都更新，討論與 Artifact 的用詞逐步收斂。工具：`adf-project-install/scripts/glossary.mjs`（由 `module-check.mjs` 匯入做 `U-01～U-06` 與 `G-16`）。專案沒有 `glossary.md` 時檢查結果不變（`G-16` 為 `NOT_APPLICABLE`）。

### 15.1 原則

- **分析前預讀**：任何 Skill 開始分析、設計、撰寫規則、測試或提問前，先執行 `glossary.mjs <project> --module <module>` 讀取適用本 Module 的術語（Module 欄為本 Module 或 `全部`）。Artifact、提問與回覆一律使用「術語」欄的說法；遇到表中沒有、或與定義不同的說法時，依 Evidence-Guided Q&A 向 Human 確認，不自行認定。
- **每個 Work Item 都要更新**：新增、修改或停用術語時，在同一次寫入更新「術語」表（「Work Item」欄填本次 ID）並在「變更紀錄」記一列；本次沒有新增或修改術語，結案前也要記一列 `NONE`。
- **跨 Module 共用**：一個術語只有一列，多個 Module 使用時在 Module 欄列出全部（或寫 `全部`）；不在各 Module 內另外維護術語表。同一個說法（術語、同義詞、避免使用）只能對應一個概念（`U-06`）。
- **AI 不能確認術語**：AI 新增或修改的術語一律 `DRAFT`，Human 確認定義後才改為 `APPROVED`（`U-05`、`G-16` `HUMAN`）。停用時改為 `DEPRECATED` 並在定義寫明改用哪個術語，不刪除該列。
- `glossary.md` 不是 Source of Truth：業務規則仍寫在 Requirement、Rule 等 Artifact；術語的「來源 ID」指向這些定義。

### 15.2 術語欄位（`## 術語`）

| 欄位 | 說明 |
|---|---|
| `術語` | **必填**。專案內唯一的標準說法（討論、文件、畫面文字都用這個詞） |
| `English` | 程式、API、資料表使用的英文名稱 |
| `定義` | **必填**。一到兩句業務定義，包含與相近術語的區別 |
| `同義詞` | 可接受的別名（指同一個概念），逗號分隔 |
| `避免使用` | 容易混淆或已淘汰的說法，逗號分隔；在適用 Module 的 Artifact 出現時回報 `U-03` |
| `Module` | **必填**。使用這個術語的 Module（`modules/` 下的資料夾名稱），逗號分隔；全部 Module 共用寫 `全部` |
| `來源 ID` | 定義依據的 `REQ-*`／`BR-*`／`LB-*` 等，寫成 `<module>:<ID>`；Module 只有一個時可省略 `<module>:` |
| `Status` | **必填**。`DRAFT`（AI 提出或尚未確認）、`APPROVED`（Human 確認）、`DEPRECATED`（停用，保留該列並在定義寫明改用哪個術語） |
| `Work Item` | **必填**。最後新增或修改本列的 Work Item ID |

### 15.3 變更紀錄欄位（`## 變更紀錄`）

| 欄位 | 說明 |
|---|---|
| `Work Item` | **必填**。Work Item ID；每個 Work Item 至少一列 |
| `Module` | **必填**。該 Work Item 的 Module |
| `異動` | **必填**。`ADDED`、`MODIFIED`、`DEPRECATED`，或本次沒有新增或修改術語時填 `NONE` |
| `術語` | 異動的術語，逗號分隔；`NONE` 時留 `—` |
| `說明` | 異動原因或討論結論 |

### 15.4 檢查代碼

| 代碼 | 條件 | 等級 |
|---|---|---|
| `U-01` | 通用語言格式錯誤（找不到表、缺欄位、術語重複、必填空白、Status／異動不在允許值） | `ERROR` |
| `U-02` | 術語的 Module 不存在，或本 Module 的來源 ID 不存在或已 REMOVED | `WARN` |
| `U-03` | 本 Module 的 Artifact 使用了「避免使用」的說法或已 DEPRECATED 的術語 | `WARN` |
| `U-04` | 本次 Work Item 沒有通用語言變更紀錄（沒有新增或修改術語也要記一列 NONE） | `WARN` |
| `U-05` | 本次 Work Item 新增或修改的術語仍為 DRAFT，需 Human 確認 | `WARN` |
| `U-06` | 同一個說法對應兩個術語（術語、同義詞或避免使用互相重複），討論時會混淆 | `WARN` |

- `U-01` 的 `ERROR` 併入 `G-01`。`U-01`、`U-06` 是專案層的問題，每個 Module 的檢查都會回報（檔案為 `glossary.md`）；`U-02` 的來源 ID 只在該 ID 所屬 Module 的檢查回報。
- `U-03` 只比對 `APPROVED` 術語的「避免使用」與 `DEPRECATED` 術語本身；英文以字邊界、不分大小寫比對，中文以字串比對。同一行同時寫出標準術語時（例如「客戶（舊稱會員）」）視為對照說明，不回報。

### 15.5 結案預檢（`G-16`）

| 條件 | 結果 |
|---|---|
| 專案根目錄沒有 `glossary.md` | `NOT_APPLICABLE` |
| 沒有本 Work Item 的變更紀錄（`U-04`） | `BLOCKED` |
| 本 Work Item 新增或修改的術語仍為 `DRAFT`（`U-05`） | `HUMAN` |
| 其他 | `PASS` |

### 15.6 工具（`glossary.mjs`）

```bash
node <Skill 目錄>/adf-project-install/scripts/glossary.mjs <project> [--module <id>] [--all] [--json]   # 分析前預讀：列出適用的術語（--all 含 DEPRECATED）
node <Skill 目錄>/adf-project-install/scripts/glossary.mjs init <project>                              # 沒有 glossary.md 時由範本建立（已存在不覆寫）
```

工具只讀取或由範本建立檔案，不修改既有內容；術語與變更紀錄由執行 Skill 的 AI 依本節寫入，Human 確認。進度報表依 `glossary.md` 的檔案特徵決定是否重算（10.9）。

## 16. 專案導引（Stage Guidance，v5.10.0 起）

使用者對某個步驟的產出不滿意而修正時，把「這一步要怎麼做、要注意哪裡」記成**導引**，讓之後的 Module 在同一步驟開始前先讀。導引登記在專案 `standards/guidance.md`，可以插在任何階段之前（`before:<階段>`，階段同 8.2）；ADF 只規定登記格式、插入點、讀取時機、回應紀錄與檢查代碼，內容由專案累積。工具：`adf-project-install/scripts/guidance.mjs`（由 `module-check.mjs` 匯入做 `I-01～I-08` 與 `G-17`）。**專案沒有 `standards/guidance.md`（或不是 `APPROVED`）時檢查結果不變（`G-17` 為 `NOT_APPLICABLE`）。**

### 16.1 原則

- **只在執行前**：只允許 `before:<階段>`，不接受 `after:` 與 `before:completion`。執行後是否做到由 Hook（第 8 節）檢查，兩者不重疊。
- **依行為設計，不是每個步驟都要有**：沒有登記導引的階段完全不受影響。ADF 推薦的範例只有 Legacy 程式分析（`before:analysis`、`adf-legacy-analysis`），其他階段由專案視需要自行插入。
- **導引不能放寬任何規定**：與 `core/invariants.md`、Skill 的「禁止事項」或 `APPROVED` 規範衝突時，以後者為準，並向 Human 回報衝突。
- **輕量**：導引不升版、不做影響分析，修改歷程靠 git；回應紀錄以內容雜湊偵測「回應後導引被修改」（`I-04`）。需要版本與影響分析時升格為規範（16.7）。
- **AI 不能核准或關掉導引**：AI 寫入的導引一律 `DRAFT`、「啟用」`N`；改為 `APPROVED`、啟用 `Y` 由 Human 修改。本次範圍內刪除、停用或縮小導引交 Human 確認（`I-06`）。
- 生效條件：`standards/guidance.md` 為 `APPROVED`、該列「啟用」為 `Y`、內容檔存在且 frontmatter `status` 不是 `DRAFT`（內容檔可省略 frontmatter）。導引檔不寫 `id`，不會被當成 `DEV-*`／`MIG-*` 規範（第 9 節）。

### 16.2 導引清單欄位（`standards/guidance.md` 的 `## 導引清單`）

| 欄位 | 說明 |
|---|---|
| `導引` | **必填**。`GD-<名稱>-<nn>`，專案內唯一 |
| `位置` | **必填**。`before:<階段>`；階段同 8.2，不接受 `after:` 與 `before:completion` |
| `啟用` | **必填**。`Y`／`N` |
| `逐項回應` | **必填**。`Y`：該階段完成前必須以 `guidance.mjs record` 留下回應；`N`：只要求讀取 |
| `適用 Skill` | 空白＝該階段的所有 Skill；填寫時只能是 8.2 表中對應該階段的 Skill，逗號分隔 |
| `適用` | **必填**。`NEW`、`CHANGE`、`MIGRATION` 的組合或 `全部` |
| `內容` | **必填**。導引內容檔，相對於 `standards/`，必須在 `standards/guidance/` 下 |
| `說明` | **必填**。一句話，顯示在 `list` 摘要與報表 |

內容檔（`standards/guidance/<名稱>.md`）建議依序寫「何時適用」「要做什麼」「範例」「怎麼回應」「來源」；工具原樣印出全文。同一位置的導引內容合計超過 8,000 字時回報 `I-08`，提醒整併或升格。

### 16.3 回應紀錄欄位（Module `verification/guidance.md` 的 `## 導引回應紀錄`）

| 欄位 | 說明 |
|---|---|
| `Work Item` | **必填**。Active Work Item |
| `導引` | **必填**。`GD-*` |
| `位置` | **必填**。記錄當下導引的位置 |
| `Result` | **必填**。`APPLIED`（已依導引檢查或套用）、`NOT_APPLICABLE`（本 Module 不適用）、`UNAVAILABLE`（來源無法取得） |
| `內容雜湊` | **必填**。記錄當下內容檔的 SHA-256 前 12 碼，由工具計算 |
| `時間` | 記錄時間（UTC） |
| `Evidence` | **必填**。`APPLIED` 時列出對應的 Artifact ID（`LB-*`、`TC-*` 等）或 `檔案:行號`；其他結果寫原因 |

- 只由 `guidance.mjs record` 寫入，只新增、不修改既有列；同一 Work Item、同一導引以最後一列為準。第一次記錄時自動建立檔案。
- 每條導引一列即可；需要逐入口確認時，由導引內容要求並在 Evidence 列出對應的 `LB-*`。

### 16.4 檢查代碼

| 代碼 | 條件 | 等級 |
|---|---|---|
| `I-01` | 導引登記檔格式錯誤（缺欄、ID 重複、位置不是 before:<階段>、Y／N、適用、適用 Skill 不存在或不屬於該階段） | `ERROR` |
| `I-02` | 導引內容檔不存在、不在 standards/guidance/ 下或經過 symlink | `ERROR` |
| `I-03` | 階段已完成，適用的「逐項回應」導引沒有本 Work Item 的回應（本 Work Item 期間才登記時為 INFO） | `WARN` |
| `I-04` | 回應紀錄的內容雜湊與目前內容檔不同（回應後導引被修改） | `WARN` |
| `I-05` | APPLIED 沒有引用 Artifact ID 或檔案位置、引用的 ID 不存在，或其他結果沒有寫原因 | `WARN` |
| `I-06` | 本次範圍內刪除、停用或縮小導引（逐項回應改為 N、適用範圍縮小、位置變更、guidance.md 不再是 APPROVED） | `WARN` |
| `I-07` | 回應紀錄中有未登記的導引 | `WARN` |
| `I-08` | 啟用的導引內容仍為 DRAFT 或含範例佔位字，或同一位置的導引內容超過長度上限 | `INFO` |

- `I-01`／`I-02` 只在 `standards/guidance.md` 為 `APPROVED` 時檢查，`ERROR` 由 `G-17` 判定（不計入 `G-01`）。`I-06` 比對 `work_item.base_ref` 時的登記檔；沒有版控時不檢查，`I-03` 一律為 `INFO`。
- `I-05` 只檢查本 Module 定義的 ID（`REQ`、`LB`、`BR`、`VAL`、`Q`、`UI`、`FS`、`TC`）；`DEV-*`、`MIG-*` 等引用不檢查。

### 16.5 結案預檢（`G-17`）

| 條件 | 結果 |
|---|---|
| 專案沒有 `standards/guidance.md`，或不是 `APPROVED`（且本次沒有 `I-06`） | `NOT_APPLICABLE` |
| `I-01`／`I-02` | `BLOCKED` |
| `I-03`（`WARN`）、`I-04`、`I-05`、`I-06`，或回應為 `NOT_APPLICABLE`／`UNAVAILABLE` | `HUMAN` |
| 其他 | `PASS` |

缺少回應**不阻擋結案**，交 Human 確認是否補做。

### 16.6 讀取時機與工具（`guidance.mjs`）

```bash
node <Skill 目錄>/adf-project-install/scripts/guidance.mjs list   <project> --module modules/<id> --at before:<階段> --skill <skill-id> [--json]   # 進入階段前讀取適用的導引
node <Skill 目錄>/adf-project-install/scripts/guidance.mjs record <project> --module modules/<id> --guide <GD-*> --result APPLIED|NOT_APPLICABLE|UNAVAILABLE --evidence <說明>
node <Skill 目錄>/adf-project-install/scripts/guidance.mjs sample <project> [GD-*,...|--all] [--dry-run] [--yes]                                     # 範例，預設不安裝
```

- **讀取**：專案有 `APPROVED` 的 `standards/guidance.md` 時，每支 Skill 進入其階段前執行 `list`，讀完印出的每條導引再開始（`core/invariants.md`）。`list` 依位置、啟用、適用 Skill、Active Work Item 的 Work Type 篩選；階段為 `not_applicable` 時不列出。
- `list` 的 exit code：`0` 已列出（或沒有導引）；`3` 有「逐項回應」導引尚未記錄（提醒，不阻擋）；`2` 工具無法執行或登記檔有格式錯誤。
- **回應**：「逐項回應」為 `Y` 的導引，把階段標為完成前以 `record` 記錄；內容雜湊由工具計算。
- `list` 完全唯讀；`record` 只寫 Module 的 `verification/guidance.md`；`sample` 只新增 `standards/` 下的檔案。進度報表依 `standards/` 與 Module 資料夾的檔案特徵決定是否重算（10.9），`rule-inventory.mjs` 把被 2 個以上 Module 以 `APPLIED` 回應的導引列為升格候選（8.7）。

### 16.7 規範還是導引

**規範規定「產出必須是什麼」，導引說明「這一步要怎麼做、要注意哪裡」。**依序問三個問題，第一個回答「是」就寫成規範（`DEV-*`／`MIG-*`，第 9 節），三個都不是才寫成導引：

1. 違反時，產出是不是錯的（會被當成缺陷或不合規退回）？
2. 改了以後，已完成的 Module 要不要回頭檢查？
3. 能不能寫成「產出要符合什麼」的判定條件，而且每個 Module 都要一樣？（能機械判定的再交 `adf-rule-automation` 做成 Hook）

- 拿不準時先寫成導引；多個 Module 都回應同一條導引、有人開始把「沒照導引做」當成缺陷退回，或需要已完成的 Module 跟著改時，再升格為規範。
- 同一件事可以兩者都有：規範定義結果，導引補充怎麼做到（例如 `MIG-*` 規定民國年改存西元，導引寫本專案的轉換集中在哪個共用程式）。導引不能改變或放寬規範。
- 建立或修改導引由 `adf-standard-authoring` 負責；它依上面三個問題提出建議與理由，由 Human 選擇。

### 16.8 範例導引（預設不安裝）

`adf-project-install/assets/guidance/` 提供兩個範例骨架（`template/guidance/*`）：

| 範例 | 位置 | 適用 Skill | 逐項回應 | 用途 |
|---|---|---|---|---|
| `GD-LEGACY-01` | `before:analysis` | `adf-legacy-analysis` | `Y` | 建議：本專案 Legacy 特有的追查重點（共用 Util、框架設定檔、DB 物件命名、例外處理慣例），補 8 類必查清單之外的漏項 |
| `GD-TEST-01` | `before:test_generation` | — | `Y` | 選填：示範插在其他階段之前，本專案測試案例一定要涵蓋的情境 |

- 寫入的 `standards/guidance.md` 與內容檔一律 `status: DRAFT`、啟用 `N`；只新增，已存在時只印出登記列。內容檔帶 `<填寫…>` 佔位字，Human 依專案實況填寫後才啟用（仍含佔位字時回報 `I-08`）。
- 沒有互動終端又沒有 `--yes`（或 `ADF_YES=1`）時停止，不寫入。需要專案已安裝 ADF（有 `.adf/migration.json`）。

## 17. 模組地圖（Module Map，v5.11.0 起）

專案初始化前（或後來導入時）先盤點整個專案，決定 Module 怎麼切、各自負責哪些程式、先做哪個，寫成專案根目錄的 `module-map.md`。工具是 `adf-project-install/scripts/module-map.mjs`，由 `adf-feature-init` 在建立 Module 前使用。**沒有 `module-map.md` 的專案，所有檢查結果與 v5.10.0 相同。**

### 17.1 專案狀態與切分策略

| 狀態 | 判斷 | 盤點做什麼 |
|---|---|---|
| `A` 空專案 | 沒有原始碼、沒有 `modules/` | 依需求文件或使用者列出的作業清單（`plan --from`）產生候選，情境為 `NEW`，範圍 `待定` |
| `B` 後來導入 | 有原始碼，`modules/` 沒有 Module | 掃描程式入口（ASP／JSP／PHP 頁面、`views/`／`pages/` 下的 Vue／React 畫面、Spring／ASP.NET Controller 與路由）、選單設定、include 與 SQL 中的資料表，依證據分組；Legacy 目錄的程式建議 `MIGRATION`，只有現行程式的建議 `BASELINE_ADOPTION`，新舊都有時提醒確認是否改為 `RETROFIT_VERIFY` |
| `C` 已有 Module | `modules/` 已有 Module | 同 B，另列出既有 Module（`ACTIVE`）與還沒有 Module 負責的程式；不修改既有 Module |

| 策略 | 名稱 | 一個 Module 是 | 適合 |
|---|---|---|---|
| `S1` | 依作業 | 一個選單作業或一組緊密相關的畫面 | 移轉、後來導入、多人並行（建議預設） |
| `S2` | 依業務領域 | 一個業務領域的全部作業 | 空專案的小型系統（作業約 10 個以內）、一人開發 |
| `S3` | 依程式結構 | 一個程式套件或目錄 | 沒有選單、畫面或路由可依據，或純後端服務 |

- **推薦**：有畫面入口時推薦 `S1`；只有 API 時推薦 `S3`；空專案推薦 `S1`。工具同時印出三種策略的比較與推薦理由，由 Human 選擇（`plan --strategy`）。
- **S1 分組**：選單上的每個作業一個候選；同目錄、檔名前綴相同的輔助頁（例如 `apply.asp` 與 `apply_save.asp`）併入同一個作業；Legacy 頁面與 Target 的同名 Controller、畫面（去掉 `Controller`／`Service`／`Mapper` 等字尾後同名）併入同一個候選。有選單設定時，不在選單上的頁面列入「未分配」，不自行建立 Module。
- **共用 Module**：被 3 個以上頁面 include 的檔案列為候選 `common`（優先順序 `0`），只是工具函式時由 Human 改列「未分配」。
- **辨識限制**：只依檔名、include、選單與 SQL 字串判斷，不執行程式；資料表名稱只取含 `_`、全大寫或帶 schema 的名稱。辨識不到的框架只依目錄結構建議 `S3`，由 AI 依 Skill 步驟補充並標 `REVIEW_REQUIRED`。不掃描 `node_modules`、`modules/`、`standards/`、`docs/`、測試與建置輸出目錄，也不跟隨 symlink。

### 17.2 `## 模組清單` 欄位

| 欄位 | 必要 | 說明 |
|---|---|---|
| `Module` | 是 | Module ID（`modules/` 下的資料夾名稱，英文小寫、數字與 `-`），地圖內唯一 |
| `名稱` | 是 | 作業或功能名稱（與 `glossary.md` 的標準術語一致） |
| `範圍` | 是 | 負責的程式檔、目錄（結尾 `/`）或萬用字元（`*`、`**`），逗號或頓號分隔，`#` 之後為說明；還沒有程式時寫 `待定` |
| `情境` | 是 | `NEW`、`MIGRATION`、`BASELINE_ADOPTION`、`RETROFIT_VERIFY`；`adf-feature-init` 依此與 `core/invariants.md`「Work Model」填 manifest |
| `優先順序` | 否 | 數字越小越先做；共用 Module 通常為 0 |
| `依賴` | 否 | 預估會使用的其他 Module，逗號分隔；建立後以 `### Module Links` 為準 |
| `依據` | 否 | 選單設定、路由或 `檔案:行號`、需求文件位置 |
| `Status` | 是 | `PLANNED`（尚未建立）、`ACTIVE`（已建立）、`DROPPED`（決定不做，保留該列）；`modules/<id>` 存在時工具一律視為已建立 |

- frontmatter：`status`（`DRAFT`／`APPROVED`）、`strategy`（`S1`～`S3`）、選填 `max_entries`（預設 8）、`max_tables`（預設 6）作為粒度提示的上限。
- 範圍寫法：`legacy/leave/query.asp`（檔案）、`legacy/leave/`（目錄）、`src/**/Leave*.java`（`*` 不跨目錄、`**` 跨目錄）；`#` 之後是說明。同一個程式入口只能屬於一個 Module（`DROPPED` 的列除外）。

### 17.3 `## 未分配` 欄位

| 欄位 | 必要 | 說明 |
|---|---|---|
| `範圍` | 是 | 盤點找到、但還沒有 Module 負責的程式檔、目錄或萬用字元 |
| `原因` | 是 | 為什麼不分配（例如沒有選單入口、只有管理員使用、待確認是否移轉） |
| `處理` | 否 | Human 的決定（不移轉、之後另建 Module、併入某 Module） |

盤點找到但決定不建立 Module 的程式（管理員工具、已停用、不移轉）都要列在這裡，不得默默略過。

### 17.4 檢查代碼

| 代碼 | 等級 | 說明 |
|---|---|---|
| `K-01` | WARN | module-map.md 格式錯誤（找不到表、缺欄位、Module 重複或格式不符、必填空白、值不在允許值內） |
| `K-02` | WARN | modules/ 有這個 Module，但模組地圖沒有列出 |
| `K-03` | INFO | 模組地圖中 PLANNED 的 Module 尚未建立（進度提示） |
| `K-04` | WARN | 盤點到的程式入口沒有任何 Module 負責，也不在「未分配」 |
| `K-05` | WARN | 兩個 Module 的範圍重疊（同一個程式入口由兩個 Module 負責） |
| `K-06` | INFO | 粒度提示：Module 的入口或資料表超過上限（可能過大），或只有一個入口且資料表都與另一個 Module 相同（可能過細） |

- `K-*` 全部**不阻擋結案**，也不計入 `G-01`。`module-check.mjs` 只在專案有 `module-map.md` 且沒有列出本 Module 時回報 `K-02`；其他代碼由 `module-map.mjs check` 報告。
- `K-06` 的「可能過細」只對沒有選單依據的候選提示（選單上的作業是刻意切開的）。

### 17.5 指令與流程

```bash
node <skill-root>/scripts/module-map.mjs scan <project> [--legacy <dir,...>] [--json]            # 唯讀：狀態、技術、入口、推薦策略與候選
node <skill-root>/scripts/module-map.mjs plan <project> [--strategy S1|S2|S3] [--from <作業清單>] [--write]   # 產生 DRAFT 草稿
node <skill-root>/scripts/module-map.mjs check <project> [--json]                                 # 唯讀：K-01～K-06
```

- `--legacy`：指定 Legacy 程式所在的目錄（預設為頂層或第二層名為 `legacy`／`old`／`classic` 的目錄）。
- `--from`：作業清單，每行 `<module-id> <名稱>` 或只有 `<名稱>`（Module ID 先以 `module-NN` 佔位，由 Human 命名）。
- `plan` 預設只印出草稿；`--write` 才寫入，`module-map.md` 已存在時不覆寫，改列出地圖沒有涵蓋的候選。
- exit code：`0` 正常；`1` 格式錯誤（`K-01`）；`2` 參數錯誤或找不到專案；`3` 有需要 Human 確認的提示（`K-02`／`K-04`／`K-05`）。
- **流程**：安裝 ADF 後、建立第一個 Module 前，`adf-feature-init` 執行 `scan` 說明推薦策略與理由，Human 選擇後以 `plan --write` 產生草稿；Human 確認名稱、範圍、情境與優先順序後改為 `APPROVED`。之後建立 Module 時依地圖填 Module ID、名稱與情境（仍由使用者確認）；要建立的 Module 不在地圖時先詢問是否加入。工具與 AI 寫入一律 `DRAFT`。
- 報表依 `module-map.md` 的檔案特徵決定是否重算（10.9）。

## 18. 基準切換：Legacy 基準與 Approved Baseline（v5.14.0 起）

### 18.1 原則

- MIGRATION／RETROFIT_VERIFY 期間，比對基準是**舊程式的行為**（`analysis/legacy-behavior.md` 的 `LB-*` 與 `verification/comparison.md`）。移轉完成並切換上線後，舊程式不再維護，比對基準改為**已核准的新系統**（Approved Baseline、`TC-*`、測試報告與歷史）。本節定義這個「基準權威」何時、由誰、如何切換，以及切換後比對策略的改變。
- 基準權威是 **Module 層**的長期狀態，記在 `manifest.yaml` 的 `module.baseline`（不放 `work_item`，因為每個 Work Item 會重建一次）。一次切換全部與部分切換使用同一套欄位：一次切換用 `baseline-cutover.mjs apply --all`，部分切換逐 Module 執行，沒有專案層旗標。
- 切換**只能由 Human 決定**：`apply` 要求 `--by`（決定者）與 `[y/N]` 確認，只寫 `module.baseline`，不寫 `review.approval`，也不修改其他 Artifact。`module-check.mjs` 只報告事實。
- 切換後的比對策略：

| 階段 | 比對基準 | 流程 |
|---|---|---|
| 移轉中（`LEGACY`／`PENDING`） | 舊程式行為（`LB-*`） | MIGRATION：`legacy_baseline` → `normalization` → `comparison` |
| 切換後（`APPROVED_BASELINE`／`CUTOVER_DONE`） | 已核准的新系統 | CHANGE：回歸驗證，`legacy_baseline`、`normalization`、`comparison` 為 `not_applicable` |

- 切換後 `verification/comparison.md` **凍結**（與 `cutover.ref` 時的內容相同，`B-06`）。發現新舊行為不一致時，一律開新的 `CHANGE`：若是移轉時漏掉的舊行為，在 `work_item.trigger` 引用原本的 `LB-*` 與 `cutover.legacy_ref` 作為證據；不重新開啟 MIGRATION，也不在 `comparison.md` 追加 `MIGRATION_DEFECT`。

### 18.2 `module.baseline` 欄位

| 欄位 | 說明 |
|---|---|
| `authority` | 比對基準的權威：`LEGACY`（以舊程式行為為準，MIGRATION／RETROFIT_VERIFY 流程）或 `APPROVED_BASELINE`（以已核准的新系統為準） |
| `cutover.status` | `NOT_APPLICABLE`（沒有 Legacy，例如 NEW Module）、`PENDING`（尚未切換）、`CUTOVER_DONE`（已切換） |
| `cutover.work_item` | 切換時結案的 MIGRATION／RETROFIT_VERIFY Work Item ID；該 Work Item 的 manifest 仍留在 Module 內，不視為切換後又開移轉（`B-04`） |
| `cutover.decided_by` | 決定切換的 Human（姓名或帳號）；由 `apply --by` 寫入 |
| `cutover.decided_at` | 切換的時間（UTC，`YYYY-MM-DDTHH:MM:SSZ`），由工具寫入 |
| `cutover.ref` | 切換當下新系統的 git commit（沒有版控為 `null`，並在 `note` 說明）；`comparison.md` 以此版本為凍結基準（`B-06`） |
| `cutover.legacy_ref` | 舊程式的 commit 或 tag，日後需要重現舊行為時取回；舊程式不在本專案版控時寫其位置，沒有填 `null` 並在 `note` 說明（`B-03`） |
| `cutover.legacy_disposition` | 舊程式處置：`RETIRED`（已下線或移除）、`KEPT`（保留，例如只讀或其他系統仍在使用）；尚未決定為 `null` |
| `cutover.note` | 切換說明：未涵蓋的高風險 LB 的 Human 決策、舊程式預計下線時間、沒有 `ref`／`legacy_ref` 的原因 |

- 範本（`adf-feature-init/assets/manifest.yaml`）預設為 NEW Module：`authority: APPROVED_BASELINE`、`cutover.status: NOT_APPLICABLE`；MIGRATION Module 建立時改為 `LEGACY`／`PENDING`。
- `authority` 與 `cutover.status` 只有兩種合法組合：`LEGACY` 搭配 `PENDING`；`APPROVED_BASELINE` 搭配 `NOT_APPLICABLE` 或 `CUTOVER_DONE`（`B-05`）。
- **選填欄位**：5.14.0 之前建立、沒有 `module.baseline` 的 Module 照常進行，`M-01` 不提示，`G-18` 為 `NOT_APPLICABLE`；`origin` 為 `MIGRATION` 的舊 Module 要切換時，`apply` 視為 `LEGACY`／`PENDING` 並寫入完整區塊。
- `legacy_ref` 只記錄取回位置，不凍結舊程式的輸出樣本；有稽核或法遵需求時由專案另行保存，並在 `note` 說明位置。

### 18.3 檢查代碼

| 代碼 | 條件 | 等級 |
|---|---|---|
| `B-01` | `module.baseline` 格式錯誤（不是欄位對應、欄位值不在允許值內、decided_at 不是 UTC 時間） | `ERROR` |
| `B-02` | 已切換（CUTOVER_DONE）但缺少 work_item、decided_by、decided_at，或 ref 與 note 都空白 | `ERROR` |
| `B-03` | 已切換但 legacy_ref 與 note 都空白，日後無法取回舊程式的行為 | `WARN` |
| `B-04` | 基準權威已是 APPROVED_BASELINE，卻又開了 MIGRATION 或 RETROFIT_VERIFY 的 Work Item（切換後的差異應走 CHANGE） | `WARN` |
| `B-05` | authority 與 cutover.status 互相矛盾（LEGACY 必須是 PENDING；APPROVED_BASELINE 必須是 NOT_APPLICABLE 或 CUTOVER_DONE） | `ERROR` |
| `B-06` | 切換後 verification/comparison.md 與切換 commit（cutover.ref）的內容不同；切換後比對紀錄凍結，差異請走 CHANGE | `WARN` |

- `B-*` 全部由 `G-18` 判定，**不計入 `G-01`**。`B-06` 需要版控（`--no-git` 時不比對）；切換 commit 或檔案取不到時視為沒有差異。

### 18.4 結案預檢（`G-18`）

| 條件 | 結果 |
|---|---|
| manifest 沒有 `module.baseline`，或 `authority` 是 `APPROVED_BASELINE` 且 `cutover.status` 是 `NOT_APPLICABLE` | `NOT_APPLICABLE` |
| 有 `B-01`、`B-02`、`B-05` | `BLOCKED` |
| 本 Work Item 就是 `cutover.work_item`（切換時結案），且 `G-08` 為 `BLOCKED` | `BLOCKED` |
| 有 `B-03`、`B-04`、`B-06`，或切換時結案的 Work Item 的 `G-08` 為 `HUMAN` | `HUMAN` |
| 其他（尚未切換的 `LEGACY`／`PENDING`，或已切換且資料完整） | `PASS` |

### 18.5 工具（`baseline-cutover.mjs`）

```bash
node <skill-root>/scripts/baseline-cutover.mjs status <project> [--json]                    # 唯讀：各 Module 的基準權威與切換狀態
node <skill-root>/scripts/baseline-cutover.mjs plan <project> (--module <id> | --all) --by <Human> [--legacy-ref <commit|tag>] [--legacy-disposition RETIRED|KEPT] [--note <說明>]
node <skill-root>/scripts/baseline-cutover.mjs apply <project> (--module <id> | --all) --by <Human> [...同 plan] [--yes]
```

- **前置條件**（`plan`／`apply` 逐 Module 檢查）：基準是 `LEGACY`／`PENDING`（沒有 `module.baseline` 且 `origin` 為 `MIGRATION` 視為同樣狀態）；目前 Work Item 是 MIGRATION 或 RETROFIT_VERIFY；`G-08` 為 `PASS` 或 `HUMAN`（`HUMAN` 時必須用 `--note` 寫明 Human 的決策）；有 `--by`；有 `--legacy-ref`，沒有時用 `--note` 說明原因；沒有版控時 `cutover.ref` 為 `null`，也必須有 `--note`。
- `--all` 只處理基準仍是 `LEGACY` 的 Module。**全部通過才寫入，任何一個 Module 不符合前置條件就一個都不寫**；寫入中途失敗時還原已寫入的檔案。`legacy_ref` 無法在本專案版控解析時只提醒（舊程式在其他 repo 時是正常的）。
- 寫入前詢問 `[y/N]`，`--yes` 或 `ADF_YES=1` 略過。`apply` 只改 `manifest.yaml` 的 `module.baseline`（取代既有區塊或接在 `module:` 區塊最後），其餘文字與註解不動。
- exit code：`0` 完成；`1` 前置條件不符或未確認；`2` 參數錯誤或找不到專案。
- 切換在最後一個 MIGRATION／RETROFIT_VERIFY Work Item 結案後、**開下一個 Work Item 之前**執行（該 Work Item 的 manifest 還是目前的 Work Item）。切換紀錄隨 manifest 提交。
- 進度報表（10.10）的「移轉進度」顯示每個 Module 的基準切換狀態，專案加總為「已切換 X／Y」（只計有 Legacy 基準的 Module）；Excel「移轉進度」工作表另列基準權威、切換狀態、切換時間、`legacy_ref` 與處置。
