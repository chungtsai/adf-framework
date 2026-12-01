---
hook: HK-DBA-01
---
# DBA 確認（流程型）

## 何時需要
本次 CHANGE 的 `impact.database` 不是 `none`：新增或修改資料表、欄位、索引、大量資料的查詢條件。

## AI 要做的事
1. 從 `spec/requirements.md`、`spec/rules.md` 整理本次資料庫異動：資料表、欄位、預估筆數、查詢條件與排序。
2. 列出建議的索引與理由，交給 DBA（Human）確認。
3. 在 `verification/hooks.md` 新增一列：`Result` 依 DBA 的結論填 `PASS` 或 `FAIL`，`Evidence` 寫確認的人、日期與結論位置（例如會議紀錄或 Issue）。

## 不得
- 不得在 DBA 確認前自行填 `PASS`。
- 不得以「影響很小」為由略過；不需要時由 Human 在紀錄填 `NOT_APPLICABLE` 並寫理由。
