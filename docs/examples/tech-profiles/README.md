# 技術落地範例

v5.18.0 起，官方規範只寫通用策略；規範中需要指定語法、API 或工具的地方，由專案填在「專案落地對照（引導）」表。這個目錄收錄從 v5.17 規範抽出的特定技術寫法，**當作填表時的參考範例**。

- 範例不是規則，也不是建議採用的技術；判定以規範的 `R<n>` 為準。
- 只看專案實際使用的技術，同時使用多種技術時逐份對照。
- 範例沒有列出的技術，依 `adf-standard-authoring` 的「規則寫法」自行確認後填寫。

| 範例 | 適用技術 |
|---|---|
| [java.md](java.md) | Java 標準函式庫與常用套件（JDBC、Jackson、XML、外部程序、檔案路徑） |
| [spring.md](spring.md) | Spring／Spring Boot |
| [mybatis.md](mybatis.md) | MyBatis |
| [jsp-servlet.md](jsp-servlet.md) | JSP／Servlet／Struts 類的 Java Web 系統，含 Legacy 追查重點 |
| [react.md](react.md) | React |
| [vue.md](vue.md) | Vue |

## 怎麼使用（目前為手動）

對 Agent 說：

> 用 adf-standard-authoring 填寫專案 `standards/` 中各規範的「專案落地對照」。先由建置檔與既有程式確認實際技術棧，再參考 ADF repository 的 `docs/examples/tech-profiles/` 中對應的範例。專案實際寫法與範例不同時，以專案為準並列出差異；查不到的保留 `<填寫…>` 並問我。規範維持 DRAFT，不要自行核准。

依專案技術棧自動帶入的客製化安裝尚未提供，設計見[提案](../../proposals/tech-profiles.md)。

## 檔案格式

frontmatter 的 `profile` 是範例代碼，`detect` 是辨識線索。對照表的「規範」與「要確認的機制」和官方規範的落地對照表逐字一致；規範沒有落地對照表時，以「補充（`R<n>`）」標示對應的規則。
