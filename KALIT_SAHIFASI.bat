@echo off
title XClinic - telefon uchun kalit sahifasi
cls
cd /d "%~dp0"
node key-page\make.cjs
echo.
pause
