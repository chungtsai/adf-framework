# 提案：測試報告與證據檔只保留目前 Work Item，基準切換時封存舊佐證

> 狀態：已實作，納入 v5.12.0；正式規格見 `core/module-format.md` 12.7。工具為新的 `test-archive.mjs`（`test-report.mjs` 維持不執行外部指令），其餘依第 6 節的決定。

## 1. 問題

- 現行規格（`core/module-format.md` 12.1、`adf-new-test` 禁止事項、`adf-feature-init` 第 36 行）要求**每個 Work Item 一份測試報告並永久保留**：`verification/test-report-<work_item.id>.md` 與 `verification/evidence/<work_item.id>/`（log、截圖、PDF 報告），後續 `CHANGE` 不得刪除或改寫。
- Module 每做一次 `CHANGE` 就多一組報告與證據；E2E 截圖與 log 是二進位或大檔，長期累積會讓 Module 資料夾越來越大、`verification/` 難以閱讀，報表檔案清單（`report.mjs` 的 `moduleReport`）也逐次變長。
- 實際上**工具只檢查目前 Work Item 的報告**（`testReportChecks` 以 `reportFileFor(work_item.id)` 取檔；`alm-mapping.mjs` 的 `testResults` 也只讀本次報告，沒有時退回 `traceability.md`）。舊報告與舊證據對任何檢查都沒有作用，只是留存。

## 2. 先講清楚：刪除只會讓工作目錄變小，`.git` 不會變小

舊佐證已提交到 git，從工作目錄刪除後仍存在歷史中，所以「可以從 git 取回」成立；但 **clone 下來的 `.git` 大小不會因此減少**，歷史裡的二進位檔一直都在。

| 目標 | 本提案（封存＝從工作目錄刪除） | 另需的做法 |
|---|---|---|
| Module 資料夾、`verification/` 只看到目前的結果 | ✅ 解決 | — |
| checkout／工作目錄大小、IDE 搜尋、AI 讀檔量 | ✅ 解決 | — |
| clone 下載量與 `.git` 大小 | ❌ 不解決 | Git LFS（`.gitattributes` 把 `modules/**/verification/evidence/**` 交給 LFS），或使用 `git clone --filter=blob:none`（partial clone） |

建議：本提案先做工作目錄封存；`.git` 大小在文件中提供 Git LFS 的建議設定（選用，ADF 不強制，因為需要 LFS 伺服器支援），另加大檔提醒（見 4.5）從源頭控制。

## 3. 設計原則

1. **工作目錄只保留目前 Work Item 的測試報告與證據檔**；前一個 Work Item 的在「基準切換」時封存。
2. **基準切換＝建立新的 Work Item 並寫入 `work_item.base_ref`**（`adf-feature-init`）。此時 `base_ref` 這個 commit 一定包含前一個 Work Item 的報告與證據，取回位置明確。
3. **封存＝刪除＋留下索引**：刪除前驗證每個檔案在 `base_ref` 中存在且內容相同（blob hash 一致），任何一個不符就整批停止、不刪除。索引記錄取回所需的 commit。
4. **沒有版控不封存**：無法保證取回，一律保留（`NOT_APPLICABLE`）。
5. **不影響結案判定**：封存相關檢查全部不阻擋（`INFO`／`WARN`），`G-14` 規則不變。

## 4. 設計

### 4.1 封存時機與流程

```
前一個 Work Item 結案（adf-development-complete）
   └─ 報告與證據已提交（結案前提醒 commit；未提交時封存會拒絕）
新 Work Item 開始（adf-feature-init）
   1. 工作目錄 clean → base_ref = git rev-parse HEAD
   2. test-report.mjs archive <project> --module modules/<id>          （先 --dry-run 列出要刪的檔案與大小給使用者看）
        ├─ 找出 verification/test-report-*.md 與 verification/evidence/* 中「不是本次 work_item.id」的項目
        ├─ 逐檔確認：在 base_ref 中存在、blob hash 與工作目錄相同、不是 symlink、在 Module 內
        ├─ 任何一檔不符 → 全部不刪，回報原因（exit 1）
        └─ 全部符合 → 在 verification/test-history.md 追加一列，再刪除檔案
   3. 使用者確認後與 manifest 變更一起 commit
```

`--yes` 以外一律先詢問（與安裝腳本 `[y/N]` 慣例一致）；AI 執行時必須先跑 `--dry-run` 把清單給使用者看。

### 4.2 封存索引 `verification/test-history.md`

純文字、永久保留（每列約一百多 bytes，不會造成負擔）。不是核准 Artifact，不需要 Status、不經 Human Gate，只由工具寫入。

| 欄位 | 內容 |
|---|---|
| `Work Item` | 被封存的 Work Item ID |
| `測試結論` | 該報告「測試摘要」的 `測試結論`（`PASS`／`FAIL`／`BLOCKED`） |
| `測試版本（Commit）` | 該報告記錄的測試 commit（原樣抄錄） |
| `封存 Commit` | 檔案最後存在的 commit（＝新 Work Item 的 `base_ref`），取回用 |
| `檔案` | 報告路徑與證據資料夾，例如 `verification/test-report-WI-012.md`、`verification/evidence/WI-012/`（N 個檔案，X MB） |
| `封存時間` | `YYYY-MM-DD HH:mm` |

### 4.3 取回

```bash
node <skill-root>/scripts/test-report.mjs history <project> --module modules/<id>                 # 列出封存紀錄
node <skill-root>/scripts/test-report.mjs restore <project> --module modules/<id> --work-item WI-012 [--to <dir>]
```

- 預設取回到**專案外**的暫存資料夾（`os.tmpdir()`），印出路徑；避免取回後又出現在 `verification/` 觸發 `T-13`、或被誤當成本次證據。
- 等同 `git archive <封存 Commit> <路徑> | tar -x -C <dir>`，使用者也可以直接用 git 指令取回，工具不是唯一途徑。

### 4.4 檢查代碼（新增，不阻擋）

| 代碼 | 條件 | 等級 |
|---|---|---|
| `T-13` | 工作目錄仍有不是本次 Work Item 的測試報告或證據資料夾（建議以 `archive` 封存） | `INFO` |
| `T-14` | `test-history.md` 的封存 Commit 找不到，或該 commit 中沒有記錄的檔案（無法取回） | `WARN` |

`T-13`／`T-14` 不併入 `G-14`（`G-14` 仍只看 `ERROR`）。既有專案升級後只會看到 `T-13` 提示，不會被擋。

### 4.5 大檔提醒（選用，建議一起做）

`T-15`（`INFO`）：單一證據檔超過門檻（例如 5 MB），提醒壓縮截圖、裁切 log，或改存外部（CI artifact）並在報告中記錄連結。門檻寫在 `test-report.mjs` 單一常數。

### 4.6 舊報告的連結

`traceability.md` 的 `Evidence` 欄可能指向 `verification/test-report-<舊 WI>.md#TR-*`。現行 `module-check` 不驗證該欄位的路徑是否存在（`R-08` 只看 `specification.md`），封存後不會出錯，但連結會失效。規格補充：指向已封存報告時以 `test-history.md` 為準（Work Item ＋ 封存 Commit 即可取回），新寫的 Evidence 可用 `test-report-WI-012.md#TR-003@<commit>`。不另加檢查。

## 5. 影響範圍

### 5.1 必改

| 位置 | 變更 |
|---|---|
| `skills/adf-project-install/scripts/test-report.mjs` | 新增 CLI：`archive [--dry-run] [--yes]`、`history`、`restore`；新增 `T-13`／`T-14`（`T-15` 選用）並加到 `T_CODES`；git 呼叫一律 `windowsHide: true`（validate 檢查）；可接受 `run-cache.mjs` 的 `cache`（只用於檢查，不用於 `archive`） |
| `skills/adf-project-install/references/core-module-format.md` | 12.1 原則「每個 Work Item 一份、納管保留」改為「工作目錄只保留目前 Work Item，基準切換時封存」；12.5 表加 `T-13`～`T-15`（validate 比對 `T_CODES`）；新增 12.7 封存與取回；4.6 的 Evidence 寫法 |
| `skills/adf-project-install/references/core-invariants.md` | 第 42 行 Artifact 表「每個 Work Item 一份」改為「目前 Work Item 一份，舊的封存於 git」；增列 `verification/test-history.md` |
| `skills/adf-feature-init/SKILL.md` | 第 36 行「前一個 Work Item 的…測試報告皆保留…不得刪除」改為：寫入 `base_ref` 後執行 `archive --dry-run` → 使用者確認 → `archive`；驗收清單 `acceptance-*.md` 是否一併處理見決策點 2 |
| `skills/adf-new-test/SKILL.md` | 輸入表與禁止事項（第 26、56 行）：仍不得刪改**本次** Work Item 的報告與失敗 `TR-*` 列；舊 Work Item 的報告由 `archive` 處理，不得手動刪除 |
| `skills/adf-development-complete/SKILL.md` | Test Report Gate 補一條：結案前報告與證據必須已 commit（否則下次基準切換無法封存） |
| `tests/test-report.test.mjs` | 新增：dry-run 不刪檔、未提交／內容不同時整批拒絕、無版控不封存、封存後索引正確、restore 內容與原檔逐位元組相同、`T-13`／`T-14` |
| 版本號（新功能 → v5.12.0） | `package.json`、`resources.json`、38 支 `release.json`、四支安裝／更新腳本預設版本、README、`docs/releases/5.12.md`、`docs/upgrades/5.11-to-5.12.md` |
| 網站 `docs/workbench/index.html` ＋ `npm run sync-site` | `files`（`test-history.md`、證據保留說明）、`checkpoints`（執行與比對）、`terms`（封存）、`scenarios`／`verificationGuides` 中「CHANGE 開始」的步驟、「這一版新增」與「版本紀錄」；改完以 Playwright 桌面與 390px 檢查 |

### 5.2 建議改（小）

| 位置 | 變更 |
|---|---|
| `skills/adf-project-install/scripts/report.mjs` | `moduleReport` 的檔案清單目前列出所有 `test-report-*.md`；封存後自然只剩本次。可另讀 `test-history.md` 顯示「已封存 WI-xxx（commit）」列，方便知道去哪取回 |
| `skills/adf-traceability-check/SKILL.md`、`assets/traceability.md` | Evidence 指向舊報告的寫法（4.6） |
| `skills/adf-new-test/assets/test-report.md` | 證據檔說明加一句大小建議（配合 `T-15`） |
| `docs/distribution.md` 或 README | Git LFS 選用設定範例（2 節） |

### 5.3 不受影響（已確認）

| 位置 | 原因 |
|---|---|
| `module-check.mjs` 的 `T-01`～`T-12`、`G-14` | 只讀本次 Work Item 的報告與其證據 |
| `alm-mapping.mjs`（`A-05`、`testResults`） | 只讀本次報告，沒有時退回 `traceability.md`；`moduleAt` 呼叫時本來就傳 `testReport: false` |
| `report-cache.mjs` | Module 資料夾的檔案時間已是特徵，刪檔或新增 `test-history.md` 會自然重算；不需新增特徵 |
| `.adf/reports/snapshots/` | 已有自動保留最新 10 份的機制，與本提案無關 |
| `hooks.md`、`guidance.md`、`decisions/<wi>.md`、`glossary.md` | 純文字、量小，不在本次範圍 |
| `project.mjs`（安裝／移轉）、`install.*`／`update.*` | 不涉及 Module 內容 |

### 5.4 外部同步

- **ALM-Desktop**：上傳執行紀錄時附加的證據檔來自本次報告。若 Module 已切換基準才上傳舊 Work Item 的執行紀錄，附件會找不到 → ALM-Desktop 需在基準切換前上傳，或改用 `git show <封存 Commit>:<路徑>` 讀檔。需與 ALM-Desktop 同步說明。

### 5.5 既有專案的升級

- 升級後不自動刪除任何東西；既有的舊報告只出現 `T-13` 提示。
- 升級 SOP 提供一次性整理：對每個 Module 執行 `archive --dry-run` 確認後 `archive`（以目前 `base_ref` 為封存 Commit；舊報告若從未提交則拒絕，維持原狀）。

## 6. 決定（已確認）

採用封存機制（不是直接刪除），其餘依建議：1-A 報告與證據都封存；2 驗收清單不動；3-A 建立 Work Item 時預覽並詢問；4 `T-15` 門檻 5 MB；5 v5.12.0。下列為當時的選項。


1. **舊的測試報告 `.md` 要不要一起刪？**
   - A（建議）：報告與證據都封存，工作目錄只剩本次；`test-history.md` 保留結論與取回位置。符合「只保留最新結果」。
   - B：只封存 `evidence/`（佔空間的部分），報告 `.md` 留著（每份幾 KB），`traceability.md` 的連結不會失效。
2. **驗收清單 `acceptance-<wi>.md` 是否比照？** 量小，建議先不動，只處理測試報告與證據。
3. **封存要自動還是手動？**
   - A（建議）：`adf-feature-init` 建立 Work Item 時一律 `--dry-run` 後詢問使用者，同意才封存。
   - B：只提供工具與 `T-13` 提示，由使用者自行決定何時執行。
4. **大檔提醒 `T-15` 要不要一起做？門檻多少？**（建議 5 MB）
5. **版本**：作為 v5.12.0 新功能發布（先打 `v5.12.0-beta.1` 驗收）。

## 7. 工作量估計

- `test-report.mjs`（封存／取回／檢查）與測試：主要工作，約 300～400 行程式加測試。
- 規格與 Skill 文字（core 2 份、Skill 3～5 支）：中。
- 升版、release notes、升級 SOP、網站與 sync-site、Playwright 檢查：依慣例固定成本。
