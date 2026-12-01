---
hook: HK-MYBATIS-01
---
# MyBatis `${}` 檢查

## 檢查內容
- 掃描本次異動的 `*.xml`（沒有版控時掃描參數指定的目錄，預設 `src`），找出含 `${` 的行。
- 對應 `DEV-SEC-SQL-001-R3`：`${}` 只允許用在經後端白名單對應後的欄位名稱或排序方向。
- 腳本只讀檔案，不修改程式、不連網路。

## 允許的例外
在同一行或上一行加上註解，註明白名單：

```xml
<!-- ADF-ALLOW DEV-SEC-SQL-001-R3: 排序欄位由 AccountSortWhitelist 對應 -->
ORDER BY ${sortColumn} ${sortDirection}
```

## 失敗時怎麼處理
1. 依結果 JSON 的 `file`、`line` 找到違規位置。
2. 值改用 `#{}`；排序欄位改成後端白名單對應後再使用，並加上例外註解。
3. 重新執行 Hook。
4. 不得為了通過而修改本腳本、`hooks.md`，或把 `ADF-ALLOW` 註解加在沒有白名單的地方。確認是誤判時，在 `verification/hooks.md` 寫明理由並標 `WAIVED`，交給 Human 核准。

## 要記錄的證據
- 由 `hooks.mjs` 自動記錄，不需手寫。
