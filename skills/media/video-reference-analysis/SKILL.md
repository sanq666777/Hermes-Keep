---
name: video-reference-analysis
description: "Use when 拉片拆解抖音/本地视频的运镜、声音与节奏。按60-90秒分段调video_analyze。"
version: 1.3.0
author: Hermes Agent
license: MIT
metadata:
  hermes:
    tags: [video, reference, douyin, camera, audio, pacing, video_analyze]
    related_skills: [post-production-advisor, comic-ip-scouting]
---

# 对标视频拉片分析（运镜 / 声音 / 节奏）

用于拆解抖音爆款漫剧/短剧或本地参考视频的**运镜、剪辑节奏、配音、BGM、音效卡点与差异化切口**。

## When to Use

用户发来抖音分享链接或本地视频，要求分析对标片的剧情节奏、运镜手法、声音设计（配音/BGM/音效）或据此做差异化改编时。

## 核心原则

- **看运镜、听声音必须直走 `video_analyze`，禁止擅自退回截图拼图**——关键帧拼图看不到镜头运动、剪辑呼吸、声线变化和 BGM/音效卡点，用户明确反感在有视频多模态能力时只看截图。
- **超过 90 秒的视频必须分段（60–90 秒/段）再调 `video_analyze`**——整条 3–5 分钟视频单次送入容易超时，按 60–90 秒切片后并行调用最稳、细节也最全。

## 执行流程

### 1. 获取视频文件（先查 scratch 复用，本地视频直接跳第 2 步）
动手下载前先扫 scratch 目录（`$TMPDIR`）是否已有该对标片的 `ref_*.mp4` 或已切好的 `*_segs/seg*.mp4`——已有切片可直接复用，省去重复抓取与转码。
拿到抖音分享链接（如 `https://v.douyin.com/...`）时：
1. 用 `browser_exec` 打开链接并等待加载，读取页面所有 `<video>` 元素的 `currentSrc` / `src`（跳过静态占位文件如 `uuu_265.mp4`，取真实 `douyinvod.com` 流地址）。
2. **若 `<video>` 返回 `blob:`（MSE 音视频分离 DASH 流）**：用 `performance.getEntriesByType('resource')` 过滤 `/douyinvod|video\/tos/i`，分别取 `media-video-*`（视频流）和 `media-audio-*`（音频流），用 `curl` 各自下载后 `ffmpeg -y -i v.mp4 -i a.m4a -c copy ref.mp4` 零损耗合成为完整带声 MP4。
3. 用 `curl` 带浏览器 UA 和 `Referer` 下到 scratch 目录（`$TMPDIR`），并用 `ffprobe` 核实分辨率与时长：
   ```bash
   curl -sL -A "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" \
     -e "https://www.douyin.com/" \
     -o "<scratch>/ref.mp4" "<vod_url>"
   ffprobe -v error -show_entries format=duration,size -show_entries stream=width,height -of default=noprint_wrappers=1 "<scratch>/ref.mp4"
   ```

### 2. 压体积 + 60–90 秒切片
1. 原片偏大（>20 MB）时，先压成 480p / 12fps / 64k 音频的轻量版（保留完整人声与 BGM 清晰度）：
   ```bash
   ffmpeg -y -i "<scratch>/ref.mp4" -vf "scale=-2:480" -r 12 -c:v libx264 -crf 30 -preset veryfast -c:a aac -b:a 64k "<scratch>/ref_480p.mp4" -loglevel error
   ```
2. 时长超过 ~90 秒时，按 **60–90 秒/段**均匀切分（每段控制在 ~6–9 MB）：
   ```bash
   ffmpeg -y -ss <start_s> -t <len_s> -i "<scratch>/ref_480p.mp4" -c:v libx264 -crf 28 -preset ultrafast -c:a aac -b:a 64k "<scratch>/segs/segN.mp4" -loglevel error
   ```

### 3. 并行调用 `video_analyze`
- 先用 `tool_describe(names=["video_analyze"])` 加载 schema（若尚未加载）。
- **每段发一个独立的 `tool_call`** 并行执行，不要把 4 段塞进单个 `tool_call` 串行排队，否则容易触发单次超时。
- 若某段返回 `still running`，用完全相同的参数再调一次 `tool_call` 继续等待，不要重跑。
- **指定时间点精拆（如“看 2 分 15 秒的恐怖/爽点怎么做的”）**：先把原片时间点换算成对应切片内的**本地相对时间**（例如 `seg2_076_152.mp4` 覆盖 `1:16–2:32`，则 `2:15` = 切片内 `0:59`），若高潮跨切片边界则并行查相邻下一段；提问时明确要求**逐秒拆解画面、景别/机位、光影、人物反应与音效/静默卡点**，并**逐句听写台词与 OS/旁白**以便直接对照改编手法（如双声部读信、短句化、去说明书味）。
- 提问模板必问三块：
  1. **运镜与剪辑**：平均单镜时长（ASL）、景别与机位角度（俯仰/过肩/POV/前景遮挡）、镜头运动（推拉摇移/急推/定格）、是否有无台词空走或站桩。
  2. **声音设计**：对话 vs 旁白/OS 比例、角色声线与情绪切换、BGM 曲风与切歌/骤停留白点、关键音效（SFX）及音画卡点。
  3. **剧情推进与短板**：本段演到哪、结尾钩子、穿帮或可被超越的弱点。

### 4. 画风与渲染工艺核验（被问及画风归类或定调前必做）
当用户追问对标片到底是「3D 写实 PBR」「3D 三渲二（赛璐璐）」还是「2.5D 厚涂」时，不要凭 480p 压缩视频的口头总结猜——从**原始高清视频**抽 1–2 张人物近景/特写原帧，用 `vision_analyze` 按工艺维度核实：
```bash
ffmpeg -y -ss <t> -i "<scratch>/ref.mp4" -frames:v 1 "<scratch>/style_check.jpg" -loglevel error
```
检查三项硬指标，并把**渲染工艺**与**五官比例审美**拆开汇报：
1. **轮廓描边**：人物发梢、下颌、衣褶有无 2D 黑色外轮廓线（三渲二通常有，3D 写实 PBR 无）。
2. **光影与材质**：是连续平滑的 3D PBR 软光影（次表面散射 SSS、透明发片、物理散景）还是硬边二分赛璐璐阴影，或可见手绘厚涂笔触。
3. **区分工艺与脸模**：很多爆款国漫底层是纯 3D PBR 写实渲染，但角色五官走唯美动漫比例（尖下巴、大眼、干净磨皮），观感容易被误判为三渲二——应准确归类为「唯美型 3D 国漫 / 半写实 3D」，避免下游风格提示词写串。

### 5. 汇总交付
把各段结果按原片时间轴合并，输出四部分：
1. **时间轴与单镜节奏表**（标注哪里紧、哪里水）；
2. **运镜拆解**（值得借鉴的机位调度 + 明显短板/穿帮）；
3. **声音拆解**（配音/BGM/音效卡点亮点 + 氛围割裂或收尾无炸点等硬伤）；
4. **差异化落地方案**（紧扣用户自己的作品和创意，给出可直接交给导演/分镜的执行条目）。

## 坑

- **碰到 `video_analyze` 报 400 拒收 `video_url` 时擅自改用截图拼图交差** → 截图丢掉运镜和音轨，答非所问。应立刻查 `config.yaml` 里的 `auxiliary.vision` / `auxiliary.video` 模型路由，直接指出配置卡点并等用户切换或确认，不要默默降级。
- **直接把 4–5 分钟原片整条喂给 `video_analyze`** → 极易超时失败。超过 90 秒一律先压 480p 再按 60–90 秒切片并行分析。
- **凭 480p 摘要直接给对标片贴“3D 写实”或“三渲二”标签** → 压缩画质与唯美国漫脸模极易混淆底层渲染工艺，导致下游风格定调偏差。涉及画风归类时必须从原片抽 1080p 实帧做 `vision_analyze` 工艺核验。
- **短链被 `web_extract` 拦就回主人“打不开”** → 抖音分享短链常被 URL 抽取工具判成内网地址（`Blocked: URL targets a private or internal network address`），但 `browser_exec` 打开能正常 302 到播放页。拿不到片源先换浏览器通道，别把工具的拦截说成链接失效。
- **登录弹窗盖住画面时反复去点关闭** → 关不掉还会反复弹；弹窗不影响取流，直接读 `performance.getEntriesByType('resource')` 拿 `douyinvod.com…mime_type=video_mp4` 直链下载即可。
- **只想抄开头解说文案时也把整条片喂 `video_analyze`** → 慢，而且转写不逐字。直接 `ffmpeg -t 24 -vf "fps=1/2,scale=960:-1"` 抽前 24 秒帧，`vision_analyze` 用「只读画面底部字幕文字，逐字输出，不要解释」提问——花字字幕烧在画面里，逐帧读得到原文；提问写成「读字幕并描述画面」会拿到大段画面描述，字幕容易被淹没。
- **误取抖音页面第一个 `<video>` 标签，或遇到 `blob:` 流就卡死** → 抖音网页首标签常是无内容占位文件（`uuu_265.mp4`），新版页面还常用 `blob:` MSE 分离流；应遍历 `<video>`，遇 `blob:` 时从 `performance.getEntriesByType('resource')` 提 `media-video-*` 与 `media-audio-*` 分别下载再用 `ffmpeg -c copy` 合并，并核对文件大小与 `ffprobe` 时长。
- **把用户对对标片技法的口头印象直接当成片内既定事实照抄** → 用户常把「极浅景深前景虚化 + 偶发抽焦转场」记成「全程呼吸失焦（对焦不上）」；分析时必须用分段 `video_analyze` 与高清原帧 `vision_analyze` 实证核对，在差异化方案中把「对标片实际采用的技法」与「下游需额外补加的效果」拆开写明，避免误判光影与景深成因。
