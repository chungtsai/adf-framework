# 盤點與設計：移除特定技術的指引文字，只保留通用策略

> 狀態：**已實作（v5.18.0）**。盤點範圍為 v5.17.0 的 `skills/`、`README.md` 與操作台網站；發布說明（`docs/releases/`、`docs/upgrades/`）與既有提案是歷史紀錄，不改。

## 原則

1. **規則寫策略**：規範與 Skill 步驟只寫要達到的結果、禁止的行為與判定方式，換語言或框架後仍成立。
2. **技術寫在專案**：必須指定 API、語法或工具時，由規範的「專案落地對照（引導）」表引導專案依實際技術棧填寫，官方不預設答案。
3. **範例標明是範例**：以虛擬碼、SQL、HTML 說明；必須出現具體技術時標明「範例」，不是必備或建議清單。
4. **工具的辨識能力不是指引**：程式為了掃描既有專案而認得的副檔名與寫法保留，移除只會讓盤點變差。

寫法規定在 `adf-standard-authoring` 的「規則寫法：通用規則與技術落地分開」。

## 盤點結果

| 類別 | 位置 | 原本的特定技術 | 處理 |
|---|---|---|---|
| Skill 指引 | `adf-legacy-analysis` | JSP → Servlet → Service → DAO 呼叫鏈 | 改為「畫面 → 前置攔截 → 請求入口 → 業務邏輯 → 資料存取 → SQL」，並要求先辨識專案實際分層 |
| Skill 指引 | `adf-target-analysis`、`adf-backend-development`、`adf-new-test` | React、DAO、Maven／Gradle 指令 | 改為通用語 |
| 規範：規則 | `sql-injection`、`write-condition`、`xss`、`xml-deserialization`、`command`、`dependency`、`csrf`、`mass-assignment`、`file-path`、`file-upload`、`secrets`、`audit-log`、`http-header`、`security`、`error-handling`、`date-time` | MyBatis、JPA、JSP、Vue、React、Spring、Jackson、Struts、Tomcat、Java API | 規則改為通用語，子項 ID（`R<n>`）與要求不變，`version` 各升 0.1 |
| 規範：範例 | 上列其中 6 份與 `pagination` | Java、JSP、MyBatis XML 程式碼 | 改為虛擬碼 |
| 規範：落地 | `sql-injection`、`xss`、`xml-deserialization`、`command`、`dependency` | 規則內直接列 API 名稱 | 新增「專案落地對照（引導）」表，由專案填寫；原本的寫法抽出為 [`docs/examples/tech-profiles/`](../examples/tech-profiles/README.md) 參考範例 |
| 規則自動化 | `adf-rule-automation` 的 `automation-guide.md` | ESLint、Checkstyle、ArchUnit、MyBatis | 分級說明改為通用語，並聲明其餘工具名稱只是範例 |
| 導引範例 | `GD-LEGACY-01`（`legacy-tracing.md`） | `struts-config.xml`、`BaseAction` | 填寫提示改為通用語 |
| 清單與網站 | `standard-packs.json`、README、操作台、教學網站 | JSP、Spring Boot、Vue 等提示詞與摘要 | 改為通用語或目錄型的填寫範例 |

## 保留的項目與理由

| 項目 | 理由 |
|---|---|
| 範例 Hook `HK-MYBATIS-01`、`HK-ASM-01` | 預設不安裝、停用；第 8.6 節標明是特定技術的示範。ID 與檔名可能已被專案引用，不改名 |
| `module-map.mjs`、`rule-inventory.mjs`、`test-report.mjs`、`file-refs.mjs` 的辨識樣式，與 `core/module-format.md` 對應說明 | 是工具行為的事實，不是要求使用者採用；沒有列出的技術仍可由人工補充 |
| 證據位置與教學流程的檔名（例如 `LeaveService.java:42`） | 示範 `檔案:行號` 格式的虛構案例 |
| 網站「版本紀錄」 | 歷史紀錄 |

## 影響

- 已安裝到專案的規範不會被更新或覆寫；要採用新寫法時，由專案自行修訂並升版。
- 新安裝的專案在核准規範前需填寫「專案落地對照」，審查多一步，但規則不再假設技術棧。
- 沒有新增、刪除或改名任何 Skill、規則 ID、檢查代碼或資源。
