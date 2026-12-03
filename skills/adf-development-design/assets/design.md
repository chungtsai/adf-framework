# Design

## Architecture
## Frontend
## API
## Backend
## Database

### Table Usage
<!-- 每列一個「資料表 × 功能」，進度報表「網站地圖」依此表產生功能與資料表的 CRUD 關係。
     來源：EXISTING＝現行資料表；NEW＝本次額外新增的資料表。
     操作：C（新增）、R（查詢）、U（修改）、D（刪除）的組合，例如 R、CU、CRUD。
     功能：使用此資料表的 REQ-*／FS-*／UI-*／API-* ID（多個以「、」分隔）。
     用途：這個功能為什麼使用此資料表，例如「查詢使用者權限」。
     限制：工具或權限限制，例如「唯讀，由權限系統維護」「不可刪除，只能標記停用」「需 DBA 執行 DDL」；沒有填「—」。
     範例：| SYS_USER_ROLE | EXISTING | R | API-001、UI-002 | 查詢使用者權限 | 唯讀，由權限系統維護 | -->
| 資料表 | 來源 | 操作 | 功能 | 用途 | 限制 |
|---|---|---|---|---|---|

## Module Relations

### Module Links
<!-- 本 Module 使用其他 Module 的功能（例如清單點擊開啟其他 Module 的畫面）。只由使用的一方記錄，「被誰使用」由報表反查。
     欄位全部必填，定義見 core/module-format.md 第 11 節；module-check.mjs 以 X-01～X-11 檢查。
     類型：NAVIGATE（畫面跳轉）、EMBED（嵌入或彈出）、API（呼叫 API）、EVENT（事件或訊息）。
     觸發：本 Module 的 UI-*／FS-*／REQ-*／API-*，可多個；跳轉的行為本身寫在 spec/rules.md 的 UI Rules。
     目標 Module：modules/ 下的資料夾名稱。目標功能：目標 Module 的單一 UI-*／FS-*／REQ-*／API-*（多個功能請分列）。
     參數：傳給目標的參數名稱，以「、」分隔；沒有參數填「無」。
     Status：DRAFT、APPROVED、PENDING（目標尚未移轉或尚未建立）、REMOVED（刪除時不刪列）。
     過渡處理：PENDING 時填 HIDE（隱藏入口）、DISABLE（停用並提示）、LEGACY（暫時開啟 Legacy 畫面）；其他 Status 填「不適用」。
       PENDING 時目標功能還沒有 ID 可填「待定」；過渡行為寫成 UI Rule 並有測試，目標移轉後開 CHANGE 改為正式關聯。
     範例：| NAVIGATE | UI-005、FS-004 | order-maint | UI-002 | orderNo | 訂單清單點擊開啟明細 | 不適用 | APPROVED |
     範例：| NAVIGATE | UI-007 | order-report | 待定 | orderNo | 開啟訂單報表（尚未移轉） | LEGACY | PENDING | -->
| 類型 | 觸發 | 目標 Module | 目標功能 | 參數 | 說明 | 過渡處理 | Status |
|---|---|---|---|---|---|---|---|

### Entry Points
<!-- 選填：本 Module 開放給其他 Module 使用的功能。有列出時，其他 Module 的 Module Links 必須符合（X-07、X-08）。
     功能：本 Module 的單一 UI-*／FS-*／REQ-*／API-*，同一功能只列一次。類型：允許的關聯類型，可多個。
     參數：必填寫名稱，選填在名稱後加「?」（例如 orderNo、mode?）；沒有參數填「無」。Status：DRAFT、APPROVED、REMOVED。
     範例：| UI-002 | NAVIGATE、EMBED | orderNo、mode? | 訂單明細，需有訂單查詢權限 | APPROVED | -->
| 功能 | 類型 | 參數 | 說明 | Status |
|---|---|---|---|---|

## Security
## Validation and Error Handling
## Traceability
