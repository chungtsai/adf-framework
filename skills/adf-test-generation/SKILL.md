---
name: adf-test-generation
description: 依 NEW、CHANGE、MIGRATION 與 Intent 產生測試案例。
---

# ADF Test Generation

## 目的
NEW 依 Requirement/Rules；CHANGE 加 Change Test 與受影響 Regression；MIGRATION 建 Golden Cases；Expected Result 不得由 Target 現況反推。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## Test Case 名稱與步驟

每個 `TC-*` 都要讓不看 ID 的人知道測試目的與怎麼做；上傳到 ALM 等測試管理系統時，`名稱` 是測試名稱、`Steps` 拆成設計步驟：

1. `名稱`：寫這個測試要驗證什麼，例如「未登入呼叫查詢 API 回 401」「帳號重複時拒絕新增並提示」。不重複寫 ID、不寫「測試 1」「正常案例」「API 測試」這類看不出目的的名稱，建議 40 字以內，同一個 Module 內不重複。
2. `Steps`：以「1. 2. 3.」編號，每一步一個動作；最後一步的結果寫在 `Expected Result`。使用者操作型案例的步驟已寫在 `Scenario` 的 FS `User Flow` 時可空白；API、靜態檢查等技術測試也要寫出呼叫或檢查的步驟（例如「1. 不帶 cookie 呼叫 GET /auth/csrf-token 2. 再呼叫一次 3. 比對兩次的 XSRF-TOKEN」）。
3. 既有 Module 的 TC 表格沒有 `名稱` 欄（`L-15`）或沒有步驟（`L-16`）時，在修改該檔的 CHANGE 一併補上，或另開 Documentation Retrofit CHANGE：在 `ID` 後加 `名稱` 欄，只整理該 TC 既有欄位（情境、檢查、案例等）與所屬 FS 已寫的目的與操作，不改變 `Expected Result` 與測試行為；寫不出目的時標 `REVIEW_REQUIRED` 交 Human 確認。

## Functional Scenario

當功能包含使用者可操作流程時，先建立或更新 `verification/functional-scenarios.md`：

1. 以 `FS-*` 描述 Preconditions、Test Input、User Flow、UI Expected、Data Verification 與 Expected Data。
2. Source 必須來自 Requirement、Rule、Approved Baseline 或其他可驗證 Evidence。
3. Test Case 以 `Scenario` 欄位連結 `FS-*`。
4. Traceability 必須能由 Source → Functional Scenario → Test → Result。
5. 純 API、Backend、Security 等沒有使用者操作流程的技術測試，不強制建立 FS；若無 E2E 測試，須於設計與測試案例說明原因，供結案預檢（`G-14`）交 Human 確認。
6. 產品功能測試應規劃對應的端對端（`E2E`）測試案例（連結 `FS-*`）；不得將編譯、建置、型別檢查或 Lint 列為 `TC-*` 的驗證方式。

### 資料異動 Scenario

對新增、修改、刪除等資料異動：

- 提供測試人員可直接使用的具體 Test Input，不只寫「輸入有效資料」。
- 除 UI Expected 外，優先產生 read-only Verification SQL，以直接確認 DB 持久化結果。
- SQL 不適用時，改用 Read-only API、Audit/Event/Log Evidence；最後才要求使用者重新操作查詢畫面。
- Expected DB Result 必須列出預期筆數及重要欄位值。
- 新增可驗證「資料存在且值正確」；修改驗證「指定欄位已更新且非目標欄位符合保留規則」；刪除驗證「資料不存在」或符合專案定義的 Soft Delete 狀態。
- 若需要 Cleanup，可產生獨立 Cleanup SQL，但不得自動執行。
- Verification SQL 預設只允許 SELECT；不得自動執行 INSERT、UPDATE、DELETE、MERGE、DDL。
- SQL 無法安全限制到測試資料時，標記 `REVIEW_REQUIRED`，不得產生寬範圍異動指令。

### 既有完成 Module 補做

若功能已完成但過去沒有 Functional Scenario：
- 沿用既有 `CHANGE` 流程建立新的 Work Item，不新增 Work Type。
- 此 CHANGE 只補 Scenario、Test Input、Verification Method、Test 關聯及 Traceability；不得直接改變既有 Business Behavior。
- 若補文件時發現規格、測試與實作不一致，標記 `REVIEW_REQUIRED`。
- Human 確認需要修改行為後，另開真正的 CHANGE 處理行為差異。

## 格式自檢與範例

- 寫入 `functional-scenarios.md` 與 `test-cases.md` 後，依 `core/module-format.md` 執行 `module-check.mjs` 自檢：TC 都有名稱且不重複（`L-15`）、都有操作步驟（`L-16`）、`TC.Scenario` 與 `FS.Related Test` 雙向一致（`R-02`）、Verification SQL 限 `SELECT`（`L-08`）、無疑似 Secret（`L-09`），以及 `Source` 引用皆存在（`R-01`）。

範例（`verification/functional-scenarios.md` 一列示意）：
`| FS-001 | REQ-001 | 使用者已登入 | account=TEST001 | 1. 開啟功能 2. 輸入資料 3. 儲存 | 顯示新增成功 | SELECT 確認 1 筆 | TEST001 存在且欄位值正確 | TC-001 | DRAFT |`

範例（`verification/test-cases.md` 一列示意）：
`| TC-001 | 新增帳號成功並寫入資料庫 | REQ-001 | FS-001 | 使用者已登入 | account=TEST001 | 1. 開啟新增畫面 2. 輸入帳號 TEST001 3. 按儲存 | 顯示新增成功 | SELECT 確認 1 筆且欄位值正確 | DRAFT |`

## 輸出
- `verification/test-cases.md`：`TC-*`。
- `verification/functional-scenarios.md`：有使用者操作流程時的 `FS-*`。

## 本 Skill 官方資源
- `template/verification/functional-scenarios.md` → `assets/functional-scenarios.md`。
- `template/verification/test-cases.md` → `assets/test-cases.md`。
