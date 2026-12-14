<#
.SYNOPSIS
  把当前电脑 D:\hermes\home 里最新的灵魂、记忆、插件、前端补丁、技能、桌面小格子工具和配置同步到 D:\Hermes-keep。
  换电脑前运行一次，然后把整个 D:\Hermes-keep 拷走（或推到私有仓库）即可。
#>
param(
  [string]$HermesHome = "$env:LOCALAPPDATA\hermes",
  [string]$KeepDir = "D:\Hermes-keep"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $HermesHome)) {
  throw "找不到 Hermes 数据目录: $HermesHome"
}
New-Item -ItemType Directory -Path $KeepDir -Force | Out-Null

function Sync-File($rel) {
  $src = Join-Path $HermesHome $rel
  $dst = Join-Path $KeepDir $rel
  if (Test-Path $src) {
    $parent = Split-Path $dst -Parent
    if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    Copy-Item -Path $src -Destination $dst -Force
    Write-Host "[FILE] $rel"
  }
}

function Sync-Dir($rel) {
  $src = Join-Path $HermesHome $rel
  $dst = Join-Path $KeepDir $rel
  if (Test-Path $src) {
    New-Item -ItemType Directory -Path $dst -Force | Out-Null
    robocopy $src $dst /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NC /NS /XD "__pycache__" ".git" "logs" "cache" "audio_cache" "image_cache" | Out-Null
    Write-Host "[DIR]  $rel"
  }
}

Write-Host "=== 开始同步到 $KeepDir ===" -ForegroundColor Cyan

# 1. 灵魂与核心人格文件
foreach ($f in @("SOUL.md", "DEEP.md", "WRITING.md", "profile.yaml", "config.yaml", "ui-preferences.json")) {
  Sync-File $f
}

# 2. 资产（不含个人对话、个人记忆、日记或数据库）
Sync-Dir "assets"

# 3. 自定义后端插件（不拷官方自带的 google/qqbot/weixin 等）
foreach ($p in @("image_gen", "zermo-director", "zermo-mind", "zermo-publish")) {
  Sync-Dir "plugins\$p"
}

# 4. 前端补丁插件
Sync-Dir "desktop-plugins"

# 5. 自定义技能（排除旧剪映/桌面自动化技能）
$skillsSrc = Join-Path $HermesHome "skills"
$skillsDst = Join-Path $KeepDir "skills"
if (Test-Path $skillsSrc) {
  New-Item -ItemType Directory -Path $skillsDst -Force | Out-Null
  robocopy $skillsSrc $skillsDst /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NC /NS /XD "__pycache__" ".git" "jianying-draft" "jianying-draft-build" "desktop-ui-edit" "video-editing" | Out-Null
  Write-Host "[DIR]  skills"
}

# 6. 所有子智能体（仅同步配置、灵魂与技能，不拷任何个人记忆、会话或数据库）
$profilesRoot = Join-Path $HermesHome "profiles"
if (Test-Path $profilesRoot) {
  Get-ChildItem $profilesRoot -Directory | ForEach-Object {
    $pname = $_.Name
    foreach ($f in @("SOUL.md", "profile.yaml", "config.yaml")) {
      Sync-File "profiles\$pname\$f"
    }
    Sync-Dir "profiles\$pname\skills"
  }
}

Write-Host "`n=== 同步完成！现在只需拷走 $KeepDir 即可迁移到新电脑 ===" -ForegroundColor Green
