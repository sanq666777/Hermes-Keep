@echo off
chcp 65001 >nul
title Hermes 一键安装部署
echo.
echo ============================================
echo   Hermes 自定义插件与灵魂套件 - 新电脑一键安装
echo ============================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\install-on-new-pc.ps1"
echo.
pause
