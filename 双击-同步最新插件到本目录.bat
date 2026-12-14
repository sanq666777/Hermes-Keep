@echo off
chcp 65001 >nul
title 同步最新插件与技能到 Hermes-keep
echo.
echo ============================================
echo   正在同步最新插件/灵魂/技能（不含个人聊天记录）
echo ============================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\sync-to-keep.ps1"
echo.
pause
