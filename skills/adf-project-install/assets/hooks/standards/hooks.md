---
id: HOOKS
status: DRAFT
source: adf-framework/template/hooks/standards/hooks.md
---
# 專案自訂 Hook

> 範例檔：安裝後一律是 `DRAFT`，而且所有 Hook 的「啟用」都是 `N`，不會執行任何指令。
> 使用前由 Human：
> 1. 逐一閱讀每個 Hook 的流程檔與指令腳本內容。
> 2. 把需要的 Hook 改成「啟用」`Y`，不需要的整列刪除。
> 3. 把上面的 `status` 改成 `APPROVED`。
>
> 之後修改本檔、流程檔或腳本，結案預檢會要求 Human 確認（`H-07`、`H-08`）。

## Hook 清單

| Hook | 位置 | 啟用 | 必要 | 適用 | 說明 | 流程 | 指令 | Windows 指令 | Unix 指令 | 逾時 | Standard |
|---|---|---|---|---|---|---|---|---|---|---|---|
| HK-MYBATIS-01 | after:development.backend | N | Y | 全部 | MyBatis Mapper 不得使用 `${}`（白名單例外需註明） | hooks/mybatis-dollar.md | tools/adf/hooks/mybatis-dollar.mjs src | — | — | 120 | DEV-SEC-SQL-001 |
| HK-ASM-01 | after:development.backend | N | Y | 全部 | 以專案的 ASM 規則工具檢查編譯後的 `.class` | hooks/asm-check.md | — | tools/adf/hooks/asm-check.bat | tools/adf/hooks/asm-check.sh | 900 | 不適用 |
| HK-DBA-01 | before:design | N | N | CHANGE | 異動資料表或索引前，由 DBA 確認 | hooks/dba-review.md | — | — | — | — | 不適用 |
