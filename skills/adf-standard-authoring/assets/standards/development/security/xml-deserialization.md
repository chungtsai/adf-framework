---
id: DEV-SEC-XML-001
version: 1.1
status: DRAFT
change_policy: REQUIRED
---
# XML 外部實體（XXE）與不安全的反序列化

## 適用情境
功能會解析 XML、SOAP、SVG、Office 文件（`.xlsx`、`.docx` 內部為 XML），或使用語言原生的物件反序列化、可指定型別的 JSON／YAML 反序列化時適用。

## 規則
- **DEV-SEC-XML-001-R1 停用 DTD 與外部實體**：所有會解析 XML 的元件（含轉換、Schema 驗證與物件對應工具）停用 DOCTYPE 與外部實體；不假設預設值安全，集中由共用工具建立解析器。
- **DEV-SEC-XML-001-R2 Office 與 SVG**：使用維持更新的函式庫解析 Office 文件；上傳的 SVG 不直接在本系統網域顯示（依 `DEV-SEC-UPLOAD-001`）。
- **DEV-SEC-XML-001-R3 禁止以原生反序列化處理外部資料**：不得對使用者輸入、Cookie、外部系統的資料使用可還原任意物件型別的反序列化機制；改用 JSON 等資料格式並綁定到明確的資料結構。
- **DEV-SEC-XML-001-R4 JSON／YAML 不允許任意型別**：不啟用由資料內容決定型別的功能，必要時以允許的型別清單限制；YAML 使用只還原基本型別的安全載入模式。
- **DEV-SEC-XML-001-R5 大小限制**：XML 與 JSON 請求限制大小與巢狀深度，防止 Billion Laughs 等資源耗盡。

## 專案落地對照（引導）
規則不綁定技術；審查本規範時依專案實際的技術棧填寫，填不出來的先確認再核准。

| 要確認的機制 | 本專案做法 |
|---|---|
| XML 解析元件與停用 DTD／外部實體的設定 | `<填寫：使用的解析元件、設定方式與共用工具位置>` |
| 可還原任意物件的反序列化 API（R3 禁用對象） | `<填寫：API；沒有時寫「無」>` |
| JSON／YAML 函式庫的型別與安全載入設定 | `<填寫：設定名稱與值>` |

## 驗證方式
- 送出含 `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>` 的 XML 與 Office 檔：被拒絕或實體不被展開，回應不含檔案內容。
- Code Review：搜尋「專案落地對照」列出的反序列化 API，以及未經共用工具建立的 XML 解析器。
