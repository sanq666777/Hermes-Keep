<#
.SYNOPSIS
  新电脑一键部署 Hermes 自定义套件（灵魂 + 记忆系统 + 插件 + 前端补丁 + 桌面小格子剪辑工具 + 智能体配置）。
  前置条件：新电脑已安装官方 Hermes Agent（建议用官网 .appinstaller 安装），并先打开过一次再关闭。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File D:\Hermes-keep\deploy\install-on-new-pc.ps1
  powershell -ExecutionPolicy Bypass -File C:\Hermes-keep\deploy\install-on-new-pc.ps1 -NoMoveToD
#>
param(
  [string]$KeepDir = (Split-Path $PSScriptRoot -Parent),
  [string]$DataRootOnD = "D:\hermes",
  [switch]$NoMoveToD
)

$ErrorActionPreference = "Stop"
Write-Host "=== Hermes 一键部署开始 (源目录: $KeepDir) ===" -ForegroundColor Cyan

# 0. 确保 Hermes 未在运行（避免数据库/文件被锁）
$running = Get-Process -Name "Hermes Agent", "hermes" -ErrorAction SilentlyContinue
if ($running) {
  Write-Host "检测到 Hermes 正在运行，正在关闭以便安全部署..." -ForegroundColor Yellow
  $running | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
}

# 1. 可选：将 C 盘 5 个数据目录通过 Junction 迁到 D:\hermes（如果新电脑有 D 盘且未指定 -NoMoveToD）
$hermesHome = "$env:LOCALAPPDATA\hermes"
if (-not $NoMoveToD -and (Test-Path "D:\")) {
  Write-Host "`n[1/5] 配置 C -> D 数据目录 Junction ($DataRootOnD)..." -ForegroundColor Cyan
  $links = @(
    @{ C = "$env:LOCALAPPDATA\hermes";       D = "$DataRootOnD\home" },
    @{ C = "$env:APPDATA\Hermes";            D = "$DataRootOnD\appdata" },
    @{ C = "$env:LOCALAPPDATA\ms-playwright";D = "$DataRootOnD\playwright" },
    @{ C = "$env:LOCALAPPDATA\cozyclay";     D = "$DataRootOnD\cozyclay" },
    @{ C = "$env:APPDATA\hermes-studio";     D = "$DataRootOnD\studio" }
  )
  foreach ($lk in $links) {
    New-Item -ItemType Directory -Path $lk.D -Force | Out-Null
    if (Test-Path $lk.C) {
      $item = Get-Item $lk.C -Force
      if ($item.LinkType -eq "Junction") {
        Write-Host "  已有 Junction: $($lk.C) -> $($item.Target -join ',')"
        continue
      }
      # 把原 C 盘里的初始化文件（如 auth.json / install_id）合并迁到 D 盘
      robocopy $lk.C $lk.D /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NC /NS | Out-Null
      Remove-Item $lk.C -Recurse -Force
    }
    New-Item -ItemType Junction -Path $lk.C -Target $lk.D | Out-Null
    Write-Host "  已建立 Junction: $($lk.C) -> $($lk.D)"
  }
} else {
  New-Item -ItemType Directory -Path $hermesHome -Force | Out-Null
  Write-Host "`n[1/5] 直接部署到默认目录: $hermesHome" -ForegroundColor Cyan
}

# 2. 还原灵魂、记忆系统、插件、前端补丁、技能和基础配置
Write-Host "`n[2/4] 还原灵魂、记忆、插件、前端补丁与技能..." -ForegroundColor Cyan
function Copy-KeepFile($rel, [switch]$SkipIfExists) {
  $src = Join-Path $KeepDir $rel
  $dst = Join-Path $hermesHome $rel
  if (-not (Test-Path $src)) { return }
  if ($SkipIfExists -and (Test-Path $dst)) {
    Write-Host "  [跳过已存在] $rel"
    return
  }
  $parent = Split-Path $dst -Parent
  if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
  Copy-Item -Path $src -Destination $dst -Force
  Write-Host "  [还原文件] $rel"
}

function Copy-KeepDir($rel) {
  $src = Join-Path $KeepDir $rel
  $dst = Join-Path $hermesHome $rel
  if (-not (Test-Path $src)) { return }
  New-Item -ItemType Directory -Path $dst -Force | Out-Null
  robocopy $src $dst /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NC /NS | Out-Null
  Write-Host "  [还原目录] $rel"
}

foreach ($f in @("SOUL.md", "DEEP.md", "WRITING.md", "profile.yaml", "ui-preferences.json", "cron\jobs.json")) {
  Copy-KeepFile $f
}
foreach ($d in @("assets", "plugins", "desktop-plugins", "scripts", "skills")) {
  Copy-KeepDir $d
}

# 3. 处理 config.yaml（自动修正当前电脑的用户名）
Write-Host "`n[3/4] 部署 config.yaml 并适配本机路径..." -ForegroundColor Cyan
$cfgSrc = Join-Path $KeepDir "config.yaml"
$cfgDst = Join-Path $hermesHome "config.yaml"
if (Test-Path $cfgSrc) {
  if (Test-Path $cfgDst) {
    Copy-Item $cfgDst "$cfgDst.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')" -Force
  }
  $cfgText = Get-Content $cfgSrc -Raw -Encoding UTF8
  # 自动替换旧电脑的 C:\Users\Administrator 为当前用户目录
  $cfgText = $cfgText -replace 'C:\\Users\\Administrator', ($env:USERPROFILE.Replace('\', '\\'))
  [System.IO.File]::WriteAllText($cfgDst, $cfgText, [System.Text.UTF8Encoding]::new($false))
  Write-Host "  已写入 $cfgDst (已自动适配当前用户路径)"
}

# 4. 检查更新服务 DoSvc & Defender 提示
Write-Host "`n[4/4] 最终检查..." -ForegroundColor Cyan
$dosvc = Get-Service DoSvc -ErrorAction SilentlyContinue
if ($dosvc -and $dosvc.StartType -eq "Disabled") {
  Write-Host "  [提示] 本机 DoSvc 被禁用，请以管理员身份运行: Set-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\DoSvc' -Name Start -Value 3" -ForegroundColor Yellow
}
Write-Host "`n=== 一键部署完成！ ===" -ForegroundColor Green
Write-Host "接下来只需要："
Write-Host "  1. 打开 Hermes 桌面版并登录你的账号（auth.json 不会跨机复制，保证安全）；"
Write-Host "  2. 如开了系统代理，在管理员 PowerShell 运行: netsh winhttp import proxy source=ie"
Write-Host "  3. 如需免杀提速，在管理员 PowerShell 运行: Add-MpPreference -ExclusionPath '$DataRootOnD'"
