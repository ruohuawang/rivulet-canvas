@echo off
chcp 65001 >nul
node "%~dp0install.mjs" "%~dp0."
if errorlevel 1 (
  echo Installation failed. Review the error above.
  pause
  exit /b 1
)
pause
