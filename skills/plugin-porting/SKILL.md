---
name: plugin-porting
description: "第三方项目：先评能不能跑，再接入适配。"
version: 1.1.0
author: Zermo
metadata:
  hermes:
    tags: ["插件", "适配", "移植", "dsh", "image_gen", "MCP"]
---

主人说“把这个插件给你装上”“适配一下”，他要的是：原版在那边能做到的，在这边也都能做到，而且他不用盯着、不用来回提醒。适配最容易失败的两种做法：只搬了主流程，把原版的参数和分支砍掉；一出错就说“是对方服务器的问题”，可手里并没有证据。下面这套做法就是为了避开这两种情况。

## 零、主人只丢一个链接问「这个怎么用」时

这是**评估**，不是适配。他要的是「能不能用、怎么装、要准备什么、有什么风险」四句话，不是你已经把它接进来了。**不要顺手 clone 全套、不要装运行时、不要改配置、不要跑起来**——先给结论和装法，末尾问一句要不要现在动手。抢跑安装会把他还没问的问题一并做了，装坏了还得回滚。

1. **读仓库走 API + raw，不 clone、不要 token**：`/repos/{owner}/{repo}` 拿活跃度（`pushed_at`）、许可证、语言、体积；`/git/trees/main?recursive=1` 拿真实文件布局；`raw.githubusercontent.com` 直接取 README 和依赖清单。命令见 `github` 技能的 `references/github-api-cheatsheet.md`「Reading a third-party public repo」一节。抓 GitHub 网页拿不到正文时不要卡在那里，这条路更快也更全。
2. **先看有没有预编译产物**：`/releases` 的 `assets` 为空，说明只有源码或镜像，安装路径是「装运行时 + 自己编译」而不是「下个 exe 双击」。这句话必须写在建议的最前面，否则主人会以为装完就能跑。
3. **README 的版本要求和真实清单对一遍**：README 写的最低版本经常是旧的，以 `go.mod` 的 `go` 行、`package.json` 的 `engines`、`pyproject.toml` 的 `requires-python` 为准，报清单上的那个数。
4. **先查本机能不能跑，再讲怎么装**：`docker --version` 只证明有客户端，`docker info` 才证明有引擎（连不上 daemon 会直接报 pipe/privileged 错误）；`where docker` 若指向某个工具目录里的 exe，那是随别的东西装进来的客户端存根。语言运行时用 `<go|node|python> --version` 逐个确认。缺什么就明说「要先装 X，命令是 Y」，不要含糊成「直接跑就行」——他下一步就是照着做，跑不起来等于没答。
5. **只讲他真会碰的那几项配置 + 凭证怎么拿**：把整张 env 表抄给他没有用。挑 3-5 项会改变行为的（是否留痕、并发/节奏、超时），每项一句为什么；凭证写到「去哪点、按哪个请求、复制哪一段、必须整段不能删字段」这一级。
6. **凭证一律走密码卡**，不让他贴进聊天：做法见 `bot-building`「key 只写变量名」那一条。
7. **逆向类/爬取类项目（拿 cookie 当 key、破解网页版）必须把风险说成判断依据，不是免责声明**：违反对方服务条款、凭证泄露等于账号被接管、流量一大就封号。主人的标准本来就是「自己测试可以，不对外做服务」，按这条给结论。

## 一、先弄清原版到底在跑什么

1. 找到**实际在运行**的那份代码，不要只看 GitHub 首页或 README。DSH 装的插件在 `%APPDATA%\dsh-desktop\harness\profiles\.generations\live\<包名>+<版本>+<hash>\node_modules\<包名>\`，真正执行的通常是 `lib/index.js`。版本号要记下来。
2. 列一张能力表：原版有哪些功能、参数和取值（比如生图的模型、比例、清晰度、参考图张数），登录和凭证怎么来，调的是哪个端点，有哪些重试和兜底（例如换一个身份重试、换一个端点重试）。这张表就是验收清单，先给主人看一眼，再动手。
3. 原版的凭证存在哪、格式是什么，要找清楚（DSH 存在 `<harness>/.credentials.yaml`）。主人说“在那边能用”，就从那边读出他实际登录的是哪个账号，不要猜。

要查 Zermo 自己的基类或工具代码（比如 `save_b64_image`、`ImageGenProvider`）时，不要在整个磁盘上 `find /` 或 `grep -r`：几分钟都搜不完，还会超时，主人要的事就在这上面耗掉了。代码就在固定的位置：正在运行的 Python 后端在安装目录的 `resources\agent-payload\hermes-agent\`（官方 MSIX 装在 `C:\Program Files\WindowsApps\NousResearch.HermesBundled_*\resources\agent-payload\hermes-agent\`）。生图相关的在 `agent/image_gen_provider.py`、`agent/provider_media.py`、`tools/image_generation_tool.py`。

## 二、选接入方式

- **生图后端**：`<profile>/plugins/image_gen/<名字>/`，里面放 `plugin.yaml`（name/version/description/kind: backend）和 `__init__.py`，用 `register(ctx)` 注册 provider。`capabilities()` 要把原版能做的都声明出来：`aspect_ratios`、`resolutions`、`creative_controls`、`max_reference_images`，工具 schema 就是按这里生成的，漏了一项机器人就看不到那个选项。然后在 config 里写 `plugins.enabled` 和 `image_gen.provider`。
- **普通工具**：做成工具插件，或者原版本来就是一个服务时，接成 MCP 服务。
- **只是一套做法或提示词库**：做成技能，不用写代码。
- 原版的登录或请求逻辑很复杂（OAuth、签名、多身份）时，优先**直接复用原版代码**：用 Zermo 自带的 node 跑原版的 JS，Python 这边只负责调用和落盘。逐行改写成 Python 最容易丢分支，原版能跑，抄过来的却跑不通，往往就是这么来的。

## 三、照原版逐项对齐

- 凭证文件按**插件自己所在的位置**去找它所属机器人的 `.env`（`<profile>/plugins/<类>/<名>/` 往上三级就是 `<profile>`）。不要写死某个机器人的路径，也不要依赖进程环境变量，否则换一个机器人就读不到凭证，或者刷新后的 token 写进了别人的文件。
- 请求体、请求头、端点、参数映射都要和原版对得上。最直接的办法是把两边要发出去的请求打印出来逐字段比较，比读代码更快发现漏掉的字段。
- 文件按真实格式存后缀：看返回的 mime 或文件头，不要固定写 `.png`。

## 四、按层验收，每层有证据才往下走

1. **不发真请求**：用 mock 截住 HTTP，检查请求体里每个参数（比例、清晰度、模型）都在、值也对。这一步不花额度，最便宜，先做。
2. **发一次真请求**：只发一次，看返回什么。成功了，就核对产物本身（图片的真实像素、真实格式）。
3. **出错时按错误码判断**：401/403 或没凭证，查凭证和路径；400/422 是请求格式不对；429/503 说明请求已经到了对方，此刻是对方容量或额度的问题。要说“是对方的问题”，必须先拿**原版自己的代码、同一份凭证**发一次同样的请求，原版也失败才算证据。没做这一步，就说“还没确认”。
4. **在真正会用它的地方验收**：插件代码改过以后，要重启后台网关，新对话才会认新参数。改完要说清是谁、在哪里、怎么重启。

全程不碰按次计费的通道，除非主人明确同意。也不要同时测好几个机器人，并发请求本身就会把额度打满。

## 五、装给其他机器人，然后收尾

- 每个机器人都要有：插件目录、`plugins.enabled`、对应的 config 段、自己的凭证。几份插件代码要完全一致，改完核对一遍（比如比较 md5）。
- 交差时给主人一张对照表：原版每项能力，这边是否已经有、怎么验的，还差什么。没做完的写进记忆（kind=open），写清下一步，换一个对话也能接着做。
- 这次踩到的、以后还会遇到的问题，改进这个技能里对应的那一句，不要在后面追加流水账。

做过的完整例子：谷歌订阅生图（dsh-image-gen 的 antigravity 线）的移植和排查，见 `bot-building/references/image-gen-wiring.md`，日常使用见 `google-subscription-image`。
