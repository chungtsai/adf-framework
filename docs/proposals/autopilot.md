# 提案：自動駕駛模式（`adf-autopilot` 與 `autopilot.mjs`）

> 狀態：**P1 已實作（納入 v5.9.0，自 `v5.9.0-beta.8` 起；含 P2 的跨 Module 並行）**。實作為 `skills/adf-autopilot/`（SKILL.md、`assets/policy.yaml`、`assets/decisions.md`）、`skills/adf-project-install/scripts/autopilot.mjs`、`decisions.mjs`、`module-check.mjs` 的 `P-01～P-05` 與 `G-15`、`tests/autopilot.test.mjs`；規格同步於 `core/module-format.md` 第 14 節，本文件保留為設計紀錄。
>
> 已確認決定（第 11 節全部採建議）：Skill 命名 `adf-autopilot`；`gate_mode: batch`；`MEDIUM` 自動決定；`provisional_depth: 2`；決策檔隨 Module 納管；`runs/` 提交 git。
>
> 實作與本文初稿的差異：
> 1. 版本：v5.9.0 尚未正式發布，比照 `adf-rule-automation` 納入 v5.9.0（Skill 增為 38 支），不另升 5.10.0。
> 2. 決策檔位置改為 Module 的 `decisions/<work_item.id>.md`（`review/` 開頭的路徑與 resource key 命名空間 `review/*` 衝突）。
> 3. 任務檔改為 `plan.json`（只由工具讀寫，不需要 YAML）。
> 4. `G-15`：`DEFERRED` 或 `provisional` → `BLOCKED`、只有 `AUTO` → `HUMAN`、未使用 → `NOT_APPLICABLE`。`P-*` 定義為：P-01 格式、P-02 引用不存在的 DEC、P-03 影響 ID 不存在或已刪除、P-04 D3／D4 由 AI 決定、P-05 Status 與欄位不一致。
> 5. 推翻決策或退回 Gate 時，直接把受影響的任務與 manifest Stage 改回 `pending`，不使用 manifest `revalidation`（它屬於規範漂移，會讓 `G-12` 阻擋）。
> 6. 驗收（`verification.acceptance`）與結案不建任務，全部完成後交 Human 執行 `adf-acceptance-checklist` 與 `adf-development-complete`。
> 7. 報表：`provisional` 顯示為等待簽核、結案預檢列出 `G-15`；決策表頁面與審查包網頁版（P2 其餘部分）留待後續。

> 一句話：使用者只下一次指令、最後批次看一次。中間 AI 依「決策分級」自己決定可以回復的事，每個決策都寫成 `DEC-*` 紀錄；不能回復的事、`HIGH` Risk 與 Human Gate 不自動做，而是排進「批次審查包」。調度者只讀程式算好的進度摘要，每個 Stage 交給子代理以交接檔執行，避免上下文撐爆。

---

## 1. 問題

現行 `adf-develop` 是「一次判斷一個下一步」的 Orchestrator：每執行一個 Stage 就回到對話，遇到 `UNKNOWN`／`REVIEW_REQUIRED` 依 `review/interactive-review.md` 一次問一題，每個 Human Gate 都要停下來等確認。實務上有三個問題：

1. **Human 被打斷太多次**：一個 NEW Module 從 Requirement 到結案，最少 6～8 個 Gate，加上每題 Q&A，使用者要一直守在旁邊。
2. **上下文撐爆**：同一個對話依序讀 Requirement、Rules、Design、程式碼、測試結果，做到 Verification 時前面的內容已被壓縮或遺失，後面的判斷品質下降，也無法中斷後續跑。
3. **AI 的判斷沒有留下紀錄**：AI 在對話中「順手決定」的事（某個欄位當作必填、某個狀態碼視為停用）只存在對話裡，Human 驗收時看不到，也無法追到受影響的 `BR-*`／`TC-*`。

## 2. 目標與不變條件

| 目標 | 做法 |
|---|---|
| 使用者幾乎不干預 | 可回復、有 Evidence 的決策由 AI 依推薦答案直接決定並繼續；Human Gate 與 `HIGH` 問題延後到批次審查包一次處理。 |
| 每個決策都有紀錄 | 所有 AI 決策寫成 `DEC-*`（append-only），連結 Evidence、受影響 ID 與 Stage；可由 Human 批次確認或推翻。 |
| 上下文不撐爆 | 調度者只保留「目標＋程式產生的進度摘要＋下一步」；每個 Stage 由子代理依交接檔執行，只回 ≤10 行摘要。 |
| 可中斷續跑 | 進度的唯一事實來源是 Module manifest 與 `.adf/autopilot/` 檔案，不是對話；重新執行時從第一個未完成的任務續跑。 |

**不得放寬的 `core/invariants.md` 條件**（本提案的邊界）：

- AI 不能自行核准：自動駕駛**只延後** Human Gate，不取消。Stage 可以在上游 `READY_FOR_REVIEW` 時先行（`provisional`），但只有 Human 確認後才能標 `APPROVED`；結案預檢會擋下任何未確認的先行結果與自動決策（第 7 節 `G-15`）。
- 不得把推測寫成事實：自動決策寫入 Artifact 時，該列引用 `DEC-*`，在 Human 確認前 `DEC-*` 狀態為 `AUTO`，不是 `CONFIRMED`。
- `HIGH` Risk 不得批次接受、不得自動決定（沿用 `review/interactive-review.md`）。
- E2E 豁免、`WAIVED`、修改 `standards/`／`hooks.md`、刪除資料、推送、部署一律不自動做。

## 3. 決策分級（Decision Policy）

每個決策點先分級，再決定 AI 能否自己做。分級規則由程式與 policy 檔決定，不由 AI 臨場判斷。

| 等級 | 定義 | 例子 | 自動駕駛的處理 | 紀錄 |
|---|---|---|---|---|
| `D0` 機械判定 | 工具輸出就是答案 | 下一個合法 Stage、`module-check` ERROR 退回哪個 Stage、`S-03` 時 revalidation | AI 直接執行 | `journal.jsonl`（調度紀錄） |
| `D1` 可回復・低風險 | `LOW` Risk，Evidence 指向唯一合理答案 | 欄位顯示格式、錯誤訊息用字、測試資料選擇 | AI 採推薦答案並繼續 | `DEC-*`，批次審查時整批確認 |
| `D2` 可回復・中風險 | `MEDIUM` Risk，有推薦答案但存在其他合理選項 | 狀態碼語意、預設排序、非金額的驗證規則 | AI 採推薦答案並繼續，下游標 `provisional` | `DEC-*`，批次審查時**逐條**列出、可一鍵接受 |
| `D3` 高風險 | `HIGH` Risk（Security、Permission、金額、交易、刪除資料、關鍵 Business Rule、Migration Semantic Mismatch） | 金額四捨五入方式、權限矩陣 | **不決定**。問題 `DEFERRED`，依相依關係只暫停受影響的任務，其他任務繼續 | 問題進審查包第一區 |
| `D4` 不可回復 | 刪除檔案／資料、推送、部署、寄送、改規範或 Hook、`WAIVED`、E2E 豁免 | — | **立刻停下**，列出待確認事項 | 審查包「必須先處理」 |
| `GATE` | `review/approval-gate.md` 的高價值 Human Gate | Requirement、Design、Traceability、Development Complete | 標 `READY_FOR_REVIEW` 後先行；核准延後到審查包 | 審查包第二區（依 Stage 順序） |

**升級規則**（任何一條成立就往上升一級，`D2` 升級即 `D3`）：

- 推薦答案沒有 Evidence，或候選答案的 Evidence 互相衝突（`CONFLICT`）。
- 同一個 `DEC-*` 影響超過 policy `max_affected_ids`（預設 10）個 ID，或跨 Module（`Module Links` 目標）。
- 決策會改變 `behavior.preserve` 列出的行為，或 `behavior.change_allowed: false`。
- 先前同類決策曾被 Human 推翻（policy 的 `learned_overrides`，見第 8 節）。

## 4. 架構

```
使用者：「/adf-autopilot 做 modules/order-query 的 CHANGE」
        │
        ▼
┌──────────── 調度者（adf-autopilot，主對話） ────────────┐
│ 只保留：目標、progress.md（≤40 行，程式產生）、下一步      │
│ 1. autopilot.mjs status   → 續跑或新建 run               │
│ 2. autopilot.mjs next     → 可執行的任務（已排相依）      │
│ 3. 寫 handoff → 派子代理 → 只讀回傳摘要                  │
│ 4. autopilot.mjs record   → 更新任務、寫 DEC-*、重算進度   │
│ 5. 全部完成 → 驗收子代理 → autopilot.mjs packet           │
└──────────────────────────────────────────────────────────┘
        │ 派發（可並行，互不相依者）
        ▼
┌─ 子代理 T-003 ─┐  ┌─ 子代理 T-004 ─┐
│ 讀 handoff      │  │ ...            │
│ 執行對應 Skill  │  │                │
│ 寫 Module 檔案  │  │                │
│ 回 ≤10 行摘要   │  │                │
└────────────────┘  └────────────────┘
        │
        ▼
  Module Artifact（唯一事實來源）＋ decisions/<work_item.id>.md
```

- **不另設 `output/` 目錄**：子代理的產出就是 Module 的正式 Artifact，沿用既有格式與 `module-check.mjs` 檢查。交接檔只描述任務，不存產出。
- **路由沿用 `adf-develop`**：`autopilot.mjs next` 依 manifest `status.*`、Intent Routing 與 `module-check --gate --no-rerun-hooks --json` 計算下一個合法 Stage，等於把 `adf-develop` 的「一次一步」變成可重複呼叫、結果固定的程式。`adf-develop` 本身不變，仍是互動模式的入口。

## 5. 檔案

```
.adf/autopilot/
  policy.yaml                       # 專案設定（Human 維護，AI 不得修改）
  runs/<run-id>/                    # run-id = UTC 時間，例如 20261212T0830Z
    plan.yaml                       # 任務清單（唯一的任務狀態來源）
    progress.md                     # 由 plan.yaml 與決策產生，調度者唯一要讀的檔
    journal.jsonl                   # D0 調度紀錄（append-only，一行一筆）
    handoff/T-<nnn>.md              # 交接檔，尾端附子代理摘要
    review-packet.md                # 結束時產生的批次審查包
modules/<id>/decisions/<work_item.id>.md   # 本 Work Item 的 DEC-*（納管）
```

`.adf/autopilot/runs/` 預設提交到 git（與 `.adf/reports/snapshots/` 相同），讓續跑與稽核不依賴本機。

### 5.1 `policy.yaml`

```yaml
version: 1
gate_mode: batch          # batch：Gate 延後到審查包；stage：每個 Gate 仍即時停下（保守模式）
auto_decide:
  LOW: true               # D1
  MEDIUM: true            # D2；改 false 則 MEDIUM 也進 DEFERRED
max_affected_ids: 10
provisional_depth: 2      # 上游未核准時，最多先行幾個 Stage（避免整條線建在未核准的需求上）
parallel: 3               # 同時派發的子代理上限
retry: 2                  # 同一任務失敗幾次後標 FAILED
compact_every: 5          # 每完成幾個任務壓縮一次 progress.md
stop_on:                  # 任一成立就停下回報（不等全部完成）
  - D4
  - D3_on_critical_path   # HIGH 問題擋住所有剩餘任務
  - gate_blocked_after_retry
learned_overrides: []     # 由 apply-review 追加：Human 推翻過的決策類別
```

`policy.yaml` 不存在時使用以上預設值。`autopilot.mjs` 啟動時記錄 policy 的 hash；執行中被修改則停下（AI 不得為了繼續而改 policy）。

### 5.2 `plan.yaml`

```yaml
run: 20261212T0830Z
goal: "order-query CHANGE：新增依出貨日查詢"
modules: [order-query]
tasks:
  - id: T-001
    module: order-query
    stage: analysis             # 對應 manifest status 鍵
    skill: adf-requirement-analysis
    depends_on: []
    status: DONE                # TODO | RUNNING | DONE | PROVISIONAL | BLOCKED | DEFERRED | FAILED
    attempts: 1
    summary: "新增 REQ-012～014；2 個 D1、1 個 D2 決策"
    decisions: [DEC-001, DEC-002, DEC-003]
  - id: T-002
    module: order-query
    stage: specification
    skill: adf-business-rule
    depends_on: [T-001]
    status: PROVISIONAL         # 上游 Gate 尚未核准，先行完成
    ...
```

- 一個任務 = 一個 Module 的一個 Stage = 一支 Skill，必須能由單一子代理在一次執行內完成。Coding 太大時依 Design 的工作分解拆成 `T-005a`／`T-005b`，但仍對應同一個 Stage 狀態。
- `plan.yaml` 由 `autopilot.mjs` 寫入；調度者不直接編輯（避免手改狀態）。

### 5.3 `decisions-<work_item.id>.md`（`DEC-*`）

沿用 `core/module-format.md` 的表格規則（第 1 節），一列一個決策：

| ID | 等級 | 問題 | 決定 | 其他選項 | Evidence | 影響 ID | 影響 Stage | 決定者 | Status | 任務 |
|---|---|---|---|---|---|---|---|---|---|---|
| DEC-001 | D1 | 出貨日欄位格式 | `YYYY/MM/DD` | `YYYY-MM-DD` | `ui/list.jsp:42` 既有日期欄位 | UI-007 | specification | AI | AUTO | T-001 |
| DEC-003 | D2 | 出貨日為空的訂單是否列出 | 不列出 | 列出並排最後 | `OrderDao.java:118` 既有查詢 `IS NOT NULL` | BR-021、TC-033 | specification、test_generation | AI | AUTO | T-002 |
| DEC-004 | D3 | 跨倉訂單權限 | — | A／B | `RoleService.java:57` | BR-022 | specification | — | DEFERRED | T-002 |

- `Status`：`AUTO`（AI 決定、未確認）→ `CONFIRMED`／`OVERRIDDEN`（Human 推翻，填新決定）；`DEFERRED`（D3，等待 Human）。
- 寫入 Artifact 的內容在說明欄引用 `DEC-*`（例如 BR-021 的說明「依 DEC-003」），讓驗收與追溯能反查。
- 決策本身不是 Source of Truth：Human 推翻後，由 `apply-review` 依「影響 ID／影響 Stage」把最早受影響的 Stage 改回 `pending` 重跑（沿用 `revalidation` 機制）。

### 5.4 交接檔 `handoff/T-<nnn>.md`

```markdown
# T-003 order-query／design（adf-development-design）

## 目標
依已完成的 Requirement、Rules、Standards 產出 design/design.md。

## 輸入（只讀這些）
- modules/order-query/manifest.yaml
- modules/order-query/spec/requirements.md、spec/rules.md、spec/standards.md
- 本次決策：modules/order-query/decisions/WI-007.md（DEC-001～003）

## 限制
- 依 adf-development-design 的 SKILL.md 執行；只改本 Module。
- 決策政策：.adf/autopilot/policy.yaml。D1／D2 採推薦答案並寫 DEC-*；D3 寫 DEFERRED 不決定；遇到 D4 停止。
- Human Gate 不得標 APPROVED，完成時標 READY_FOR_REVIEW。

## 完成標準
- module-check.mjs modules/order-query --json 沒有本 Stage 的 ERROR。
- manifest status.design 為 done 或 provisional。

## 回報（附在本檔尾端，≤10 行，固定格式）
```

子代理回報格式固定為 YAML，`autopilot.mjs record` 解析它（格式錯誤視為失敗一次）：

```yaml
result: DONE            # DONE | PROVISIONAL | BLOCKED | FAILED
changed: [design/design.md, manifest.yaml]
ids: {added: [], modified: [], removed: []}
decisions: [DEC-005]
deferred: []
blocked_reason: null
note: "Module Links 新增對 customer-master 的查詢"
```

### 5.5 `progress.md`（調度者唯一要讀的檔）

由 `autopilot.mjs` 依 `plan.yaml` 產生，固定上限 40 行：目標、各任務一行狀態、未決的 D3／D4、待核准 Gate 數、`AUTO` 決策數、下一步。每完成 `compact_every` 個任務，已完成任務合併為一行（「T-001～T-005 完成，決策 7 個」），細節留在 `plan.yaml` 與交接檔。

## 6. 流程

### 6.1 調度者（`adf-autopilot` SKILL.md 步驟）

1. `node <skill-root>/scripts/autopilot.mjs status <project> --json`：有未完成的 run 就續跑，不重做 `DONE`／`PROVISIONAL` 的任務；沒有就以 `start --goal "<目標>" --module <id>...` 建立 run（依 manifest 產生 `plan.yaml`）。
2. `autopilot.mjs next <project> --json` 取得可執行任務（相依已滿足、未超過 `provisional_depth`、未被 `DEFERRED` 擋住），最多 `parallel` 個。
3. 對每個任務：`autopilot.mjs handoff <project> T-<nnn>` 產生交接檔 → 派子代理，提示只寫：「讀取 `<handoff 路徑>` 並依其完成，最後在檔尾附上回報區塊」。
4. 子代理結束後只執行 `autopilot.mjs record <project> T-<nnn>`：解析回報、寫 `journal.jsonl`、更新 `plan.yaml`、重新產生 `progress.md`；**不讀子代理的完整輸出、不讀 Artifact**。
5. 讀 `progress.md`，回到步驟 2。`record` 回傳 `stop: true`（`stop_on` 成立）時跳到步驟 7。
6. 沒有可執行任務時：派一個**獨立驗收子代理**，交接檔要求執行 `module-check.mjs --gate --no-rerun-hooks --json`，並抽查每個 `D2` 決策的 Evidence 是否支持決定（不同意就把該 `DEC-*` 升為 `D3`）。
7. `autopilot.mjs packet <project>` 產生 `review-packet.md`，回覆使用者：一段摘要＋審查包路徑。調度者結束。

### 6.2 批次審查包（使用者唯一需要介入的地方）

`review-packet.md` 依處理順序分區，使用者在檔案內勾選或填答，或在對話中回覆編號：

1. **必須先處理**：`D4` 待確認動作、`FAILED` 任務與原因。
2. **高風險問題（逐題）**：`D3` 的 `DEFERRED` 問題，沿用 `review/question-schema.md` 格式（Evidence、2～3 個候選、推薦理由）。
3. **待核准 Gate（依 Stage 順序）**：每個 Gate 附 `specification.md` 對應段落、本次 `work_item.changes` 與 `module-check` 結論。上游不核准時，下游 Gate 自動不列出。
4. **中風險決策（逐條，可一鍵接受）**：`D2` 的 `DEC-*`，顯示決定、其他選項、Evidence、影響 ID。
5. **低風險決策（整批確認）**：`D1` 的 `DEC-*` 清單，一個「全部接受」。

使用者回覆後執行 `autopilot.mjs apply-review <project>`：

- 核准的 Gate 標 `APPROVED`，`PROVISIONAL` 任務改 `DONE`；`DEC-*` 改 `CONFIRMED`。
- 推翻的 `DEC-*` 改 `OVERRIDDEN`，依影響 Stage 把最早受影響的 Stage 改回 `pending`（manifest `revalidation.required: true`，`reason` 寫 `DEC-*`），並把決策類別追加到 `policy.yaml` 的 `learned_overrides`（此檔只由 `apply-review` 依 Human 回覆寫入）。
- 回答的 `D3` 寫成 `DEC-*`（決定者 `HUMAN`、`CONFIRMED`），解除 `DEFERRED` 的任務。
- 有任何重跑或解除時，提示使用者再執行一次 `/adf-autopilot` 續跑；第二輪的審查包只列新增項目。

**一般情況使用者只介入兩次**：下指令、看一次審查包。`HIGH` 問題多或被推翻時才會有第二輪。

### 6.3 沒有子代理的執行環境

依 `core/runtime-compat.md`，執行環境不支援子代理時改為**序列模式**：調度者自己依交接檔執行一個任務，完成後 `record`，然後建議使用者清空上下文（例如 `/clear`）再執行 `/adf-autopilot` 續跑。因為所有狀態都在檔案，續跑結果相同；只是每個任務之間需要使用者按一次。

## 7. 與既有工具的整合

| 位置 | 變更 |
|---|---|
| `module-check.mjs` | 新增 `P-01～P-05`：`decisions-*.md` 格式、引用不存在的 `DEC-*`、`AUTO` 決策引用的 ID 已被刪除、`provisional` Stage 的上游未核准、`OVERRIDDEN` 決策尚未 revalidation。新增 **`G-15`：本 Work Item 仍有 `AUTO`／`DEFERRED` 決策或 `provisional` Stage → `HUMAN`**，確保自動駕駛的結果不可能未經確認就結案。 |
| manifest | Stage 狀態新增值 `provisional`（只在自動駕駛使用；`report.mjs` 以「先行」顯示，不計入完成百分比）。 |
| `report.mjs` | Module 詳細新增「決策」表（`DEC-*` 依等級與狀態）；總覽 KPI 加「待確認決策」。P2 再加審查包網頁版。 |
| `adf-acceptance-checklist` | 驗收清單納入本 Work Item 的 `CONFIRMED`／`OVERRIDDEN` 決策，作為「AI 決定、Human 已確認」的驗收範圍。 |
| `adf-ask` | `next` 遇到進行中的 run 時回報 `autopilot.mjs status --json` 的摘要（唯讀）。 |
| `adf-develop` | 不變；說明中加一句：要連續自動執行時改用 `adf-autopilot`。 |
| Hook | 子代理仍依 `core/invariants.md` 執行 `before:`／`after:` Hook；Hook exit `3`（流程型、需 Human）視為 `D3`，exit `1` 視為任務失敗。 |

## 8. 為什麼不會越跑越偏

- **決策可推翻且有影響範圍**：每個 `DEC-*` 記錄影響 ID 與 Stage，推翻時精準重跑，不需要整個 Work Item 重來。
- **先行深度上限**：`provisional_depth` 限制在上游未核准時能往下做幾個 Stage（預設 2：例如 Requirement 未核准時最多做到 Rules、Standards，不會做到 Coding）。要一路做到底的專案可調高，代價是推翻時重跑更多。
- **學習 Human 的推翻**：被推翻過的決策類別（例如「狀態碼語意」）寫入 `learned_overrides`，之後同類決策自動升一級，不再自己決定。
- **獨立驗收**：驗收子代理沒有看過執行過程，只依 Evidence 檢查 `D2` 決策，降低「自己出題自己改」。

## 9. 實作方式（分階段）

### P1（v5.10.0-beta.1）：序列執行＋決策紀錄

| 檔案 | 內容 |
|---|---|
| `skills/adf-autopilot/SKILL.md` | 依 `core/skill-contract.md` 撰寫（目的、共用規範、輸入、步驟＝第 6.1 節、輸出、完成條件、禁止事項、範例）。description：「連續自動執行 ADF Stage，AI 依決策分級自行決定可回復事項並記錄 `DEC-*`，Human Gate 延後到批次審查包。要一次一步、每題即時確認時改用 `adf-develop`；只想看進度用 `adf-ask`。」 |
| `skills/adf-autopilot/assets/handoff.md`、`review-packet.md`、`decisions.md`、`policy.yaml` | 範本，登錄為 `template/autopilot-*` resource。 |
| `skills/adf-project-install/scripts/autopilot.mjs` | 子指令 `start`／`status`／`next`／`handoff`／`record`／`packet`／`apply-review`，全部 `--json` 可用。匯入 `module-check.mjs` 的 `checkModule`（`gate: true, rerunHooks: false`）與 manifest 解析；子程序呼叫同一行設定 `windowsHide: true`。 |
| `skills/adf-project-install/scripts/module-check.mjs` | `P-01～P-05`、`G-15`；代碼只定義在 `P_CODES`。 |
| `core/module-format.md` | 新增第 14 節（決策紀錄、`provisional`、`P_CODES`、`G-15`），validate 比對表格與 `P_CODES`。 |
| `review/approval-gate.md` | 補一段：`gate_mode: batch` 時 Gate 延後但不取消，核准仍需 Human 明確確認。 |
| `tests/autopilot.test.mjs` | 以假專案驗證：續跑不重做、相依排序、`provisional_depth`、`retry` 後 `FAILED` 並繼續其他任務、`D3` 只擋受影響任務、`apply-review` 推翻後 revalidation、policy 被修改時停下、`G-15` 擋結案。 |

P1 先不並行：`next` 一次只回一個任務，先驗證狀態機與決策紀錄。

### P2（v5.10.0-beta.2）：並行＋審查包網頁

- `next` 依 `parallel` 回傳多個互不相依的任務；同 Module 同時只跑一個任務（維持「每個 Module 一個 Active Work Item」的隔離），多 Module 才並行。
- `report.mjs` 加「審查包」頁，使用者在網頁勾選後產生 `apply-review` 可讀的回覆檔（網頁仍不直接改 Artifact）。

### P3（之後）：CI 無人值守

- `autopilot.mjs` 在 CI 以 headless agent 執行到 `review-packet.md` 為止，開 PR 讓 Human 在 PR 上審查；`apply-review` 由 PR 合併前的指令觸發。

### 隨版本必改的位置（依 CLAUDE.md）

Skill 數 37 → 38：`references/skills.json`、`scripts/validate.js` 的數量檢查、`project.mjs` 的完整安裝檢查與註解、`install-policy.md`、README、`docs/distribution.md`、CLAUDE.md；版本號 5.10.0 全部位置；`docs/releases/5.10.md`、`docs/upgrades/5.9-to-5.10.md`；操作台網站（`scenarios`、`prompts`、`terms` 加 `DEC-*`／`provisional`／`D0～D4`、`files` 加 `.adf/autopilot/` 與 `decisions-*.md`）後 `npm run sync-site`，並用 Playwright 檢查桌面與 390px。

## 10. 與原始 long-task-orchestrator 的對照

| 原始設計 | 本提案 | 調整理由 |
|---|---|---|
| `work/PLAN.md` | `runs/<run>/plan.yaml` | 由程式讀寫，避免 AI 手改狀態。 |
| `work/PROGRESS.md`（唯一事實來源） | `progress.md` 為衍生檔；事實來源是 manifest＋`plan.yaml` | ADF 已有 manifest，不另立第二個事實來源。 |
| `work/output/<ID>/` | Module 正式 Artifact | 產出要被 `module-check`、追溯、驗收使用。 |
| PROGRESS.md 的「決策紀錄」 | Module 內 `decisions-<work_item.id>.md`（`DEC-*`）＋ `journal.jsonl` | 決策要跟 Module 一起納管、可反查 ID、可推翻重跑。 |
| 可回復 → 自行判斷 | `D0`～`D2` 依分級與 policy | 用 Risk 與 Evidence 判斷，不靠 AI 臨場感覺。 |
| 不可回復 → 停下 | `D4` 停下；另加 `D3`（高風險但可回復）只暫停受影響任務 | `HIGH` 不得自動決定（既有規範），但不必讓整個 run 停擺。 |
| 失敗 2 次 → FAILED | 相同（`retry` 可設定） | — |
| 獨立子代理驗收 | 相同，另加 `D2` 決策抽查與 `G-15` | 驗收不只看格式，也看 AI 決策是否有根據。 |
| 每 N 項壓縮 PROGRESS | `compact_every`，由程式壓縮 | 壓縮結果固定，不因 AI 摘要而遺漏。 |

## 11. 待確認決定

1. **Skill 命名**：`adf-autopilot`（建議）或併入 `adf-develop --auto`。建議新 Skill：`adf-develop` 維持一次一步的互動語意，兩者 description 互相指引，避免誤觸發。
2. **`gate_mode` 預設值**：`batch`（建議，符合「幾乎不干預」）或 `stage`（保守）。
3. **`MEDIUM` 預設是否自動決定**：建議 `true`，搭配 `provisional_depth: 2` 與 `G-15` 控制風險。
4. **`provisional_depth` 預設值**：建議 2；設為 0 等於上游未核准就不往下做。
5. **決策檔位置**：Module 內 `decisions/<work_item.id>.md`（建議，隨 Module 納管）或集中在 `.adf/autopilot/`。
6. **`runs/` 是否提交 git**：建議提交（續跑與稽核），交接檔較多時可只提交 `plan.yaml` 與 `journal.jsonl`。
