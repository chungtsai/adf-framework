# 提案：依技術棧客製化安裝規範（技術落地範例）

> 狀態：**提案，尚未實作**（建議納入 v5.19.0）。範例內容已放在 [`docs/examples/tech-profiles/`](../examples/tech-profiles/README.md)，目前以手動方式參考。

## 目的

v5.18.0 把規範改為通用策略後，專案要自行填寫「專案落地對照」。本提案讓專案在安裝規範時選擇自己的技術，由工具把對應範例帶入該表，規範本文仍維持技術中立。

## 使用方式（預計）

```bash
# 列出可用的技術範例，並標示在專案中偵測到的
node <skill-root>/scripts/project.mjs STANDARDS <project> --profiles

# 安裝建議規範，並帶入 Java、MyBatis、React 的寫法；先預覽
node <skill-root>/scripts/project.mjs STANDARDS <project> --recommended --profile java,mybatis,react --dry-run
```

一鍵腳本 `standards.sh`／`standards.ps1` 在選完規範後多問一題「使用哪些技術」，預先列出偵測結果；直接按 Enter 表示不帶入，結果與 v5.18 相同。

## 規則

1. **本文不變**：只填「專案落地對照」的儲存格，不修改 `R<n>`、範例或 frontmatter。
2. **以機制名稱對應**：範例的「規範」＋「要確認的機制」與規範表格逐字相同才填；多個技術對應同一列時並列並標明技術；沒有對應的保留 `<填寫…>`。
3. **一律 `DRAFT`**：有帶入技術範例時不接受 `--status APPROVED`，範例必須由 Human 對照專案實際寫法後才核准。
4. **偵測只是建議**：由建置檔與副檔名判斷，不自動選取。
5. **不覆寫**：專案已有的規範不修改，只印出可供參考的對照內容。
6. **沒有落地對照表的規範**：範例標為「補充（`R<n>`）」的列只列在安裝摘要，不寫入規範。
7. **可自訂**：專案可在 `standards/profiles/<代碼>.md` 放自己的範例，格式相同；代碼相同時以專案的為準。公司內多個專案可共用同一份檔案。

## 需要的變更

| 項目 | 內容 |
|---|---|
| 範例檔 | 移到 `skills/adf-standard-authoring/assets/tech-profiles/`，登錄為 `profile/*` 資源；`docs/examples/` 改為連結，避免兩份來源 |
| `project.mjs` | `STANDARDS` 增加 `--profiles`、`--profile` 與填表邏輯 |
| 腳本 | `standards.sh`、`standards.ps1` 增加一題，行為保持一致 |
| `validate.js` | 檢查範例格式，以及機制名稱與規範表格逐字一致 |
| 測試 | 填入、並列、不覆寫、拒絕 `APPROVED`、專案自訂優先 |
| 文件與網站 | 「專案規範安裝」增加技術選擇、README、SOP |

## 待確認

1. **範圍**：第一版是否只做規範？建議是；導引（Legacy 追查重點）與 Hook 已有各自的 `sample` 指令，安裝後提示即可。
2. **首批技術**：建議用現有 6 份；其他技術（例如 .NET、Angular）等有實際專案驗證後再加入。
