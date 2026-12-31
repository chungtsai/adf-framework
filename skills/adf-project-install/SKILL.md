---
name: adf-project-install
description: 導入 ADF v5.1、將 v5.0 手動或 clone 導入轉為專案層級 npx skills 管理；唯讀盤點、規劃、歸位、套用、驗證及回復。
---

# ADF Project Install

## 流程
1. 先讀 [移轉與資源政策](references/install-policy.md)。首次 npx 安裝前依 SOP 在外部保存手動 Skill 與未提交變更；本 Skill 未安裝前不可假設可以呼叫它。
2. 使用專案層級 `npx skills` 從選定正式 tag 安裝本版，明確選定 Agent。安裝前先比較同名 Skill；不要覆寫未保存的客製內容。
3. 執行 `node <本Skill>/scripts/project.mjs CHECK <project>`，只讀取。盤點專案 Skill、全域同名 Skill、舊範本及專案狀態。
4. 執行 `PLAN <project>`，將 JSON 輸出保存到專案外。提供新增、保留、待歸位、衝突及備份計畫，解決 blockers 後再重新 PLAN。
5. 經使用者選定具體計畫後執行 `APPLY <project> <plan.json>`。檔案有變動就停止；不覆寫規範、指引、Module 或核准狀態。
6. 執行 `VERIFY <project>`，確認資源完整、無版本混用、範本清理及保護資料未改變。失敗不可標示完成。
7. 需要回復時執行 `RESTORE <project> <backup-id>`；回復前檢查新異動，遇到衝突停止。還原 Skill 版本依外部安裝前備份與原始來源紀錄，腳本不修改安裝工具 lockfile。

## 模組地圖
- 基準切換：`node <本Skill>/scripts/baseline-cutover.mjs status|plan|apply <project>`（`B-01～B-06`、`G-18`）。移轉完成後把比對基準由 Legacy 改為 Approved Baseline，需要 Human 確認，只寫 manifest 的 `module.baseline`；流程由 `adf-migrate` 說明，規格見 `core/module-format.md` 第 18 節。
- 安裝與 VERIFY 完成後，建立第一個 Module 前建議盤點專案：`node <本Skill>/scripts/module-map.mjs scan <project>` 推薦切分策略與候選 Module，`plan --write` 產生 `module-map.md` 草稿，`check` 比對地圖與 `modules/`（`K-01～K-06`，不阻擋結案）。流程由 `adf-feature-init` 執行，格式見 `core/module-format.md` 第 17 節。

## 專案自訂 Hook
- 專案可在 `standards/hooks.md` 登記階段前後要執行的檢查（指令型：專案的 `.mjs`／bat／sh／ps1；流程型：依流程檔執行）。格式、插入點與判定見 `core/module-format.md` 第 8 節。
- 執行與記錄：`node <本Skill>/scripts/hooks.mjs run <project> --module modules/<id> --at <插入點>`；流程型以 `record` 記錄；`module-check.mjs --gate` 會重新執行必要的指令型 Hook（`G-13`）。
- 範例預設不安裝：`hooks.mjs sample <project>` 只列出；指定範例（或 `--all`）才寫入，寫入前詢問 `[y/N]`，一律 `DRAFT` 且全部停用。範例來源：`template/hooks/standards/hooks.md` 與同目錄的流程檔、腳本。

## 專案導引
- 專案可在 `standards/guidance.md` 登記導引，插在任一階段之前（`before:<階段>`），讓 Skill 開始前先讀專案累積的做法與追查重點。格式、讀取時機、回應紀錄與判定見 `core/module-format.md` 第 16 節。
- 讀取：`node <本Skill>/scripts/guidance.mjs list <project> --module modules/<id> --at before:<階段> --skill <skill-id>`；「逐項回應」導引以 `record` 寫入 Module 的 `verification/guidance.md`；`module-check.mjs` 檢查 `I-01～I-08` 與 `G-17`（缺少回應不阻擋結案，交 Human）。
- 範例預設不安裝：`guidance.mjs sample <project>` 只列出；指定範例（或 `--all`）才寫入，寫入前詢問 `[y/N]`，一律 `DRAFT` 且全部停用。範例來源：`template/guidance/standards/guidance.md` 與同目錄的內容檔（建議 `GD-LEGACY-01`，Legacy 分析的追查重點）。

## 歸位與限制
- 官方範本及 Review 唯一來源見 [資源清單](references/resources.json)。使用 `resolve <project> <resource-key>` 取得位置；本專案缺少來源或版本不相容時，提示 npx 安裝，不回退到全域，不跳過 Review。
- 不保留官方或客製範本副本。舊 `.adf/templates/` 原版可備份後移除；未知或客製內容先由 Human 確認必要資訊已歸入 `standards/` 或需求文件，留下來源與目的雜湊紀錄，不能直接刪除。
- 官方規範範例只供選用。保留 `standards/`、`modules/`、CLAUDE.md、AGENTS.md、完成狀態與核准紀錄。沒有標記版本的 v5.0 文件不是壞檔。
- 不建立 install/base、專案範本副本或 npm CLI；NEW 功能 Module 由 adf-feature-init 建立。
- 本工具只遷移專案設定與舊範本；客製 Skill、外部 framework 引用與舊 Skill 停用由盤點與 SOP 處理，未解決不得宣告完成。

## 輸出
- `.adf/project.yaml`、`.adf/migration.json`：安裝與移轉紀錄。
- 專案根目錄 `standards/`、`module-map.md`：只在使用者選擇安裝規範或盤點模組時寫入。
