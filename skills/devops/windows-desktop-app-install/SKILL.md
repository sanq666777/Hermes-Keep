---
name: windows-desktop-app-install
description: "Install Windows apps/MSIX; bypass a broken Store handoff."
version: 1.2.0
author: Hermes Agent
license: MIT
platforms: [windows]
metadata:
  hermes:
    tags: [Windows, MSIX, Microsoft-Store, Elevation, Install]
    related_skills: [codex, hermes-agent]
---

# 在 Windows 上装桌面应用（含绕开商店）

## When to Use

- 主人说「帮我下载安装 X 到 D:\某文件夹」
- 安装器卡在 Microsoft Store 重定向（「出现问题，需要重试 / 正在重定向」）
- `Add-AppxPackage` / `winget ... -s msstore` 报 `0x80073D28`、`0x80070422`、`0x800706d9`
- 需要判断某个桌面应用到底装没装、装在哪


## 先查三件事，别急着下载

1. **命令行版本是不是早就有了**：`where <cli>`、`<cli> --version`、`npm ls -g --depth=0`。
   多数情况下主人要的能力已经装好并登录过，先把准信给出去（版本 + 凭证位置 + 怎么用），再谈装。
2. **区域**：`Get-WinHomeLocation`。中国区（GeoId 45）的商店没有 OpenAI 一类应用，跳商店必然空页。
3. **是否已装**：`Get-AppxPackage *<关键词>*`。没有输出 = 确实没装。

## 「出现问题，需要重试 / 正在重定向」是什么

官网下的 `XXX Installer.exe` 往往只有 1MB 左右，**里面没有安装包**，它只做一件事：拉起
`ms-windows-store://pdp/?productid=<ID>&cid=...`。商店取不到包，窗口就无限停在「正在重定向」，连错误码都不给。

所以这不是「下载失败」，是商店取包链路断了。两个常见断点：

- 区域没有这个商品（见上面的 GeoId）。
- 商店客户端在「找到商品、还没开始下载」之间卡死——`winget install --id <ID> -s msstore` 会卡在同一处，报不出东西。

商店本体是否健康要单独确认，别默认它坏了：`Get-AppxPackage Microsoft.WindowsStore`（Status Ok）、
`sc query InstallService` / `sc query AppXSvc`（RUNNING）。这几个都正常时，问题就在取包环节。

## 绕过商店：官方离线 MSIX

1. 找官方 CDN 直链（例：`https://persistent.oaistatic.com/codex-app-prod/ChatGPT-x64.msix`，同目录常有 `-arm64.msix` 与 `License.xml`）。
2. `curl -sIL` 先看 `HTTP 200` + `Content-Type: application/vnd.ms-appx` + `Content-Length`；下完核对**字节数完全一致**。
3. `Get-AuthenticodeSignature <msix>` 必须是 `Status: Valid`，否则不装。
4. 装：`Add-AppxPackage -Path <msix> -ForceApplicationShutdown`。

测速别用 `-r 0-20971519` 分段拉——CDN 常直接回 0 B/s，看起来像「下载不了」。用 `--max-time 15` 完整拉一段看真实速度，再决定前台还是后台下。

## MSIX 装不进主人指定的文件夹（先说，别让他等）

`Add-AppxPackage` 只落 `C:\Program Files\WindowsApps`；`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Appx\PackageRoot` 是全局设置，不是单次参数。
要换盘只能 设置 → 系统 → 存储 → 高级存储设置 → 新内容的保存位置 → 新应用保存到 D:，落点是 `D:\WindowsApps`，**永远不是自定义目录**。
主人给一个自定义文件夹时：安装包放进那个文件夹（他要的就是这个），程序装在 WindowsApps，交付时把这句话说清楚。

## 提权：agent 会话默认非管理员

`0x80073D28`（「需要管理员权限」）= 必须提权。先判定：
`([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrator')`。

从 bash 里调 PowerShell 提权，三个坑：

- **路径带空格会静默失败**：`Start-Process -Verb RunAs -ArgumentList @('-File','D:\A B\x.ps1')` 不会替你加引号，子进程找不到脚本、一句错都不报。把脚本放到无空格路径（scratch 目录），真实路径写在脚本内容里。
- **子进程输出回不到父进程**：让被提权脚本把结果 `Out-File` 到已知日志，父进程回来读日志判定成败。`Start-Process` 没抛异常**不等于**装成功。
- **UAC 由主人点**：调用会阻塞到弹窗被处理；脚本第一行先写「开始」再动手，日志存在即证明它真的跑起来了，否则只是弹窗被拒。

用 `-PassThru -Wait` 拿退出码；launcher 单独写成无空格的 `.ps1`，bash 只传这一个路径，省掉三层引号转义。

## 装好了、能启动，但报「未能加载账户信息。请检查网络连接后重试」

这类 App（ChatGPT/Codex）是 **Electron 外壳 + 内置 Rust 内核** 两层：外壳走 Windows 系统代理，内核对
**只认环境变量**（并会读 `$CODEX_HOME/.env`）。所以「网页版正常、界面也能开、就是加载不了账号」几乎都是
内核那一层的代理指向了一个没人监听的端口。

定位（一条命令定案）：

```
RUST_LOG=reqwest=debug,codex_login=debug codex exec --sandbox danger-full-access "OK"
# 关键行：proxy(http://127.0.0.1:7890/) intercepts ...  → 再看这个端口在不在听
netstat -ano | grep ":7890 "      # 只有 SYN_SENT、没有 LISTENING = 死端口
```

核对 `~/.codex/.env` 里的 `HTTP_PROXY/HTTPS_PROXY/ALL_PROXY`（大小写两套）与实际代理端口：
Clash 换过版本/配置后端口常从 7890 变 7897，而这个文件不会自己跟着改。改前先 `cp .env .env.bak-$(date +%Y%m%d-%H%M%S)`，
`sed -i 's/:7890/:7897/g'`，再重启 App。

顺带验证：`~/.codex/auth.json` 的 mtime 会因 token 刷新而更新；刷新成功即说明通路已通。
内核报 `The '<model>' model is not supported when using Codex with a ChatGPT account` 是账号档位问题，不是网络。

## 桌面快捷方式：MSIX 应用不会自己建

商店/MSIX 应用只出现在开始菜单的「所有应用」里，桌面、`Start Menu\Programs` 里都不会有 `.lnk`，
所以装完主人问「桌面快捷方式呢」是正常的，直接建一个：

```powershell
$w = New-Object -ComObject WScript.Shell
$sc = $w.CreateShortcut("$env:USERPROFILE\Desktop\ChatGPT.lnk")
$sc.TargetPath  = "$env:WINDIR\explorer.exe"          # .lnk 不能直接指向 shell: 路径
$sc.Arguments   = 'shell:AppsFolder\<PFN>!<AppId>'     # 与 cmd /c start 用的是同一串
$sc.IconLocation = 'D:\AI Agent Tools\ChatGPT.ico,0'
$sc.Save()
```

图标别直接引 `WindowsApps\...` 里的 exe：包升级后版本目录变了，图标会变白。把包内 `resources\*.ico`
复制到稳定路径再用。建完用 `$w.CreateShortcut($lnk)` 读回核对，再实际双击一次（`cmd /c start "" <lnk>`）确认能起进程。

## 写 .ps1 给 PowerShell 5.1 跑：不要中文

`write_file` 写出的是 UTF-8 无 BOM，PowerShell 5.1 按 ANSI 读，中文会直接报
`字符串缺少终止符` 的语法错。给提权/计划任务用的脚本一律写纯 ASCII（英文注释和输出），
要中文只放在最后汇报里。

## 验收：装完必须真跑一次

- `Get-AppxPackage <Name>` → `Status : Ok`，读 `Version` / `InstallLocation`。
- `Get-AppxPackageManifest` 读 `Package.Applications.Application` 拿真实 `Id` 和 `Executable`，别猜 AUMID。
- 启动：`cmd /c start "" "shell:AppsFolder\<PFN>!<AppId>"`，`sleep 12` 后 `Get-Process <exe>` 有进程即通过。Electron 应用出现 3 个同名进程是正常形态。

## 收尾

临时脚本清掉；安装包留在主人指定的文件夹里（那是他要的东西，别删）。
