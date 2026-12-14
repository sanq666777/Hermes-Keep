# Hermes Keep（个人自定义套件备份与新电脑一键部署）

本仓库存放 Hermes Agent 官方版的外部自定义扩展（**不含个人对话记录、数据库、登录凭证或密钥**），配合官方 MSIX 安装使用，官方更新不会覆盖这里的任何配置。

## 包含内容
- `SOUL.md` / `DEEP.md` / `WRITING.md` / `profile.yaml` / `config.yaml` / `ui-preferences.json`：灵魂与基础配置
- `plugins/`：`zermo-mind`（记忆与错题自检）、`zermo-secret`（聊天框打码密码卡与用后清痕）、`zermo-publish`（多账号独立后台工作台）、`zermo-director`、`image_gen`
- `desktop-plugins/`：`zermo-empty-hero`、`zermo-secret`、`zermo-publish`、`zermo-director`
- `skills/`：核心技能库（含建档与编排子智能体的 `bot-building`、`delegate-crew`，以及 `google-flow-image`、`post-production-advisor` 等；子智能体本身不固定，换机后按需由 `bot-building` 动态重建）
- `deploy/` & `.bat`：一键同步与新电脑一键部署脚本

## 新电脑一键部署步骤

1. **安装官方 Hermes Agent**：通过官方 `.appinstaller` 安装最新版，打开一次让它初始化后关闭。
2. **拉取本私有仓库**（例如放到 `D:\Hermes-keep`）：
   ```powershell
   git clone https://github.com/sanq666777/Hermes-Keeop.git D:\Hermes-keep
   ```
3. **运行一键安装**：
   - 直接双击 `D:\Hermes-keep\双击-新电脑一键安装.bat`；
   - 或在 PowerShell 执行：
     ```powershell
     powershell -ExecutionPolicy Bypass -File D:\Hermes-keep\deploy\install-on-new-pc.ps1
     ```
   脚本会自动把 C 盘 5 个数据目录通过 Junction 迁到 `D:\hermes\`（节省 C 盘空间），并还原灵魂、插件、前端补丁、技能与适配本机用户名的 `config.yaml`。
4. **重新打开 Hermes**，登录你的账号和微信/发布中心后台即可。

## 日常更新同步到仓库
平时在当前电脑改了插件或配置后，双击 `双击-同步最新插件到本目录.bat`，再提交推送即可：
```powershell
git add -A
git commit -m "sync updates"
git push
```
