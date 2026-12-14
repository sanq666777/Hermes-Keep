# HANDOVER — Hermes Agent 官方版（D:\hermes）

更新时间：2026-12-09

## 现在是什么
- 装的是 **官方 Hermes Agent v1.0.0**（MSIX 打包版），包名
  `NousResearch.HermesBundled 2026.8192.2543.0 x64 __e60prshbsznhj`
- 程序本体（只读，不可改）：
  `C:\Program Files\WindowsApps\NousResearch.HermesBundled_2026.8192.2543.0_x64__e60prshbsznhj`
- 所有用户数据都在 D 盘 `D:\hermes`，C 盘只剩 junction 指向它。

## C → D 的 junction（缺一个就回到 C 盘存数据）
| C 路径 | 指向 |
|---|---|
| %LOCALAPPDATA%\hermes | D:\hermes\home |
| %APPDATA%\Hermes | D:\hermes\appdata |
| %LOCALAPPDATA%\ms-playwright | D:\hermes\playwright |
| %LOCALAPPDATA%\cozyclay | D:\hermes\cozyclay |
| %APPDATA%\hermes-studio | D:\hermes\studio |

## 桌面入口
`C:\Users\Administrator\Desktop\Hermes.lnk`
→ `explorer.exe shell:AppsFolder\NousResearch.HermesBundled_e60prshbsznhj!HermesBundled`
→ 图标 `C:\Users\Administrator\AppData\Local\hermes\hermes.ico`

## 保留的插件（config.yaml plugins.enabled）
google / hermes-mobile-app-connector / image_gen\antigravity / zermo-director /
zermo-mind / zermo-publish；disabled：qqbot、weixin。

## 本轮实际修过的坑
1. **导演台黑屏**：插件目录经 junction 访问时，`studio.mjs` 里
   `pathToFileURL(argv[1]).href !== import.meta.url`（一个解析成 C:、一个解析成 D:），
   脚本静默 exit 0，页面永远停在“正在接通导演台”。
   修法：`realpathSync` 比较真实路径再判 `isMain`。
   文件：`plugins\zermo-director\scripts\studio.mjs`（已同步到 `D:\Hermes-keep`）。
2. **browser.use_real_profile: true 报错**：默认浏览器是 ego lite，不是受支持的 Chromium → 改回 false。
3. **Startup 里指向已删除 `D:\Hermes-Zero` 的旧 VBS**：改名 `.disabled`，只留 `Hermes_Gateway.vbs`。
4. **新对话不吸附项目（默认落到 C 盘）**：桌面版的项目是**按 profile 分库**的
   （`<home>\projects.db` 与 `<home>\profiles\<bot>\projects.db`），在一个机器人下建的
   项目，别的机器人库里没有，所以那些机器人的新对话没有项目、工作区退回默认 C 盘。
   修法：把项目行 + 文件夹 + `active_id` 写进每个 profile 的 `projects.db`。
   复现脚本：`D:\Hermes-keep\deploy\attach-project.py --home D:\hermes\home`
   （幂等，有改动才备份 `projects.db.bak-<时间>`）。
   实测（场景设计师）：项目里点 + 新建对话，会话 `cwd=D:\爱马仕工作`、
   `project_id=p_69d6c04f`，侧边栏归在「爱马仕工作」下。

## 当前服务状态（2026-12-09 19:40）
- Hermes Agent 主进程在跑，gateway 正常。
- 导演台 CozyClay：`http://127.0.0.1:5180/app/` HTTP 200，3D 视口在应用内渲染正常。
- 发布服务 hermes-distribute 0.2.2：`http://127.0.0.1:3781/health` ok，**accounts: 0**（平台账号还没登）。

## 还没做 / 待定
- 发布中心 抖音 / 视频号 / 小红书 账号 0 个，需要用户自己扫码登录。
- `D:\hermes\_backup_old`（1.4 GB，迁移前的 C 盘旧副本）是否删除待用户定。
- `C:\Users\Administrator\.hermes-web-ui`（11.5 MB，11 月的旧目录，配置不引用）是否删除待用户定。
- 模型：默认 `nous / upstage/solar-mini-4-5:free` 可用；付费模型会报
  `insufficient_credits_for_paid_model`，不要切付费模型。
- 收尾规矩要求“推公开仓 + 推私有仓”：本机 `gh` 未安装，`D:\Hermes-keep` 不是 git 仓库，
  `D:\Hermes-Zero\private` 已被删，所以这轮**没有推送**。要恢复的话得先重建私有仓。
