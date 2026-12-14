---
id: MIG-UI-001
version: 1.1
status: DRAFT
change_policy: RECOMMENDED
---
# 舊系統明細頁改為新系統 Dialog（Legacy → Target）

## 目的
舊系統「清單 → 換頁到明細」的操作，在新系統符合 `DEV-UI-MD-001` 與 `DEV-UI-DIALOG-001` 時可改為同一工作區的 Dialog。本規則核准的只有**導覽方式**的改變，其他行為仍要與舊系統一致。

## 規則
- **MIG-UI-001-R1 核准的改變**：明細從獨立頁面改為 Dialog 或側邊抽屜，以及因此不再出現的換頁與返回按鈕。比對時這些差異分類為 `APPROVED_BEHAVIOR_CHANGE`，引用本規則。
- **MIG-UI-001-R2 必須保留**：權限、資料範圍、輸入驗證、業務規則、寫入結果、錯誤訊息的意義與必要欄位，與舊系統相同；要改變其中任何一項須另訂規則並經核准。
- **MIG-UI-001-R3 不適用時保留換頁**：舊明細頁符合 `DEV-UI-MD-001-R2`（需要獨立網址、多步驟、多個子功能）時維持獨立頁面，在 Module `spec/rules.md` 的 `## Migration Rules` 記錄不套用的理由。
- **MIG-UI-001-R4 依賴舊網址的情況**：舊明細頁網址被其他系統、通知信或書籤使用時，Legacy 分析要列出（`LB-*`），新系統提供可直接開啟該明細的網址或轉址。

## 驗證方式
- 結果比對：同一筆資料在舊明細頁與新 Dialog 顯示的欄位與值相同；修改後寫入的資料相同。
- `verification/comparison.md` 的「套用的 Migration Rule」列出本規則與版本。

## 相關規範
- `MIG-DISP-001`：顯示與舊系統一致。
