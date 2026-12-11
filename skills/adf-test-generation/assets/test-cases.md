# Test Cases

> Test Case 驗證 Requirement / Rule / Functional Scenario。使用者操作型案例應優先連結 `FS-*`。

| ID | 名稱 | Source | Scenario | Preconditions | Test Input | Steps | Expected Result | Verification | Status |
|---|---|---|---|---|---|---|---|---|---|

## 規則

- `名稱` 寫這個測試要驗證什麼（目的），讓不看 ID 的人也知道用途，例如「未登入呼叫查詢 API 回 401」「帳號重複時拒絕新增並提示」；上傳到 ALM 等測試管理系統時，`名稱` 就是測試名稱。不重複寫 ID、不寫「測試 1」「正常案例」這類看不出目的的名稱，建議 40 字以內，同一個 Module 內不重複。
- `Steps` 以「1. 2. 3.」編號逐步寫出操作，每一步是一個動作；上傳到測試管理系統時拆成設計步驟，最後一步對應 `Expected Result`。使用者操作型案例的步驟寫在 `Scenario` 的 FS `User Flow` 時，`Steps` 可空白。
- `Source` 連結 `REQ-*`、`BR-*`、`VAL-*`、`Q-*`、`UI-*` 或 Approved Baseline；MIGRATION／RETROFIT_VERIFY 另連結對應的 `LB-*`，供 `adf-result-comparison` 計算涵蓋率。
- 使用者操作型測試應填入 `Scenario`，連結至 `FS-*`。
- 測試人員需要輸入資料時，應提供具體 `Test Input`，避免只寫「輸入有效資料」。
- 新增、修改、刪除等資料異動案例，應提供 `Verification SQL / Method` 與明確的 `Expected Data Result`。
- Verification SQL 預設只允許 read-only SELECT。
- Cleanup SQL 與 Verification SQL 必須分開；包含資料異動的 Cleanup 只能由 Human 確認後執行。
- 純 API、Backend、Security 或技術性測試可不填 Scenario，但仍需 Source Traceability。
- Expected Result 不得從目前 Target 實作反推。

