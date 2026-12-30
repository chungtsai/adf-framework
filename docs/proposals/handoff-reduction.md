# 提案：降低交接頻率與 token 用量（依工作段派工）

> 狀態：**P0、P1 已實作，尚未升版；第 8 節為首次實測**（以 `v5.20.0` 為基準）。第 7 節三項已依建議確認：預設 `phase`、設計段末一次核准、核准前不先行開發。P2 只做了一次小型實測。
>
> 與草案的差異：段內同時只有目前的任務是 `RUNNING`；`dispatch_unit` 記在 `plan.json`，舊 run 沿用逐 Stage；`models.phases` 沒有設定時用 `stages.default`。
>
> 一句話：子代理由「一個 Stage 一個」改為「一個工作段一個」，只分**設計、開發、測試**三段；Stage、決策、核准與檢查規則不變。

## 1. 現況與量測

`autopilot.mjs start` 以「一個 Module 的一個 Stage＝一個任務＝一個全新子代理」建立任務。一個 Module 最多 14 個任務，每個任務都要重新讀交接檔、規範、SKILL.md 與 Artifact，調度者也要跑一輪 `next` → `handoff` → 派工 → `record` →（`questions` → `answer`）。

2026-12 試跑留下的紀錄（Claude Code、小型 Module、多為前段 Stage，共 20 個子代理）：

| 項目 | 數值 |
|---|---|
| 子代理第一次請求的 context | 約 1.5～1.8 萬 token（還沒做任何事） |
| 子代理單一任務的請求次數 | 2～28 次 |
| 子代理單一任務的 cache read | 約 1.5 萬～148 萬 token |
| 調度者主對話的 cache read（一次試跑，只派少數任務） | 約 28 萬～91 萬 token |
| 子代理工具輸出中 `core-module-format.md` 的占比 | 約 50%（31 次讀取、約 89 萬字元，單次最大約 6.3 萬字元） |

限制：沒有量過「一般模式（`adf-develop` 單一對話）」做同一件事的用量，也沒有完整 Pipeline 的紀錄。

兩個成本來源彼此獨立：

1. **交接次數多**：固定開銷 × 任務數，加上調度者每個任務多跑的回合。
2. **單次讀取過大**：`core-module-format.md` 152 KB，雖然 `core/invariants.md` 要求只讀需要的章節，但沒有工具支援，子代理仍大段讀入。

## 2. 工作段

| 工作段 | 包含的 Stage |
|---|---|
| 設計 `design` | `analysis`、`specification`、`standards`、`prototype`、`design` |
| 開發 `develop` | `development.backend`、`development.frontend` |
| 測試 `test` | `verification.test_generation`、`execution`、`security`、`legacy_baseline`、`normalization`、`comparison`、`traceability` |

- 每個 Module 每段一個子代理，通常 3 次派工（現在最多 14 次）。
- 三段一定是不同的子代理，測試者看不到開發者的對話，維持獨立驗證。
- `not_applicable` 與已完成的 Stage 照舊略過；整段沒有待辦就不派。

## 3. 設計：任務不變，只合併交接

`plan.json` 仍是一個 Stage 一個任務，因此 `DEC-*`、退回（`RETURN`）、核准寫回、報表與續跑都不必改。改的是「哪些任務交給同一個子代理」。

| 位置 | 現在 | 改為 |
|---|---|---|
| `policy.yaml` | — | 新增 `dispatch_unit: phase`（預設）或 `stage`（現行行為） |
| `handoff` | 一個任務一份交接檔 | 同一 Module、同一段的待辦任務合成一份，依序列出各 Stage 的必讀檔與 Preflight；共同內容（目標、約定、決策規則、限制）只寫一次 |
| 段內進度 | 子代理結束才 `record` | 子代理每完成一個 Stage 執行 `stage-done <T-id>`（檢查同 `record`：manifest、`module-check` ERROR、必要 Hook、`DRAFT` 列），成功才做下一個 |
| 調度者 | 每個 Stage `record` 一次 | 每段結束 `record` 一次，回傳各 Stage 結果 |
| 調度者回合 | `next` → `handoff` → … → `record` → `next` | `next` 直接附交接檔，`record` 直接附下一步，每次派工少約 2 回合 |

`stage-done` 讓失敗能歸到確切的 Stage；子代理中途中斷時，已完成的 Stage 保留，只重派剩下的。

### 3.1 段內何時提前結束

子代理在下列情況做完目前的 Stage 就回報，不往下做：

- 登記的 `D3` 決策影響段內後面的 Stage（避免在未定的規則上繼續寫）。
- `D4` 或 `BLOCKED`。
- 必要 Hook 失敗且需要退回前面的 Stage。

Human 回答後，從受影響的最早 Stage 開新的子代理。

### 3.2 核准次數

段內不停下等核准，Gate 累積到段末一次問：

| 段 | 段末要核准的 Gate |
|---|---|
| 設計 | `analysis`、`specification`、`prototype`、`design` |
| 開發 | 無（直接接測試） |
| 測試 | `comparison`、`traceability` |

- 一次列出各 Gate 的摘要與核准後會改為 `APPROVED` 的列；`APPROVE` 全部核准，要修改時用既有的 `RETURN <Stage>: <指示>`。核准仍由 Human 做，寫回規則不變。
- `provisional_depth` 在 `dispatch_unit: phase` 時改以**工作段**計算，段內的先行不計；否則做到 `design` 就會超過現行深度 2 而停住。
- 建議預設：設計段核准後才開始開發（與現行實際效果相同）。

代價：需求分析的錯誤要到設計段結束才會被看到，退回時重做的範圍較大。`D3` 提前結束可以擋掉高風險的部分；重視逐段把關的專案用 `dispatch_unit: stage` 或 `gate_mode: stage`。

### 3.3 模型

一段只能用一個模型。`models` 新增 `phases`（例如 `{design: strong, develop: strong, test: light}`），`dispatch_unit: phase` 時使用，`stages` 只在 `stage` 模式使用。

## 4. 減少單次讀取量

與工作段無關，可以先做，一般模式也受益。

1. `project.mjs resolve <project> core/module-format --section <n.n>`：只輸出指定章節與其子節；不帶章節號時行為不變。
2. 交接檔列出本段需要的章節號，各 Stage Skill 引用規格時寫章節號。
3. 同一個子代理內 `core/invariants.md` 與 `runtime-compat.md` 只讀一次（交接檔註明各 Stage 共用）。

## 5. 預期效果與驗收

| 指標 | 預期 | 可信度 |
|---|---|---|
| 子代理派工次數 | 每個 Module 由最多 14 次降為 3 次（不計退回與重試） | 由任務結構直接推得 |
| 調度者回合 | 明顯減少 | 同上 |
| 總 token 與時間 | 下降，幅度**未知** | 未量測 |

總量不能直接用派工次數換算：一個子代理做五個 Stage，context 會累積變大，每次請求重讀的量也變多。第 4 節與 `stage-done` 的短輸出用來壓住成長，實際結果要量。

驗收：同一個小型 Module、同一模型，各跑一次「`stage` 模式」「`phase` 模式」「`adf-develop` 單一對話」，比較請求數、cache write、cache read、output 與耗時（資料取自 `~/.claude/projects/`），並確認產出的 `module-check` 結果沒有變差。若 `phase` 模式的子代理 context 超過約 15 萬 token，設計段再拆為「需求與規格」「設計」兩段。

## 6. 分階段

| 階段 | 內容 | 改動 |
|---|---|---|
| P0 | 章節讀取（第 4 節）、`next`／`record` 合併回合 | `project.mjs`、`autopilot.mjs`、各 Skill 的引用 |
| P1 | `dispatch_unit`、合併交接檔、`stage-done`、段末核准、`provisional_depth` 改以段計算、`models.phases` | `autopilot.mjs`、`policy.yaml`、`core/module-format.md` 14.6／14.7、`adf-autopilot`、`adf-coordinator`、測試、網站 |
| P2 | 依第 5 節量測結果調整分段與預設值 | 視結果 |

[coordinator-invoker.md](coordinator-invoker.md) 解決的是主對話累積與 Host 綁定，不會減少子代理的固定開銷；本提案與它可各自實作，建議先做本提案。

## 7. 已確認（依建議）

1. `dispatch_unit` 預設用 `phase`，還是維持 `stage` 由使用者開啟。
2. 設計段的四個 Gate 是否接受段末一次核准。
3. 設計段核准前，是否允許先行開發（建議不允許）。

## 8. 實測（2026-12-30，各一次）

條件：Claude Code 2.1.358、Sonnet 5.6、headless。同一個假專案（單一函式新增日期區間查詢，Work Type `CHANGE`，前端、原型、安全等 Stage 為 `not_applicable`，共 8 個待辦 Stage）。Gate 由驅動腳本代使用者核准；逐 Stage 與工作段都用當時各自的預設值，每輪開新對話。

| 指標 | A 逐 Stage | B 工作段 | C `adf-develop` 單一對話 |
|---|---|---|---|
| 子代理 | 8 | 5（3 段＋2 個決策覆核） | 0 |
| 使用者回覆次數 | 3 | 2 | 1 |
| 請求次數 | 142 | 81 | 20 |
| cache read | 5.05M | 3.19M | 2.01M |
| cache write | 0.50M | 0.30M | 0.14M |
| output | 68k | 42k | 27k |
| 費用（USD） | 2.60 | 1.60 | 1.02 |
| 耗時（分，不含等人） | 8.0 | 5.0 | 2.7 |
| 單次請求最大 context | 74k | 95k | 149k |
| 隱藏驗收測試 | 7/7 | 7/7 | 7/7 |
| `module-check` ERROR | 0 | 0 | 0 |

- B 相對 A：費用、耗時、cache read 各少約 37～38%。
- C 仍然最省：B 的費用約為 C 的 1.6 倍，A 約 2.6 倍。
- B 的子代理有照段內流程走（`stage-done`、`--section`）。
- 章節讀取後，子代理仍各讀入 0～7 萬字元的 `module-format`；C 讀了約 13 萬字元。還有壓縮空間。

限制：每組只跑一次，模型行為有隨機性（各組登記的決策不同，B 因此多了覆核子代理）；Module 極小；子行程只開放部分指令，三組分別有 28、12、6 次被拒後改用別的做法，對 A 的影響最大。C 在這麼小的需求上單次 context 已到 149k，較大的 Module 是否仍較省（或需要自動壓縮）沒有量過。

### 8.1 較大 Module（2026-12-30，各一次）

條件同上，改為 10 項功能（7 個後端、3 個前端函式，含指定的端到端測試），9 個待辦 Stage；子行程可用指令比第一次多。

| 指標 | A 逐 Stage | B 工作段 | C 單一對話 |
|---|---|---|---|
| 子代理 | 10 | 4 | 0 |
| 使用者回覆次數 | 3 | 2 | 1 |
| cache read | 6.23M | 3.76M | 1.75M |
| cache write | 0.66M | 0.32M | 0.15M |
| output | 116k | 63k | 47k |
| 費用（USD） | 3.60 | 1.93 | 1.23 |
| 耗時（分，不含等人） | 12.4 | 6.7 | 4.4 |
| 單次請求最大 context | 98k | 103k | 158k |
| 隱藏驗收 | 10/10 | 10/10 | 10/10 |
| `module-check` ERROR | 0 | 0 | 0 |

- B 相對 A：費用、耗時各少約 46%，cache read 少約 40%。
- C 仍最省：B 的費用約為 C 的 1.6 倍，A 約 2.9 倍。Module 變大後倍率沒有縮小。
- C 的單次 context（158k，前一輪 181k）明顯高於分段的兩組；更大的 Module 是否需要壓縮、壓縮後的結果如何，沒有量過。

**作廢的一輪**：第一次的需求寫「E2E 不適用」而 manifest 為 `impact.ui: true`，違反 E2E 規則。A、B 停在測試階段未完成；C 在 `module-check` 仍有 ERROR 時照使用者指示把 Stage 標為 `done`。該輪到開發完成為止可比：B 相對 A 費用少約 36%、耗時少約 34%。
