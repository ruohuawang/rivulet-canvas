@echo off
node "%~dp0cli.mjs" start
if errorlevel 1 pause
