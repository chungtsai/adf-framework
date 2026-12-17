---
name: adf-new-test
description: 依已核准的 test-cases.md 與 functional-scenarios.md 實際執行 Target 測試（產品功能含必要 E2E 測試）並產出納管的測試報告紀錄 verification/test-report-<work_item.id>.md。在開發完成需要執行功能／回歸／E2E 測試並產出測試報告時使用；設計測試案例改用 adf-test-generation，追查測試失敗改用 adf-verification-fix。
---

# ADF New Test

## 目的
實際執行已核准的測試案例並保存可重現證據；產品功能測試必須包含端對端（E2E）測試，禁止以編譯、建置或 Lint 成功充當測試通過，測試完成後必須產出納管的測試報告紀錄。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸入

| 來源 | 最低要求 | 缺少時 |
|---|---|---|
| `manifest.yaml` | 有 Active Work Item 且前後端開發已完成（或標 `not_applicable`） | 停止，回報需先完成前置開發 Stage |
| `verification/test-cases.md` | 本次相關 `TC-*` 為 `APPROVED` 或 `VERIFIED` | 停止，改用 `adf-test-generation` 或等待案例核准 |
| `verification/functional-scenarios.md` | 有使用者操作流程時相關 `FS-*` 已核准 | 停止，改用 `adf-test-generation` 補齊 |
| `verification/test-report-<work_item.id>.md` | 重測時讀取既有紀錄以保留歷史列 | 初次執行時依 `template/verification/test-report.md` 建立 |

## 步驟
1. **確認測試範圍與 E2E 要求**：讀取 `verification/test-cases.md`、`functional-scenarios.md` 與 `manifest.yaml`，列出本次所有待測 `TC-*` 與 Regression 項目。凡有 `FS-*`、UI 影響（`impact.ui: true`）或前端異動者，必須包含可實際驗證畫面與端到端流程的 `E2E` 測試；僅純技術且無使用者流程之模組可評估標為 `不適用`（須具明確理由待 Human 確認）。
2. **實際執行測試**：依案例執行對應層級測試（`E2E`、`INTEGRATION`、`UNIT`、`API`、`SECURITY`、`REGRESSION`、`MANUAL`），並執行 read-only Verification SQL 或查詢 API 核對資料結果。
   - **禁止以編譯／建置／Lint 代替測試**：`mvn compile`、`mvn package -DskipTests`、`gradle build -x test`、`npm run build`、`tsc`、`eslint` 等僅確認靜態／建置，不算測試執行。
3. **寫入納管測試報告與證據檔案**：依 `template/verification/test-report.md` 與 `core/module-format.md` 第 12 節建立或追加 `verification/test-report-<work_item.id>.md`：
   - 將實測產出的 log、畫面截圖或報告檔存入 `verification/evidence/<work_item.id>/`（不得使用空檔或偽造副檔名）；單檔超過 5 MB 時壓縮截圖或裁切 log（`T-15`）。
   - 「測試摘要」填入正確的 `Module`、`Work Item`、測試時間、Commit、測試環境、`E2E 測試適用性`（`必要` 或 `不適用`）、`E2E 不適用理由` 與 `測試結論`。
   - 「測試執行紀錄」逐筆以 `TR-001` 起記錄實測指令／方式、對應 `TC-*`、具體實測輸出／筆數／狀態碼／檔案路徑與 `結果`。
   - 「證據檔案清單」逐一登錄對應 `TR-*`、類型（`LOG`／`IMAGE`／`REPORT`／`OTHER`）、檔案路徑與具體的「檔案內容說明」（不得僅重複檔名或寫「截圖」「log」）。
   - 若出現失敗重測，保留原 `TR-*` 列並追加新 `TR-*` 列，不得刪改失敗歷史。
4. **格式與內容自檢**：執行 `node <skill-root>/scripts/module-check.mjs modules/<module-id>`，確認無 `T-01～T-12` 錯誤。
5. **更新狀態**：僅當測試報告結論為 `PASS`、所有已核准 `TC-*` 皆有有效 `PASS` 紀錄、且無未重測通過的失敗時，將 `manifest.yaml` 的 `status.verification.execution` 設為 `done`（必要時同步更新 `TC-*` 狀態為 `VERIFIED`）；否則維持 `pending` 並交由 `adf-verification-fix` 處理。

## 輸出
- `verification/test-report-<work_item.id>.md`（每個 Work Item 一份，納管保存於 `verification/`；下一個 Work Item 開始時封存，見 `core/module-format.md` 12.7）。
- `verification/evidence/<work_item.id>/`（實測產出的 log、截圖或測試報告檔）。
- `manifest.yaml`：`status.verification.execution: done`（僅全部實測通過時）。

## 完成條件
- `verification/test-report-<work_item.id>.md` 存在且通過 `module-check.mjs`（無 `T-01～T-12` 錯誤）。
- 所有引用或產出的 log、圖片與報告檔皆真實存在於專案內、格式正確且已於「證據檔案清單」寫明檔案內容說明（`E2E` 紀錄必附實體證據檔）。
- 產品功能測試包含實際執行且 `PASS` 的 `E2E` 測試紀錄；非 UI 純技術模組若標 `E2E` 不適用，已寫明具體理由供 Human 確認。
- 所有紀錄均為實測證據，沒有任何僅編譯／跳過測試的紀錄或空泛字樣。
- 每個已核准 `TC-*` 均已在報告中取得 `PASS`。

## 禁止事項
- 不得把編譯、建置、型別檢查、Lint 或 `-DskipTests`／`-x test` 宣稱為測試成功。
- 不得以任何形式偽造測試指令、輸出證據、不存在檔案、空檔或改副檔名的假圖片，也不得跳過產品必要 E2E 測試。
- 不得手動刪除、覆蓋任何 Work Item 的 `verification/test-report-*.md` 或證據檔（舊 Work Item 的只能由 `test-archive.mjs` 封存），也不得在重測時刪掉失敗的 `TR-*` 列。
- 不得引用前一個 Work Item 的證據檔；仍需要的截圖或 log 重新產生，或複製到 `verification/evidence/<work_item.id>/`。
- 不得修改程式或調整 Expected Result 來換取 `PASS`；發現缺陷時交由 `adf-verification-fix` 追查。

## 範例
輸入：`WI-012` 完成開發，包含 `FS-004`、`TC-031`（帳號停用端到端流程）與 `TC-008`（帳號查詢回歸）。

輸出：建立 `verification/test-report-WI-012.md`，摘要標示 `E2E 測試適用性: 必要`、`測試結論: PASS`；執行紀錄含 `TR-001`（`E2E`、`TC-031`、`npx playwright test e2e/account-disable.spec.ts`、通過 1/1 且 API 回傳 200，`PASS`）與 `TR-002`（`REGRESSION`、`TC-008`、`mvn test -Dtest=AccountQueryTest`、通過 4/4 筆，`PASS`）；「證據檔案清單」登錄 `verification/evidence/WI-012/disable-success.png`（`IMAGE`，帳號停用後清單顯示狀態為停用 D 且停用按鈕已隱藏之畫面截圖）與 `verification/evidence/WI-012/playwright.log`（`LOG`，Playwright 1 passed 與 API 200 回應輸出）；`status.verification.execution: done`。

## 本 Skill 官方資源
- `template/verification/test-report.md` → `assets/test-report.md`。
