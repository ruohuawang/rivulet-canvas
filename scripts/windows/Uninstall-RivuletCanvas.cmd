@echo off
chcp 65001 >nul
node "%~dp0uninstall.mjs" "%~dp0cli.mjs"
pause
