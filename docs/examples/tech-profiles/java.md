---
profile: java
title: Java
detect: ["pom.xml", "build.gradle", "build.gradle.kts", "*.java"]
source: ADF v5.17.0 起始規範
---
# Java 落地範例

> 參考範例，不是規則；依專案實際版本與套件調整。

## 落地對照

| 規範 | 要確認的機制 | 參考做法 |
|---|---|---|
| DEV-SEC-SQL-001 | 參數綁定的寫法 | JDBC：`PreparedStatement` 的 `?`；JPA／Hibernate：具名參數 `:name` |
| DEV-SEC-SQL-001 | 會原樣代入 SQL 的語法（R3 禁用對象） | `+` 串接、`String.format`、`StringBuilder` 組 SQL |
| DEV-SEC-SQL-001 | 集合參數與動態條件的寫法 | JPA：`IN :ids` 集合參數、Criteria API |
| DEV-SEC-XSS-001 | 各情境的編碼函式與富文字清理函式庫 | OWASP Java Encoder（`forHtml`、`forHtmlAttribute`、`forJavaScript`、`forUriComponent`）；富文字：OWASP Java HTML Sanitizer、jsoup `Safelist` |
| DEV-SEC-XML-001 | XML 解析元件與停用 DTD／外部實體的設定 | `DocumentBuilderFactory`、`SAXParserFactory`、`XMLInputFactory`、`TransformerFactory`、`SchemaFactory`、JAXB、dom4j 逐一設定；例如 `setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)`。Office 文件使用維持更新的 Apache POI |
| DEV-SEC-XML-001 | 可還原任意物件的反序列化 API（R3 禁用對象） | `ObjectInputStream.readObject`、`XMLDecoder`、XStream 預設設定 |
| DEV-SEC-XML-001 | JSON／YAML 函式庫的型別與安全載入設定 | Jackson：不使用 `enableDefaultTyping`、`@JsonTypeInfo(use = Id.CLASS)`；SnakeYAML：`SafeConstructor` |
| DEV-SEC-CMD-001 | 呼叫外部程序的 API | `ProcessBuilder` 搭配參數陣列；不使用 `Runtime.exec` 執行組合字串 |
| DEV-SEC-CMD-001 | 動態求值的 API | `ScriptEngine.eval`、OGNL／EL 運算式解析 |
| DEV-SEC-DEP-001 | 套件管理工具與鎖定檔 | Maven（固定版本、`dependencyManagement`）；Gradle（dependency locking 的 `gradle.lockfile`） |
| DEV-SEC-DEP-001 | 弱點掃描工具與 CI 位置 | OWASP Dependency-Check、Dependabot、Snyk 擇一放進 CI |
| DEV-SEC-DEP-001 | 舊系統中不得帶入的元件 | 常見：Struts 1／2 舊版、log4j 1.x、舊版 commons-collections；以專案盤點結果為準 |
| DEV-SEC-PATH-001 | 補充（R4） | `Path.normalize()` 或 `toRealPath()` 後以 `Path.startsWith(root)` 比對 |
| DEV-SEC-BIND-001 | 補充（R3、R5） | 不以 `BeanUtils.copyProperties` 不帶排除清單寫入 Entity；多送欄位以 Jackson `FAIL_ON_UNKNOWN_PROPERTIES` 處理 |
| DEV-DATE-001 | 補充（R3） | 純日期 `LocalDate`；日期時間 `LocalDateTime`，跨時區 `OffsetDateTime` |

## 程式範例

SQL 參數綁定（`DEV-SEC-SQL-001`）：

```java
// ✗ 禁止：串接使用者輸入
String sql = "SELECT * FROM account WHERE name = '" + name + "'";

// ✓ 正確：參數綁定
PreparedStatement ps = conn.prepareStatement("SELECT * FROM account WHERE name = ?");
ps.setString(1, name);
```

檔案路徑（`DEV-SEC-PATH-001`）：

```java
// ✗ 禁止：直接使用輸入的檔名
File f = new File(BASE_DIR + request.getParameter("file"));   // file=../../etc/passwd

// ✓ 正確：以附件 ID 查表，正規化後確認仍在根目錄內
Attachment a = attachmentService.findInScope(id, token, user);   // 驗 Token 與資料範圍
Path root = Paths.get(uploadRoot).toRealPath();
Path p = root.resolve(a.storedName()).toRealPath();
if (!p.startsWith(root)) throw new ForbiddenException();
```

外部程序（`DEV-SEC-CMD-001`）：

```java
// ✗ 禁止
Runtime.getRuntime().exec(new String[]{"sh", "-c", "convert " + fileName + " out.pdf"});
// ✓ 正確：固定執行檔、參數陣列、檔名由後端產生
new ProcessBuilder("/usr/bin/convert", storedPath.toString(), outPath.toString()).start();
```
