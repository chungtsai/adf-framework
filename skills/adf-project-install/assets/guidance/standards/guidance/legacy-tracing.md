---
status: DRAFT
source: adf-framework/template/guidance/standards/guidance/legacy-tracing.md
---
# 本專案 Legacy 程式特有的追查重點

> 範例骨架：把 `<填寫…>` 換成本專案的實際內容，不適用的條目整條刪除。
> 這裡只寫「追 Legacy 時要特別去看哪裡」；Legacy 行為在新系統要怎麼處理（保留、改變），寫成 `MIG-*` 規範。

## 何時適用
`adf-legacy-analysis` 分析本專案 Legacy 程式的每個入口時。

## 要做什麼
在 8 類必查清單之外，每個入口再確認下列項目；發現的行為照常登錄為 `LB-*`（類別依 8 類歸類），證據位置寫 `檔案:行號`。

1. **共用 Util**：追到 `<填寫：共用類別，例如 com.xxx.util.DateUtil>` 時，逐一確認 `<填寫：方法，例如 toRoc()／fromRoc()>` 的轉換規則，登錄為「隱含行為」。
2. **框架設定檔**：除了程式內的檢查，還要讀 `<填寫：設定檔，例如 WEB-INF/validation.xml、struts-config.xml>` 中對應入口的設定（驗證規則、forward、權限）。
3. **DB 物件命名**：Trigger／Stored Procedure 以 `<填寫：命名規則，例如 TRG_、SP_>` 開頭；依入口用到的 Table 查詢 `<填寫：查詢方式>`，列入「副作用」。
4. **例外處理慣例**：`<填寫：例如 BaseAction.execute() 會 catch 全部例外並轉成訊息代碼>`，登錄為「錯誤處理」。

## 範例
| ID | 入口 | 類別 | 行為 | 證據位置 | 確定度 | 風險 |
|---|---|---|---|---|---|---|
| LB-021 | 查詢 | 隱含行為 | `<填寫：例如 生日欄位經 DateUtil.toRoc() 轉成民國年顯示>` | `<填寫：檔案:行號>` | CONFIRMED | NORMAL |

## 怎麼回應
完成 Legacy 分析前執行：

```bash
node <skill-root>/scripts/guidance.mjs record <project> --module modules/<id> --guide GD-LEGACY-01 --result APPLIED --evidence "LB-021、LB-022"
```

上面每一條都檢查過、沒有發現行為時，Evidence 寫檢查過的位置（`檔案:行號`）；本 Module 完全不涉及時以 `NOT_APPLICABLE` 記錄並寫原因。

## 來源
- `<填寫：例如 2026-11 account-query 的 Legacy Analysis Human Gate 補漏（LB-021、LB-022）>`
