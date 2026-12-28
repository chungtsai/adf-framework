# Approval Gate

## Review State
```yaml
review:
  status: QUESTIONS_PENDING
  questions:
    total: 5
    answered: 4
    unresolved: 1
  blockers:
    - REV-Q-005
  approval:
    required: true
    approved: false
```

允許狀態：`IN_PROGRESS`、`QUESTIONS_PENDING`、`READY_FOR_REVIEW`、`APPROVED`、`CHANGES_REQUESTED`。

## 高價值 Human Gate
Requirement Analysis、Legacy Analysis、Target Analysis、Rules Review、Standards Applicability（有衝突時）、Prototype Review、Development Design、Test Generation（Expected 不確定，或以自動駕駛／統籌執行而測試案例仍為 `DRAFT` 時）、Result Comparison、Traceability、Retrofit Verification、Baseline Adoption、Development Complete。

Coding 不得每個檔案都詢問完成。

自動駕駛（`adf-autopilot`，`core/module-format.md` 第 14 節）在 `gate_mode: batch` 時把上述 Gate 延後到批次審查包，但不取消：Stage 先標 `provisional`，只有 Human 在審查包明確回覆 `APPROVE` 後才改為 `done`；`gate_mode: stage` 時每個 Gate 仍即時停下。統籌（`adf-coordinator`）在每個 Gate 當場詢問，以 `answer` 寫入 Human 的回覆，核准規則相同。兩者都在 Human 核准後由工具把該 Gate 涵蓋的 `DRAFT` 列改為 `APPROVED`，並在核准前列出是哪些列。`BASELINE_ADOPTION` 必須 Human Approval。

