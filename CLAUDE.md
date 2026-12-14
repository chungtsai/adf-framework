# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 這個 repository 是什麼

ADF（AI Development Framework）是一組 38 支專案層級 Skill（`skills/adf-*/SKILL.md`），使用者以 `npx skills add https://github.com/chungtsai/adf-framework/tree/<tag>` 從**正式 tag** 安裝到自己的專案（`.claude/skills/` 或 `.agents/skills/`）。本 repo 沒有可建置的應用程式；主要產物是 Skill 文字、共用規範、安裝／更新腳本與操作台網站。

語言政策：人看的內容用繁體中文；Skill ID、檔名、YAML/JSON key、`NEW/CHANGE/MIGRATION`、Intent、Status、`REQ-*`／`BR-*`／`FS-*`／`TC-*`／`AC-*`／`DEV-*`／`MIG-*` 等識別碼與程式碼維持英文。

## 指令

```bash
npm run validate          # = node scripts/validate.js，結構與單一來源檢查（CI 必跑）
npm test                  # = node --test tests/*.test.mjs（CI 必跑）
node --test tests/update.test.mjs                          # 單一測試檔
node --test --test-name-pattern="rolls back" tests/update.test.mjs   # 單一測試案例
```

不需要 `npm install`（無相依套件，Node >= 18，ESM）。`install`／`update` 測試以假的 `npx` stub 離線執行，需要 bash；Windows 上會 skip。`.ps1` 只有靜態檢查（不得在 native 指令參數中夾帶雙引號，Windows PowerShell 5.1 會剝掉）。

## 架構重點

### 單一來源（Single Source）
- `skills/adf-project-install/references/resources.json` 是所有官方資源的登錄表：resource key（`core/*`、`review/*`、`template/*`、`standard/*`）→ 唯一 owner Skill 與路徑。範本放在 owner Skill 的 `assets/`，共用規範放在 `adf-project-install/references/`。
- 共用規範只寫在 `core-invariants.md`（`core/invariants.md`）與 `runtime-compat.md`（`core/runtime-compat.md`）。其他 Skill **不可複製**，只能保留 `core/skill-contract.md` 裡定義的固定 `## 共用規範` 區塊（逐字一致）。
- `scripts/validate.js` 強制：剛好 38 支且與 `references/skills.json` 一致、frontmatter 的 `name` 等於目錄名、每支 `references/release.json` 版本等於 `resources.json.version`、共用區塊逐字一致、不得重新出現已退役章節（「ADF 共通不變條件」等）、同一行（≥20 字）出現在 3 支以上 Skill 即失敗（應移到 `core/invariants.md`）、SKILL.md 引用的 resource key 必須存在、每個資源只有一個 owner、`adf-report` 必須有 `disable-model-invocation: true` 且 `adf-ask` 只能以 `--json` 執行 `report.mjs`、Skill 腳本（`skills/*/scripts/`）的每個子程序呼叫（`spawn`／`spawnSync` 等）都要在同一行設定 `windowsHide: true`（Windows 上不彈出主控台視窗）。
- 新寫或改寫 Skill 依 `core/skill-contract.md` 的操作契約格式（目的、共用規範、輸入、步驟、輸出、完成條件、禁止事項、範例）；`adf-backend-development` 是完整範例。

### 安裝與移轉工具
- `skills/adf-project-install/scripts/project.mjs`：`CHECK` / `PLAN` / `APPLY` / `VERIFY` / `RESTORE` / `resolve`。它在**使用者專案**中執行，從專案的 Skill 目錄解析資源（不回退全域、拒絕 symlink 逃逸），並要求 `skills-lock.json` 每支 Skill 的 `ref` 等於 `v<resources.json.version>` 或同版號測試版 `-beta.N`／`-rc.N`（38 支一致）。`.adf/project.yaml` 的 `tool_version` 必須在 `resources.json.compatible_tool_versions` 內。由 `tests/migration.test.mjs` 涵蓋。
- `scripts/install.sh` / `install.ps1`：全新專案一鍵安裝（npx → 逐檔比對 → PLAN → APPLY → VERIFY）；偵測到已安裝（`.adf/migration.json`）時轉交 `update.*`，有舊版痕跡則在寫入前停止。
- `scripts/update.sh` / `update.ps1`：一鍵更新（更新前 VERIFY → 相容性檢查 → 專案外備份 → npx 重裝 → 逐檔比對 → VERIFY，失敗自動還原）。
- `--version`／`-Version` 只接受 `vX.Y.Z`、`vX.Y.Z-beta.N`、`vX.Y.Z-rc.N`；測試版與正式版內容版本相同，`project.mjs` 的 `isSupportedRef` 接受同版號的測試版 `ref`（38 支必須一致），`update.*` 以 `skills-lock.json` 的 `ref` 判斷「已是最新」。發布流程：分支升版 → 打 `-beta.N` 驗收 → 合併 `main` → 打正式 tag（`docs/distribution.md`「測試版與正式發布」）。
- 兩組腳本寫入前都要詢問 `[y/N]`，`--yes` / `-Yes` / `ADF_YES=1` 略過。sh 與 ps1 必須保持行為一致。
- `scripts/standards.sh` / `standards.ps1`：起始規範一鍵勾選安裝。下載 `ADF_REF`（預設 main）的原始檔，執行其中的 `project.mjs STANDARDS <project> [ids] --status DRAFT|APPROVED`，把 `references/standard-packs.json` 選定 pack 的 `standard/*` 資源寫入專案 `standards/`（只新增、同路徑或同 ID 略過）。`STANDARDS` 從工具自己的 Skill 樹讀規範（repo 與安裝後目錄結構相同），不經過專案的 `resolve`；需專案已有 `.adf/migration.json`。pack 有 `category`：`recommended`（預設安裝，以 `--exclude` 排除）或 `optional`（以 `--add` 加入），建議項目必須排在選填項目前面（編號即清單順序，validate 會檢查）；選擇邏輯集中在 `project.mjs` 的 `standardsSelect`（`--recommended`／`--exclude`／`--add`／`--select`，`--dry-run` 只預覽），sh 與 ps1 不自行解析編號。新增 pack 時，規範檔需有 frontmatter `id` 與 `status: DRAFT`（validate 會檢查），並同步網站「專案規範安裝」與 README 表格。由 `tests/standards.test.mjs` 涵蓋。
- `skills/adf-project-install/scripts/module-check.mjs`（v5.6.0 引入，v5.7.0 起正式納入強制流程）：Module 檢查工具，在使用者專案執行 `node <Skill 目錄>/adf-project-install/scripts/module-check.mjs <module-dir> [--gate] [--json]`。不修改 Artifact、不判定核准。內容包括格式、SQL／Secret（L-*）、manifest 結構（M-*）、連結與版控差異（R-*）、覆蓋率，`--gate` 另做強制結案預檢（G-01～G-14）。規則登錄於單一來源 `core/module-format.md`（`skills/adf-project-install/references/core-module-format.md`），改規則時同步工具與測試。manifest 欄位清單直接讀 `adf-feature-init/assets/manifest.yaml`，不另抄。由 `tests/module-check.test.mjs` 涵蓋。
- `skills/adf-project-install/scripts/test-report.mjs`：測試報告紀錄與 E2E 必要檢核。解析 Module `verification/test-report-<work_item.id>.md` 的「測試摘要」、「測試執行紀錄」（`TR-*`）與「證據檔案清單」，`testReportChecks` 供 `module-check.mjs` 做 `T-01～T-12`（缺少報告、格式或佔位字錯誤、禁止以編譯／建置／Lint 成功充當測試通過、產品功能 E2E 必要測試、與 `test-cases.md`／`traceability.md` 一致性，以及 log／圖片／報告檔案實體存在、格式防偽裝與內容說明檢核）並獨立判定 `G-14`（純技術非 UI 模組不適用 E2E 時標示 `HUMAN` 交 Human 確認）。欄位與代碼只定義在 `REPORT_META_FIELDS`／`REPORT_RUN_FIELDS`／`REPORT_EVIDENCE_FIELDS`／`T_CODES`，`core/module-format.md` 12.2～12.5 表與 `adf-new-test/assets/test-report.md` 範本由 validate 比對。由 `tests/test-report.test.mjs` 涵蓋。
- `skills/adf-project-install/scripts/alm-mapping.mjs`（v5.9.0）：ALM 對照表（選用）。讀 Module 的 `verification/alm-mapping.md`（由外部上傳工具 ALM-Desktop 維護，不是核准 Artifact），供 `module-check.mjs` 做 `A-01～A-06`（全部不阻擋結案）：依每列的 Commit 以 `moduleAt` 取出當時的 Module 比對上傳後的修改、未上傳、對照到已刪除的 ID、執行結果與上傳的執行紀錄不同。TC 執行結果的規則只寫在 `testResults`（本次測試報告的 `TR-*`，沒有時 `traceability.md`），ALM-Desktop 的 `adf_alm.py` 依同一條規則實作，改規則時兩邊同步。ALM 的測試名稱與設計步驟來自 TC 的 `名稱`／`Steps` 欄（`module-check.mjs` 的 `TC_NAME_COLS` 與 `adf_alm.py` 的 `TC_COLS["title"]` 別名要一致；缺少時 `L-15`／`L-16` WARN）。`A_CODES` 與 `core/module-format.md` 13.4 表由 validate 比對。由 `tests/module-check.test.mjs` 涵蓋。
- `skills/adf-project-install/scripts/hooks.mjs`（v5.8.0）：專案自訂 Hook。讀專案 `standards/hooks.md`（`APPROVED` 才生效），`run --at <before|after:階段>` 執行專案腳本（`.mjs`／`.bat`／`.ps1`／`.sh`，不經 shell 字串、選不到可執行的指令即 `ERROR`）並寫入 Module 的 `verification/hooks.md`；`record` 記錄流程型 Hook；`sample` 安裝範例（預設不安裝，須指定，一律 `DRAFT` 且停用）。`module-check.mjs` 匯入它做 `H-01～H-12` 與 `G-13`，`--gate` 時會重新執行必要的指令型 Hook（`module-check` 唯一會執行程式並寫檔的情況）。插入點清單（`STAGES`）與 `core/module-format.md` 8.2 表由 validate 比對；範例在 `adf-project-install/assets/hooks/`（validate 檢查 `DRAFT`、全部停用、`.bat` 只含 ASCII）。由 `tests/hooks.test.mjs` 涵蓋。
- `skills/adf-project-install/scripts/standards-impact.mjs`（v5.8.0）：規範漂移與影響分析。`readStandards` 讀專案 `standards/` 規範 frontmatter（`id`、`version`、`status`、`change_policy`、選填 `applies`；`DEV-*` 預設適用全部 Work Type、`MIG-*` 只適用 MIGRATION），`standardsChecks` 供 `module-check.mjs` 做 `S-01～S-09`（未評估、版本落差、比對報告套用的 MIG 過期等）並併入 `G-12`／`G-08`；`NEW_WORK_ONLY` 以 `base_ref` 時的規範判斷。CLI 列出規範對 `modules/*` 的影響，`--write` 產生 `standards/impact/<ID>-<version>.md`（只新增）。`S_CODES` 與 `core/module-format.md` 9.3 表、官方規範範例 frontmatter、pack `applies` 由 validate 比對。由 `tests/standards-impact.test.mjs` 涵蓋。
- `skills/adf-project-install/scripts/report.mjs`（v5.8.0）：進度報表，資料與畫面分開。`buildReport` 匯入 `module-check.mjs` 的 `checkModule`（`gate: true, rerunHooks: false`，不重新執行 Hook）計算資料（`tool: adf-report`，format 2）；快照存專案 `.adf/reports/snapshots/<UTC 時間>.json`（提交到 git、內容沒變不新增、自動保留最新 10 份沒有標籤的，不另存索引檔）。畫面是固定檔 `adf-project-install/assets/report/viewer.html`（純 HTML/JS、無外部資源），由 `renderViewer` 注入啟動資料與 `compareReports`（自足函式，比較邏輯的單一來源，不可引用外部變數）。預設指令在背景啟動只綁 `127.0.0.1` 的本機伺服器（一次性 token、Host／Origin 檢查、不使用常用服務埠、閒置 30 分鐘結束、狀態檔在系統暫存；沿用前比對程式識別 `CODE_ID`，與目前安裝的不同就結束舊伺服器重新啟動），網頁上「更新資料」建立快照；另有 `serve`／`snapshot`／`list`／`prune`／`--out`（離線單檔）／`--xlsx`（Excel）／`--json`。追溯圖資料 `traceGraph` 讀 `checkModule` 的 `rowsBy`（不輸出的屬性）；`traceIndex`、`moduleGraph`、`reportSheets`、`xlsxBytes`（不需外部套件的 .xlsx 寫入）與 `compareReports` 一樣由 `renderViewer` 注入畫面，必須自足（只能引用彼此與內建物件）。規格在 `core/module-format.md` 第 10 節，由 `adf-report`（只開網頁、不建立資料；frontmatter `disable-model-invocation: true`，只在使用者輸入 `/adf-report` 時執行）、`adf-ask`（只用 `--json`，不開網頁）、`adf-development-complete`（建立「結案」標籤資料）引用。由 `tests/report.test.mjs` 涵蓋；改畫面後用 Playwright 在桌面與 390px 寬度檢查。
- `skills/adf-project-install/scripts/run-cache.mjs`、`report-cache.mjs`（v5.9.0）：報表產生速度，規格在 `core/module-format.md` 10.9。`run-cache.mjs` 是單次執行的共用快取（`git()` 同一查詢只執行一次、同 repo 沿用 top、`prefetchShow` 以 `git cat-file --batch` 批次讀檔、`memo()`），`module-check`／`standards-impact`／`hooks`／`module-links` 接受選填 `cache`（沒有傳入時行為不變）；只用於不寫檔的流程，`--gate` 重新執行 Hook 時不得傳入。`report-cache.mjs` 依輸入特徵（Module 資料夾檔案時間、關聯目標與指向自己的關聯、`module-check` 以 `track` 回報查看過的 Module 外證據檔、`standards/`、`CODE_ID`、版控 tree，Hook 生效時加 `HEAD`／`git status`）沿用 `.adf/reports/cache/modules.json` 的 Module 結果（`buildReport` 的 `reuse`：`true` 讀寫、`'read'` 只讀、`'refresh'` 全部重算並寫回；網頁「完整重算」與有標籤的 snapshot 用 `'refresh'`）。`module-check.mjs --gate --no-rerun-hooks` 是不執行 Hook、不寫檔的唯讀預檢（`adf-ask` 使用）。`test-report.mjs` 的 `evidenceFsCache` 在一份報告內共用證據檔的 realpath／lstat／格式判斷。新增 Module 結果的輸入來源時要同步加入特徵；`tests/report-cache.test.mjs` 以「增量結果與完整重算逐位元組相同」驗證。
- `skills/adf-project-install/scripts/module-links.mjs`（v5.9.0）：模組關聯。解析 Module `design/design.md` 的 `### Module Links`（使用其他 Module 的功能；只由使用的一方記錄）與選填 `### Entry Points`（開放的功能與參數），`linkChecks` 供 `module-check.mjs` 做 `X-01～X-11`（ERROR 併入 `G-01`；`PENDING`＝目標尚未移轉，併入 `G-05` 為 `HUMAN`；其他 Module 的 ID 以 `checkModule(..., {links: false, ...})` 取得避免遞迴）。欄位與代碼只定義在 `LINK_FIELDS`／`ENTRY_FIELDS`／`X_CODES`，`core/module-format.md` 11.2～11.4 表與 Design 範本表頭由 validate 比對。`report.mjs` 讀它產生 `modules[].links`，`moduleGraph`（自足函式，注入畫面）產生「模組關聯」頁與 Excel。由 `tests/module-links.test.mjs` 涵蓋。
- `skills/adf-tech/scripts/open.mjs`（v5.9.0）：以系統預設瀏覽器開啟 `adf-tech/assets/site/` 的本地教學網站（`--page index|flows`、`--no-open`／`ADF_NO_OPEN`／`CI` 只印 `file://` 網址；不經 shell、不連 GitHub、不寫檔）。`adf-tech` 與 `adf-report` 一樣 `disable-model-invocation: true`。由 `tests/tech.test.mjs` 涵蓋。
- `skills/adf-project-install/scripts/rule-inventory.mjs`（v5.9.0）：規則自動化與標準盤點工具（完全唯讀）。匯入 `standards-impact.mjs`（`readStandards`、`STD_ID`）、`hooks.mjs`（`loadHooks`、`commandFor`、`launcher`、`safeInside`）與 `module-check.mjs`（`tables`、`parseYaml`），輸出規範覆蓋矩陣（`ENFORCED`／`PARTIAL`／`UNCOVERED`）、跨 Module 規則索引與關鍵詞分桶、技術棧與 CI `--gate`／`CODEOWNERS` 缺口（`--json`，`tool: adf-rule-inventory`，format 1），供 `adf-rule-automation` 使用。規格在 `core/module-format.md` 8.7，由 `tests/rule-inventory.test.mjs` 涵蓋。
- `skills/adf-project-install/scripts/autopilot.mjs`、`decisions.mjs`（v5.9.0）：自動駕駛（`adf-autopilot`）。`autopilot.mjs` 是調度狀態機（`start`／`status`／`next`／`handoff`／`decide`／`record`／`packet`／`apply-review`），任務、交接檔與審查包在專案 `.adf/autopilot/runs/<run>/`（`plan.json` 只由工具寫入），只改 manifest 的 `status.*`（`provisional`／`done`／`pending`）與 Module 的 `decisions/<work_item.id>.md`。`decisions.mjs` 讀寫決策紀錄（`DEC-*`），由 `module-check.mjs` 匯入做 `P-01～P-05` 與 `G-15`；欄位與代碼只定義在 `DEC_FIELDS`／`P_CODES`，`core/module-format.md` 14.3／14.4 表與範本 `adf-autopilot/assets/decisions.md` 表頭由 validate 比對；policy 預設值直接讀 `adf-autopilot/assets/policy.yaml`。決策分級（D0～D4）與自動升級規則只寫在第 14 節與 `decide`。由 `tests/autopilot.test.mjs` 涵蓋。
- `skills/adf-project-install/scripts/glossary.mjs`（v5.9.0）：專案通用語言。讀專案根目錄 `glossary.md`（跨 Module 的術語表與每個 Work Item 的變更紀錄；範本 `adf-feature-init/assets/glossary.md`），`glossaryChecks` 供 `module-check.mjs` 做 `U-01～U-06` 與 `G-16`（沒有本次變更紀錄 `BLOCKED`、本次術語仍 `DRAFT` 為 `HUMAN`、沒有 `glossary.md` 為 `NOT_APPLICABLE`）；CLI 列出 Module 適用的術語（分析前預讀）與 `init`。欄位與代碼只定義在 `TERM_FIELDS`／`CHANGE_FIELDS`／`U_CODES`，`core/module-format.md` 15.2～15.4 表與範本表頭由 validate 比對；`report-cache.mjs` 的全域特徵含 `glossary.md`。由 `tests/glossary.test.mjs` 涵蓋。
- `skills/adf-project-install/scripts/guidance.mjs`（v5.10.0）：專案導引。讀專案 `standards/guidance.md`（`APPROVED` 才生效）與 `standards/guidance/*.md`，導引只能插在 `before:<階段>`（階段沿用 `hooks.mjs` 的 `STAGES`；`positions()` 延遲計算，因為 `hooks.mjs`／`module-check.mjs` 互相匯入）。`list` 供 Skill 進入階段前讀取、`record` 把「逐項回應」寫入 Module 的 `verification/guidance.md`（內容雜湊由工具計算）、`sample` 安裝範例（預設不安裝，一律 `DRAFT` 且停用）。`guidanceChecks` 供 `module-check.mjs` 做 `I-01～I-08` 與 `G-17`（缺少回應只交 Human、不阻擋；`I-*` 不計入 `G-01`）；有快取時 `base_ref` 的 `hooks.md`／`guidance.md` 由 `gitChecks` 一併預讀。欄位與代碼只定義在 `GUIDE_FIELDS`／`RECORD_FIELDS`／`I_CODES`／`STAGE_SKILLS`，`core/module-format.md` 第 16 節表、8.2 的 Skill 欄與範例由 validate 比對；規範與導引的判斷（16.7）由 `adf-standard-authoring` 負責。`rule-inventory.mjs` 列出升格候選。由 `tests/guidance.test.mjs` 涵蓋。
- `scripts/init.js`、`doctor.js` 僅為唯讀相容入口，不是安裝器。

### 版本號出現的位置（升版時全部要改）
`package.json`、`resources.json`（`version`，必要時 `compatible_tool_versions`）、38 支 `skills/*/references/release.json`、四支安裝／更新腳本的預設 `v<版本>`、README、`docs/releases/<版本>.md`、`docs/upgrades/` SOP，以及操作台網站。

## 異動需同步更新網站

`docs/workbench/index.html` 是公開的 GitHub Pages 操作台（純 HTML/CSS/JS 單檔，無建置；推到 `main` 且路徑在 `docs/workbench/**` 時由 `.github/workflows/pages.yml` 自動發布）。網站內容是手寫的資料，不會自動跟著 repo 變，**任何影響使用者的異動都必須在同一個變更中同步更新網站**，包括：

- 版本號或正式 tag（頁首、`<meta description>`、頁尾來源連結、規則提問範本、`skills-lock.json` ref 說明、「vX 改了什麼」區塊）。
- 安裝／更新指令、腳本參數、提示訊息或流程步驟（「一鍵安裝與更新」的 `installModes`、「常見狀況」、「手動安裝（進階）」指令）。
- 起始規範 pack 或規範內容（「專案規範安裝」的 `standardPacks`）。
- Skill 新增、改名、職責或流程變動（`scenarios`、`verificationGuides`、`prompts` 提示詞範例、`pbTypes` 提示詞產生器）。
- Work Type、Intent、Status、差異分類、ID 前綴等術語（`terms`、`checkpoints`、「容易混淆的用途」）。
- Module 文件、資源路徑或 `resources.json` 變動（`files` 檔案說明）。

`adf-tech` Skill 以瀏覽器開啟網站的本地副本 `skills/adf-tech/assets/site/`（`index.html`、`flows.html`），讓使用者不連 GitHub 也能看與安裝版本相同的內容；**修改 `docs/workbench/` 後必須執行 `npm run sync-site`**（validate 檢查兩邊逐位元組一致，且網頁不可載入外部資源）。更新網站後一併檢查 `docs/workbench/README.md` 的版本描述；若 `docs/releases/<版本>.md` 記載「網站待更新」，同步移除。網站會公開，不可放入專案機密。修改後用 Playwright 在桌面與手機寬度（約 390px）開啟頁面，確認沒有 console error 與橫向捲動，並點過各個 view。
