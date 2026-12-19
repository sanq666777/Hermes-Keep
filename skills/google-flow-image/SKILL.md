---
name: google-flow-image
description: 一键极速调用 Google Flow（flow.google.com）批量生图并自动下载原图：通过界面真实设置项选择 Nano Banana 3、比例、分辨率与张数，提示词保持纯粹画面描述，出图后直接下载并在聊天框展示给主人。
version: 2.5.0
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
- **内置自动等待与极速下载（0.3 秒/张）**：出图完成后自动保存到本地，然后**直接在 Hermes 聊天框里用 `MEDIA:<本地绝对路径>` 展示给主人**。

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
读取脚本返回的 `saved_files` 数组，**直接在回复中用 `MEDIA:<本地绝对路径>` 把每张图展示给主人**（Hermes 桌面端屏蔽本地 Markdown 图片 `![](file:///...)`，必须用 `MEDIA:` 才能内联渲染），并附上 Flow 项目链接：
```text
MEDIA:D:/hermes/home/cache/flow-outputs/flow-xxxx-01.webp
```

## 硬约束
1. **不要往提示词文本里塞比例、画质、模型名**，一律填在 JSON 设置字段里。
2. **不要自己另写 `page.fetch` 或额外下载脚本**——`flow-batch.mjs` 已内置不会卡死的网页内 `fetch` 下载。
3. **安全红线**：遇到登录或人机验证立刻暂停请主人在浏览器窗口里手动完成；绝不抓包反代、不擅自切付费 API。
4. **跨电脑适配**：若新电脑未装 `ego-browser`，自动改用该电脑的默认浏览器或 Hermes 内置浏览器按同样流程操作。
5. **下载分辨率**：页面里的 `<img>` 只有 1600 缩略图，脚本会把地址换成 `=s2048-rw` 再取（拿不到就退回缩略图），并从文件头读回真实宽高返回；返回的 width/height 若不是 2K 别当成 2K 用。
6. **多机器人串行防覆盖**：团队内多个角色共用 `D:\hermes\home\cache\flow-jobs.json` 与同一浏览器实例，严禁并发抢写——必须串行（例如先人物后场景，前一个跑完回报再由下一个写 JSON）。
7. **成图先给主人看**：资产图自检落盘后，必须先用 `MEDIA:<绝对路径>` 发给主人过目确认，未经主人点头不得直接进入下游分镜或视频节点。
8. **适用边界（漫剧团队）**：场景母版走 Flow 香蕉 3（16:9 / 2K）；人物四宫格资产因 Flow 容易偏真人摄影质感，按主人要求走 A2AFans API（`image_gen/a2afans` / `A2A Img 2.6-性价款`，9:16 / 2K，6 积分档），不用香蕉。
9. **分批提交与拼图核名**：一次塞 6–8 条提示词容易触发 Flow 并发队列丢单，且 `saved_files` 下载存在滞后、可能错位到上一批旧图。需精确按场次命名的资产，**每次只提交 1–2 条**（每批写入独立子目录，`wait_timeout_s: 75–90`）；落盘前把多张候选图用 PIL 拼成带编号缩略图拼图，调一次 `vision_analyze` 核对每张画面内容后再重命名落盘，绝不盲信 prompt 顺序。
10. **新版首页需先切「项目」页签**：Flow 首页默认只露快捷卡片而不直接显示「新建项目」按钮，导致自动建项超时退出；无现成 `project_url` 时，`flow-batch.mjs` 会先点「项目 / Projects」再点「新建项目」，亦可先在浏览器进入项目后将 URL 填入 `project_url` 跳过首页建项。
