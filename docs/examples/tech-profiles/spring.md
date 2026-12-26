---
profile: spring
title: Spring／Spring Boot
detect: ["pom.xml 或 build.gradle 含 org.springframework"]
source: ADF v5.17.0 起始規範
---
# Spring 落地範例

> 參考範例，不是規則；搭配 [java.md](java.md) 使用，依專案實際版本調整。

## 落地對照

| 規範 | 要確認的機制 | 參考做法 |
|---|---|---|
| DEV-SEC-CMD-001 | 動態求值的 API | SpEL `parseExpression` 不得解析使用者輸入 |
| DEV-SEC-001 | 補充（R5） | 權限檢查集中在 Filter、Interceptor 或方法層級的 Annotation |
| DEV-SEC-CSRF-001 | 補充（R2） | 使用 Spring Security 內建的 CSRF 防護，不自行關閉 |
| DEV-SEC-SECRET-001 | 補充（R2、R5） | repo 只放 `application.yml.example`；Actuator 的 `/env` 等端點需權限或關閉 |
| DEV-SEC-AUDIT-001 | 補充（R6） | 以 AOP、Interceptor 或共用 Service 記錄稽核 |
| DEV-ERR-001 | 補充（R4） | 以共用的例外處理器統一回應，Controller 不各自組錯誤格式 |
| DEV-SEC-HEADER-001 | 補充（R4） | 部署在 Tomcat 時移除範例程式與 Manager 管理介面 |

## 程式範例

參數綁定白名單（`DEV-SEC-BIND-001`）：

```java
// ✗ 禁止：前端多送 status=APPROVED、deptId=其他部門就會被存進去
accountRepository.save(request);            // request 是 Account Entity

// ✓ 正確：讀出既有資料，只覆寫允許的欄位
Account a = accountService.findInScope(id, user);
a.setName(req.name()); a.setPhone(req.phone());
a.setUpdatedBy(user.id());
accountRepository.save(a);
```

分頁上限（`DEV-PAGE-001`）：

```java
int size = (req.size() <= 0 || req.size() > MAX_PAGE_SIZE) ? DEFAULT_PAGE_SIZE : req.size();
long total = mapper.count(cond);
if (exporting && total > MAX_EXPORT_ROWS) throw new BizException("MSG_EXPORT_TOO_MANY", MAX_EXPORT_ROWS);
```
