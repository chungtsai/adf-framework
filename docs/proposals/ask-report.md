# 提案：ADF 統一進度報表（`report.mjs`）

> 狀態：P1 已納入 v5.8.0（自 `v5.8.0-beta.2` 起）：`report.mjs`、`core/module-format.md` 第 10 節、`adf-ask`、`adf-development-complete`、README 與操作台網站。P2／P3 待後續版本。
>
> 決定：報表預設寫到系統暫存資料夾（維持唯讀）；本版不保留歷次快照；產生 HTML 後以預設瀏覽器開啟。
>
> 更新（`v5.8.0-beta.3`）：改為資料與畫面分開、快照存 `.adf/reports/`、本機伺服器與版本比較，見 [report-history.md](report-history.md)；本文第 7 節決定 1、2 由該提案取代。

## 1. 問題

`adf-ask` 目前由 AI 讀 manifest 與 `module-check.mjs --gate --json` 後用文字回覆進度。各次回覆格式不一、無法跨 Module 比較，也沒有可以交給 PM／主管閱讀的固定產出。各 Skill（追溯、驗收、比對、結案）也各自用文字描述「目前狀況」。

## 2. 目標與原則

- **一致**：同一份專案在同一時間點產生的報表內容相同；數字一律由程式計算，不由 AI 摘要。
- **單一來源**：格式、覆蓋率、Gate 判斷全部沿用 `module-check.mjs`（`core/module-format.md`），報表工具不重算、不另訂規則。
- **唯讀**：不修改任何 Artifact，只寫入 `--out` 指定的報表檔；未指定時寫到系統暫存資料夾，所以 `adf-ask` 的 READ ONLY 不受影響。結案預檢不重新執行專案 Hook（`G-13` 依既有紀錄）。
- **直接開啟**：產生 HTML 後以系統預設瀏覽器開啟；`--no-open`、`ADF_NO_OPEN=1` 或 CI 環境不開啟。
- **離線單檔**：一個 HTML 檔，CSS／JS／資料全部內嵌，不引用 CDN（內網、無網路環境可開）。
- **工具結論不等於核准**：報表的「下一步」是工具提示，最終由 `adf-ask` 判斷；`READY` 只代表沒找到阻擋項目。

## 3. 架構

```
modules/*/manifest.yaml ─┐
modules/*/** Artifact ───┼─▶ module-check.mjs（checkModule + gate） ─▶ report.mjs ─┬─▶ --json（format 1，給 AI／其他工具）
.adf/project.yaml ───────┤                                                         └─▶ --out status.html（互動報表）
skills-lock.json ────────┘
```

```bash
node <skill-root>/adf-project-install/scripts/report.mjs <project> [--module <id>]... \
  [--out <file.html>] [--json] [--no-git] [--no-open] [--next <module>=<skill>]...
```

- `--next`：`adf-ask` 把自己判斷的下一支 Skill 寫進報表（標示「adf-ask」），沒有時顯示工具提示（標示「工具建議」）。
- exit code：`0` 已產生；`2` 找不到專案、`modules/` 或指定的 Module。單一 Module 的 manifest 無法解析時不中斷，該列標示「無法檢查」。

## 4. 報表內容

| 區塊 | 內容 | 來源 |
|---|---|---|
| 頁首 | 專案名、產生時間、`tool_version`、`skills-lock.json` 的 ref | `.adf/project.yaml`、`skills-lock.json` |
| 總覽 KPI | Module 數、整體 Stage 完成百分比、READY／HUMAN_REQUIRED／BLOCKED／無法檢查、錯誤／警告、Blockers | 彙總 |
| 結案預檢分布 | 甜甜圈圖 | `gate.verdict` |
| 各 Stage 完成度 | 每個 Stage 在所有 Module 的完成數（不含 `not_applicable`） | `manifest.status.*` |
| Module 一覽 | 進度條、目前 Stage、Gate 結論、下一步；可依結論篩選、搜尋 | 同上 |
| Module 詳細 | Stage 流程圖、Review 問題數、Blockers、覆蓋率長條（Requirement／Rule／FS／本次變更／Legacy／驗收）、測試執行甜甜圈、G-01～G-12（阻擋項目預設展開）、ID 狀態分布、檢查發現（可依等級篩選，連到檔案）、Artifact 檔案清單（尚未建立者標示） | `module-check` |
| 網站地圖 | 報表頁面清單 + 專案 `modules/`、`standards/`、`.adf/` 檔案樹，可直接開啟檔案 | 檔案系統 |

**百分比定義**：Stage 進度 = 完成（`done`／`passed`）÷ 適用 Stage（排除 `not_applicable`），無條件捨去；覆蓋率沿用 `module-check` 的定義（只計 `APPROVED`／`VERIFIED` 的 TC）。

**檔案連結**：以報表檔所在位置算出相對路徑，報表放在專案內或專案外都能點開。

## 5. 插入點盤點

| 優先 | 範圍 | 插入方式 | 報表帶來的價值 |
|---|---|---|---|
| P1 | `adf-ask`（Module Summary、`all`） | 執行 `report.mjs --json` 取代逐一呼叫 `module-check`；使用者要求「報表」時加 `--out` 並帶入 `--next` | 回覆數字一致；跨 Module 一次看完；可交給非開發人員 |
| P1 | `adf-development-complete` | `--gate` 後以 `--module <id> --out` 產生結案快照，作為 Human Completion Gate 的附件 | 簽核時有固定格式的證據 |
| P2 | `adf-traceability-check` | 完成後產生該 Module 報表（覆蓋率與 G-07 區塊） | 未涵蓋 ID 一眼可見、可點回檔案 |
| P2 | `adf-acceptance-checklist` | 產生清單或回收結果後附報表連結（驗收覆蓋率、G-11） | 驗收人員看得到整體進度 |
| P2 | `adf-result-comparison` | Legacy 涵蓋率、高風險、通過率三條長條 | MIGRATION／RETROFIT 進度可視化 |
| P3 | `adf-develop`／`adf-migrate` | 每完成一個 Stage 後提示可執行報表（不自動寫檔） | Orchestrator 流程中隨時掌握位置 |
| P3 | `adf-standard-impact-analysis` | 多 Module 總覽表當作影響範圍底圖 | 規範升版時看到受影響 Module 的進度 |
| P3 | 操作台網站 `docs/workbench` | 「常見狀況」與 `prompts` 加入產生報表的提示詞與指令 | 使用者知道有這個功能 |
| 不適用 | `install`／`update`／`standards` 腳本 | 不插入；它們處理的是框架安裝，不是 Module 進度 | — |

## 6. 導入步驟

1. **原型**：`report.mjs` 與 `tests/report.test.mjs`。（完成）
2. **P1 整合（v5.8.0，自 `v5.8.0-beta.2`）**：（完成）
   - `core/module-format.md` 第 10 節「進度報表」作為單一來源。
   - `adf-ask`、`adf-development-complete` 的 SKILL.md 引用。
   - README「Quality Gate」、發布說明、升級 SOP 與操作台網站（`prompts`、`files`、「v5.8.0 改了什麼」）同步。
   - 產生 HTML 後以預設瀏覽器開啟（`--no-open` 關閉）；結案預檢不重新執行 Hook，維持唯讀。
3. **P2／P3**：依實際使用回饋逐支加入。

## 7. 決定紀錄

1. 報表預設輸出位置：**系統暫存資料夾**（維持唯讀）；需要保存時以 `--out` 指定。
2. 歷次快照與進度趨勢：**本版不做**。
3. `adf-ask` 文字摘要：維持只用 `--next` 帶入下一步，其餘內容完全由程式決定；之後視回饋再議。
