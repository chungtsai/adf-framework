---
status: DRAFT
source: adf-framework/template/guidance/standards/guidance/test-musts.md
---
# 本專案測試案例一定要涵蓋的情境

> 範例骨架：把 `<填寫…>` 換成本專案的實際內容。這是示範「把導引插在其他階段之前」（`before:test_generation`）。
> 如果「沒有涵蓋就算缺陷」而且每個 Module 都必須一樣，應改寫成 `DEV-*` 規範。

## 何時適用
`adf-test-generation` 產生測試案例前。

## 要做什麼
1. 查詢功能：`<填寫：例如 空條件、超過筆數上限、只能看到本部門資料>` 各至少一筆 TC。
2. 寫入功能：`<填寫：例如 重複送出、同時修改同一筆資料>` 各至少一筆 TC。

## 怎麼回應
完成測試案例前以 `guidance.mjs record` 記錄，Evidence 列出對應的 `TC-*`；本 Module 沒有該類功能時以 `NOT_APPLICABLE` 記錄並寫原因。

## 來源
- `<填寫：例如 2026-10 order-query 驗收時補測的情境>`
