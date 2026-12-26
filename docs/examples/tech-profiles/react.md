---
profile: react
title: React
detect: ["package.json 的 dependencies 含 react"]
source: ADF v5.17.0 起始規範
---
# React 落地範例

> 參考範例，不是規則；依專案實際版本與套件調整。

## 落地對照

| 規範 | 要確認的機制 | 參考做法 |
|---|---|---|
| DEV-SEC-XSS-001 | 預設會跳脫的輸出語法 | JSX 的 `{value}` |
| DEV-SEC-XSS-001 | 不跳脫的原樣輸出語法（R1、R3 禁用對象） | `dangerouslySetInnerHTML`；直接操作 DOM 的 `innerHTML` |
| DEV-SEC-XSS-001 | 各情境的編碼函式與富文字清理函式庫 | 富文字由後端以白名單清理後才可輸出；`href` 等網址另檢查協定，拒絕 `javascript:` |
| DEV-SEC-DEP-001 | 套件管理工具與鎖定檔 | npm 的 `package-lock.json`（或專案使用的 yarn、pnpm 鎖定檔） |
| DEV-SEC-DEP-001 | 弱點掃描工具與 CI 位置 | `npm audit`、Dependabot、Snyk 擇一放進 CI |

## 程式範例

動態內容（`DEV-SEC-XSS-001`）：

```jsx
// ✗ 禁止：未清理的資料當成 HTML
<div dangerouslySetInnerHTML={{__html: comment}} />

// ✓ 正確：以預設跳脫輸出
<div>{comment}</div>
```
