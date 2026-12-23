@echo off
title Yohaku website
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  start "" "index.html"
  exit /b
)
node serve.mjs --open
if errorlevel 1 pause
