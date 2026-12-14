# 專案通用語言（Ubiquitous Language）

跨 Module 共用的術語表，放在專案根目錄 `glossary.md`。目的：讓 Human 與 AI、各 Module 之間用同一個詞指同一件事，討論時方向一致。

- **分析前預讀**：任何 Skill 開始分析、設計、撰寫規則或測試前，先讀本檔中適用該 Module 的術語（`node <Skill 目錄>/adf-project-install/scripts/glossary.mjs <project> --module <module>`），Artifact 與提問一律使用「術語」欄的說法。
- **每個 Work Item 都要更新**：新增或修改術語時同步更新「術語」表並記一列變更紀錄；本次沒有新增或修改術語也要記一列 `NONE`。
- AI 新增或修改的術語一律 `DRAFT`，Human 確認後才改為 `APPROVED`；停用時改為 `DEPRECATED` 並在定義寫明改用哪個術語，不刪除該列。
- 格式與檢查見 `core/module-format.md` 第 15 節（`U-01～U-06`、`G-16`）。

## 術語

| 術語 | English | 定義 | 同義詞 | 避免使用 | Module | 來源 ID | Status | Work Item |
|---|---|---|---|---|---|---|---|---|

## 變更紀錄

| Work Item | Module | 異動 | 術語 | 說明 |
|---|---|---|---|---|
