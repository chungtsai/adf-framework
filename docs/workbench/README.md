# ADF Skill 情境操作台

依據 ADF v5.21.0 正式 tag 的靜態操作指引；首頁「認識 ADF」說明定位、三大特色、流程與核心規則，並提供「情境指南」（選一次情境即可看流程與產出、驗證方式、QA 檢核與提示詞，並連到對應動畫）、一鍵安裝與更新步驟、專案規範安裝（建議項目排除、選填項目加入）、日常工作提示詞範例與提示詞產生器、驗收清單提示詞、Module 強制結案預檢與文件調整指引（含 `G-14` 測試報告、`T-01～T-12` 與 E2E／實體證據檔檢核 `test-report.mjs`）、規範漂移與影響分析（S-*、standards-impact.mjs）、規則自動化與標準盤點（adf-rule-automation、rule-inventory.mjs）、自動駕駛（adf-autopilot：決策分級、DEC-* 決策紀錄、批次審查包、P-* 與 G-15）、統籌（adf-coordinator：合併提問、使用者約定、交接提醒、開不了子代理時的選項）、專案通用語言（glossary.md：分析前預讀、每個 Work Item 更新、U-* 與 G-16）、進度報表（report.mjs：更新資料、版本比較與趨勢圖、變更紀錄、移轉進度、需求與測試追溯圖（大型追溯查詢清單）、模組關聯圖、資料表雙向查詢、規格查詢與 ID 詳細頁、全文搜尋、文件閱讀、規範／術語／決策、匯出 Excel）、模組關聯（Module Links、X-*、目標尚未移轉的 PENDING）、「規則與檢查」（規則插入動畫、規範／導引／Hook 怎麼選與規則提問）、文件搜尋、移轉說明與「版本紀錄」（最新版展開、舊版收合）。網站不執行 Skill，也不寫入專案或保存團隊測試結果。

另有 `flows.html`（情境流程動畫）：以「公司請假系統」為範例案例，依全新功能、修改既有功能、舊功能移轉、已移轉補驗證、已開發完成導入 ADF、BUGFIX／SECURITY_FIX／REFACTOR、規範變更、不知道下一步、「結案預檢與文件健檢」、專案導引、剛導入先盤點模組與專案自訂 Hook 等 14 個情境，以動畫播放 Stage、強制結案預檢（`module-check.mjs --gate`）與 Human Gate；每個 Stage 附產出說明與範例，產生的 Artifact 依 ADF 範本格式顯示簡化內容，可互動核准或退回。情境名稱與操作台「情境指南」一致，兩邊以網址互相連到同一個情境（`flows.html#<id>`、`index.html#scenario-<id>`）；由操作台側欄連結，同樣是單檔、不需建置；範例內容皆為示意。

## 本地副本（`/adf-tech`）

`adf-tech` Skill 內附本網站的副本（`skills/adf-tech/assets/site/`），使用者輸入 `/adf-tech` 即以瀏覽器開啟本地檔案，不連 GitHub。修改本目錄的 `index.html` 或 `flows.html` 後執行 `npm run sync-site`；`npm run validate` 檢查兩邊逐位元組一致，且網頁不得載入外部資源（字型、CDN、圖片網址）。

## GitHub Pages 發布

Repository 管理員先至 **Settings → Pages → Build and deployment → Source** 選擇 **GitHub Actions**。第一次啟用後，到 **Actions → Publish ADF Skill Workbench → Run workflow** 執行發布。

網站來源為 `docs/workbench/`。之後修改此目錄或 `.github/workflows/pages.yml` 並提交到 `main`，會自動發布。發布網址以成功的 workflow deployment 輸出為準。

網頁是純 HTML/CSS/JavaScript，不需要 npm 安裝或建置。`.nojekyll` 避免將內容當成 Jekyll 專案處理。發布 artifact 僅包含操作台目錄，不包含其他 ADF 文件。

## 更新內容

修改 `index.html` 時，對照選定正式 tag 的 README、SKILL.md、resources.json 與升級 SOP；同步版本標示、流程、文件位置及提問模板。UI 檢核不等於 ADF Human Approval。GitHub Pages 內容會公開，請勿加入專案機密或憑證。
