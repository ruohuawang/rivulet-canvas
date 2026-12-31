@echo off
chcp 65001 >nul
node "%~dp0rollback.mjs" %*
if errorlevel 1 (
  echo Rollback failed. Review the error above.
  pause
  exit /b 1
)
pause
