@echo off
node "%~dp0cli.mjs" stop
if errorlevel 1 pause
