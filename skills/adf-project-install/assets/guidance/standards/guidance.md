---
status: DRAFT
source: adf-framework/template/guidance/standards/guidance.md
---
# 專案導引

> 範例檔：安裝後一律是 `DRAFT`，而且所有導引的「啟用」都是 `N`，不會影響任何 Skill。
> 使用前由 Human：
> 1. 依專案實況填寫每個內容檔中的 `<填寫…>`，填完後把內容檔的 `status` 改成 `APPROVED`。
> 2. 把需要的導引改成「啟用」`Y`，不需要的整列刪除。
> 3. 把上面的 `status` 改成 `APPROVED`。
>
> 導引說明「這一步要怎麼做、要注意哪裡」；規定「產出必須是什麼」的內容應寫成 `DEV-*`／`MIG-*` 規範（判斷方式見 `adf-standard-authoring`）。
> 之後刪除、停用或縮小導引，結案預檢會要求 Human 確認（`I-06`）。

## 導引清單

| 導引 | 位置 | 啟用 | 逐項回應 | 適用 Skill | 適用 | 內容 | 說明 |
|---|---|---|---|---|---|---|---|
| GD-LEGACY-01 | before:analysis | N | Y | adf-legacy-analysis | MIGRATION | guidance/legacy-tracing.md | 本專案 Legacy 程式特有的追查重點（補 8 類必查清單之外的漏項） |
| GD-TEST-01 | before:test_generation | N | Y | — | 全部 | guidance/test-musts.md | 本專案測試案例一定要涵蓋的情境 |
