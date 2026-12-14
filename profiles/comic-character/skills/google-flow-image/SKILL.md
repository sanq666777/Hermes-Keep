---
name: google-flow-image
description: 一键极速调用 Google Flow（flow.google.com）批量生图并自动下载原图：通过界面真实设置项选择 Nano Banana 3、比例、分辨率与张数，提示词保持纯粹画面描述，出图后直接下载并在聊天框展示给主人。
version: 2.2.0
author: Hermes
metadata:
  hermes:
    tags: [生图, Google Flow, 香蕉3, Nano Banana 3, 批量出图, 无限出图, 自动下载]
    related_skills: [google-subscription-image, comic-visual-assets]
---

# Google Flow 一键极速生图 + 自动回传聊天框（香蕉 3）

通过 `scripts/flow-batch.mjs` 一键驱动浏览器操作 `https://flow.google.com/`：
- **模型、宽高比、分辨率、输出数量全部通过 Flow 界面的「智能体设置 → 图片默认设置」自动点选**；
- **提示词里只写纯粹的画面描述，严禁把「16:9」「2K」「使用 Nano Banana 3」写进提示词里**；
- **内置自动等待与极速下载（0.3 秒/张）**：出图完成后自动保存到本地，然后**直接在 Hermes 聊天框里用 Markdown 图片展示给主人**。

## 标准用法（三步闭环）

### 第一步：写入 `D:\hermes\home\cache\flow-jobs.json`（UTF-8）
```json
{
  "project_url": "",
  "model": "Nano Banana 3",
  "aspect_ratio": "16:9",
  "resolution": "2K",
  "count": "x1",
  "output_dir": "D:/hermes/home/cache/flow-outputs",
  "download": true,
  "wait_timeout_s": 90,
  "prompts": [
    "【纯画面描述 1，不要写比例/画质/模型名】",
    "【纯画面描述 2，不要写比例/画质/模型名】"
  ],
  "interval_ms": 2500
}
```
- `output_dir`：如果主人指定了保存目录（如某集素材目录），直接填该目录（正斜杠）；未指定则默认 `D:/hermes/home/cache/flow-outputs`。
- `download`：默认 `true`（自动等出图并下载原图）；若主人只想极速批量提交不等出图，设为 `false`。

### 第二步：执行一行命令（自动设置 + 提交 + 下载原图）
```powershell
ego-browser nodejs -e "await import('file:///D:/hermes/home/skills/google-flow-image/scripts/flow-batch.mjs')"
```

### 第三步：在聊天框里直接发图给主人
读取脚本返回的 `saved_files` 数组，**直接在回复中用 Markdown 图片语法把每张图展示给主人**，并附上本地路径与 Flow 项目链接：
```markdown
![图1](file:///D:/hermes/home/cache/flow-outputs/flow-xxxx-01.webp)
```

## 硬约束
1. **不要往提示词文本里塞比例、画质、模型名**，一律填在 JSON 设置字段里。
2. **不要自己另写 `page.fetch` 或额外下载脚本**——`flow-batch.mjs` 已内置不会卡死的网页内 `fetch` 下载。
3. **安全红线**：遇到登录或人机验证立刻暂停请主人在浏览器窗口里手动完成；绝不抓包反代、不擅自切付费 API。
4. **跨电脑适配**：若新电脑未装 `ego-browser`，自动改用该电脑的默认浏览器或 Hermes 内置浏览器按同样流程操作。
