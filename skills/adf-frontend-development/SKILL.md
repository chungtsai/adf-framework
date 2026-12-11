---
name: adf-frontend-development
description: 依已核准的 UI Rule、Prototype、Design 與 Standard 實作 Frontend 程式碼（畫面、表單驗證、權限控制、狀態與 API 串接）。在 Module 的 Design 已經 Human 核准且需要開發或調整前端時使用；設計尚未核准改用 adf-develop，後端實作改用 adf-backend-development。
---

# ADF Frontend Development

## 目的
只實作核准範圍並減少無關變更，維持 Permission、Validation、State 與互動語意；開發過程遵守簡潔刪除與可讀性原則，且不將編譯或打包成功誤認為功能驗證完成。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸入

| 來源 | 最低要求 | 缺少時 |
|---|---|---|
| `manifest.yaml` | 有 Active Work Item | 停止，改用 `adf-feature-init` 或 `adf-develop` |
| `design/design.md` | Design Review 為 `APPROVED`（Human 已確認） | 停止，回報需先完成 `adf-development-design` |
| `spec/rules.md` | 本次相關 `UI-*`、`VAL-*` 已核准 | 停止，回報需先完成 Rule Review |
| `spec/standards.md` | 已列出適用 `DEV-*`（MIGRATION 另含 `MIG-*`） | 停止，改用 `adf-standards-applicability` |
| Prototype 審查紀錄 | 需要 UI 原型時已完成 Prototype Review | 停止，改用 `adf-prototype-review` |

## 步驟
1. **確認前端範圍**：依 `design.md` 的 `Frontend`、`Module Relations`、`Validation and Error Handling` 與 `Security` 章節，列出本次要新增、修改或移除的元件與對應 `UI-*`、`VAL-*`、`DEV-*`。
2. **檢查缺口**：Design、Prototype 與 `UI-*` 衝突或缺少必要互動規格時，停止該元件實作並以 Evidence-Guided Q&A 提問。
3. **依原則實作**：遵循 `core/invariants.md`「實作與開發原則」，優先刪除或精簡冗餘元件、重複事件與過時分支而非層層包裝；程式碼以容易閱讀、職責單一與淺層條件撰寫。
   - 若涉及 `PENDING` 模組關聯，依 `design.md` 實作對應過渡處理（`HIDE`／`DISABLE`／`LEGACY`）。
   - CHANGE 保留既有元件的穩定行為；MIGRATION 僅依核准的 `MIG-*` 調整畫面表示。
4. **前端自檢**：確認每個 `UI-*` 與錯誤呈現已實作，執行專案前端型別檢查、Lint 或建置確認無語法／型別錯誤；此步驟僅為 Coding 自檢，不代表 E2E 或產品功能測試通過。
5. **更新紀錄**：更新 `design.md` 的 `Traceability`（前端元件 ↔ `UI-*`／`VAL-*` ↔ 檔案位置），將 `manifest.yaml` 的 `status.development.frontend` 改為 `done`。

## 輸出
- 前端程式碼變更（只限第 1 步範圍）。
- `design/design.md` 的 `Traceability` 更新。
- `manifest.yaml`：`status.development.frontend: done`；遇阻塞時寫入 `blockers` 並維持 `pending`。

## 完成條件
- 第 1 步清單中的每個 `UI-*`、`VAL-*` 皆有明確對應的前端實作。
- 沒有遺留無用程式碼或為假設需求預建的多餘抽象。
- 前端靜態／建置檢查無錯誤（正式 E2E 驗證交由後續 `adf-new-test` 執行與紀錄）。

## 禁止事項
- 不得把前端 build、typecheck 或 lint 通過當作產品測試通過。
- 不得擅自修改未列入 Design 範圍的共用元件、樣式或設定，也不得在前端弱化後端驗證規則。
- 不得以註解或空白佔位掩蓋未實作的 `UI-*` 或過渡處理。

## 範例
輸入：`design.md` 要求在訂單明細頁實作 `UI-005`（無權限隱藏「停用」按鈕）與 `VAL-002`（原因欄必填提示）。

輸出：刪除舊版重複驗證 helper，改用共用表單驗證並於權限判斷後控制按鈕顯示；`design.md` Traceability 補上元件對應位置；`status.development.frontend: done`。
