---
profile: jsp-servlet
title: JSP／Servlet
detect: ["*.jsp", "WEB-INF/web.xml", "struts-config.xml"]
source: ADF v5.17.0 起始規範與 adf-legacy-analysis
---
# JSP／Servlet 落地範例

> 參考範例，不是規則；搭配 [java.md](java.md) 使用。

## 落地對照

| 規範 | 要確認的機制 | 參考做法 |
|---|---|---|
| DEV-SEC-XSS-001 | 預設會跳脫的輸出語法 | `<c:out>`、`fn:escapeXml` |
| DEV-SEC-XSS-001 | 不跳脫的原樣輸出語法（R1、R3 禁用對象） | `<%= %>`、`out.print(變數)`、未包在 `<c:out>` 的 `${}` |
| DEV-SEC-UPLOAD-001 | 補充（驗證方式） | 上傳測試加入 `.jsp`，必須被拒絕 |
| DEV-SEC-BIND-001 | 補充（移轉專案） | Legacy 的 `request.getParameterMap()` 或 Form Bean 全欄位綁定改為白名單 |
| DEV-SEC-SECRET-001 | 補充（R1） | 資料庫連線由伺服器的 JNDI 提供 |
| DEV-SEC-DEP-001 | 補充（驗證方式） | 檢查 WAR 的 `WEB-INF/lib` 沒有未經建置工具管理的 jar |

## 程式範例

輸出編碼（`DEV-SEC-XSS-001`）：

```jsp
<%-- ✗ 禁止 --%>
<input value="${param.keyword}">  <script>var name = '${user.name}';</script>
<%-- ✓ 正確 --%>
<input value="<c:out value='${param.keyword}'/>">
<script>var name = '<%= Encode.forJavaScript(user.getName()) %>';</script>
```

## Legacy 追查重點（可寫成專案導引）

- **呼叫鏈**：JSP／JS → Filter／Interceptor → Servlet／Action → Service → DAO → SQL。
- **設定檔**：除了程式內的檢查，另讀 `web.xml`、`struts-config.xml`、`validation.xml` 中對應入口的設定（驗證規則、forward、權限）。
- **共用 Util**：例如 `DateUtil.toRoc()` 的民國年轉換，登錄為「隱含行為」。
- **例外處理**：例如 `BaseAction.execute()` 攔截全部例外並轉成訊息代碼，登錄為「錯誤處理」。
- **無法取得**：只有 jar、沒有原始碼的程式列入「無法取得清單」。

要套用到每個 Module 時，參考導引範例 `GD-LEGACY-01`（`guidance.mjs sample`）寫入 `standards/guidance/`。
