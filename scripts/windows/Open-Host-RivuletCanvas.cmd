@echo off
chcp 65001 >nul
node "%~dp0launch-host.mjs"
if errorlevel 1 pause
