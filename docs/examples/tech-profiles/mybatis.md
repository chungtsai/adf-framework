---
profile: mybatis
title: MyBatis
detect: ["pom.xml 或 build.gradle 含 mybatis", "含 <mapper> 的 *.xml"]
source: ADF v5.17.0 起始規範
---
# MyBatis 落地範例

> 參考範例，不是規則；依專案實際版本調整。

## 落地對照

| 規範 | 要確認的機制 | 參考做法 |
|---|---|---|
| DEV-SEC-SQL-001 | 參數綁定的寫法 | `#{}` |
| DEV-SEC-SQL-001 | 會原樣代入 SQL 的語法（R3 禁用對象） | `${}`；唯一例外是經後端白名單對應後的欄位名稱或排序方向 |
| DEV-SEC-SQL-001 | 集合參數與動態條件的寫法 | `<foreach>`、`<if>`、`<where>` |
| DEV-SEC-SQL-001 | 自動檢查方式 | 範例 Hook `HK-MYBATIS-01`（以 `hooks.mjs sample <project> HK-MYBATIS-01` 安裝，預設停用） |
| DEV-SEC-WRITE-001 | 補充（R3） | 強制條件不得放在 `<if>` 中 |

## 程式範例

查詢（`DEV-SEC-SQL-001`）：

```xml
<!-- ✗ 禁止 -->
SELECT * FROM account WHERE name LIKE '%${keyword}%' ORDER BY ${sort}
<!-- ✓ 正確：值用 #{}；排序欄位由後端白名單對應後才用 ${} -->
SELECT * FROM account WHERE name LIKE #{keywordEscaped} ESCAPE '\' ORDER BY ${sortColumnFromWhitelist}
```

刪除（`DEV-SEC-WRITE-001`）：

```xml
<!-- ✗ 禁止：條件全部選填，參數都沒傳時會刪除整張表 -->
DELETE FROM account
<where>
  <if test="deptId != null">dept_id = #{deptId}</if>
  <if test="status != null">AND status = #{status}</if>
</where>

<!-- ✓ 正確：PK 為強制條件，並帶入資料範圍 -->
DELETE FROM account WHERE id = #{id} AND dept_id IN <foreach collection="userDeptIds" item="d" open="(" separator="," close=")">#{d}</foreach>
```
