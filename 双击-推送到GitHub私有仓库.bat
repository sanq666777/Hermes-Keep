@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === 1. 同步最新 Hermes 灵魂、插件与技能到本目录 ===
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\sync-to-keep.ps1"
if errorlevel 1 (
  echo 同步失败，请查看上方报错。
  pause
  exit /b 1
)
echo.
echo === 2. 提交并推送到私有仓库 https://github.com/sanq666777/Hermes-Keeop ===
git add -A
git diff --cached --quiet || git commit -m "Sync Hermes customizations"
git -c http.proxy=http://127.0.0.1:7897 -c https.proxy=http://127.0.0.1:7897 push -u origin main
if errorlevel 1 (
  echo.
  echo 若代理未开启，尝试直连推送...
  git push -u origin main
)
echo.
pause
