# ADF — AI Development Framework v5.21

> **語言政策：人看的內容使用繁體中文；機器識別碼與程式代碼維持英文。**

ADF 的目的不是讓 AI 單純寫得更快，而是把「相信 AI」轉成「相信可驗證的證據」。透過分析、規格、標準、設計、開發、測試、比對、Traceability 與 Human Gate，降低 AI 誤解需求與 Legacy 行為的風險。

## v5.21.1 重點

- **自動化測試放進專案的測試套件**：共用規範明定單元、整合、API、E2E、回歸測試寫進專案既有的測試目錄與測試指令；Module 的 `verification/` 只放案例、報告與證據。
- **每支 Skill 都寫明產出位置**：39 支 Skill 補齊「輸出」路徑，路徑表新增現況分析、行為盤點、安全分析、Prototype、比對結果等位置。
- 先前 AI 有時把測試腳本只放在 Module 內，專案的測試指令與 CI 不會執行。已經發生的專案需自行搬移，做法見 [docs/releases/5.21.md](docs/releases/5.21.md)。

## v5.21.0 重點

- **依工作段派工**：統籌與自動駕駛改為每個 Module 分設計、開發、測試三段，一段一個子代理，不再一個階段一個。設計段的關卡在段末一次核准，核准後才開始開發。
- **只讀需要的規格章節**：`project.mjs resolve <project> core/module-format.md --section <章節>`，子代理不必整份讀入。
- **實測**：相較逐階段派工，費用少約 38～46%、耗時少約 37～46%（兩個測試 Module，各跑一次）。仍比單一對話的 `adf-develop` 多約六成費用。
- 要回到逐階段派工，在 `.adf/autopilot/policy.yaml` 設 `dispatch_unit: stage`。本版以 `v5.20.0` 正式版為基礎。
- 由 v5.19／v5.20 升級見 [v5.20 → v5.21 SOP](docs/upgrades/5.20-to-5.21.md)，版本說明見 [docs/releases/5.21.md](docs/releases/5.21.md)。

## v5.20.0 重點

- **統籌合併提問**：同一個任務的高風險問題一起列出（最多 4 題），可回「1A、2B、3 晚點再說」，仍須逐題回答；AI 已先採用的決定可回「全部接受，除了…」。晚點再回答的題目不會擋住其他 Module。
- **記住你交代的限制**：「不要讀某份文件」「不要 commit」等約定會存檔，寫入之後每份交接檔，清空對話後仍有效。
- **提醒交接**：統籌累積派工 6 次、自動駕駛產生審查包時，提醒清空對話再續跑，避免對話越長用量越高。次數由 `.adf/autopilot/policy.yaml` 的 `checkpoint_every` 調整，`0` 不提醒。
- **「你代我回答」只提建議**：統籌派唯讀子代理查依據後提出建議，由你確認才寫入。
- **修正**：子代理以多行文字回報原因時不再被誤判為失敗；重跑 `packet` 不再蓋掉已填寫的回覆；兩題退回同一個 Stage 時指示都會保留。
- 既有 Module 不需修改。由 v5.19 升級見 [v5.19 → v5.20 SOP](docs/upgrades/5.19-to-5.20.md)，版本說明見 [docs/releases/5.20.md](docs/releases/5.20.md)。

## v5.19.0 重點

- **統籌（`adf-coordinator`，Skill 增為 39 支）**：你只跟統籌對話，每件工作派給上下文獨立的子代理，不把細節塞滿對話。任務一結束就逐題問你高風險問題與核准，其他 Module 繼續執行；與 `adf-autopilot` 共用同一份進度，可互相接續。輸入 `/adf-coordinator` 啟動。
- **開不了子代理時先提醒**：統籌與自動駕駛都不會自己改成在同一個 session 執行，由你選擇停止、繼續或再試一次。
- **執行紀錄完成後自動刪除**：自動駕駛與統籌的交接檔、進度與審查包（`.adf/autopilot/runs/`）是暫存，不提交到 git；中途停止時保留，可以續跑。決策（`decisions/`）與正式文件照常保存。
- **核准與退回**：核准後工具把文件中的 `DRAFT` 列改為 `APPROVED`（核准前先列出）；審查不通過可用 `RETURN <Stage>: <指示>` 退回前面的階段重做。
- **Hook 檢查更完整**：程式碼審查等流程型 Hook 通過後程式又變更時會要求重做；漏跑必要 Hook 的任務不能回報完成。
- 既有 Module 不需修改。v5.18.0 只發布過測試版並已擱置，不包含在本版。由 v5.17 升級見 [v5.17 → v5.19 SOP](docs/upgrades/5.17-to-5.19.md)，版本說明見 [docs/releases/5.19.md](docs/releases/5.19.md)。

## v5.17.2 重點

- **自動駕駛修正**：多個 Module 的決策編號相同時，審查包不再漏列；多個子代理同時登記決策時不再遺失紀錄；前一個 Work Item 的決策不再算到新任務。一次執行多個 Module 時，審查包的決策代號改為 `T-011_DEC-001`。用過 `adf-autopilot` 一次執行多個 Module 的專案建議更新，並依 [docs/releases/5.17.md](docs/releases/5.17.md) 檢查進行中的審查包。

## v5.17.1 重點

- **報表顯示 Mermaid 圖**：「文件閱讀」把流程圖、循序圖等直接畫成圖，可放大或切換原始碼，不連外部網站；語法錯誤時顯示原始碼與原因。只改報表畫面，不需要重跑 APPLY。版本說明見 [docs/releases/5.17.md](docs/releases/5.17.md)。

## v5.17.0 重點
- **規格書先讓人看懂**：`specification.md` 最上方改為摘要、流程圖、業務規則表與範例（核心層），用業務語言說明功能在做什麼；欄位映射、SQL 邏輯與 API Schema 放在下半部（實作層）。結案前確認只讀核心層就能理解。
- **規格書檢核點（`R-10`、`G-10`）**：檢查 `modules/<module-id>/specification.md` 或 `modules/<module-id>/srs.md`，有其中一個即可；沒有、放錯位置或引用不存在的 ID 時交 Human 確認，**不阻擋結案**。
- **系統需求規格書（SRS，選用）**：專案根目錄一份 `srs.md`，由 `adf-develop` 彙整各 Module 的功能需求，並向 Human 詢問範圍、角色、外部介面與非功能需求。沒有這份文件不影響結案。
- 包含 v5.16.1 的報表檔案連結與預覽。Skill 數（38 支）、Work Type 都不變。由 v5.16 升級見 [v5.16 → v5.17 SOP](docs/upgrades/5.16-to-5.17.md)，版本說明見 [docs/releases/5.17.md](docs/releases/5.17.md)。

## v5.16.1 重點
- **報表的檔案連結與預覽**：文件提到的截圖、log 與程式碼位置（例如 `LoginServlet.java:21`）自動加上連結，點了在頁面內預覽；圖片可逐張瀏覽，文字檔捲動並標示到指定行。
- `modules/`、`standards/`、`.adf/` 以外的檔案，只開放文件有提到的圖片與文字檔，並排除隱藏檔與金鑰類檔案。只改報表，由 v5.16.0 直接更新即可，版本說明見 [docs/releases/5.16.md](docs/releases/5.16.md)。

## v5.16.0 重點
- **報表可以查規格與文件內文**：進度報表原本只顯示進度與檔案連結，現在可以直接閱讀與查詢。「規格查詢」跨 Module 以關鍵字、類型與狀態查需求、規則、情境、測試與 Legacy 行為；點 ID 看完整欄位、上下游、測試結果與提到它的文件。
- **文件閱讀與全文搜尋**：Module 文件、規範、`glossary.md`、`module-map.md` 轉成網頁閱讀，欄位多的表格改以卡片顯示，手機也能看；Mermaid 流程圖直接畫成圖（v5.17.1 起）；「全文搜尋」跨所有文件找關鍵字。
- **知識庫**：規範在各 Module 的評估情形（標出尚未評估與版本不同）、術語、所有 Module 的決策與待 Human 確認的項目。
- 內文即時讀取目前的檔案，**不寫入報表資料，離線單檔也不包含**。頁籤改分為「進度、關聯、文件、知識庫」四組。
- Skill 數（38 支）、Work Type、Module 文件格式與檢查規則都不變。由 v5.15 升級見 [v5.15 → v5.16 SOP](docs/upgrades/5.15-to-5.16.md)，版本說明見 [docs/releases/5.16.md](docs/releases/5.16.md)。

## v5.15.0 重點
- **報表「變更紀錄」頁**：每個 Work Item 是 Module 的一版（`V1`、`V2`…），由 `manifest.yaml` 的 git 歷史取得，不需另外填寫。標示「首次開發」「結案後異動」「前版未完成又異動」，列出每一版的狀態、日期與變更的 ID，以及**重複異動的功能**。總覽、Module 進度、Module 詳細都顯示版本標籤；「比較」遇到新的一版時，該 Module 的完成 % 下降不再標為退步；Excel 新增「變更紀錄」「重複異動功能」工作表。
- **報表效能**：`git` 呼叫次數固定，不隨 Module 數或版本數增加；大量 Module 共用同一張資料表時不再逐對展開關聯（原本連線數隨 Module 數平方成長），改列為「大量共用的資料表」。
- Skill 數（38 支）、Work Type、Module 文件格式與檢查規則都不變；舊的報表資料按「更新資料」後才有變更紀錄。由 v5.14 升級見 [v5.14 → v5.15 SOP](docs/upgrades/5.14-to-5.15.md)，版本說明見 [docs/releases/5.15.md](docs/releases/5.15.md)。

## v5.14.0 重點
- **基準切換（`module.baseline`、`baseline-cutover.mjs`、`B-01～B-06`、`G-18`）**：移轉完成並切換上線後，比對基準不再是舊程式，而是已核准的新系統。每個 Module 的 `manifest.yaml` 記錄基準權威（`LEGACY`／`APPROVED_BASELINE`）與切換資訊（Human 決定者、時間、切換 commit、舊程式的 `legacy_ref`、舊程式處置）；一次切換整個專案用 `apply --all`（只確認一次），部分切換逐 Module 執行，沒有專案層旗標，兩種情境同一套規則。
- **切換後的比對策略**：`verification/comparison.md` 凍結（`B-06` 與切換 commit 比對），新發現的行為差異一律開 `CHANGE`，不重新開 MIGRATION；移轉遺漏在 `work_item.trigger` 引用原本的 `LB-*` 與 `legacy_ref` 作為證據。切換後又開 MIGRATION／RETROFIT_VERIFY Work Item 時回報 `B-04`，由 Human 確認。
- **切換由 Human 決定、工具只寫 `module.baseline`**：`apply` 需要 `--by` 與 `[y/N]` 確認，前置條件是最後一個 MIGRATION Work Item 的 `G-08` 為通過或待 Human 確認（待確認時必須用 `--note` 寫明決策）；`--all` 全部通過才寫入，任何一個不符就一個都不寫。
- **報表**：「移轉進度」頁與 Excel 新增每個 Module 的基準切換狀態與專案「已切換 X／Y」。
- 欄位是選填：沒有 `module.baseline` 的既有 Module 照常進行，`G-18` 為不適用，不需要修改任何 Module 文件。由 v5.13 升級見 [v5.13 → v5.14 SOP](docs/upgrades/5.13-to-5.14.md)，版本說明見 [docs/releases/5.14.md](docs/releases/5.14.md)。

## v5.13.1 重點
- 修正版：專案放在經過 symlink 的路徑下（例如 macOS 的 `/var`、`/tmp` 實際是 `/private/var`、`/private/tmp`）時，`project.mjs` 會把專案內的 Skill 誤判為全域而拒絕（`Global/external skill refused`），導致安裝、更新與 `VERIFY` 失敗；`test-archive.mjs restore --to` 指定尚不存在的資料夾時，可能漏掉「不得取回到 Module 內」的檢查。兩者都改為以實際路徑比對。
- Skill 流程、範本與檢查規則不變；已在 v5.13.0 的專案直接更新。版本說明見 [docs/releases/5.13.md](docs/releases/5.13.md)。

## v5.13.0 重點
- **報表「移轉進度」頁**：移轉專案一眼看出整體做到哪裡。總摘要列出移轉完成（有 `module-map.md` 時以地圖中所有移轉作業為分母，含還沒建立 Module 的作業，「不做」不計）、Legacy 行為（`LB-*`）整體涵蓋、高風險涵蓋、通過率、比對 TC 與 `MIGRATION_DEFECT`／`REVIEW_REQUIRED` 數；各 Module 一覽顯示移轉狀態（完成／比對完成／比對中／尚未比對／尚未建立／不做）、涵蓋與比對分類，可依狀態篩選。總覽有摘要卡，Module 詳細有「移轉進度」區塊（未涵蓋的 LB、缺陷 TC），Excel 新增「移轉進度」工作表。數字沿用 `adf-result-comparison` 步驟 5 與 `comparison.md`，不另訂規則；分類統計以 TC 為單位，同一 TC 取最嚴重的分類。
- **追溯圖可處理上千條關聯**：項目超過 150 個或連結超過 300 條時，點 ID 只畫它的上下游，要畫的範圍超過上限時先不畫圖；新的「查詢清單」可切換需求／規則／情境／測試為主欄、每格最多 5 個 ID、每頁 50 筆，另有「測試 FAIL／BLOCKED」篩選。
- Skill 數（38 支）、Work Type、Module 文件格式與檢查規則都不變；舊的報表資料按「更新資料」後才有移轉進度。由 v5.12 升級見 [v5.12 → v5.13 SOP](docs/upgrades/5.12-to-5.13.md)，版本說明見 [docs/releases/5.13.md](docs/releases/5.13.md)。

## v5.12.0 重點
- **測試報告與證據檔封存（`test-archive.mjs`、`verification/test-history.md`、`T-13～T-15`）**：Module 每做一次 `CHANGE` 就多一組測試報告與截圖、log，長期累積會塞滿 `verification/`。現在工作目錄只保留目前 Work Item 的報告與證據；新 Work Item 寫入 `base_ref` 時，`adf-feature-init` 先 `--dry-run` 列出前一個 Work Item 的檔案與大小，使用者同意後封存。
- **封存＝確認可從 git 取回後才移除**：每個檔案都必須在封存 Commit（預設 `base_ref`）中且內容相同、本次報告沒有引用，否則一個都不刪；不在版控內不封存。取回位置記在 `verification/test-history.md`（測試結論、測試 commit、封存 Commit、檔案數與大小），以 `restore` 取回到專案外的暫存資料夾。檔案仍在 git 歷史中，`.git` 不會變小，需要時另用 Git LFS。
- `T-13`（還有舊報告，INFO）、`T-14`（封存紀錄取不回，WARN）、`T-15`（本次證據檔超過 5 MB，INFO）都不阻擋結案，`G-14` 不變。升級後不會自動刪除任何檔案。由 v5.11 升級見 [v5.11 → v5.12 SOP](docs/upgrades/5.11-to-5.12.md)，版本說明見 [docs/releases/5.12.md](docs/releases/5.12.md)。

## v5.11.0 重點
- **模組地圖（`module-map.md`、`module-map.mjs`、`K-01～K-06`）**：專案剛導入（空專案或後來導入）、建立第一個 Module 前，先盤點整個專案決定 Module 怎麼切。工具判斷專案狀態（A 空專案／B 後來導入／C 已有 Module），掃描頁面、畫面、Controller 與路由、選單設定、include 與資料表，推薦切分策略與理由：**S1 依作業**（建議預設）、S2 依業務領域、S3 依程式結構，列出候選 Module、建議的情境（`NEW`／`MIGRATION`／`BASELINE_ADOPTION`／`RETROFIT_VERIFY`）、共用 Module、未分配的程式與粒度提示。
- Human 選擇策略後以 `plan --write` 產生 `module-map.md` 草稿（`DRAFT`），確認後 `APPROVED`；之後 `adf-feature-init` 依地圖填 Module ID、名稱與情境。`check` 比對地圖與 `modules/`；全部只提示、不阻擋結案。沒有 `module-map.md` 的專案與 v5.10.0 相同。由 v5.10 升級見 [v5.10 → v5.11 SOP](docs/upgrades/5.10-to-5.11.md)，版本說明見 [docs/releases/5.11.md](docs/releases/5.11.md)。

## v5.10.0 重點
- **專案導引（`standards/guidance.md`、`guidance.mjs`、`I-01～I-08`、`G-17`）**：使用者對某個步驟的產出不滿意而修正時，把「這一步要怎麼做、要注意哪裡」記成導引，插在任一階段之前（`before:<階段>`，例如 `before:analysis`、`before:test_generation`）。Skill 進入階段前以 `guidance.mjs list` 讀取適用的導引；標為「逐項回應」的導引以 `guidance.mjs record` 留下回應（Evidence 寫對應的 `LB-*`／`TC-*`），回應後導引被修改時以內容雜湊提醒重新檢視。
- **Legacy 分析漏項補強**：不另外寫死補強規則，由專案累積自己的追查重點（共用 Util、框架設定檔、DB 物件命名、例外處理慣例）。推薦範例 `GD-LEGACY-01`（`before:analysis`、`adf-legacy-analysis`）以 `guidance.mjs sample <project> GD-LEGACY-01` 安裝，一律 `DRAFT` 且停用；另有選填範例 `GD-TEST-01` 示範插在測試前。
- **規範還是導引**：規範規定「產出必須是什麼」，導引說明「這一步怎麼做」。依序問三個問題（違反時產出是不是錯的、已完成的 Module 要不要回頭、能不能寫成每個 Module 都一樣的判定條件），由 `adf-standard-authoring` 提出建議交 Human 選擇；拿不準先寫成導引，被多個 Module 套用後由 `rule-inventory.mjs` 列為升格候選。
- 缺少回應不阻擋結案（`G-17` 交 Human）；沒有 `standards/guidance.md` 的專案與 v5.9.0 相同。由 v5.9 升級見 [v5.9 → v5.10 SOP](docs/upgrades/5.9-to-5.10.md)，版本說明見 [docs/releases/5.10.md](docs/releases/5.10.md)。

## v5.9.0 重點
- **模組關聯**：A 的清單點擊後開啟 B 的畫面、嵌入 B、呼叫 B 的 API 或送事件，記錄在 A 的 `design/design.md` 的 `### Module Links`（類型、觸發、目標 Module、目標功能、參數、說明、過渡處理、Status，全部必填）；B 可選填 `### Entry Points` 宣告開放的功能與參數。只由使用的一方記錄，「被誰使用」由工具反查。
- **Node 檢查欄位與一致性（`X-01～X-11`）**：`module-check.mjs` 檢查缺欄位、拼錯的欄位、允許值、觸發 ID 與目標功能是否存在、Entry Points 的類型與必填參數；`ERROR` 計入 `G-01`。B 修改或刪除 A 正在使用的功能時回報 `X-10`。欄位只定義在工具，規範文件與範本由 `validate` 比對。
- **系統移轉時目標尚未移轉**：Status 填 `PENDING`，目標功能未知填 `待定`，過渡處理選 `HIDE`／`DISABLE`／`LEGACY`（暫時開啟 Legacy 畫面）並寫成 `UI-*` 與測試；不阻擋結案，`G-05` 交 Human 確認。目標移轉後雙方都會收到 `X-11` 提醒改為正式關聯。
- **報表「模組關聯」頁**：關聯圖（依類型著色、共用資料表以點線表示、斷鏈紅線、等待移轉虛線、目標本次變更橘點），點 Module 查看使用與被使用的關聯及 Entry Points；匯出 Excel 新增「模組關聯」「開放入口」。
- **新增 `adf-tech`**：輸入 `/adf-tech` 以瀏覽器開啟 Skill 內附的本地教學網站（操作台、情境流程動畫），與已安裝的版本相同，不連 GitHub、內網或沒有網路也能開。
- **規則自動化與標準盤點（`adf-rule-automation`、`rule-inventory.mjs`，Skill 增為 37 支）**：分析 `DEV-*`、`MIG-*` 或專案開發限制，依可自動化等級（L1 既有 Lint／SAST 包裝～L4 語意維持人工／流程型 Hook）轉為跨平台 CLI 檢查、ADF Hook（`DRAFT`／停用）與 CI `--gate` 防線；未指定方向時先以唯讀工具 `rule-inventory.mjs` 盤點規範覆蓋缺口、跨 Module 重複需求與既有工具，產出候選清單供 Human 勾選。
- **開發實作原則、測試報告納管與 E2E／實體證據檔檢核（`test-report.mjs`、`G-14`）**：`core/invariants.md` 納入「實作與開發原則」（能刪除就不要新增、撰寫容易閱讀的程式碼、最小必要變更），並明訂不得將編譯／建置／Lint 成功當作測試通過、產品功能測試以 `E2E` 為必要測試。`adf-new-test` 完成測試後產出納管的 `verification/test-report-<work_item.id>.md`（含測試摘要、執行紀錄 `TR-*` 與「證據檔案清單」），由 `module-check.mjs --gate` 執行 `T-01～T-12` 與 `G-14` 結案阻擋檢核（攔截純編譯充數、缺少 E2E 實測，以及不存在／空檔／偽造格式／缺內容說明之 log 與截圖）。
- **自動駕駛（`adf-autopilot`、`autopilot.mjs`，Skill 增為 38 支）**：使用者下一次指令（例如「/adf-autopilot order-query 的 CHANGE：新增出貨日查詢」），AI 把各 Module 待辦的 Stage 交給子代理依交接檔執行，可並行、可中斷續跑；調度者只讀工具產生的 `progress.md`，不會撐爆上下文。AI 依決策分級（`D0` 機械判定、`D1` 低風險、`D2` 中風險、`D3` 高風險、`D4` 不可回復）自行決定 `D1`／`D2` 並記錄在 Module 的 `decisions/<work_item.id>.md`（`DEC-*`，含 Evidence、影響 ID 與 Stage）；`D3`／`D4` 與 Human Gate 不自動做，延後到一份**批次審查包**一次處理。Gate 只是延後不取消：先行的 Stage 標 `provisional`，Human 核准後才算完成；推翻決策時從最早受影響的 Stage 重做，同類決策之後自動升級。`module-check.mjs` 新增 `P-01～P-05` 與 `G-15`（還有未確認決策或先行 Stage 時不能結案）。規則見 `core/module-format.md` 第 14 節，可用 `.adf/autopilot/policy.yaml` 調整。
- **專案通用語言（`glossary.md`、`glossary.mjs`、`U-01～U-06`、`G-16`）**：專案根目錄的 `glossary.md` 記錄跨 Module 共用的術語（標準說法、English、定義、同義詞、避免使用、使用的 Module、來源 ID、Status）與每個 Work Item 的變更紀錄。各 Skill 開始分析前先以 `glossary.mjs <project> --module <module>` 預讀適用的術語，Artifact 與討論一律使用標準術語；每個 Work Item 新增或修改術語時同步更新（AI 寫入一律 `DRAFT`，Human 確認後 `APPROVED`），沒有異動也記一列 `NONE`。`module-check.mjs` 回報使用了「避免使用」的說法（`U-03`）、同一說法對應兩個概念（`U-06`）等，沒有本次變更紀錄時 `G-16` 阻擋結案。規則見 `core/module-format.md` 第 15 節。
- **ALM 對照表（選用，`alm-mapping.mjs`、`A-01～A-06`）**：上傳到 HP ALM 等測試管理系統的 Module，由上傳工具在 `verification/alm-mapping.md` 記錄 ADF ID ↔ ALM ID、上傳時的 git commit 與摘要；`module-check.mjs` 依各列的 commit 比對上傳後是否修改（TC 含所屬 FS）、已核准卻未上傳、對照到已刪除的 ID，以及執行結果與上傳的執行紀錄不同（結果取自本次測試報告的 `TR-*`，沒有時取自 `traceability.md`）。不是核准 Artifact、不阻擋結案，沒有這份檔案時不檢查（`core/module-format.md` 第 13 節）。
- 沒有填寫 Module Links 的專案與 v5.8.0 相同。由 v5.8 升級見 [v5.8 → v5.9 SOP](docs/upgrades/5.8-to-5.9.md)，版本說明見 [docs/releases/5.9.md](docs/releases/5.9.md)。

## v5.8.0 重點
- **專案自訂 Hook**：在專案 `standards/hooks.md` 登記要在哪個階段前後執行的檢查，可設定啟用、必要與適用的 Work Type。指令型 Hook 呼叫專案自己的 `.mjs`／bat／sh／ps1（例如以 ASM 檢查 `.class`），流程型 Hook 由 AI 依自訂流程檔執行（例如 DBA 確認）。新工具 `hooks.mjs` 負責執行與記錄；`module-check.mjs --gate` 新增 `G-13`，結案時重新執行必要的指令型 Hook，並偵測跳步、停用或修改 Hook（`H-01～H-12`）。
- **範例 Hook 預設不安裝**：`HK-MYBATIS-01`（跨平台 `.mjs`）、`HK-ASM-01`（bat／sh 呼叫專案的 ASM jar）、`HK-DBA-01`（流程型）只能以 `hooks.mjs sample <project> <HK-...>` 指定安裝，一律 `DRAFT` 且全部停用。
- **規範漂移與版本落差（`S-01～S-09`）**：多人協作時，其他人新增或升版的 `DEV-*`／`MIG-*` 會在每個 Module 被檢查到。`module-check.mjs` 比對 `spec/standards.md` 的評估與規範現行版本（未評估 `S-03`、版本落差 `S-04`），依 `change_policy` 讓結案預檢 `G-12` 阻擋或交 Human；`NEW_WORK_ONLY` 以 `base_ref` 判斷規範是否在 Work Item 開始後才核准。規範 frontmatter 新增 `applies`（`MIG-*` 預設只適用 MIGRATION）。
- **比對報告過期檢查**：`comparison.md` 新增「套用的 Migration Rule」（MIG、版本），`MIG-*` 升版或新增時 `G-08` 要求重跑正規化與比對（`S-07`）；`APPROVED_BEHAVIOR_CHANGE` 必須引用已核准且適用的 `MIG-*`（`S-08`）。
- **進度報表 `report.mjs`**：彙整所有 Module 的 Stage 完成百分比、Review、Blocker、覆蓋率、測試執行、結案預檢 `G-01～G-13` 與檔案連結；**需求與測試追溯圖**（需求 → 規則 → 情境 → 測試，點節點標示上下游、標出沒有已核准測試的缺口）、**資料表與 Module 雙向查詢**（依資料表查出 Module、依 Module 查出資料表，可篩 Module、資料表、來源、操作與關鍵字），以及**匯出 Excel**（總覽、Module、Stage、結案預檢、覆蓋率、需求追溯、資料表、檢查發現）。資料與畫面分開：資料依時間存在 `.adf/reports/snapshots/`（提交到 git，自動保留最新 10 份沒有標籤的資料），在 Agent 輸入 `/adf-report` 開啟報表網頁（本機伺服器；新 Skill `adf-report`，Skill 增為 35 支，只由使用者輸入觸發，`adf-ask` 不再開網頁），在網頁上按「更新資料」建立新的一份，可切換版本、比較兩個版本的數據並以圖表查看趨勢；「文件閱讀」把規則、測試案例、決策、規範與術語等 Markdown 轉成網頁，「規格查詢」跨 Module 以關鍵字、類型與狀態查 ID，看完整欄位、上下游、測試結果與提到它的文件；另有跨文件全文搜尋，以及規範（各 Module 評估情形）、術語與決策專頁；`--json` 給 AI 或其他工具。數字全部來自 `module-check.mjs`，不修改 Artifact、不重新執行 Hook。檔案清單與覆蓋率依 Work Type 標示不需要的項目（例如 MIGRATION 不需要 `spec/requirements.md`）；更新 ADF 後再開報表時，會自動換掉更新前仍在執行的報表伺服器。
- **影響分析工具 `standards-impact.mjs`**：列出規範對所有 Module 的影響與建議處理（進行中回到最早受影響 Stage、已完成依 policy 建議 `CHANGE`），`--write` 產生 `standards/impact/<ID>-<version>.md`；規範核准或升版沒有紀錄時，其他 Module 結案會看到 `S-06`。
- 沒有登記 Hook 的專案，Hook 部分與 v5.7.0 相同；規範檢查升級後的處理見 SOP 第 6 節。由 v5.7 升級見 [v5.7 → v5.8 SOP](docs/upgrades/5.7-to-5.8.md)，版本說明見 [docs/releases/5.8.md](docs/releases/5.8.md)。

## v5.7.2 重點
- 修正版：`module-check.mjs` 讀取專案 `standards/` 規範的 frontmatter 時，依 YAML 規則去掉行尾註解（例如 `id: DEV-UI-DATE-RANGE-001   # REV-Q-005=A`、`status: APPROVED   # Human Gate …`）；加引號的值照原樣讀取。過去這類寫法會讓規範被判為不存在（R-01）或未核准（R-06）。
- Skill 流程與範本不變；已在 v5.7.x 的專案直接更新。版本說明見 [docs/releases/5.7.md](docs/releases/5.7.md)。

## v5.7.1 重點
- 修正版：`module-check.mjs` 支援 **Module 層 Migration Rule**。`spec/rules.md` 的 `## Migration Rules` 章節（標題後可接括號說明）定義的 `MIG-*` 優先於專案 `standards/`，不再一律回報「在專案 standards/ 中不存在」；「依據 Standard／適用條件／Legacy 表示／Target 表示／Normalization／驗證方式」與「ID／規則／依據」兩種表格寫法都可讀。`adf-migration-rule-authoring` 補上輸出位置。
- **缺必要欄位的表格不再靜默略過**：Test Case、Functional Scenario、Rule、Requirement、Traceability 等定義表因缺欄而整張無法辨識時，回報 `L-02` 並列出缺少的欄位（過去只會在結案預檢看到「沒有任何 Test Case」）。
- Skill 流程與範本不變；已在 v5.7.0 的專案直接更新。版本說明見 [docs/releases/5.7.md](docs/releases/5.7.md)。

## v5.7.0 重點
- **Module 檢查工具正式納入強制流程**：共用規範 `core/module-format.md` 正式登錄為單一來源；`adf-development-complete` 結案前強制執行 `module-check.mjs --gate`（`exit 1 BLOCKED` 阻擋、`exit 2` 停止、`exit 3` 交 Human、`exit 0 READY` 進最終 Human Gate），`adf-traceability-check`、`adf-acceptance-checklist`、`adf-ask` 與產出階段 Skill 同步整合自檢。
- **未達標文件調整策略（A／B／C）與範本標準化**：明定 A 類純格式、B 類追溯未對齊（含 Documentation Retrofit CHANGE 與「碰到才轉換」）、C 類實質缺漏紅線；補齊 `requirements.md`、`rules.md`、`standards.md` 標題列並移除各範本殘留範例列；操作台與情境流程動畫（`flows.html`）同步更新。
- 既有已完成 Module 不撤銷核准。由 v5.6 升級見 [v5.6 → v5.7 SOP](docs/upgrades/5.6-to-5.7.md)，版本說明見 [docs/releases/5.7.md](docs/releases/5.7.md)。

## v5.6.0 重點
- 新增 Module 檢查工具（試用）`adf-project-install/scripts/module-check.mjs`：用程式檢查 Module 文件的格式、ID 連結、manifest 結構、Verification SQL 與疑似 Secret，計算 Requirement／Rule／Scenario／本次變更／Legacy 行為／驗收的覆蓋率，並以 `--gate` 做結案預檢。只讀檔案、不修改 Artifact、不判定核准；使用方式見下方「Quality Gate」。
- 本版只發布工具，Skill 流程不變（Skill 不會自動執行它）；格式規則仍是草案（`docs/proposals/module-format.md`），收集回饋後再決定是否納入 Skill。
- 包含 v5.5.1 的新版 npx skills（1.9 起）`skills-lock.json` version 2 支援。
- 既有 Module 與 Work Item 不需修改。由 v5.5 升級見 [v5.5 → v5.6 SOP](docs/upgrades/5.5-to-5.6.md)，版本說明見 [docs/releases/5.6.md](docs/releases/5.6.md)。

## v5.5.1 重點
- 修正版：支援新版 npx skills（1.9 起）寫入的 `skills-lock.json` version 2。v5.5.0 用新版 npx 全新安裝會在 PLAN 出現 `Unsupported npx skills lock format`，更新則在 VERIFY 失敗後自動還原；v5.5.1 同時支援 version 1 與 2。
- Skill 內容與流程不變。已在 v5.5.0 的專案直接更新；安裝時卡住的專案（有 Skill、沒有 `.adf/`）依 [v5.4 → v5.5 SOP](docs/upgrades/5.4-to-5.5.md) 第 6 步恢復。版本說明見 [docs/releases/5.5.md](docs/releases/5.5.md)。

## v5.5.0 重點
- 新增 `adf-acceptance-checklist`（Skill 增為 34 支）：讀取本次 Work Item 的變更紀錄、影響範圍與已核准 Artifact，產生 `verification/acceptance-<work_item.id>.md` 驗收清單（`AC-*`），列出本次說明、影響範圍、功能驗收、回歸確認、未解決項目與簽核欄；Human 填寫後再執行一次回收結果。AI 不代填結果、不代簽核。
- manifest 新增本次變更紀錄：`work_item.base_ref`（建立 Work Item 時的 git commit）與 `work_item.changes`（本次新增／修改／刪除的 `REQ-*`、`BR-*`、`FS-*`、`TC-*` 等 ID），規則寫在 `core/invariants.md`「本次變更紀錄」；`status.verification.acceptance` 記錄驗收狀態。
- `adf-development-complete` 新增 Acceptance Gate：驗收清單由 Human 簽核通過才能結案；`adf-develop` 在 Traceability 之後安排驗收。
- 既有 Module 與 Work Item 不需修改；5.5.0 之前建立的 Work Item 沒有變更紀錄時，`adf-acceptance-checklist` 依版控差異重建範圍並請 Human 確認。由 v5.4 升級見 [v5.4 → v5.5 SOP](docs/upgrades/5.4-to-5.5.md)，版本說明見 [docs/releases/5.5.md](docs/releases/5.5.md)。

## v5.4.1 重點
- `adf-result-comparison` 的涵蓋率改為三個指標，定義寫死：整體涵蓋率、高風險涵蓋率、通過率，都以 `LB-*` 為單位並寫出分子與分母；`TEST_DATA_PROBLEM`、`REVIEW_REQUIRED` 的案例不算已比對；分母為 0 寫「不適用」。
- `adf-legacy-analysis` 的行為清單新增 `風險` 欄（`HIGH`／`NORMAL`），作為高風險涵蓋率的分母。
- 既有系統導入的 manifest 寫法定案：`RETROFIT_VERIFY` 為 `type: MIGRATION` + `intents: [RETROFIT_VERIFY]`，`BASELINE_ADOPTION` 為 `type: NEW` + `intents: [BASELINE_ADOPTION]`（見「Work Model」）；manifest 範本、`adf-feature-init`、`adf-retrofit-verification`、`adf-baseline-adoption`、`adf-legacy-analysis` 同步。
- README 補充安裝後要 commit 的檔案；修正 macOS 內建 bash 3.2 執行安裝／更新腳本出現 `unbound variable`。
- 其他內容與 v5.4.0 相同；由 v5.4.0 更新見 [v5.3 → v5.4 SOP](docs/upgrades/5.3-to-5.4.md)「由 v5.4.0 更新到 v5.4.1」。

## v5.4 重點
- `adf-legacy-analysis` 改寫為完整操作契約：逐入口追到 SQL 或副作用，以 8 類必查清單建立 `analysis/legacy-behavior.md`（`LB-*`，附證據位置與確定度），讀不到的來源列入「無法取得清單」。
- `adf-result-comparison` 改寫為完整操作契約：先檢查可比性，以比對腳本逐欄找差異（含 DB 寫入、錯誤路徑、副作用），依固定順序分類，並在 `verification/comparison.md` 以 `LB-*` 為分母回報涵蓋率。
- 新增測試版（beta）：正式 tag 前先打 `v5.4.0-beta.N`／`-rc.N` 試裝與試跑，安裝、更新腳本與 `project.mjs` 都支援；見「測試版（beta）」。
- 兩支 Skill 新增「既有 Module 補填」：進行中的 Module 在目前 Work Item 補，已完成的開 `CHANGE` 只補文件；操作台網站提供 3 個補填提示詞。
- Skill 名稱與數量、Work Type、Gate 規則不變；MIGRATION／RETROFIT_VERIFY Module 新增兩份文件，其他文件格式不變。由 v5.3 升級見 [v5.3 → v5.4 SOP](docs/upgrades/5.3-to-5.4.md)，版本說明見 [docs/releases/5.4.md](docs/releases/5.4.md)。

## v5.3 重點
- 一鍵安裝與一鍵更新：`install.sh`／`update.sh`（Windows 為 `.ps1`），一行指令完成安裝或更新、逐檔比對與 VERIFY，失敗自動還原。
- 專案起始規範 30 項：18 項安全性建議項目（預設全部安裝、以編號排除）與 12 項選填項目（以編號加入），以 `standards.sh`／`standards.ps1` 寫入專案 `standards/`；之後可用提示詞請 `adf-standard-authoring` 再加入。
- 操作台網站新增一鍵安裝與更新、專案規範安裝與日常提示詞。
- Skill 名稱、數量、Work Type、Gate 規則與 Module 文件格式都不變。由 v5.2 升級見 [v5.2 → v5.3 SOP](docs/upgrades/5.2-to-5.3.md)，版本說明見 [docs/releases/5.3.md](docs/releases/5.3.md)。

## v5.2 重點
- 共用規範集中為單一來源：`core/invariants.md`（共通不變條件）與 `core/runtime-compat.md`（資源解析與舊專案相容性），各 Skill 只保留固定的「共用規範」引用區塊，不再複製內容。
- 修正舊版各 Skill 之間 Compact Artifacts 清單不一致的問題（多數 Skill 缺少 `functional-scenarios.md` 與 `FS-*`）。
- 新增 `core/skill-contract.md`：Skill 操作契約格式（輸入、步驟、輸出、完成條件、禁止事項、範例）；`adf-backend-development` 為第一支完整範例。
- `npm run validate` 新增檢查：共用區塊必須與契約一致、禁止重新複製共用段落、同一條規則出現在 3 支以上 Skill 即失敗、引用的 resource key 必須存在。
- Skill 名稱、數量、Work Type、Gate 規則與 Module 文件格式都不變。由 v5.1 升級見 [v5.1 → v5.2 SOP](docs/upgrades/5.1-to-5.2.md)。

## v5.1 重點
- 33 支 `SKILL.md` 的操作說明全面改為繁體中文。
- Skill ID、檔名、YAML/JSON Key、`NEW/CHANGE/MIGRATION`、Intent、Status、Rule ID、`DEV-*`、`MIG-*` 維持英文。
- 共用 Review Framework 全面繁體中文化。
- Evidence-Guided Q&A：依 Evidence 提供 2～3 個高可能答案、推薦理由、自訂回答與 `REVIEW_REQUIRED`。
- `HIGH` Risk 禁止批次接受；`LOW` Risk 可快速確認。
- 問題清除後，由 Human 決定是否確認 Stage 完成。
- `BASELINE_ADOPTION` 強制 Human Approval。

---


ADF 是一套讓 AI 輔助開發、Legacy Migration 與既有系統治理變得**可驗證、可追蹤、可審查**的工程工作流程。

核心不是「相信 AI 已完成」，而是透過 **Evidence → Rules → Standards → Design → Test → Result → Traceability** 建立可以檢查的證據。

## Evidence-Guided Q&A / Human Review Gate

ADF 卡住時不只回報 `BLOCKED`。遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，會進入一問一答：先顯示 Evidence，再提供 2～3 個合理高可能答案；可標示一個附理由的推薦答案，也永遠允許自訂回答或保留 `REVIEW_REQUIRED`。HIGH risk 問題逐題確認，LOW risk 才可批次接受建議。

每次回答後更新 Artifact 並重新檢查；所有問題解決後，ADF 會詢問「是否確認此階段完成？」。只有 Human confirmation 後才進入 `APPROVED`。AI 信心再高也不能自行核准。`BASELINE_ADOPTION` 強制 Human Gate。

共用規格位於：

`skills/adf-project-install/references/`；以專案來源解析，不回退全域，不保留副本。


## ADF 支援的專案情境

| 專案現況 | 建議入口 | 目的 |
|---|---|---|
| 全新功能 | `adf-develop` / NEW | 從需求建立規格、設計、開發與測試 |
| 修改既有功能 | `adf-develop` / CHANGE | 只修改受影響範圍並做 Regression |
| Legacy 正準備移轉 | `adf-migrate` / MIGRATION | 保留 Legacy Business Semantics |
| 已移轉完成，Legacy 還在 | `adf-retrofit-verification` | 事後做 Legacy vs Target 語意驗證 |
| 已完成開發，沒有 Legacy | `adf-baseline-adoption` | 反向建立核准 Baseline、Regression、Traceability |
| 不知道下一步 | `adf-ask` | 唯讀判斷 Stage、Blocker 與下一支 Skill |
| 給團隊看進度報表 | `/adf-report` | 開啟報表網頁（版本比較、趨勢、規格查詢、全文搜尋、文件閱讀）；只由使用者輸入觸發 |
| 看教學網站（操作台） | `/adf-tech` | 開啟 Skill 內附的本地教學網站（與安裝版本相同，不連 GitHub）；只由使用者輸入觸發 |

## Work Model

ADF 保持三種主要 Work Type：`NEW`、`CHANGE`、`MIGRATION`。CHANGE 可搭配 `FEATURE`、`BUGFIX`、`SECURITY_FIX`、`REFACTOR`、`PERFORMANCE` 等 Intent。既有系統導入另外支援 `RETROFIT_VERIFY` 與 `BASELINE_ADOPTION` 情境，以 Intent 表示、不新增 Work Type。`STANDARD_CHANGE` 是 Framework-level trigger，不是一般功能 Work Type。

| 情境 | `work_item.type` | `work_item.intents` | `module.origin` | `behavior.change_allowed` |
|---|---|---|---|---|
| `RETROFIT_VERIFY`（已移轉、Legacy 仍在） | `MIGRATION` | `[RETROFIT_VERIFY]` | `MIGRATION` | `false` |
| `BASELINE_ADOPTION`（既有系統、沒有 Legacy） | `NEW` | `[BASELINE_ADOPTION]` | `NEW` | `false` |

兩種情境都只驗證、不修改 Target；之後的修改另開 `CHANGE`。`status` 的調整見 manifest 範本末端註解。

每個 Work Item 在 manifest 記錄 `work_item.base_ref`（建立時的 git commit）與 `work_item.changes`（本次新增／修改／刪除的 ID），各 Skill 新增或修改 ID 時同步登記；`adf-acceptance-checklist` 以此產生只涵蓋本次範圍的驗收清單。

## 為什麼 Migration 可靠度較高

Migration 不以「新系統能跑」為完成條件。ADF 先從 Legacy 建立行為證據，再產生 BR/VAL/Q/UI 規則，套用核准的 DEV-* / MIG-* Standards，最後讓相同案例執行 Legacy 與 Target。核准的表示差異先 Normalization，再做 Semantic Comparison。重要規則若缺少 Test 或 Result Traceability，Completion Gate 應阻擋完成。

## 已完成系統的兩種導入方式

**有 Legacy：RETROFIT_VERIFY**

`Legacy Analysis + Target Analysis → Test Generation → Legacy Baseline + Target Test → Normalize → Semantic Compare → Traceability`。第一輪只驗證，不自動修 Target；確認的 MIGRATION_DEFECT 經 Human Review 後再建立 CHANGE。

**沒有 Legacy：BASELINE_ADOPTION**

`Target Analysis → Reverse Specification → Standards Applicability → Human Review → Approved Baseline → Regression Tests → Traceability`。這不能證明「Migration 正確」，但可以證明目前行為已被盤點、核准、測試，並成為後續 CHANGE 的可信基線。

# Skills — 39 支

## 導航與 Orchestration

- **`adf-ask`** — READ ONLY。查看 Module 現況、Blocker、Review Gate、Standard drift，以及唯一建議的下一支 Skill；以文字回覆，不開網頁。
- **`adf-report`** — 開啟進度報表網頁（背景啟動本機伺服器），看所有 Module 的進度、結案預檢、版本比較與趨勢。只在使用者輸入 `/adf-report` 時執行（`disable-model-invocation: true`），不建立資料、不修改 Artifact。
- **`adf-tech`** — 開啟 ADF 教學網站（操作台與情境流程動畫）。網站是 Skill 內附的本地靜態網頁，與已安裝的版本相同，不連 GitHub、內網也能開；只在使用者輸入 `/adf-tech` 時執行（`disable-model-invocation: true`），不寫入任何檔案。
- **`adf-develop`** — 一般開發主 Orchestrator；依 NEW/CHANGE/MIGRATION、Intent 與目前 Stage 執行下一個合法階段。
- **`adf-autopilot`** — 自動駕駛：連續執行多個 Stage／Module，子代理依交接檔工作（預設一個 Module 分設計、開發、測試三段派工），AI 依決策分級自行決定可回復事項並記錄 `DEC-*`，高風險問題與 Human Gate 延後到批次審查包；可中斷續跑。
- **`adf-coordinator`** — 統籌：你只跟統籌對話，每個 Module 分設計、開發、測試三個工作段，各派一個上下文獨立的子代理（`dispatch_unit: stage` 可改為逐 Stage）；問題與 Human Gate 當場問你（同一個任務的問題一起列出，高風險仍逐題回答），其他 Module 繼續執行。與 `adf-autopilot` 共用同一份進度，可互相接續。開不了子代理時會先提醒，由你選擇停止、在同一個 session 繼續或再試一次。只在使用者輸入 `/adf-coordinator` 時執行（`disable-model-invocation: true`）。
- **`adf-migrate`** — Legacy → Target Migration 的快速入口與流程協調。
- **`adf-retrofit-verification`** — 已移轉完成且 Legacy 還存在時，事後做 Golden/Dual Verification；預設 Verify Only。
- **`adf-baseline-adoption`** — 已完成開發但沒有 Legacy 時，建立 Current Approved Baseline、Regression Tests 與 Traceability。

## 專案安裝

- **`adf-project-install`** — CHECK / PLAN / APPLY / VERIFY / RESTORE；安全導入與 v5.0 移轉。

## 初始化與分析

- **`adf-feature-init`** — 初始化 Module、manifest、spec/design/verification 基本結構與工作狀態。
- **`adf-requirement-analysis`** — 將 NEW/CHANGE Requirement 分析成可追蹤需求，CHANGE 聚焦 Requirement Delta。
- **`adf-legacy-analysis`** — 從 JSP/Servlet/Service/DAO/SQL 等 Legacy Source 逐入口追到 SQL 或副作用，以 8 類必查清單建立 `analysis/legacy-behavior.md`（`LB-*`，附證據位置）；不確定必須標 UNKNOWN / REVIEW_REQUIRED。
- **`adf-target-analysis`** — 從既有 Target 程式反向建立 Current-State Evidence；OBSERVED 不等於 APPROVED。
- **`adf-business-rule`** — 建立/更新 BR-* Business Rules 與 VAL-* Validation Rules。
- **`adf-query-analysis`** — 建立 Q-*，分析條件、Null/Empty、日期、Join、排序、分頁、權限範圍與組合測試策略。
- **`adf-screen-specification`** — 建立 UI-*，描述 Visible/Required/Readonly/Permission/Button/Dialog/Table 等有業務意義的 UI 行為。

## Standards

- **`adf-standards-applicability`** — 判斷目前 Module 適用哪些 APPROVED DEV-* / MIG-* Standards。
- **`adf-standard-authoring`** — 新增或修改 Development Standard（DEV-*），包含 version/status/change_policy。
- **`adf-migration-rule-authoring`** — 建立 Legacy → Target 的核准轉換規則（MIG-*），例如 ROC→Gregorian、Page→Dialog。
- **`adf-standard-impact-analysis`** — READ ONLY。Standard 新增/升版後找出受影響 Module，依 REQUIRED/RECOMMENDED/NEW_WORK_ONLY 提出處理建議。
- **`adf-rule-automation`** — 雙模式規則自動化與標準盤點：指定規則／`DEV-*`／`MIG-*` 時分級為 L1～L4 並轉為跨平台 CLI 檢查、`standards/hooks.md` 登記列（預設 `DRAFT` 且停用）與 CI `--gate` 片段；未指定方向時透過 `rule-inventory.mjs` 盤點專案規範缺口、跨 Module 需求與既有工具，提供候選標準（交接 authoring Skill）與自動化項目供選擇。

## Prototype 與 Design

- **`adf-frontend-prototype`** — 有 UI Impact 時先以 Mock Data 建立 Prototype，降低 Coding 後才發現 Flow 錯誤的成本。
- **`adf-prototype-review`** — 獨立驗證 Prototype 是否符合 Requirement、Rules、Standards，避免錯誤假設一路傳遞。
- **`adf-development-design`** — 建立 Architecture、Frontend、API、Backend、DB、Security、Validation/Error、Transaction 與 Traceability Design。

## Implementation

- **`adf-backend-development`** — 依核准 Design 實作 Backend，不在 Coding 階段自行重新定義需求。
- **`adf-frontend-development`** — 依 UI Rules、Prototype、Design、Frontend Standards 實作 Target Frontend。

## Test 與 Migration Verification

- **`adf-test-generation`** — 依 NEW/CHANGE/MIGRATION/REFACTOR/Adoption 情境產生適當測試；避免無意義的暴力組合。
- **`adf-legacy-baseline`** — 執行/保存 Legacy Golden Baseline；Legacy 無法執行就 BLOCKED，不虛構 Expected Result。
- **`adf-new-test`** — 執行 Target Test（產品功能含必要 E2E 測試）與必要 Regression，保存 Raw Result，並產出納管的測試報告紀錄 `verification/test-report-<work_item.id>.md` 與實體證據檔。
- **`adf-result-normalization`** — 只依核准 MIG-* Rule 正規化合法表示差異，例如民國年與西元年。
- **`adf-result-comparison`** — 以比對腳本逐欄比較 Legacy/Target Business Semantics，依固定順序分類 MIGRATION_DEFECT、SPEC_GAP、LEGACY_UNKNOWN、APPROVED_BEHAVIOR_CHANGE、TEST_DATA_PROBLEM、REVIEW_REQUIRED，並在 `verification/comparison.md` 回報 `LB-*` 涵蓋率。

## Quality Gate

- **`adf-traceability-check`** — 檢查 Requirement/Legacy Evidence → Rule → Standard → Design → Test → Result 是否完整。
- **`adf-verification-fix`** — Verification Fail 時從 Test 反查 Rule/Standard/Requirement/Design/Code，修真正錯誤層；禁止為 PASS 弱化 Expected Result。
- **`adf-acceptance-checklist`** — 讀取本次 Work Item 的變更紀錄（`work_item.changes`）、影響範圍與已核准 Artifact，產生給 Human 逐項操作與簽核的驗收清單（`AC-*`），並回收驗收結果；AI 不代填結果。
- **`adf-development-complete`** — 最終 Completion Gate；確認 Blocker、Review、Tests、Comparison、Traceability 與 Human 驗收簽核都符合條件。

### Module 檢查工具（v5.6.0 引入，v5.7.0 起正式強制）

Gate 前可先用程式檢查，把「格式寫錯、ID 斷鏈、測試沒涵蓋」這類機械性問題找出來，Human 審查就能專注在內容本身：

```bash
node .claude/skills/adf-project-install/scripts/module-check.mjs modules/<module-id>          # 格式、連結與覆蓋率
node .claude/skills/adf-project-install/scripts/module-check.mjs modules/<module-id> --gate   # 另做結案預檢
```

- Skill 裝在 `.agents/skills/` 時換成該路徑；`--json` 輸出 JSON（CI 用），`--no-git` 略過版控差異比對。
- 檢查內容：
  - 格式與 ID：表格欄位、ID 寫法與重複、狀態值；定義表缺必要欄位而整張無法讀取時明確回報（v5.7.1）。
  - 連結：引用的 ID 不存在、TC 與 FS 互相不一致、沒有測試的 REQ／Rule、已刪除（`REMOVED`）的 ID 仍被引用；`MIG-*` 先找 Module 的 `## Migration Rules`，再找專案 `standards/`（v5.7.1）。
  - manifest：結構與允許值；`work_item.changes` 與 `base_ref` 起的實際差異。
  - SQL 與 Secret：Verification SQL 只能用 `SELECT`；疑似金鑰或密碼。
  - 覆蓋率：只計已核准的測試，分子與分母都寫出來。
- 結案預檢依 `adf-development-complete` 的 14 個 Gate（含 `G-13` 專案自訂 Hook、`G-14` 測試報告與 E2E 驗證）回報「通過／阻擋／待確認／不適用」，結論為 `READY`、`HUMAN_REQUIRED` 或 `BLOCKED`。**工具的結論不等於核准**，結案仍須 Human確認。
- exit code：
  - 一般檢查：`0` 沒有錯誤、`1` 有錯誤、`2` 工具無法執行。
  - `--gate`：`0` READY、`1` BLOCKED、`3` HUMAN_REQUIRED。
- 進度報表（v5.8.0）：一次看所有 Module 的進度與結案預檢，並比較不同時間的數據：

  ```bash
  node .claude/skills/adf-project-install/scripts/report.mjs .                     # 開啟報表網頁（本機伺服器，閒置 30 分鐘自動結束；在 Agent 中輸入 /adf-report 相同）
  node .claude/skills/adf-project-install/scripts/report.mjs . snapshot --label 週會  # 建立一份資料（網頁上的「更新資料」也會建立；沒有標籤時只重算有變的 Module，--full 完整重算）
  node .claude/skills/adf-project-install/scripts/report.mjs . --out report.html   # 匯出離線單檔（內嵌所有資料）
  node .claude/skills/adf-project-install/scripts/report.mjs . --json              # 機器可讀，不寫檔
  node .claude/skills/adf-project-install/scripts/report.mjs . --xlsx report.xlsx  # 匯出 Excel（網頁頁首的「匯出 Excel」相同）
  ```

  資料存在 `.adf/reports/snapshots/<時間>.json`，請提交到 git；內容沒變不新增，自動保留最新 10 份沒有標籤的資料（有標籤的一律保留，`prune --keep <n>` 手動清理）。網頁有「變更紀錄」（每個 Module 的版本號 V1、V2…，區分首次開發、結案後異動與前版未完成又異動，並列出重複異動的功能；由 `manifest.yaml` 的 git 歷史取得，不需另外填寫）、「追溯圖」（需求與測試的連結）、「模組關聯」（Module 之間的關聯圖，v5.9.0）、「資料表」（資料表與 Module 雙向查詢）、「比較」（選兩個版本看增減）與「趨勢」（圖表）頁。伺服器只接受本機連線、不使用常用服務埠；`--no-open`（或 `ADF_NO_OPEN=1`）只印出網址，CI 環境不啟動伺服器。報表不修改 Artifact，也不重新執行 Hook（`G-13` 依既有紀錄）；正式結案以 `--gate` 為準。
- 規則為正式單一來源 `core/module-format.md`；未達標文件調整策略（A／B／C 類與歷史 Module「碰到才轉換」）見 [v5.6 → v5.7 SOP](docs/upgrades/5.6-to-5.7.md)。

### 專案自訂 Hook（v5.8.0）

每個專案的規範不同，有些要用專案自己的工具檢查（例如 Java 以 ASM 檢查 `.class`、公司既有的 bat 檢查程式），有些完全不需要。ADF 不內建檢查內容，只提供插入點、呼叫方式與 Gate 保護：

```bash
node .claude/skills/adf-project-install/scripts/hooks.mjs run . --module modules/<module-id> --at after:development.backend   # 執行該插入點的 Hook
node .claude/skills/adf-project-install/scripts/hooks.mjs record . --module modules/<module-id> --hook HK-DBA-01 --result PASS --evidence "DBA 確認，Issue #12"
node .claude/skills/adf-project-install/scripts/hooks.mjs sample .                                                             # 只列出範例，不寫入
node .claude/skills/adf-project-install/scripts/rule-inventory.mjs . --json                                                    # 唯讀盤點規範覆蓋、跨 Module 規則與工具／CI 缺口
```

- 登記檔 `standards/hooks.md`（Human 維護，`APPROVED` 才生效）：位置（`before:<階段>`／`after:<階段>`／`before:completion`）、啟用、必要、適用、流程檔、指令（跨平台）、Windows 指令、Unix 指令、逾時。沒有這個檔案時不檢查。
- 指令型：只執行專案內的腳本，不經過 shell 字串；`0` 通過、`1` 違規、其他為工具錯誤。選出的指令在目前作業系統無法執行時為 `ERROR`，不會略過。本機 bat、CI Linux 時把檢查邏輯寫成 `.mjs`，或放在 jar、bat／sh 只負責呼叫。
- 流程型：AI 依 `standards/hooks/*.md` 執行後以 `record` 記錄，結案時交 Human 確認。
- `module-check.mjs --gate` 的 `G-13` 會重新執行必要的指令型 Hook，並偵測跳步、手寫結果、停用或修改 Hook 設定與腳本、檢查工具被修改。只在本機執行只能偵測；需要強制時在 CI 執行 `--gate` 並以 CODEOWNERS 保護 Hook 設定。
- 規則見 `core/module-format.md` 第 8 節；範例只能以 `hooks.mjs sample <project> <HK-...>` 或 `--all` 指定安裝，寫入前詢問 `[y/N]`，一律 `DRAFT` 且全部停用。

### 測試報告封存（v5.12.0）

工作目錄只保留目前 Work Item 的測試報告與證據檔，前一個 Work Item 的在開始新 Work Item 時封存（從工作目錄移除，git 中仍保留）。

```bash
node .claude/skills/adf-project-install/scripts/test-archive.mjs archive . --module modules/<id> --dry-run   # 列出要封存的檔案與大小，不寫檔
node .claude/skills/adf-project-install/scripts/test-archive.mjs archive . --module modules/<id>             # 詢問 [y/N] 後封存（--yes 略過）
node .claude/skills/adf-project-install/scripts/test-archive.mjs history . --module modules/<id>             # 封存紀錄
node .claude/skills/adf-project-install/scripts/test-archive.mjs restore . --module modules/<id> --work-item WI-012   # 取回到暫存資料夾
```

- 封存 Commit 預設 `work_item.base_ref`（`null` 時以 `--ref HEAD` 指定）；檔案未提交、內容與封存 Commit 不同、仍被本次報告引用，或封存 Commit 不在目前分支的歷史中時一個都不刪。不在版控內不封存。
- 驗收清單、`traceability.md` 不封存。`traceability.md` 的 Evidence 指向已封存的報告時，以 `test-history.md` 的封存 Commit 為準。
- `.git` 大小不會因封存而減少；截圖與 log 很多時可另以 Git LFS 管理 `modules/**/verification/evidence/**`（ADF 不強制）。規格見 `core/module-format.md` 12.7。

### 模組地圖（v5.11.0）

建立第一個 Module 前，先盤點專案決定 Module 怎麼切、各自負責哪些程式、先做哪個。

```bash
node .claude/skills/adf-project-install/scripts/module-map.mjs scan .                         # 唯讀：專案狀態、推薦策略與候選 Module
node .claude/skills/adf-project-install/scripts/module-map.mjs plan . --strategy S1 --write   # 產生 module-map.md 草稿（DRAFT，已存在不覆寫）
node .claude/skills/adf-project-install/scripts/module-map.mjs plan . --from features.txt      # 空專案：依作業清單（每行「<module-id> <名稱>」）產生候選
node .claude/skills/adf-project-install/scripts/module-map.mjs check .                        # 唯讀：地圖與 modules/、程式入口的差異（K-01～K-06）
```

| 策略 | 一個 Module 是 | 適合 |
|---|---|---|
| S1 依作業（建議預設） | 一個選單作業或一組緊密相關的畫面 | 移轉、後來導入、多人並行 |
| S2 依業務領域 | 一個業務領域的全部作業 | 空專案的小型系統（作業約 10 個以內）、一人開發 |
| S3 依程式結構 | 一個程式套件或目錄 | 沒有選單、畫面或路由可依據，或純後端服務 |

- `module-map.md` 的「模組清單」：Module、名稱、範圍（檔案、目錄或 `*`／`**`）、情境、優先順序、依賴、依據、Status（`PLANNED`／`ACTIVE`／`DROPPED`）；「未分配」列出盤點到但不建立 Module 的程式與原因。
- 只依檔名、include、選單與 SQL 字串判斷，不執行程式；辨識不到的部分由 AI 依程式證據補充並標 `REVIEW_REQUIRED`。工具與 AI 寫入一律 `DRAFT`，Human 確認後 `APPROVED`。
- `module-check.mjs` 只在專案有地圖但沒有列出該 Module 時回報 `K-02`；`K-*` 全部不阻擋結案。規格見 `core/module-format.md` 第 17 節。

### 專案導引（v5.10.0）

使用者常常修正同一個步驟的產出時（例如 Legacy 分析漏掉專案特有的共用 Util、測試少了某類情境），把「這一步要怎麼做、要注意哪裡」記成導引，插在該階段之前；之後每個 Module 執行到這一步，Skill 會先讀導引再開始。

```bash
node .claude/skills/adf-project-install/scripts/guidance.mjs list . --module modules/<module-id> --at before:analysis --skill adf-legacy-analysis   # 讀取適用的導引
node .claude/skills/adf-project-install/scripts/guidance.mjs record . --module modules/<module-id> --guide GD-LEGACY-01 --result APPLIED --evidence "LB-021、LB-022"
node .claude/skills/adf-project-install/scripts/guidance.mjs sample .                                                             # 只列出範例，不寫入
```

- 登記檔 `standards/guidance.md`（Human 維護，`APPROVED` 才生效）：導引（`GD-*`）、位置（只允許 `before:<階段>`）、啟用、逐項回應、適用 Skill、適用 Work Type、內容檔（`standards/guidance/*.md`）、說明。
- 「逐項回應」導引在階段完成前以 `record` 記錄（`APPLIED` 的 Evidence 寫對應的 Artifact ID 或 `檔案:行號`）；`module-check.mjs` 的 `I-01～I-08` 與 `G-17` 檢查格式、缺少回應、回應後導引被修改、本次停用或縮小導引。缺少回應不阻擋結案，交 Human 確認。
- 導引不能放寬規範：規定「產出必須是什麼」的內容寫成 `DEV-*`／`MIG-*`，判斷方式見 `core/module-format.md` 16.7；由 `adf-standard-authoring` 建議寫成規範、導引或 Hook。
- 範例 `GD-LEGACY-01`（建議）、`GD-TEST-01`（選填）只能以 `guidance.mjs sample <project> <GD-...>` 指定安裝，一律 `DRAFT` 且全部停用。

## Security

- **`adf-security-analysis`** — SECURITY_FIX 前分析 Finding、Attack Surface、Data Flow、Trust Boundary、Authorization、Validation 與必須保留的正常 Business Behavior。
- **`adf-security-verification`** — 驗證 Root Cause 已移除，並確認正常業務行為與 Regression 仍正確。

## Refactor

- **`adf-refactor-analysis`** — REFACTOR 前建立 Dependency、Call Path、Transaction、Side Effect、Exception、Session/Cache/Concurrency/Integration 行為基線；預設不允許 Behavior Change。

# 常見流程

### NEW
`feature-init → requirement-analysis → rules → standards → optional prototype/review → design → development → test-generation → new-test → traceability → acceptance-checklist（Human 簽核） → complete`

### CHANGE
`approved baseline + requirement delta → impacted rules/standards/design → implementation → change tests + regression → traceability → acceptance-checklist（Human 簽核） → complete`

### MIGRATION
`legacy-analysis → rules → standards → optional prototype/review → design → development → tests → legacy-baseline + new-test → normalization → comparison → traceability → acceptance-checklist（Human 簽核） → complete`

### RETROFIT_VERIFY
`legacy-analysis + target-analysis → rules/mapping → tests → legacy-baseline + new-test → normalization → comparison → traceability → findings`

### BASELINE_ADOPTION
`target-analysis → candidate rules → standards → HUMAN REVIEW → approved baseline → tests → traceability → BASELINE READY`

### SECURITY_FIX
`security-analysis → design/fix → security-verification → regression → traceability`

### REFACTOR
`refactor-analysis → behavior baseline → design/refactor → regression → behavior comparison → traceability`

# Standards Structure

```text
standards/
├── development/
│   └── frontend/
└── migration/
    └── frontend/
```

Development Standards 定義 Target 應如何設計；Migration Standards 定義 Legacy → Target 哪些轉換被允許。Module 的 `spec/standards.md` 只記錄該 Module 實際適用的 Standards。

# 安裝與移轉

## 全新專案：一鍵安裝

專案**從未使用過 ADF**（沒有 `.adf/`、`modules/`、`standards/`、任何 `adf-*` Skill 或舊版引用）時，在專案根目錄執行一行即可。前置條件：Node.js 18 以上（含 npx）。

**同一行指令會自動判斷**：全新專案 → 安裝；已安裝的專案 → 自動改執行[一鍵更新](#已安裝專案一鍵更新)；有舊版痕跡 → 停止並指向移轉 SOP。寫入任何檔案前都會列出摘要並詢問 `確定要繼續嗎？[y/N]`，回答 `y` 才執行。CI 等沒有終端機的環境請加 `--yes`（PowerShell：`-Yes`）或設定 `ADF_YES=1`。

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/chungtsai/adf-framework/main/scripts/install.sh | bash

# Windows PowerShell
irm https://raw.githubusercontent.com/chungtsai/adf-framework/main/scripts/install.ps1 | iex
```

也可以一次下載整包（所有 Skill、腳本、文件）再執行，不依賴單一檔案網址：

```bash
# macOS / Linux：下載到暫存目錄 → 執行 → 清除
ADF_REF=main; t=$(mktemp -d) && curl -fsSL "https://codeload.github.com/chungtsai/adf-framework/tar.gz/$ADF_REF" | tar -xz -C "$t" --strip-components=1 && bash "$t/scripts/install.sh"; rm -rf "$t"
```

```powershell
# Windows PowerShell
$r='main'; $t=Join-Path $env:TEMP "adf-$(New-Guid)"; Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/chungtsai/adf-framework/zip/$r" -OutFile "$t.zip"; Expand-Archive "$t.zip" $t; & (Get-ChildItem "$t\*\scripts\install.ps1").FullName; Remove-Item -Recurse -Force $t, "$t.zip"
```

`ADF_REF` 只決定安裝腳本取自哪個分支／tag；Skill 本身一律由 `npx skills` 從正式 tag（預設 v5.21.1）安裝，才能留下 `skills-lock.json` 來源紀錄。

腳本會依序：檢查是否為全新專案 → 下載同版本原始檔 → 專案層級 `npx skills add`（v5.21.1 全部 39 支）→ **逐檔比對每支 Skill 的 `SKILL.md`、`scripts/`、`assets/`、`references/` 都已放在正確位置且內容一致** → `PLAN`（計畫檔存在專案外暫存目錄）→ `APPLY` → `VERIFY`。只新增 Skill、`skills-lock.json` 與 `.adf/`，不碰其他檔案。有缺檔會停止並列出，不會自行補檔（補檔會與 `skills-lock.json` 雜湊不符）。

安裝完成後的位置（Claude Code 預設）：

```text
<project>/
├── .claude/skills/adf-*/        # 39 支 Skill，含 SKILL.md、scripts/、assets/、references/
├── skills-lock.json            # npx skills 來源與雜湊紀錄
└── .adf/project.yaml、migration.json、backups/
```

Codex 等其他 Agent 會放在 `.agents/skills/`。repo 根目錄的 `scripts/`、`tests/`、`docs/` 是框架維護用，不需要放進專案。

**安裝完成後請 commit 進版控**：Skill 目錄（`.claude/skills/`，以及存在時的 `.agents/skills/`）、`skills-lock.json`、整個 `.adf/`，之後的 `modules/`、`standards/` 也一樣。沒進版控時，團隊成員 clone 下來沒有 Skill，`git worktree` 開出的工作目錄也不會有這些檔案，Agent 會改讀主 checkout 的實體路徑。要用丟棄式副本試跑，先 commit 再開 worktree，或直接複製整個專案資料夾。

- 其他 Agent：`bash install.sh --agent codex`（PowerShell：`-Agent codex`），或設定環境變數 `ADF_AGENT`。
- 指定版本：`--version v5.6.0` 或 `ADF_VERSION`。Windows 無法建立符號連結時加 `--copy` / `-Copy`。
- 想先看腳本內容：先下載 `install.sh` 檢查後再以 `bash install.sh` 執行。
- 略過確認提示：`--yes`（`-Yes`）或 `ADF_YES=1`。
- 偵測到任何舊版 ADF 痕跡會在安裝前停止、不寫入任何檔案，請改用下方移轉 SOP。

## 已安裝專案：一鍵更新

已用一鍵安裝或 `adf-project-install` 完成導入（有 `.adf/migration.json`）的專案，直接再執行上面的一鍵安裝指令就會自動更新；也可以直接呼叫更新腳本：

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/chungtsai/adf-framework/main/scripts/update.sh | bash

# Windows PowerShell
irm https://raw.githubusercontent.com/chungtsai/adf-framework/main/scripts/update.ps1 | iex
```

腳本會依序：確認專案已完成導入 → 以目前版本 `VERIFY`（Skill 被手動修改就停止，避免覆蓋客製內容）→ 已是最新版就直接結束 → 下載目標版原始檔並確認新版接受目前 `.adf/project.yaml` → **顯示 `v舊 → v新` 並詢問確認** → **備份目前 Skill 與 `skills-lock.json` 到專案外** → 沿用原本的 Agent 與 copy／symlink 模式執行 `npx skills add` → 逐檔比對 → 以新版工具 `VERIFY`。任何一步失敗都會**自動還原為更新前版本**並重新 VERIFY。

只更新 Skill 與 `skills-lock.json`；不碰 `standards/`、`modules/`、CLAUDE.md、AGENTS.md、`.adf/`，不撤銷核准狀態。

- 指定版本：`--version v5.6.0`（PowerShell：`-Version`）或 `ADF_VERSION`；預設為 main 分支腳本所記錄的最新正式版。測試版見下方「測試版（beta）」。
- 覆寫自動偵測：`--agent codex`、`--copy` / `--no-copy`（PowerShell：`-Agent`、`-Copy` / `-NoCopy`）。
- 確定要覆蓋手動修改過的 Skill，或同版本重新安裝：`--force`（`-Force`）。
- 略過確認提示：`--yes`（`-Yes`）或 `ADF_YES=1`。
- 新版不相容目前專案設定時會在寫入前停止，改依下方 SOP。

## 測試版（beta）：正式發布前先試裝

每個版本在打正式 tag 前，先從發布分支打測試版 tag（`v5.6.0-beta.1`、`v5.6.0-beta.2`…，接近定版可用 `v5.6.0-rc.1`），在測試專案或分支實際安裝、更新與試跑 Skill；有問題就修正後打下一個 beta，沒問題再打正式 tag。正式版只在測試版驗收後發布，避免使用者裝到有問題的正式版。

```bash
# 指令取自測試版 tag 本身，再以 --version 指定同一個 tag
curl -fsSL https://raw.githubusercontent.com/chungtsai/adf-framework/v5.6.0-beta.2/scripts/install.sh | bash -s -- --version v5.6.0-beta.2

# Windows PowerShell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/chungtsai/adf-framework/v5.6.0-beta.2/scripts/install.ps1))) -Version v5.6.0-beta.2
```

- 已安裝的專案執行同一行指令會自動改為更新到測試版；回到正式版用 `--version v5.5.1`（或正式版發布後 `--version v5.6.0`）。
- 測試版與正式版的 Skill 內容版本相同（例如都是 `5.6.0`），差別只在 `skills-lock.json` 的 `ref`；`project.mjs` 接受 `v<版本>` 與 `v<版本>-beta.N`／`-rc.N`，但 39 支 Skill 的 `ref` 必須一致。`VERIFY` 會回報 `ref` 與 `prerelease`。
- 從測試版更新到同版號的正式版，更新腳本以 `skills-lock.json` 的 `ref` 判斷，不會誤判為「已是最新」。
- 測試版只建議用在測試專案或分支；腳本會在寫入前提示。版號格式不是 `vX.Y.Z`、`vX.Y.Z-beta.N` 或 `vX.Y.Z-rc.N` 時直接停止。
- 發布流程見 [docs/distribution.md](docs/distribution.md)「測試版與正式發布」。

## 專案起始規範：一鍵安裝

ADF 安裝完成後，選擇要採用的起始規範，寫入專案 `standards/`，作為新專案或移轉專案的初始基礎規則。規範分兩類，先處理建議項目，再處理選填項目：

1. **建議項目**：預設全部安裝，輸入不需要的編號排除（例如新專案排除第 8 項「移轉：舊程式有弱點不得照搬」）。
2. **選填項目**：預設不安裝，輸入編號才加入。

**建議項目（預設全部安裝，以編號排除）**

| 編號 | 規範 | 寫入 | 適用 |
|---|---|---|---|
| 1 | 安全性檢查：禁止以串接方式撰寫 SQL（SQL Injection） | `DEV-SEC-SQL-001` | 全部 |
| 2 | 資料範圍保護：第一層與第二層範圍相同，第二層不得只用 PK | `DEV-SEC-SCOPE-001` | 全部 |
| 3 | 功能權限：無權限必須限制存取 | `DEV-SEC-001` | 全部 |
| 4 | 大量資料：分頁查詢與最大筆數限制 | `DEV-PAGE-001` | 全部 |
| 5 | 修改與刪除：至少一個強制條件 | `DEV-SEC-WRITE-001` | 全部 |
| 6 | 檔案路徑保護：避免 Path Traversal，參數加 Token | `DEV-SEC-PATH-001`、`DEV-SEC-TOKEN-001` | 全部 |
| 7 | 有順序性的 API：以 Token 傳遞結果並限制資料範圍 | `DEV-SEC-TOKEN-001` | 全部 |
| 8 | 移轉：舊程式有弱點不得照搬，必須修復 | `MIG-SEC-001` | MIGRATION |
| 9 | 輸出編碼：防止 XSS | `DEV-SEC-XSS-001` | 全部 |
| 10 | 跨站請求偽造：GET 不異動，異動請求驗證 CSRF Token | `DEV-SEC-CSRF-001` | 全部 |
| 11 | 登入、密碼與 Session 管理 | `DEV-SEC-AUTH-001` | 全部 |
| 12 | 參數綁定白名單：不得把請求直接綁到 Entity | `DEV-SEC-BIND-001` | 全部 |
| 13 | 後端輸入驗證：前端驗證不能取代後端 | `DEV-SEC-INPUT-001` | 全部 |
| 14 | 個人資料與敏感資料保護 | `DEV-SEC-PII-001` | 全部 |
| 15 | 檔案上傳與匯出：類型、大小、存放位置與公式注入 | `DEV-SEC-UPLOAD-001` | 全部 |
| 16 | 機密資訊與設定管理 | `DEV-SEC-SECRET-001` | 全部 |
| 17 | 稽核日誌：誰在何時對哪筆資料做了什麼 | `DEV-SEC-AUDIT-001` | 全部 |
| 18 | 第三方元件：不得使用含已知高風險弱點的版本 | `DEV-SEC-DEP-001` | 全部 |

**選填項目（輸入編號才安裝）**

| 編號 | 規範 | 寫入 | 適用 |
|---|---|---|---|
| 19 | 年度：舊系統民國年 → 新系統西元年 | `DEV-DATE-001`、`MIG-DATE-001` | 全部 |
| 20 | 顯示規範（移轉）：新系統與舊系統一致即可 | `MIG-DISP-001` | MIGRATION |
| 21 | 顯示規範（新專案）：採用共用訊息 | `DEV-MSG-001` | NEW／CHANGE |
| 22 | 導向網址與伺服器端請求：Open Redirect、SSRF | `DEV-SEC-REDIRECT-001` | 全部 |
| 23 | XML 外部實體（XXE）與不安全的反序列化 | `DEV-SEC-XML-001` | 全部 |
| 24 | 作業系統指令：防止 Command Injection | `DEV-SEC-CMD-001` | 全部 |
| 25 | HTTP 安全標頭與伺服器設定 | `DEV-SEC-HEADER-001` | 全部 |
| 26 | 重複送出與同時修改 | `DEV-SEC-CONC-001` | 全部 |
| 27 | 請求頻率限制 | `DEV-SEC-RATE-001` | 全部 |
| 28 | API 錯誤回應與前端呈現 | `DEV-ERR-001` | 全部 |
| 29 | 空值（移轉）：null、空字串與未傳欄位的等同 | `MIG-NULL-001` | MIGRATION |
| 30 | 主從畫面：明細以 Dialog 在同一工作區處理 | `DEV-UI-MD-001`、`DEV-UI-DIALOG-001`、`MIG-UI-001` | 全部 |

```bash
# macOS / Linux：列出規範 → 輸入要排除的建議項目 → 輸入要加入的選填項目 → 選 DRAFT／APPROVED → 確認後寫入
curl -fsSL https://raw.githubusercontent.com/chungtsai/adf-framework/main/scripts/standards.sh | bash

# Windows PowerShell
irm https://raw.githubusercontent.com/chungtsai/adf-framework/main/scripts/standards.ps1 | iex
```

- 非互動（CI）：`bash -s -- --recommended --exclude 8 --add 19 --status DRAFT --yes`；`--exclude`、`--add` 可用編號、pack 代號或規範 ID（例如 `--add date,DEV-SEC-RATE-001`），`--exclude all` 表示建議項目全部不裝。PowerShell 用 `& ([scriptblock]::Create((irm …/standards.ps1))) -Recommended -Exclude 8 -Add 19 -Yes`。只看清單：`--list`／`-List`。
- 只安裝指定項目（不套用建議項目）：`--select 1,19`／`-Select 1,19`。
- 第 6、7 項共用 `DEV-SEC-TOKEN-001`，兩項都選時只寫入一次。
- 寫入狀態：`DRAFT`（預設，之後由 `adf-standard-authoring`／`adf-migration-rule-authoring` 審查後核准）或 `APPROVED`（確認已審閱內容，檔案會記錄 `approved_at`）。每個檔案都會記錄 `source`。
- 只新增檔案：同路徑或同 ID（含舊範例 `# DEV-…` 標題）已存在就略過，不覆蓋；不修改 Skill、`modules/`、`.adf/`。必須先完成 ADF 安裝（有 `.adf/migration.json`）。重新執行時已安裝的項目會略過，可用來補裝。
- 規範內容來源是 `adf-standard-authoring`／`adf-migration-rule-authoring` 的 `assets/standards/`，清單與分類在 `adf-project-install/references/standard-packs.json`（`category`）；預設取自 main，可用 `--ref`／`-Ref` 指定 tag。

### 之後再加入規範（提示詞）

初次安裝沒選的項目，或 ADF 更新後才新增的官方範例，可直接在 Agent 中要求加入，不必重跑一鍵安裝：

```text
請用 adf-standard-authoring 把官方規範【DEV-SEC-XSS-001、DEV-SEC-RATE-001】加入本專案 standards/：
先列出清單與狀態，以 --dry-run 告訴我會寫入哪些檔案，我確認後以 DRAFT 寫入；已有同 ID 的規範不要覆蓋。
```

## 既有專案：移轉與升級

統一使用專案層級 `npx skills`。正式版本指令、手動來源轉接、前置備份與回復，從 v5.0 導入見 [v5.0 → v5.1 SOP](docs/upgrades/5.0-to-5.1.md)，從 v5.1 升級見 [v5.1 → v5.2 SOP](docs/upgrades/5.1-to-5.2.md)，從 v5.2 升級見 [v5.2 → v5.3 SOP](docs/upgrades/5.2-to-5.3.md)，從 v5.3 升級見 [v5.3 → v5.4 SOP](docs/upgrades/5.3-to-5.4.md)，從 v5.4 升級見 [v5.4 → v5.5 SOP](docs/upgrades/5.4-to-5.5.md)，從 v5.5 升級見 [v5.5 → v5.6 SOP](docs/upgrades/5.5-to-5.6.md)，從 v5.6 升級見 [v5.6 → v5.7 SOP](docs/upgrades/5.6-to-5.7.md)，從 v5.7 升級見 [v5.7 → v5.8 SOP](docs/upgrades/5.7-to-5.8.md)，從 v5.8 升級見 [v5.8 → v5.9 SOP](docs/upgrades/5.8-to-5.9.md)，從 v5.9 升級見 [v5.9 → v5.10 SOP](docs/upgrades/5.9-to-5.10.md)，從 v5.10 升級見 [v5.10 → v5.11 SOP](docs/upgrades/5.10-to-5.11.md)，從 v5.11 升級見 [v5.11 → v5.12 SOP](docs/upgrades/5.11-to-5.12.md)，從 v5.12 升級見 [v5.12 → v5.13 SOP](docs/upgrades/5.12-to-5.13.md)，從 v5.13 升級見 [v5.13 → v5.14 SOP](docs/upgrades/5.13-to-5.14.md)，從 v5.14 升級見 [v5.14 → v5.15 SOP](docs/upgrades/5.14-to-5.15.md)，從 v5.15 升級見 [v5.15 → v5.16 SOP](docs/upgrades/5.15-to-5.16.md)，從 v5.16 升級見 [v5.16 → v5.17 SOP](docs/upgrades/5.16-to-5.17.md)，從 v5.17 升級見 [v5.17 → v5.19 SOP](docs/upgrades/5.17-to-5.19.md)，從 v5.19 更新見 [v5.19 → v5.20 SOP](docs/upgrades/5.19-to-5.20.md)。v5.9.0 tag 發佈前，main 分支僅為候選版。

官方範本各自只有一個 owner，資源清單位於 `skills/adf-project-install/references/resources.json`；不建立專案 `.adf/templates/` 或客製範本。共用 Review 也採單一來源。規範範例歸位至 authoring Skills 的 assets，專案實際規範維持 `standards/`。

專案保留 `standards/`、`modules/`、CLAUDE.md、AGENTS.md；移轉記錄位於 `.adf/project.yaml` 與 `.adf/migration.json`。不新增 Issue Tracking。更新 Skill 不重產既有文件、不撤銷已核准狀態。

repository 維護檢查：`npm run validate`、`npm test`（含一鍵安裝與一鍵更新腳本的離線測試）。舊 `scripts/init.js` 現在只讀取，不再初始化或複製檔案。

# 最重要的原則

**AI 不是 Source of Truth。** Source of Truth 來自 Requirement、Legacy/Target Evidence、Approved Standards、Approved Baseline/Design、Executable Tests 與 Verification Evidence。

ADF 的核心是：**從「相信 AI」轉成「相信證據」。**

