@echo off
rem ADF hook sample HK-ASM-01 (Windows). See standards/hooks/asm-check.md.
rem Exit code: 0 = pass, 1 = violations, 2 = tool error.
setlocal
if not exist "tools\adf\asm-rules.jar" (
  echo [HK-ASM-01] tools\adf\asm-rules.jar not found 1>&2
  exit /b 2
)
call mvn -q -DskipTests compile
if errorlevel 1 exit /b 2
java -jar "tools\adf\asm-rules.jar" --classes "target\classes" --changed "%ADF_CHANGED_FILES%" --out "%ADF_RESULT%"
exit /b %ERRORLEVEL%
