# 提案：進度報表資料與畫面分離、歷次快照與版本比較

> 狀態：已實作，納入 v5.8.0（`v5.8.0-beta.3` 起）；正式規格見 `core/module-format.md` 第 10 節。延續 `docs/proposals/ask-report.md`。
>
> 調整（v5.8.0 正式版前）：開啟報表網頁從 `adf-ask` 拆出，改由新 Skill `adf-report` 負責，且只在使用者輸入 `/adf-report` 時執行（`disable-model-invocation: true`）；`adf-ask` 只用 `--json`。原因是 `adf-ask` 容易被一般的進度詢問觸發，每次都開瀏覽器並啟動伺服器。下文提到「`adf-ask` 開啟報表」處，現行規格以 `core/module-format.md` 第 10 節為準。
>
> 本提案推翻 `ask-report.md` 決定紀錄第 2 點「歷次快照本版不做」，並調整第 1 點「只寫系統暫存」：快照改存專案 `.adf/reports/`。

## 1. 需求

1. **資料與畫面分開**：報表資料存成 JSON，依產生時間保留在專案 `.adf/` 內；畫面是固定的 viewer，讀資料顯示。
2. **網頁上點「更新資料」**：開著報表時按按鈕即重新計算並在 `.adf/` 產生新的資料檔，不必回到終端機。
3. **`adf-ask` 只開網頁**：不一定每次都建立新資料；頁面顯示資料更新時間，可切換歷次版本，選兩個版本比較數據，以圖表呈現。

## 2. 現況限制

- 目前 `report.mjs` 把資料直接內嵌在單檔 HTML，寫到系統暫存，每次執行都重算；沒有歷史。
- 以 `file://` 開啟的網頁**不能執行程式也不能寫檔**，所以「網頁上按更新」一定要有一個本機程式接收請求。→ 新增本機伺服器模式 `serve`（只綁 `127.0.0.1`）。
- `adf-ask` 是 READ ONLY。→ `adf-ask` 只啟動檢視、不建立快照；快照由 Human 在頁面上按「更新資料」（或其他可寫入的 Skill／CLI）建立。

## 3. 架構

```
                       ┌──────────── 計算（沿用，不另訂規則）───────────┐
modules/*/ ──▶ module-check.mjs（checkModule + gate）──▶ buildReport() ──▶ 報表資料（format 2）
                                                                          │
              ┌───────────────────────────────────────────────────────────┤
              ▼                                                           ▼
   .adf/reports/                                               --json（stdout，不寫檔）
     index.json              ◀── 快照目錄（時間、標籤、摘要數字）
     snapshots/<id>.json     ◀── 每次一份完整資料
              │
              ▼
   viewer.html（Skill 內固定檔，不複製到專案）
     ├─ serve 模式：http://127.0.0.1:<port>/?t=<token>  → 可「更新資料」、讀專案檔案
     └─ 匯出模式：--out x.html，把 viewer + index + 選定快照內嵌成單檔（離線、可轉寄，唯讀）
```

### 3.1 檔案位置

| 檔案 | 位置 | 說明 |
|---|---|---|
| Viewer | `skills/adf-project-install/assets/report/viewer.html` | 純 HTML/CSS/JS，無外部資源；資料來源由頁面判斷（伺服器 API 或內嵌 JSON） |
| 快照目錄 | 專案 `.adf/reports/index.json` | `[{id, generated_at, trigger, label, git, totals}]`，趨勢圖只讀這份，不必載入全部快照 |
| 快照 | 專案 `.adf/reports/snapshots/<id>.json` | `id` = UTC 時間 `20261203T062015Z`（同秒重複加 `-2`），檔名即排序 |

### 3.2 快照資料（format 2）

沿用 format 1 的欄位，調整如下：

- 新增 `snapshot: {id, trigger: "web"|"cli"|"skill", label, git: {commit, branch, dirty}}`：`git` 讓比較時看得出兩版之間程式碼是否有變。
- **移除 `sitemap`**：檔案樹屬於「現在」，改由伺服器即時提供（`/api/sitemap`），快照只存數字與檢查結果，檔案較小。
- **快照一律涵蓋全部 Module**（`--module` 只影響畫面預設頁），否則不同版本無法比較。
- `--next`（`adf-ask` 的建議）**不寫入快照**：它是當下的判斷，只在本次開啟的頁面顯示，標示「adf-ask 建議」。
- **內容沒變就不新增**：除 `generated_at`／`snapshot` 外與最新一份相同時，不寫檔，頁面提示「資料沒有變化（沿用 <時間>）」。

## 4. 指令

```bash
node <skill-root>/scripts/report.mjs <project>                    # 開啟報表（= serve），不建立快照
node <skill-root>/scripts/report.mjs <project> snapshot [--label <文字>]   # 建立快照（CLI／可寫入的 Skill 用）
node <skill-root>/scripts/report.mjs <project> list               # 列出快照
node <skill-root>/scripts/report.mjs <project> --json             # 現在的資料，不寫檔（同 v5.8.0）
node <skill-root>/scripts/report.mjs <project> --out <file.html> [--since <id>]   # 匯出離線單檔（內嵌快照）
```

共用選項：`--module <id>`（預設開啟的頁面）、`--next <module>=<skill>`、`--no-open`、`--no-git`、`--port <n>`。

- 專案沒有任何快照時，`serve` 顯示空狀態與「建立第一份資料」按鈕；**不自動建立**（維持 `adf-ask` 唯讀）。
- `--json` 行為不變，`adf-ask` 文字回覆仍可直接用它取得即時數字。

## 5. 本機伺服器（`serve`）

| 路由 | 方法 | 說明 |
|---|---|---|
| `/` | GET | viewer.html |
| `/api/index` | GET | `index.json` |
| `/api/snapshots/<id>` | GET | 單一快照（`id` 以正規式驗證，不接受路徑） |
| `/api/refresh` | POST | 執行 `buildReport` → 寫快照 → 回傳新的目錄項目；同時只允許一個，進行中回 409 |
| `/api/sitemap` | GET | 目前的 `modules/`、`standards/`、`.adf/` 檔案樹 |
| `/files/<path>` | GET | 以純文字顯示專案檔案（http 頁面不能開 `file://`）；限專案內、拒絕 symlink 逃逸與 `..` |
| `/api/ping` | POST | 頁面每 60 秒送一次，作為存活訊號 |

安全與生命週期：

- 只綁 `127.0.0.1`、隨機埠；啟動時產生一次性 token，放在開啟的網址，所有 `/api/*`、`/files/*` 都要帶（防其他網站對 localhost 發請求）；檢查 `Host` 為 `127.0.0.1:<port>`（防 DNS rebinding）。
- 只寫 `.adf/reports/`，不修改任何 Artifact；更新時結案預檢一樣**不重新執行 Hook**（`rerunHooks: false`）。
- 沒有頁面連線（無 ping、無請求）超過 30 分鐘自動結束；終端機 Ctrl+C 也可結束。`adf-ask` 以背景方式啟動，回覆網址後不等待。
- 同一專案已有伺服器在跑時（`.adf/reports/.server.json` 記錄 PID、埠、token，PID 存活才算），直接開啟既有網址，不另開一個。

## 6. 畫面

```
┌ ADF 進度報表：my-project ───────────────────────────────────────────────┐
│ 資料時間：2026-12-03 14:20（3 小時前）[版本 ▼ 12/03 14:20 結案 M-001]  [⟳ 更新資料] │
│ 總覽 │ Module │ 比較 │ 趨勢 │ 網站地圖                                         │
└──────────────────────────────────────────────────────────────────────────┘
```

- **資料時間**：每頁頁首顯示目前檢視的快照時間與相對時間；超過 24 小時標示「資料可能已過時」。檢視的不是最新一份時顯示「歷史版本」標記與「回到最新」。
- **版本選單**：列出所有快照（時間、標籤、觸發來源），切換後總覽／Module 頁面整個換成該版本。選擇記在網址 hash（`#overview@20261203T062015Z`），可直接分享或重新整理。
- **更新資料**：只在 serve 模式出現；按下顯示進度，完成後自動切到新版本並提示「新增版本」或「資料沒有變化」。匯出的單檔與伺服器已結束時按鈕停用，說明如何重新開啟。

### 6.1 比較（新）

選「基準版本 A」與「比較版本 B」（預設：最新一份 vs. 前一份；可快速選「7 天前」「上一個有標籤的版本」）。

| 區塊 | 內容 | 圖表 |
|---|---|---|
| 總覽差異 | Module 數、整體 Stage 完成 %、READY／HUMAN_REQUIRED／BLOCKED／無法檢查、錯誤、警告、Blockers：A → B 與增減 | KPI 卡加 ▲▼ 與差值（改善綠、退步紅；錯誤數下降算改善） |
| 結案預檢流向 | 每個 Module 的結論由 A 到 B 的變化（BLOCKED → READY 等） | 兩欄對照長條（A／B 各一條堆疊） |
| Module 差異表 | 每列：進度 % A→B、完成的 Stage、結論變化、錯誤／警告／Blocker 增減、覆蓋率增減；新增／移除的 Module 標示；預設只顯示有變化的列 | 進度用雙色長條（A 淺、B 深） |
| Stage 完成度 | 各 Stage 在所有 Module 的完成數 A vs. B | 分組長條 |
| 覆蓋率 | 單一 Module 時：Requirement／Rule／FS／本次變更／Legacy／驗收 A vs. B | 分組長條 |
| 檢查發現 | 新出現、已解決（以 `code + 檔案 + 訊息` 比對，不用行號）| 清單，可連到檔案 |
| 程式碼版本 | 兩版的 git commit／branch／是否有未提交變更 | 文字 |

### 6.2 趨勢（新）

讀 `index.json` 的摘要數字（不載入每份快照），預設最近 30 份，可選範圍：

- 整體 Stage 完成 % 折線；結案預檢結論堆疊面積；錯誤／警告／Blockers 折線。
- 有標籤的快照在 X 軸標記（例如「結案 M-001」），點任一點即切到該版本；拖選兩點即進入比較。
- 單一 Module 趨勢：選 Module 後顯示其進度 % 與結論的變化（此時才載入該範圍的快照）。

圖表一律用內嵌 SVG 自繪（離線、內網可用，不引用 CDN），配色沿用現有 CSS 變數並支援深色模式，色彩以外另有 ▲▼ 與文字，不只靠顏色辨識。

## 7. Skill 整合

| Skill | 變更 |
|---|---|
| `adf-ask` | 使用者要「報表」「進度」「比較」時，背景執行 `report.mjs <project> [--module <id>] --next <id>=<skill>`，回覆網址、最新快照時間與重點數字；**不建立快照**。快照超過 24 小時或沒有快照時，提醒使用者在頁面按「更新資料」。只要數字時仍用 `--json`。 |
| `adf-development-complete` | 結案前以 `report.mjs <project> snapshot --label "結案 <module-id>"` 建立有標籤的快照（此 Skill 本來就可寫入），作為 Human Completion Gate 的證據與日後比較的基準點。 |
| 其他（P2／P3） | `adf-traceability-check`、`adf-acceptance-checklist`、`adf-result-comparison` 完成時可建立帶標籤的快照；依使用回饋再加。 |

## 8. 相容與單一來源

- `core/module-format.md` 第 10 節改寫（serve、快照、format 2、比較規則、安全限制），仍是唯一規格；`adf-ask`、`adf-development-complete` 只引用。
- `--json` 的 format 改為 2（多 `snapshot`、少 `sitemap`）；`--json` 不寫檔，`snapshot` 欄位為 `null`。viewer 讀到 format 1 的資料時照常顯示（沒有快照資訊）。
- 數字計算全部留在 `buildReport`（伺服器、`snapshot`、`--json`、匯出共用同一個函式），viewer 只做比較時的相減與排序，不重算覆蓋率或 Gate。
- 測試（`tests/report.test.mjs`）：快照命名與同秒去重、內容未變不寫檔、index 與快照一致、伺服器 token／Host 檢查、`/files/` 拒絕逃逸、refresh 並行 409、閒置結束、匯出單檔可離線開啟、比較的差值計算（抽成可測的純函式）。
- 需同步：README、`docs/releases/<版本>.md`、`docs/upgrades/` SOP、操作台網站（`prompts`、`files` 加 `.adf/reports/`、「常見狀況」、「v 改了什麼」）。

## 9. 決定紀錄

1. **快照提交到 git**：團隊共用同一條趨勢線、結案快照可追溯。
2. **保留期限**：每次建立後自動保留最新 10 份**沒有標籤**的資料；有標籤（結案等里程碑）與無法讀取的檔案不刪；另提供 `prune --keep <n>` 手動清理。
3. **版本**：維持 v5.8.0（測試版 `v5.8.0-beta.3` 起），不另開 v5.9.0。
4. **伺服器**：閒置 30 分鐘自動結束（`--idle` 調整）；預設由作業系統配置隨機高位埠，不使用 80、443、3000、5000、5173、8000、8080、8443、8888、9000 等常用服務埠，`--port` 指定這些埠或 1024 以下時拒絕。

## 10. 實作時與設計的差異

- **不另存 `index.json`**：快照檔名即時間，伺服器讀目錄產生清單；避免多人各自建立快照後提交 `index.json` 衝突。快照數量有上限（10 份＋有標籤的），讀全部摘要成本低。
- **伺服器狀態檔放系統暫存資料夾**（不在 `.adf/reports/`），避免 PID、token 被提交。
- **`report.mjs <project>`（`open`）在背景啟動伺服器**後立即結束，`adf-ask` 不必等待；`serve` 為前景模式。
- **更新為同步計算**，同一時間只會有一個，不需要 409。
- **趨勢頁**：以點擊任一點切換版本、資料清單「與前一份比較」取代拖選兩點。
- **比較邏輯單一來源**：`compareReports` 是自足函式，Node 測試直接呼叫，畫面由 `report.mjs` 以原始碼注入。
- **匯出單檔**：沒有任何快照時內嵌一份當下計算、標示「未保存」的資料（`trigger: export`），不寫入 `.adf/reports/`。
