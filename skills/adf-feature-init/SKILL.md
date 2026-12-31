---
name: adf-feature-init
description: 初始化或重用 ADF Module 結構與 manifest。
---

# ADF Feature Init

## 目的
建立必要目錄與 manifest；CHANGE 必須重用既有 Module，並分開記錄 module.origin 與目前 work_item.type。

## 共用規範
執行前透過 `adf-project-install/scripts/project.mjs resolve <project> <resource-key>` 讀取並遵守：
- `core/invariants.md`：共通不變條件。
- `core/runtime-compat.md`：資源解析與舊專案相容性。
- 遇到 `UNKNOWN`、`REVIEW_REQUIRED`、`CONFLICT` 或缺資料時，依 `review/interactive-review.md`、`review/question-schema.md`、`review/approval-gate.md`、`review/terminology.md` 進行 Evidence-Guided Q&A。

來源缺少或版本不相容時停止，不回退全域，不保留本地副本。

## 輸出
- `modules/<module-id>/manifest.yaml`：新 Module 或新的 Work Item。
- 專案根目錄 `glossary.md`、`module-map.md`：不存在時建立草稿。

## 本 Skill 官方資源
- `template/manifest.yaml` → `assets/manifest.yaml`。
- `template/glossary.md` → `assets/glossary.md`（專案層通用語言，見 `core/module-format.md` 第 15 節）。
- `template/module-map.md` → `assets/module-map.md`（專案層模組地圖，見 `core/module-format.md` 第 17 節）。

先確認專案已導入；專案安裝由 adf-project-install 負責。從資源清單解析所有 Module 範本，來源缺少時提示安裝。只建立新的 Module；CHANGE 不覆寫既有文件或 manifest。

## 建立第一個 Module 前：模組盤點
專案剛安裝 ADF（空專案或後來導入）、還沒有 `module-map.md` 時，建立第一個 Module 前先盤點：
1. 執行 `node <Skill 目錄>/adf-project-install/scripts/module-map.mjs scan <project>`（唯讀），向使用者說明專案狀態（A 空專案／B 後來導入／C 已有 Module）、推薦的切分策略（S1 依作業／S2 依業務領域／S3 依程式結構）與理由、候選 Module、未分配的程式與粒度提示。Legacy 不在 `legacy`／`old`／`classic` 目錄時以 `--legacy <dir>` 指定。
2. 空專案先依需求文件或使用者描述整理作業清單（每行 `<module-id> <名稱>`），以 `plan --from <清單>` 產生候選；不自行虛構作業。
3. 由使用者選擇策略後執行 `plan <project> --strategy <S1|S2|S3> --write` 產生 `module-map.md`（`DRAFT`）。工具辨識不到或分組有疑問的項目，依程式證據補充並標 `REVIEW_REQUIRED` 提問；名稱改用 `glossary.md` 的標準術語。
4. 使用者確認名稱、範圍、情境與優先順序後，由使用者把 `status` 改為 `APPROVED`。使用者表示不需要地圖時直接建立 Module，不再追問。
5. 有 `module-map.md` 時，建立 Module 依地圖的 Module ID、名稱與「情境」填 manifest；要建立的 Module 不在地圖中時，先詢問是否加入地圖（新增一列 `PLANNED`）。建立後執行 `module-map.mjs check <project>`，回報 `K-*` 提示。

既有系統導入時，`work_item.type`、`work_item.intents`、`module.origin`、`behavior.change_allowed` 依 `core/invariants.md`「Work Model」的情境表填寫，並依 manifest 範本末端的註解調整 `status` 與 `review.approval.required`。使用者沒說清楚有沒有 Legacy 時先詢問，不自行選擇情境。

建立 Module 時依情境填 `module.baseline`（`core/module-format.md` 第 18 節）：NEW 與 `BASELINE_ADOPTION` 沿用範本預設（`APPROVED_BASELINE`／`NOT_APPLICABLE`）；`module.origin: MIGRATION` 改為 `authority: LEGACY`、`cutover.status: PENDING`，其餘欄位保持 `null`。CHANGE 重用已切換的 Module 時不改 `module.baseline`；`MIGRATION` 或 `RETROFIT_VERIFY` 的 Work Item 不得建立在 `authority: APPROVED_BASELINE` 的 Module 上（`B-04`），後續差異開 `CHANGE`，並在 `work_item.trigger` 引用原本的 `LB-*` 與 `cutover.legacy_ref`。

建立 Work Item（包含 CHANGE 重用既有 Module）時，`work_item.base_ref` 填目前的 git commit（`git rev-parse HEAD`；工作目錄有尚未 commit 的變更時先提醒使用者），`work_item.changes` 三個清單從空白開始，`status.verification.acceptance` 設為 `pending`。CHANGE 在既有 Module 開始新的 Work Item 時，只更新 `work_item` 區塊與本次需要重跑的 `status`，不清除 `behavior.preserve` 等既有紀錄；前一個 Work Item 的驗收清單保留在 `verification/`，不得刪除或改寫；測試報告與證據（`verification/test-report-*.md`、`verification/evidence/<WI>/`）在寫入 `base_ref` 後封存（`core/module-format.md` 12.7）：先執行 `node <Skill 目錄>/adf-project-install/scripts/test-archive.mjs archive <project> --module modules/<id> --dry-run`，把要移除的檔案與大小給使用者看，使用者同意後才加 `--yes` 執行，並與 manifest 變更一起 commit；工具回報不封存（未提交、內容不同、不在版控內）時照原樣保留並轉告原因，不自行刪除。

專案根目錄沒有 `glossary.md` 時，以 `node <Skill 目錄>/adf-project-install/scripts/glossary.mjs init <project>` 由範本建立（已存在不覆寫）。建立或重用 Module 開始新的 Work Item 時，先讀適用本 Module 的術語（`glossary.mjs <project> --module <module>`），把使用者描述中與術語不一致的說法改用標準術語向使用者確認 Work Item 標題與範圍。
