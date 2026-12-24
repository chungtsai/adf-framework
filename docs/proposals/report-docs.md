# 提案：把 Module 與規範文件加入進度報表查詢

> 狀態：階段 1（文件閱讀頁）已實作於 `feat/report-docs`，尚未決定納入版本；正式規格見 `core/module-format.md` 10.12。階段 2～4 待確認。延續 [ask-report.md](ask-report.md) 與 [report-history.md](report-history.md)。

## 1. 問題

進度報表（`report.mjs`）從 Markdown 取出的是進度、ID、狀態與覆蓋率。要看規則的條件、測試步驟、決策理由時，只能點檔案連結看**純文字原始檔**：表格是一整列 `|`，欄位多的測試案例幾乎無法閱讀；`glossary.md` 與 `module-map.md` 不在伺服器開放的範圍，完全打不開。

以一個實際的移轉專案（3 個 Module）量測，約 630 KB 的 Markdown／manifest 中約 138 KB 不在 Module 的檔案清單內（決策紀錄、安全驗證、畫面原型、規範、術語）。

## 2. 盤點

### 2.1 沒有列入 Module 檔案清單

| 文件 | 導入前 | 查詢價值 |
|---|---|---|
| `glossary.md` | 打不開 | 術語、定義、避免使用的說法、適用 Module |
| `module-map.md` | 打不開（只有移轉進度使用狀態） | Module 範圍、依賴、未分配項目 |
| `standards/**` | 只在網站地圖 | 規範內容、版本、狀態 |
| `decisions/<WI>.md` | 只在網站地圖 | 問題、決定、其他選項、決定者 |
| `verification/hooks.md`、`guidance.md`、`test-history.md`、`alm-mapping.md` | 只在網站地圖 | Hook 結果、導引回應、封存的測試報告、ALM 對照 |
| 專案自訂文件（`prototype.md`、`security-verification.md` 等） | 只在網站地圖 | 直接閱讀 |

### 2.2 已讀取，但只顯示一部分

| 來源 | 目前顯示 | 缺少 |
|---|---|---|
| `requirements.md` | ID、名稱（80 字）、狀態 | 完整描述、來源 |
| `rules.md` | 規則（80 字） | 條件、預期行為、Boundary、Evidence |
| `legacy-behavior.md` | 行為摘要、涵蓋率 | 入口、8 類盤點、證據位置、無法取得清單、Finding |
| `functional-scenarios.md` | 操作流程摘要 | 前置條件、測試輸入、畫面預期、資料驗證 |
| `test-cases.md` | 預期結果摘要 | 名稱、步驟、Verification |
| `test-report-*.md` | 連結、檢查結果 | `TR-*`、證據截圖、異常與備註 |
| `comparison.md` | 分類統計 | 每筆差異的 Legacy、Target、依據、處理 |
| `acceptance-*.md` | 驗收覆蓋率 | 驗收項目、結果、簽核、未解決項目 |
| `design.md` | 資料表、模組關聯 | 架構、API、前後端、安全、錯誤處理 |
| `specification.md`、`spec/standards.md` | 連結、檢查結果 | 全文、適用理由 |
| `manifest.yaml` | 變更數量、Blockers | 本次變更的 ID、影響範圍、核准的行為變更 |

## 3. 原則

- **內文不進快照**：快照提交到 git 並保留多份，放入內文會重複膨脹，也會留下已從檔案刪除的敏感內容。內文由本機伺服器即時讀取。
- **標清楚版本**：閱讀的是目前的檔案，不是報表版本當時的內容；頁首固定標示，並隱藏版本選單。
- **唯讀、不另訂規則**：只顯示內容。格式檢查、覆蓋率與結案預檢仍以 `module-check.mjs` 為準。
- **安全**：文件內容一律跳脫，HTML 不執行；連結只接受 `http`、`https`、`mailto` 與專案內檔案；不載入外部圖片；專案根目錄只額外開放 `glossary.md` 與 `module-map.md`。
- **離線單檔預設不含內文**：避免規格與測試資料隨檔案外流。
- **不加外部套件**：Markdown 轉換自行實作並可單獨測試；Mermaid 以原始碼顯示。

## 4. 網站結構

原本 10 個平行頁籤改為分組：

| 組 | 頁面 |
|---|---|
| 進度 | 總覽、Module 進度、變更紀錄、移轉進度、比較、趨勢 |
| 關聯 | 追溯圖、模組關聯、資料表 |
| 文件 | 文件閱讀（階段 1）、網站地圖；之後加入規格查詢（階段 2）、規範、術語、決策（階段 3） |

既有網址（`#trace`、`#m/<id>` 等）不變。

## 5. 階段

| 階段 | 內容 | 狀態 |
|---|---|---|
| 1 | 文件清單、文件閱讀頁（目錄、寬表格改卡片、ID 連到定義位置、檢查發現跳到該行）、頁籤分組 | 已實作 |
| 2 | ID 詳細頁（完整欄位、上下游、測試結果，以 Module＋ID 為鍵）與規格查詢（跨 Module 依類型、狀態篩選） | 待確認 |
| 3 | 跨文件全文搜尋；規範、術語、決策專頁 | 待確認 |
| 4 | 測試證據圖庫、離線匯出含內文（須明確指定，例如 `--with-docs`）、以快照的 commit 取回歷史內文 | 視使用情況 |

階段 2 需要 `module-check.mjs` 保留目前未解析的欄位（例如 Rule 的 Boundary、TC 的 Verification），擴充時要確認既有檢查結果不變。階段 4 的歷史內文在快照 `dirty` 時無法完整還原，畫面要標示。
