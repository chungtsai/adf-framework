# 提案：依條件選擇子代理模型（`models.rules`）

> 狀態：**提案，尚未實作**。預計 5.21 以後，等 v5.20 的 `model_check` 與真實 Module 累積紀錄後再決定範圍。

## 1. 問題
v5.20 的 `models` 只能依 Stage 選等級（`core/module-format.md` 14.6）。下列情況做不到：

- 同一個 Stage，金流等高風險 Module 要用較強的模型。
- 較省的模型失敗後，重做時自動改用較強的模型。

## 2. 為什麼放在 `policy.yaml`，不放在專案導引
- 導引由子代理啟動後才讀取，那時模型已經決定。
- 由工具判斷，相同條件的結果固定，也可以測試；寫成文字交給 AI 判斷，每次可能不同。
- 導引照舊用來說明「這一步怎麼做」，重要要求由 Hook 檢查。

## 3. 設定草案

```yaml
models:
  tiers:
    claude-code: {strong: opus, light: sonnet}
  stages:
    default: light
    design: strong
  rules:
    - when: {module: payment}
      use: strong
    - when: {failed: 1}
      use: strong
```

| 條件 | 意思 | 資料來源 | 優先順序建議 |
|---|---|---|---|
| `failed` | 任務已失敗次數達到此值 | `plan.json` 的 `attempts` | 先做 |
| `module` | Module ID | 任務 | 先做 |
| `work_type` | `NEW`、`CHANGE`、`MIGRATION` | manifest | 視需求 |
| `stage` | 與其他條件組合使用 | 任務 | 視需求 |

- 同一條 `when` 的條件必須全部符合；`rules` 由上而下，第一條符合的生效；都不符合時用 `stages`。
- 等級沒有強弱順序，工具只照 `use` 指定，不自行推論哪個較強。
- 不認得的條件或等級停止並說明，與 `stages` 相同。
- `handoff` 回傳選用的原因（哪一條規則），寫入進度表與調度紀錄。

## 4. 不做的事
- 不由 AI 自行判斷難度後選模型。
- 不讓規則改變決策分級、Human Gate 或必要 Hook。
- 不依「這次用的是哪個模型」套用不同導引；先確認有實際需求。

## 5. 要先注意的地方
- `retry` 預設 2：`failed: 1` 只有一次升級機會，第二次失敗就停下問 Human。
- 失敗不一定是模型造成，例如權限被拒絕或 Hook 腳本錯誤，換模型沒有幫助。需要先看失敗原因的分布。
- 「高風險 Module」目前沒有機器可讀的欄位，先以 Module ID 列出，不從文件內容推測。

## 6. 開始實作的條件
至少兩個真實 Module 以不同等級跑完，並整理：各 Stage 的失敗次數與原因、被退回重做的次數、`MISMATCH` 次數。若 `light` 等級的失敗集中在少數 Stage，直接調整 `stages` 即可，不需要 `rules`。

## 7. 待確認
1. 第一版是否只做 `failed` 與 `module`？（建議：是）
2. Human 退回重做（`RETURN`）是否也算 `failed`？（建議：不算，另外觀察）
