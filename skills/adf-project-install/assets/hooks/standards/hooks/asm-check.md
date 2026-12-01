---
hook: HK-ASM-01
---
# ASM 位元碼檢查

## 檢查內容
- 由專案自行開發的 `tools/adf/asm-rules.jar`（以 ASM 讀取 `.class`）檢查禁用 API、分層相依等規則。ADF 不提供這個 jar。
- 腳本先編譯，再執行 jar；jar 的結束代碼：`0` 通過、`1` 違規、其他為工具錯誤。
- 規則與白名單放在專案內，由 Human 維護。

## 前置條件
- 需要 JDK 與 Maven。使用 Gradle 時，把兩支腳本中的 `mvn -q -DskipTests compile` 改成 `gradlew -q compileJava`（Windows 為 `gradlew.bat`）。
- 本機為 Windows 時執行 `.bat`；CI 為 Linux 時執行 `.sh`。兩支腳本只負責呼叫，檢查邏輯都在 jar 裡，所以結果一致。

## 失敗時怎麼處理
1. 依結果 JSON 的 `rule`、`file`、`line` 找到違規位置，讀取對應規範原文後修正。
2. 重新執行 Hook。
3. 不得修改 jar、規則檔、白名單或腳本來讓結果通過；確認是誤判時標 `WAIVED`，交給 Human 核准。

## 要記錄的證據
- 由 `hooks.mjs` 自動記錄；jar 另外輸出的報告路徑寫在 Evidence。
