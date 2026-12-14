# 提案：專案模組盤點與切分策略（Module Map，`module-map.md` 與 `module-map.mjs`）

> 狀態：**已實作（v5.11.0）**。Q1～Q4 依建議確認：v5.11.0、不新增 Skill（`adf-feature-init` 負責、工具在 `adf-project-install/scripts/module-map.mjs`）、預設 S1、第一版不含報表區塊與自動駕駛排程。正式規範是 `core/module-format.md` 第 17 節，與本文件不同時以正式規範為準（例如 `module-check.mjs` 只做 `K-02`；`K-06` 的「可能過細」只對沒有選單依據的候選提示）。

---

## 0. 目的與範圍

ADF 的隔離邊界是 Module（每個 Module 同一時間只有一個 Active Work Item），但目前**怎麼切 Module 完全靠使用者自己決定**：`adf-feature-init` 只負責「建立或重用」，沒有人在建立第一個 Module 之前看過整個專案。結果常見三種問題：

| 問題 | 後果 |
|---|---|
| 切太大（整個「請假系統」一個 Module） | 同一時間只能有一個 Work Item，多人無法並行；一次 CHANGE 的 Regression 範圍過大 |
| 切太細（每支 API 一個 Module） | Module Links（`X-*`）暴增；同一張表被十幾個 Module 共用，規則重複 |
| 切法不一致（有的依畫面、有的依程式目錄） | 報表、追溯與移轉進度無法比較；後來導入時不知道哪些程式還沒有 Module 負責 |

本提案在**專案初始化前（或後來導入時）**增加一次「模組盤點」：工具掃描專案，依專案狀態推薦切分策略與候選 Module 清單，Human 選擇並核准後寫成專案根目錄的 `module-map.md`；之後 `adf-feature-init` 建立 Module 時依地圖取得 Module ID、範圍與建議的 Work Type。

### 0.1 適用的三種專案狀態

| 狀態 | 判斷（工具自動偵測） | 盤點做什麼 |
|---|---|---|
| **A. 空專案** | 沒有原始碼、沒有 `modules/` | 依需求文件或使用者描述的業務功能（選單、作業清單）推薦切分，產生候選清單 |
| **B. 後來導入** | 有原始碼（Target 或 Legacy），`modules/` 為空或很少 | 掃描程式入口（頁面、路由、Controller、選單設定）與資料表，依證據分組成候選 Module，並建議每個 Module 的情境（`NEW`、`MIGRATION`、`BASELINE_ADOPTION`、`RETROFIT_VERIFY`） |
| **C. 已有 Module** | `modules/` 已有 Module | 盤點覆蓋缺口：哪些程式入口沒有任何 Module 負責、哪些 Module 範圍重疊或過大；只提出新增或調整建議，不改既有 Module |

### 0.2 設計原則

1. **建議，不強制**：沒有 `module-map.md` 的專案行為與現在完全相同；地圖只供 `adf-feature-init` 參考與報表顯示。
2. **證據導向**：B／C 的每個候選 Module 都列出依據（檔案、路由、選單設定、資料表），工具不憑名稱猜業務意義；分組有疑問時標 `REVIEW_REQUIRED` 交 Human。
3. **AI 不能核准地圖**：工具與 AI 寫入一律 `DRAFT`；Human 核准後 `APPROVED`。
4. **不改既有 Module**：盤點只新增地圖與建議；既有 Module 的範圍調整走 CHANGE。
5. **與現有機制分工**：術語交 `glossary.md`、跨 Module 呼叫交 Module Links、規範交 `standards/`；地圖只記「有哪些 Module、各自負責什麼、先做哪個」。

---

## 1. 切分策略（工具推薦其中一種，Human 可改）

| 策略 | 一個 Module 是 | 適合 | 不適合 |
|---|---|---|---|
| **S1 依作業（建議預設）** | 一個選單作業或一組緊密相關畫面（例：`leave-request` 請假申請、`leave-query` 請假查詢） | 移轉（MIGRATION）、後來導入、多人並行；與 ADF 範例與 Legacy 頁面對應最直接 | 作業之間大量共用同一段業務規則 |
| **S2 依業務領域** | 一個業務領域的全部作業（例：`leave` 含申請、查詢、簽核） | 空專案的小型系統（作業少於約 10 個）、一人開發 | 大系統、多人並行（同一時間只能一個 Work Item） |
| **S3 依程式結構** | 一個程式套件或目錄（例：`com.x.leave`） | 後來導入但沒有選單或路由可依據、純後端服務 | 一個目錄混合多個作業時，追溯與驗收不好對應使用者 |
| **共用 Module（任何策略可加）** | 被多個作業使用的共用功能（例：`common-code` 代碼維護、`auth` 登入權限） | 共用元件需要自己的規則與測試時 | 只是工具函式（留在程式，不需要 Module） |

推薦邏輯（工具輸出理由，Human 決定）：

- A 空專案：作業數 ≤ 10 且單人 → S2；否則 S1。
- B 後來導入：有選單設定或可辨識的頁面／路由 → S1；只有後端套件 → S3。有 Legacy 的作業建議 `MIGRATION`，只有現行程式的建議 `BASELINE_ADOPTION`，新舊都在且已移轉的建議 `RETROFIT_VERIFY`。
- 粒度檢查（三種策略都做）：一個候選 Module 的入口（畫面、API）超過約 8 個、或資料表超過約 6 張時提示「可能過大」；一個入口就獨立成 Module、且與另一個 Module 共用全部資料表時提示「可能過細，建議合併」。門檻可在地圖中調整。

---

## 2. `module-map.md`（專案根目錄）

```markdown
---
status: DRAFT
strategy: S1
---
# 模組地圖

## 模組清單
| Module | 名稱 | 範圍 | 情境 | 優先順序 | 依賴 | 依據 | Status |
|---|---|---|---|---|---|---|---|
| leave-request | 請假申請 | legacy/leave/apply.asp、LeaveDao.asp#insert | MIGRATION | 1 | auth | menu.xml:12 | PLANNED |
| leave-query | 請假查詢 | legacy/leave/query.asp | MIGRATION | 2 | leave-request | menu.xml:13 | PLANNED |
| auth | 登入與權限 | legacy/common/login.asp、sec-config.xml | MIGRATION | 0 |  | 共用：被 14 個頁面引用 | PLANNED |

## 未分配
| 範圍 | 原因 | 處理 |
|---|---|---|
| legacy/tools/*.asp | 管理員工具，沒有選單入口 | 待 Human 決定（不移轉／另建 Module） |
```

- **Status**：`PLANNED`（尚未建立）、`ACTIVE`（`modules/<id>` 已存在，工具自動判定，不需手填）、`DROPPED`（決定不做，保留列）。
- **情境**：`NEW`／`MIGRATION`／`BASELINE_ADOPTION`／`RETROFIT_VERIFY`，`adf-feature-init` 依此與 `core/invariants.md` Work Model 表填 manifest。
- **依賴**：預估的 Module Links 目標；建立後以實際的 `### Module Links` 為準。
- **未分配**：盤點時找到、但還沒有 Module 負責的範圍；不得默默略過。

---

## 3. 工具 `module-map.mjs`（`adf-project-install/scripts/`）

```bash
node <skill-root>/scripts/module-map.mjs scan <project> [--json]          # 唯讀：偵測狀態 A/B/C、技術棧、入口與資料表、推薦策略與候選清單
node <skill-root>/scripts/module-map.mjs plan <project> --strategy S1 [--write]   # 產生 module-map.md 草稿（只新增，已存在時只列差異）
node <skill-root>/scripts/module-map.mjs check <project> [--json]         # 唯讀：地圖與 modules/ 的差異、覆蓋缺口、粒度提示（K-*）
```

- 掃描沿用 `rule-inventory.mjs` 的技術棧偵測；入口辨識第一版支援：ASP／JSP 頁面、Spring `@*Mapping`、Vue Router／`views/` 目錄、Struts／選單 XML、`*.sql` 與 MyBatis mapper 中的資料表名稱。辨識不到的語言或框架只列目錄結構，交 AI 依 Skill 步驟補充並標 `REVIEW_REQUIRED`。
- 不連網、不執行專案程式、不改 `modules/`。

### 3.1 檢查代碼（`K-*`，全部只提示、不阻擋結案）

| 代碼 | 等級 | 說明 |
|---|---|---|
| `K-01` | WARN | `module-map.md` 格式錯誤或缺欄位 |
| `K-02` | WARN | `modules/` 有 Module 但地圖沒有列出 |
| `K-03` | INFO | 地圖 `PLANNED` 的 Module 尚未建立（進度提示） |
| `K-04` | WARN | 程式入口沒有任何 Module 負責，也不在「未分配」 |
| `K-05` | WARN | 兩個 Module 的範圍重疊 |
| `K-06` | INFO | 粒度提示：可能過大／過細 |

`module-check.mjs` 只在 Module 不在地圖時回報 `K-02`（單一 Module 的視角）；其他代碼由 `module-map.mjs check` 與報表顯示。

---

## 4. 流程整合

1. **初始化時**：`install.sh`／`install.ps1` 完成 VERIFY 後的「下一步」提示加入「盤點模組」；`adf-project-install` 的步驟在安裝完成後建議執行 `module-map.mjs scan`。
2. **Skill 歸屬（Q2）**：盤點與地圖由 `adf-feature-init` 負責（新增「建立第一個 Module 前：模組盤點」步驟）；不新增 Skill。
3. **建立 Module 時**：`adf-feature-init` 讀 `APPROVED` 地圖，使用者指定的 Module 不在地圖時提醒並詢問是否加入；Module ID、範圍與情境依地圖填寫，仍由使用者確認。
4. **後來導入**：`adf-baseline-adoption`、`adf-migrate` 開始前若沒有地圖，建議先盤點（不強制）。
5. **自動駕駛**：`adf-autopilot` 可依地圖的優先順序與依賴排定 Module（第二階段，不在第一版）。
6. **報表**：`report.mjs` 新增「模組地圖」區塊：規劃中／進行中／已結案數量與未分配範圍（第二階段亦可）。
7. **網站**：新增情境「專案剛導入：先盤點模組」，提示詞範例與檔案說明同步。

---

## 5. 待確認

- **Q1 目標版本**：建議放 **v5.11.0**（v5.10.0-beta.1 還沒發布，但 5.10 的範圍已經驗收過一輪；放進 5.10 會讓測試版重來）。
- **Q2 Skill 歸屬**：建議**不新增 Skill**，由 `adf-feature-init` 負責盤點步驟、工具放 `adf-project-install/scripts/`（Skill 數維持 38，不影響安裝清單與網站大量文字）。另一個選項是新增 `adf-module-strategy`（Skill 增為 39，職責較清楚）。
- **Q3 預設策略**：建議 **S1 依作業**為預設，空專案且作業少時改推 S2。
- **Q4 第一版範圍**：建議第一版做 `scan`／`plan`／`check`、`K-01～K-06`、`adf-feature-init` 整合、安裝後提示與網站；報表區塊與自動駕駛排程放第二階段。
