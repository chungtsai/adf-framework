---
id: MIG-NULL-001
version: 1.0
status: DRAFT
change_policy: RECOMMENDED
applies: [MIGRATION]
---
# 空值、空字串與未傳欄位的等同（Legacy → Target）

## 目的
舊系統常把 `null`、空字串、只有空白、未傳欄位混用；新系統的 API 與資料庫可能區分得更嚴格。本規則要求在正規化前，先以證據確認 Legacy 實際上把哪些值視為相同，經核准後才能在結果比對時視為一致，避免把真正的語意差異藏在正規化裡。

## 規則
- **MIG-NULL-001-R1 先確認再等同**：每個欄位的等同關係（例如「`null`、`''`、未傳都代表沒有填」）必須有 Legacy 程式或資料證據，寫在 Module `spec/rules.md` 的 `## Migration Rules`，經 Human 核准後才能用於正規化。
- **MIG-NULL-001-R2 逐欄位列出**：只對列出的欄位套用；未列出的欄位，`null` 與空字串不同即為差異，依 `adf-result-comparison` 分類。
- **MIG-NULL-001-R3 不吞掉商業語意**：`0`、`'N'`、`'0000000'` 等代表「否」、「無」或「永久有效」的值不是空值，不能用本規則等同；需要時另訂規則並標 `REVIEW_REQUIRED`。
- **MIG-NULL-001-R4 寫入結果也要比對**：資料庫寫入的空值表示（`NULL` 或 `''`）若影響查詢條件（例如 `IS NULL`、`= ''`），以查詢結果是否相同判斷，不只看畫面。

## Normalization（結果比對時）
- 比對前，把列出欄位的 `null`、空字串、只有空白、未傳欄位轉成同一個正規形（例如 `null`）後再比較。
- 正規化套用的規則與版本記在 `verification/comparison.md` 的「套用的 Migration Rule」。

## 驗證方式
- Golden Case 至少包含：未傳欄位、`null`、空字串、只有空白、正常值；查詢條件涉及空值的情境另外比對資料筆數。
