# 给机器人接出图能力

给一个 profile 接出图，永远是四件事：装插件、写 `image_gen` 段（订阅制改选 provider）、放凭证（API key 或 OAuth token）、验收。缺一样都跑不通。

## 订阅制项目发现：双身份重试（否则一律 503/假限流）

**血泪教训**：antigravity 出图一直报 `503 MODEL_CAPACITY_EXHAUSTED` / `429 RESOURCE_EXHAUSTED`，别急着甩锅「Google 服务端限流」。真因常是**项目发现失败退到了公共 fallback 项目** `rising-fact-p41fc`——那个项目对个人/Pro 账号的图像模型没容量，而原版 dsh-image-gen 用同一账号同一模型能出图。

- **根因信号**：用 `sdk` 身份（UA `google-api-nodejs-client/9.15.1`）调 `loadCodeAssist` 返回 `cloudaicompanionProject: null`，但 `ineligibleTiers` 里有 `reasonCode: UNSUPPORTED_CLIENT`。这时必须用**第二个身份**重试——把 UA 换成完整 Antigravity Electron UA（`Antigravity/<version> Chrome/138... Electron/37...`，即 `_ua()`/`_content_headers` 那套），同样的端点再发一次 loadCodeAssist，就能拿到账号真实项目（如 `aicode-consumers`）。原版逻辑见 `antigravity.ts` 的 `antigravityResolveProjectContext`：sdk 身份遇到 UNSUPPORTED_CLIENT 就把该端点加进 `identityRetryEndpoints`，第二遍用 antigravity 身份重试。
- **移植必须带这个双身份重试**，只做 sdk 一遍就会静默退 fallback，然后所有出图都假性 503。诊断法：打印 `_resolve_project()` 的返回值和 diagnostics——若返回 `rising-fact-p41fc` 或 diagnostics 里有 `no project returned` + `ineligibleTiers UNSUPPORTED_CLIENT`，就是这个病。
- 拿到真实项目后写回 `.env` 的 `ANTIGRAVITY_PROJECT_ID`，后续 `generate()` 直接用。实修后项目应从 fallback 变成账号真实 id，`is fallback: False`。
- **一锤定音区分「我的实现错」还是「服务端真限流」**：写一个零依赖 Node 脚本（内置 fetch），把 dsh 实际版本 `node_modules/dsh-image-gen/lib/index.js` 的 `antigravityImageBody` + `antigravityEnvelope` + `contentHeaders` + `loadCodeAssist` + SSE 解析照抄一遍，用**同一份 token/账号/项目**发一次。若它也同样 503 `MODEL_CAPACITY_EXHAUSTED`，就是 Google 服务端此刻对该模型没容量，与插件实现、账号、项目都无关——到此停止排查，别再换账号/换项目瞎试。dsh 实际代码在 `%APPDATA%\dsh-desktop\harness\profiles\.generations\live\dsh-image-gen+*\node_modules\dsh-image-gen\lib\index.js`，凭证在 `<harness>/.credentials.yaml` 的 `ANTIGRAVITY_OAUTH_1`（JSON 字符串，含 accessToken/refreshToken/expiresAt/email）。
- **账号可能不止一个**：magpie/dsh 里存过多个 Google 号（`plugin-auth.json` / `.credentials.yaml`）。用户说「我在 dsh 能出图」时，先确认 dsh 实际登录的是哪个邮箱（从 `.credentials.yaml` 的 `ANTIGRAVITY_OAUTH_1.email` 读），跟我 `.env` 里的比；不一致就换号。但换号后若仍 503，回到上一条一锤定音。注意 dsh 的 accessToken 常已过期，靠 refreshToken 刷新（我插件 `_refresh()` 会自动做）。

## 一个 profile 装多条订阅线：共享 token 的坑

把同一个订阅（如 antigravity）的 token 复制进多个 profile 的 `.env` 时，凭证、插件目录、`plugins.enabled` 三样都要各自装齐，且默认 provider 保持不变（别顺手把原来的中转线顶掉）。验收时：

- **别并发验证所有 profile**。同一订阅并发调用会直接触发服务端 429/503（`MODEL_CAPACITY_EXHAUSTED`），看起来像装坏了，其实是限流。逐个、单次验证；一次 503 重试一次即可，连续两次 503 就停手报主人，不要循环重试烧额度。
- **服务端限流 ≠ 安装失败**。区分方法：直接调插件的 `generate()`，看 `is_available()`、`has_token` 和请求是否真发出去——凭证有效、端点正确、返回 503/429 就是服务端容量问题，配置别动。
- **插件代码变更必须重启宿主网关，但切 provider 不必**：会话的工具定义（schema）在**宿主网关进程**启动时固定，所以改了插件的 `__init__.py`（比如补 clarity / 比例）后，不重启宿主就认不到新参数。注意 `hermes gateway restart` 默认只重启当前 profile，宿主（default multiplexer，所有 profile 共用同一 PID）不动——必须 `hermes -p default gateway restart --yes`，且从脱离 gateway 的独立 shell（`.bat` + `cmd /c`）跑，否则被 CLI 拦。验证宿主是否真换了看 `Get-Process -Id <旧PID>` / `hermes gateway status` 的 PID。反过来，**只改 `config.yaml` 的 `image_gen.provider` 不需重启**：新开的 oneshot 会话每次读最新 config，直接认到新 provider 和它的 dynamic schema（用 `hermes -p <名字> chat -Q --query-file` 问「工具参数里有没有 resolution、provider 是谁」实测）。所以先重启载入插件代码，再切 provider，顺序别反。

## 订阅制生图的参数边界（移植 dsh-image-gen 时别砍功能）

**重要纠错**：早期移植的 antigravity 插件只暴露了 aspect_ratio（3 个语义比例）、没有清晰度，我据此答主人「不能选清晰度、只有一种模型」——**这是移植残缺，不是订阅能力边界，被主人当场骂回**。原版 `dsh-image-gen`（`src/subscription/vendors/antigravity.ts` + `capabilities.ts`）的能力是：`gemini-3.1-flash-image` 收 **10 个比例**（`1:1 2:3 3:2 3:4 4:3 4:5 5:4 9:16 16:9 21:9`）+ **`imageConfig.imageSize` 清晰度 1K/2K/4K**（原版把 standard→默认、hd→4K）。移植时必须把这些一起搬过来，不要只搬出图主流程。

**移植补全做法**（已在本机三份插件验证）：
- `_RATIOS` 之外加 `_NATIVE_RATIOS` 元组 + `resolve_native_ratio()`，让语义名和原生 `W:H` 都能用，空串让模型自选。
- `generate()` 签名加 `resolution: Optional[str]`，一路透传到 `_generate_once()`；在里面建 `image_config` 时按 `{'1K':'1K','2K':'2K','4K':'4K','standard':'1K','hd':'4K'}` 映射成 `imageSize` 字段。
- `capabilities()` 声明 `"creative_controls": ["resolution"]`——Hermes 的 `image_generate` 工具靠它把 `resolution` 参数暴露给 agent 并透传到 `provider.generate(**kwargs)`；同时声明 `"aspect_ratios"` 和 `"resolutions": ["1K","2K","4K"]`，工具 schema 就按插件声明给出全部比例和 4K（Zermo 已支持，三份插件已声明）。
- **比例 clamp 的坑**：Hermes 内置 `resolve_aspect_ratio()` 只认 landscape/square/portrait，传 `"4:3"` 会被静默 clamp 成 landscape。在 `generate()` 入口若直接调它，后面补的原生 W:H 逻辑就被吞掉。修法：入口先判断 `aspect_ratio in _NATIVE_RATIOS or in _RATIOS` 就原样保留，否则才 clamp。验证必须走 `generate()` 正常入口（用 mock 替换 `_httpx`/`_credentials` 截获请求体），别直接调 `_generate_once` 绕过入口——那样测不出 clamp。
- 验证别靠真出图（服务端常 503/429）：用 `unittest.mock.patch` 替换 `_httpx`，让 fake Client.post 截获 body，直接查 `request.generationConfig.imageConfig` 里有没有正确的 `aspectRatio` / `imageSize`。

- **API-key 中转（如 a2afans）**：比例靠精确像素 `size`，清晰度靠 `quality` + 分辨率档（1K/2K/4K），可调可查价。两条线都能调清晰度，主人问「能不能选清晰度和比例」时别再说某条线不能。

## 先判断中转是不是标准 OpenAI 接口

内置 `openai` 插件只发 `3:2 / 2:3 / 1:1` 三种尺寸。中转只要能出别的比例，就必须写自己的插件。判断顺序：

1. `GET <base>/models` —— 看模型 id 的**真实拼写和大小写**（`Image 2.6 Sunburst` 与 `image-2.6-sunburst` 常常是两个不同入口，前者是展示名）。
2. 抓 `<base>/openapi.json`，拿 `/images/generations` 的 request schema，看 `additionalProperties` 和 `size` 的 pattern。FastAPI 的 `additionalProperties: false` 意味着多传一个字段就 422。
3. 真发一发确认：传 `aspect_ratio` 看是否 422 `extra_forbidden`，传一个非 16 倍数的 `size` 看是否被拒，看返回是 `data[].url` 还是 `b64_json`。

只要出现「不收 `aspect_ratio`」「只收 `size`」「返回临时 URL」中任一条，就走自建插件，不要试图用 `openai` 插件凑。

## 自建插件骨架

放 `profiles/<名字>/plugins/image_gen/<vendor>/`：

```
plugin.yaml
__init__.py
```

`plugin.yaml` 用 bundled 插件同款字段（`name` / `version` / `description` / `kind: backend`），**不要写 `entry`**——bundled 的 `openai-codex` 就没有这一项。订阅制 provider 只需 `name/version/description/kind: backend`，靠 `__init__.py` 的 `register(ctx)` 注册。`__init__.py` 里定义 provider 类，至少实现：

- `provider_id` —— 与 `config.yaml` 的 `image_gen.provider` 完全一致。
- `capabilities()` —— 声明 `aspect_ratio` / `creative_controls` 等，工具 schema 是按它动态生成的。
- `is_available()` —— 只检查 key 环境变量在不在，不打印值。
- `generate(prompt, aspect_ratio, **kwargs)` —— 把内部比例名（`landscape` / `portrait` / `square`）翻成中转要的 `size`，发请求，落盘，返回 `success_response(...)`。

改完立刻 `python -c "import ast,sys; ast.parse(open('<file>',encoding='utf-8').read())"` 语法检查一次，再让网关加载。

## 先查价，再出图

中转按「分辨率档 × 模型」计费，同一家中转里同名不同入口的模型价差可能几十倍。跑任何真实图之前：

1. 拉 `/images/models`，逐条看 `resolution_prices` 的 `1k` / `2k` / `4k` 区间，并记下 `resolution` 字段——有的模型只支持 4K（意味着你想要的 1K 根本出不了）。
2. 用 `/images/estimate_price?model_name=<展示名>&width=<w>&height=<h>&quality=high` 按**实际像素**试算，返回 `agt_price` 就是这一张的钱。参数名是 `model_name`，不是 `model`；多传字段会 422。
3. 典型陷阱：`Image X` 与 `Image-X-原生API` 是两条计费线，后者 2K 可能报到三位数，前者个位数。名字越长越「原生」不等于越合适。
4. 分辨率档由像素反推，不是由 `quality` 决定：1152×2048 落在 2K 档，1536×864 落在 1K 档。想省钱先降像素，不要只调 `quality`。

测试连通性最多出个位数张，且**只用已确认单价的模型**。用贵的模型验证「能不能通」是最贵的错。

### 主人问「为什么没扣积分」时怎么查

不要凭猜回答。**中转的列表类接口（`/images/tasks`、`/images/history`）常常 404，但按 task id 单查能用**：

```
GET <base>/images/tasks/<task_id>
→ { size, status, agt_cost, billed_image_count, billing_settled }
```

所以出图时就要把每次返回的 `task_id` 连同像素尺寸记下来（写进当次任务日志或临时文件），主人质疑时逐个查 `agt_cost` + `billing_settled`，把明细摆出来。结算正常就直说「扣了，明细如下」；如果自己测试时用过贵模型，主动认并给出可能的金额区间——不要等主人自己发现。

反过来说，**没有 `task_id` 就无法自证**：跑真实图时把 `task_id` 落盘是义务，不是可选项。

## 比例翻译表

内部只认三个名字，插件里维护映射，别让模型自己算像素：

| 内部名 | 用途 | 取值原则 |
|---|---|---|
| `landscape` | 场景空镜 16:9 | 1K 档够用：1536×864（4:3 改 1152×864） |
| `portrait` | 人物四宫格 9:16 | 必须 2K：1152×2048，每格 576×1024 |
| `square` | 头像 / 单图 | 1024×1024 |

**人物比场景吃分辨率**：四宫格把一张图切成四份，每格只剩一半宽度，1K 出图脸会糊；场景空镜不需要那么细。同一套流程里人物走 2K、场景走 1K，是性价比最优点。

4:3 场景没有内部名，改 `config.yaml` 里的 `size_landscape` 即可，不要为它新增比例。`size` 的宽高通常必须是 16 的倍数。

## 配置与 key

每个 profile 各写一份，互不影响：

```yaml
image_gen:
  provider: <vendor>
  <vendor>:
    base_url: https://<host>/api/v1
    model: <展示名，大小写照抄 /models 返回>
    quality: high
    size_landscape: 1536x864    # 场景 16:9，1K 档
    size_portrait: 1152x2048    # 人物四宫格，2K 档
    size_square: 1024x1024
    key_env: <VENDOR>_API_KEY
plugins:
  enabled:
    - image_gen/<vendor>
  disabled: []
```

key 值只进该 profile 的 `.env`（`<VENDOR>_API_KEY=...`），config 里只有变量名。收尾时把临时密码卡清空，只留一行配置备注。

改完必须真正加载，否则工具不会出现：

```bash
hermes -p <名字> plugins enable image_gen/<vendor>
hermes -p <名字> plugins list | grep <vendor>   # 确认 enabled 且来源为 user
hermes -p <名字> config set image_gen.provider <vendor> --force
hermes -p <名字> config get image_gen.provider  # 回读确认
```

`plugins enable` 会顺带 reload 网关；只有报“需要会话或重启”时才动 gateway。

**用户自装的插件要显式授权 `tools.override`，否则工具注册不进 agent**：bundled 插件自动有这个能力，user 来源的没有。日志里出现 `capability_check plugin=image_gen/<vendor> capability=tools.override decision=deny ... evidence=not granted` 就是它。授权（两个键一起设，覆盖新旧版本）：

```bash
hermes -p <名字> config set "plugins.entries.image_gen/<vendor>.granted_capabilities" '["tools.override"]' --force
hermes -p <名字> config set "plugins.entries.image_gen/<vendor>.allow_tool_override" true --force
```

设完看 agent.log 里同一行变成 `decision=allow ... evidence=granted_capabilities` 才算生效。

**验收时「provider 能出图」和「agent 会话里 image_generate 工具可用」是两件事，务必分开测**：`hermes -p <名字> -z "用 image_generate..."` 的 oneshot 会话里工具可能始终不出现（agent 报 `not available in this execution context` 或 tool_search 目录里压根没有 `image_generate`），这跟 provider 好坏无关。用 `importlib.util.spec_from_file_location` 在本进程直接加载 `__init__.py`、加载 `.env` 后调 `provider.generate(...)`，能落盘且 `vision_analyze` 看图正常 → provider 通；工具能不能进 agent 另算，别把后者失败误判成整套失败而回头改 provider。直调脚本要先把 `<agent-payload>/hermes-agent` 加进 `sys.path`（`sys.path.insert(0, ...)`），否则插件里的 `from agent.image_gen_provider import ...` / `from plugins.image_gen._common import ...` 直接 ModuleNotFoundError；用 Hermes 的 venv python 跑（只有它装了 httpx），系统 python 会报缺依赖。

**oneshot 传中文提示词会被 bash `-lic` 编码搞乱**：`hermes -p x -z "中文..."` 在 MSYS bash 里中文变乱码，agent 收到乱指令到处乱调工具。验收提示词一律用英文，或写进文件让 agent 读。

**重定向到文件的 oneshot 日志是结束才一次性写入的**：中途 `cat`/`read_file` 一直是空的，别据此判定卡死。判断进度看 `logs/agent.log` 里的 `conversation turn` / `tool_executor` 行，或直接看有没有新图落盘。

## 订阅制 provider（拿订阅当额度，不买 API key）

主人说「我有 X 订阅，直接用那个生图」时，先分清订阅类型——**不同订阅走的完全不是一条路**，名字里都有 Google/ChatGPT 不代表能互通：

| 订阅 | 实际通道 | 能不能进 Hermes |
|---|---|---|
| ChatGPT / Codex | Codex 后端 `images/generations`，OAuth token 走订阅额度 | 能，官方 bundled `image_gen/openai-codex`，`hermes auth add openai-codex` |
| Google AI Pro / Antigravity | 模拟 Antigravity IDE 调内部 Code Assist 端点 | 官方无 provider，需移植社区插件（见下） |
| Google Cloud / Vertex AI | Vertex AI 正规 API，按量计费 | 官方 `imagegen` 插件 + `VERTEX_API_KEY`，**这不算「订阅免 key」** |

**先查插件挂在哪个 harness 上，再谈安装。** 安装命令就是身份证：`pnpm dsh plugin --profile web add` 是 DeepSeek Harness 的，`hermes plugins install` 才是 Hermes 的；前者整坨架在 `cordis` + `@deepseek-ai/*` 上，直接搬不过来。主人点名某个社区插件要「适配一下」时按移植任务做，不要甩一个官方替代品过去——他要的是那个插件的通道。

### 移植社区生图插件到 Hermes 的做法

1. 浅克隆源码到本地原生绝对路径（见 SKILL.md 的 `$TMPDIR` 坑），先读 `package.json` 的 `license` 和 `description`：许可证不明/ISSUE 里写着不可改的就停下问主人。
2. 只搬生图核心，别搬 UI/画布/图库：找到 `subscription/vendors/<vendor>.ts` 这类文件，把 OAuth 换取 token → 项目发现 → 发起请求 → 解析返回图 这四步读透。
3. 按上面的 `StaticImageGenProvider` 骨架重写成 Python：provider 类 + `register(ctx)` 调 `ctx.register_image_gen_provider(...)`；`plugin.yaml` 只需 `name/version/description/kind: backend`（没有 `entry` 字段）。
4. 凭证只进该 profile 的 `.env`，config / 记忆 / 配方 / 日志一律不写 token 值；登录脚本自己开浏览器走 OAuth，agent 不碰账号密码。
5. 语法检查 + 离线自检（`importlib.util.spec_from_file_location` 直接加载模块，核对 `provider_id` / `capabilities()` / 比例映射 / 请求头）→ `hermes -p <名字> plugins enable image_gen/<vendor>` → `plugins list | grep` 确认 enabled。**这些都不花钱**，到「让机器人真出一张图」那步必须先问过主人。

### Antigravity 通道的协议要点（移植时照这个核）

- 登录：Google OAuth PKCE + 本机回环回调端口；client id/secret 用 CLI 内嵌的公开常量（社区惯例，同 Codex CLI 的处理）。
- **换取 token 的 POST 必须带 CLI 那套 HTTP 头，否则 exchange 直接失败**：`POST https://oauth2.googleapis.com/token` 用授权码或 refresh_token 换取 token 时，除 `client_id`/`client_secret`/`grant_type`/`code`(或 `refresh_token`)/`redirect_uri`/`code_verifier` 这些 body 字段外，请求头要带 `User-Agent: google-api-nodejs-client/9.15.1`、`X-Goog-Api-Client: gl-node/22.17.0`、`Client-Metadata: ideType=IDE_UNSPECIFIED,platform=PLATFORM_UNSPECIFIED,pluginType=GEMINI`、`Content-Type: application/x-www-form-urlencoded;charset=UTF-8`、`Accept: */*`。这套头的确切值从社区参考实现的 `src/constants.ts` 里 `GEMINI_CLI_HEADERS` 抄，不要自己编 UA——后端按它认客户端。授权码换 token 和 refresh_token 刷新**两处都要带**，只带一处会出现「首次登录成功、过段时间刷新失败」。
- **client id/secret 要用权威配对，别拿正则候选硬凑**：提取出来的 `GOCSPX-...` 候选里可能混着长度不对的串（真 secret 定长），id×secret 笛卡尔积逐个试会在错误组合上浪费请求、还掩盖真正的错误。权威配对（id + secret 原文）直接读社区参考实现的 `src/constants.ts` 常量（`ANTIGRAVITY_CLIENT_ID` / `ANTIGRAVITY_CLIENT_SECRET`），把它排在候选第一位；该常量就是 CLI 内嵌的公开值，不算泄密。
- **exchange 失败必须打印 HTTP 状态码和响应体**：`except Exception: continue` 把所有组合的失败吞掉时，日志只剩「没成功」，无从判断是 secret 错、头缺失还是 scope/redirect 不匹配。把 `resp.status_code` 和 `resp.text[:200]` 打出来，Google 的报错原文会直接告诉你是哪一类——这是这类 OAuth 断链最快的定位手段。
- 项目发现：`POST /v1internal:loadCodeAssist`，body `{"metadata":{...}}`，取 `cloudaicompanionProject`；拿不到时用一个兼容项目兜底，并把诊断留下来。
- 生图：`POST /v1internal:streamGenerateContent?alt=sse`，从 SSE 的 `data:` 行里取 `response.candidates[].content.parts[].inlineData`（base64 + mimeType）；准备多个 sandbox/prod 端点按序 fallback。
- 模型名要照源码常量抄（例如 `gemini-3.1-flash-image`），比例写进 `generationConfig.imageConfig.aspectRatio`，`9:16/16:9/1:1` 都收。
- **请求头必须带 Antigravity 的 User-Agent 且版本够新**：后端按 UA 校验许可，版本老会回 `403 #3501 You do not have a valid license of this product`，看着像订阅没权益，其实是 UA 过期；版本号从更新服务/changelog 拉，拉不到用最低可用版本兜底。
- 刷新 token 用 refresh_token 走 OAuth token 端点，成功后把新 token 和过期时间写回 `.env`（按行替换，别覆盖别的键）。

### 从已装 CLI 的二进制里提取 OAuth 公开常量

Go 编译的 CLI 把 client id/secret 当明文常量放二进制里，本机装了就能取：

```python
ids = re.findall(rb"[0-9]{10,14}-[a-z0-9]{15,45}\.apps\.googleusercontent\.com", data)
secrets = re.findall(rb"GOCSPX-[A-Za-z0-9_\-]{20,90}", data)
```

`which agy` 在 MSYS 里给的是无扩展名路径，真实二进制用 `cygpath -w "$(which agy)"` 换成本机路径再读。提取结果写进插件目录下的本地 json，**绝不打印值、不进聊天/记忆/日志**。从二进制提取只是兜底：正则可能捞到长度不对的 secret，先去社区参考实现的 `src/constants.ts` 拿权威配对排第一位，再让二进制候选做后备；换取 token 的 POST 要带 CLI HTTP 头、失败要打印状态码和响应体（见上文「Antigravity 通道的协议要点」）。

### 风险闸门（订阅制专属）

这类通道是模拟官方客户端调内部端点，条款上属灰区，端点/UA 校验随时会变。主人有过账号被封的历史时，动手前明说风险、让他决定用哪个号试，授权永远由他本人在浏览器完成；真实出图消耗订阅额度，先报再跑。

### DSH 的 chatgpt-sub 与 Hermes 内置 openai-codex 是同一条通道

`dsh-image-gen` 0.11.2 的 ChatGPT 订阅（provider `chatgpt-sub`，vendor `codex`）走 `POST https://chatgpt.com/backend-api/codex/images/generations`（编辑 `/images/edits`），token 来自 `auth.openai.com` OAuth PKCE（公开 client id `app_EMoamEEZ73f0CkXaXp7hrann`，回环 `localhost:1455`），必须带 `chatgpt-account-id` + `originator: codex_cli_rs`；模型固定 `gpt-image-2.6-flare`。Hermes bundled `image_gen/openai-codex`（`CODEX_AUX_BASE_URL=https://chatgpt.com/backend-api/codex`）走同一后端，但模型 `gpt-image-2`、只有 3 个语义尺寸/3 档质量，官方端点上身份头是 `originator: hermes-agent`。

DSH 侧参数：比例 auto/1:1/3:2/2:3/4:3/3:4/16:9/9:16 → 像素表（1024x1024/1536x1024/1024x1536/1152x864/864x1152/1536x864/864x1536），质量 auto/low/medium/high/xhigh/max；聊天路径只透传 size/aspect_ratio，**不传 quality**（Studio 才传），且 `image_size` 明确禁止；带 WIDTHxHEIGHT 时在 prompt 尾部追加中文画布比例要求；编辑最多 5 张参考图，无 GIF。DSH 凭证在 `<harness>/.credentials.yaml` 的 `CODEX_OAUTH_1`（若没有就是没登录）；Codex CLI 的 `~/.codex/auth.json` 是另一份 session，Hermes 的 `hermes auth add openai-codex` 会询问是否导入，导入时还会改 `model.provider`，要记得改回原来的 chat provider。

**先查插件挂在哪个 harness 上，再谈安装。** 安装命令就是身份证：`pnpm dsh plugin --profile web add` 是 DeepSeek Harness 的，`hermes plugins install` 才是 Hermes 的；前者整坨架在 `cordis` + `@deepseek-ai/*` 上，直接搬不过来。主人点名某个社区插件要「适配一下」时按移植任务做，不要甩一个官方替代品过去——他要的是那个插件的通道。

### 移植社区生图插件到 Hermes 的做法

1. 浅克隆源码到本地原生绝对路径（见 SKILL.md 的 `$TMPDIR` 坑），先读 `package.json` 的 `license` 和 `description`：许可证不明/ISSUE 里写着不可改的就停下问主人。
2. 只搬生图核心，别搬 UI/画布/图库：找到 `subscription/vendors/<vendor>.ts` 这类文件，把 OAuth 换取 token → 项目发现 → 发起请求 → 解析返回图 这四步读透。
3. 按上面的 `StaticImageGenProvider` 骨架重写成 Python：provider 类 + `register(ctx)` 调 `ctx.register_image_gen_provider(...)`；`plugin.yaml` 只需 `name/version/description/kind: backend`（没有 `entry` 字段）。
4. 凭证只进该 profile 的 `.env`，config / 记忆 / 配方 / 日志一律不写 token 值；登录脚本自己开浏览器走 OAuth，agent 不碰账号密码。
5. 语法检查 + 离线自检（`importlib.util.spec_from_file_location` 直接加载模块，核对 `provider_id` / `capabilities()` / 比例映射 / 请求头）→ `hermes -p <名字> plugins enable image_gen/<vendor>` → `plugins list | grep` 确认 enabled。**这些都不花钱**，到「让机器人真出一张图」那步必须先问过主人。

### Antigravity 通道的协议要点（移植时照这个核）

- 登录：Google OAuth PKCE + 本机回环回调端口；client id/secret 用 CLI 内嵌的公开常量（社区惯例，同 Codex CLI 的处理）。
- **换取 token 的 POST 必须带 CLI 那套 HTTP 头，否则 exchange 直接失败**：`POST https://oauth2.googleapis.com/token` 用授权码或 refresh_token 换取 token 时，除 `client_id`/`client_secret`/`grant_type`/`code`(或 `refresh_token`)/`redirect_uri`/`code_verifier` 这些 body 字段外，请求头要带 `User-Agent: google-api-nodejs-client/9.15.1`、`X-Goog-Api-Client: gl-node/22.17.0`、`Client-Metadata: ideType=IDE_UNSPECIFIED,platform=PLATFORM_UNSPECIFIED,pluginType=GEMINI`、`Content-Type: application/x-www-form-urlencoded;charset=UTF-8`、`Accept: */*`。这套头的确切值从社区参考实现的 `src/constants.ts` 里 `GEMINI_CLI_HEADERS` 抄，不要自己编 UA——后端按它认客户端。授权码换 token 和 refresh_token 刷新**两处都要带**，只带一处会出现「首次登录成功、过段时间刷新失败」。
- **client id/secret 要用权威配对，别拿正则候选硬凑**：提取出来的 `GOCSPX-...` 候选里可能混着长度不对的串（真 secret 定长），id×secret 笛卡尔积逐个试会在错误组合上浪费请求、还掩盖真正的错误。权威配对（id + secret 原文）直接读社区参考实现的 `src/constants.ts` 常量（`ANTIGRAVITY_CLIENT_ID` / `ANTIGRAVITY_CLIENT_SECRET`），把它排在候选第一位；该常量就是 CLI 内嵌的公开值，不算泄密。
- **exchange 失败必须打印 HTTP 状态码和响应体**：`except Exception: continue` 把所有组合的失败吞掉时，日志只剩「没成功」，无从判断是 secret 错、头缺失还是 scope/redirect 不匹配。把 `resp.status_code` 和 `resp.text[:200]` 打出来，Google 的报错原文会直接告诉你是哪一类——这是这类 OAuth 断链最快的定位手段。
- 项目发现：`POST /v1internal:loadCodeAssist`，body `{"metadata":{...}}`，取 `cloudaicompanionProject`；拿不到时用一个兼容项目兜底，并把诊断留下来。
- 生图：`POST /v1internal:streamGenerateContent?alt=sse`，从 SSE 的 `data:` 行里取 `response.candidates[].content.parts[].inlineData`（base64 + mimeType）；准备多个 sandbox/prod 端点按序 fallback。
- 模型名要照源码常量抄（例如 `gemini-3.1-flash-image`），比例写进 `generationConfig.imageConfig.aspectRatio`，`9:16/16:9/1:1` 都收。
- **请求头必须带 Antigravity 的 User-Agent 且版本够新**：后端按 UA 校验许可，版本老会回 `403 #3501 You do not have a valid license of this product`，看着像订阅没权益，其实是 UA 过期；版本号从更新服务/changelog 拉，拉不到用最低可用版本兜底。
- 刷新 token 用 refresh_token 走 OAuth token 端点，成功后把新 token 和过期时间写回 `.env`（按行替换，别覆盖别的键）。

### 从已装 CLI 的二进制里提取 OAuth 公开常量

Go 编译的 CLI 把 client id/secret 当明文常量放二进制里，本机装了就能取：

```python
ids = re.findall(rb"[0-9]{10,14}-[a-z0-9]{15,45}\.apps\.googleusercontent\.com", data)
secrets = re.findall(rb"GOCSPX-[A-Za-z0-9_\-]{20,90}", data)
```

`which agy` 在 MSYS 里给的是无扩展名路径，真实二进制用 `cygpath -w "$(which agy)"` 换成本机路径再读。提取结果写进插件目录下的本地 json，**绝不打印值、不进聊天/记忆/日志**。从二进制提取只是兜底：正则可能捞到长度不对的 secret，先去社区参考实现的 `src/constants.ts` 拿权威配对排第一位，再让二进制候选做后备；换取 token 的 POST 要带 CLI HTTP 头、失败要打印状态码和响应体（见上文「Antigravity 通道的协议要点」）。

### 风险闸门（订阅制专属）

这类通道是模拟官方客户端调内部端点，条款上属灰区，端点/UA 校验随时会变。主人有过账号被封的历史时，动手前明说风险、让他决定用哪个号试，授权永远由他本人在浏览器完成；真实出图消耗订阅额度，先报再跑。

## 一个 profile 挂多条生图线：共存与热切换

`image_gen` 支持同一个 profile 里同时注册多个 provider（如 `a2afans` 中转 + `antigravity` 订阅），工具名都是 `image_generate`。机制在 `agent/image_gen_registry.py` 的 `get_active_provider()`：读 `config.yaml` 的 `image_gen.provider` 选当前生效的那个；没配置时取唯一 available 的，再不行落回 `fal`。

- **一次只走一条线，不是同时出图。** 主人说「两条线同时用、随时切换」时，如实说清：都能装着、随时切，但同一时刻只有 `image_gen.provider` 指向的那条生效，一张图只走一条。别为了迎合「同时」二字把它说成并发分流。
- **切换是热切换**：`configured_provider_name()` 每次调用都走 `load_config_readonly()` 重读 config，改完 `image_gen.provider` 字段，下一次调用就换线，不用重启网关。这和「改了 provider 工具却不出现」是两回事——那属于工具注册层，见上面的诊断节。
- 每个 provider 只读自己的 `image_gen.<vendor>` 块；`plugins.enabled` 里要把几条线的插件都列上，各自的凭证进各自 `.env` 键（订阅 token 与 API key 互不影响）。
- 给多个机器人接第二条线时，逐份 `config.yaml` 改、逐份验收，不要以为改了一份全队生效。

## 诊断：provider 能用，但 `image_generate` 工具不出现在 agent 会话

最容易误判的一类故障：provider 自己能真出图（手搓脚本调 `provider.generate()` 落盘正常、`vision_analyze` 看图也正常），但 agent 会话里压根找不到 `image_generate`，`tool_search` 目录里也没有，一调就报 `not available in this execution context`。**这不是 provider 坏了，别回头改授权或重做 provider**——按下面的顺序定位「工具注册」这一环：

1. **先跑工具注册闸门函数**：内置 `image_generate` 是否暴露，由 `tools/image_generation_tool.py` 的 `check_image_generation_requirements()` 决定。在独立进程里、设好 `HERMES_HOME` 并加载该 profile 的 `.env` 后 import 它直接调一次；返回 True 说明「provider 注册 + `is_available()` + config」整条链是通的，问题在**会话侧**不在 provider。返回 False 再往回查：依次调 `_read_configured_image_provider()` / `_plugin_provider_name()` / `_get_plugin_provider(name, force=True)`，看读到的是不是预期 vendor、provider 对象有没有拿到、凭证是不是空。
2. **分清「插件注册 provider」和「工具注册」**：`hermes plugins doctor image_gen/<vendor>` 报 `registrations: 0 tool(s)` 是**正常的**——provider-only 插件只注 provider，`image_generate` 是 Hermes 内置工具、由上面那个闸门动态挂上，不归插件注册。看到 0 tool 别当成插件没装好。
3. **排掉 coding profile 这个干扰项**：`agent/coding_context.py` 的 coding profile 用 `_CODING_TOOLS`，里面**排除了 `image_generate`**；oneshot 若从代码工作区（cwd 下有代码文件/marker）启动会自动切进 coding profile，`cd` 到一个代码目录再验收就会中招。`hermes -p <名字> config set agent.coding_context off` 能去掉这层过滤——**但设完工具仍可能不出现**，它只是干扰项之一，别停在这步以为修好了。改完记得按主人需要决定是否设回。
4. **看工具延迟目录**：`tools.deferral` 把核心工具留可见、其余进延迟目录（本环境 16 可见 / 56 延迟），靠 `tool_search` / `tool_describe` / `tool_call` 发现。对 `image_generate` 跑 `tool_search`，若返回的都是无关工具、目录里根本没有它，说明这次会话组装出的 tool_defs 里确实没它——到日志里 grep `tools.deferral` 的 `xx core/visible ... xx deferred` 行确认数量变化。
5. **怀疑网关里的旧工具定义**：本机网关是 **default profile 的多路复用器**（`hermes gateway list` 里每个 profile 都显示 `served by the default multiplexer`）。子 profile 改了 config / 插件后，`plugins enable` 只 reload provider，**不会让运行中的 multiplexer 重跑工具注册闸门**，它内存里的工具清单还是启动时的旧值——这正是「独立进程 `check_image_generation_requirements()` 返回 True、网关会话里却没工具」的典型原因。闸门是在网关启动时算一次的，不是每次会话重算。

   **最快的确证：拿网关进程启动时间和插件目录 mtime 比。** `powershell.exe -NoProfile -Command "Get-Process -Id <网关PID> | Select StartTime"` 取网关启动时刻，`ls -la profiles/<名字>/plugins/image_gen/<vendor>/` 看插件落盘时刻。**网关启动早于插件启用 ⇒ 工具定义必然是旧值**，这一条就定位到本层，不必再跑闸门函数。网关 PID 用 `tasklist | grep python` 找那个常驻的大 python 进程（`hermes gateway list` 也行）；APP 窗口重启不影响后台网关进程，StartTime 不变就是没重启过。

   要刷新只能重启那个 multiplexer（`hermes gateway restart`，在 default profile 下执行），但**这会中断当前对话、影响挂在同一个网关上的所有机器人会话**——动手前跟主人说清、等他点头，别擅自重启。本轮排查到这一步就把结论和重启请求交给主人，**重启并未执行、是否有效未经验证**，不要把它当成已验证的修复照搬。
6. **凭证读取要能在没有 env 注入时也成立**：工具可用性检查发生得很早，有的会话不把 profile 的 `.env` 注入 `os.environ`，provider 的 `is_available()` 就会读到空凭证而判 False，工具随之不注册。移植插件时给 `_env()` 加一条从插件目录反推 profile 根的兜底（如 `_HERE.parent.parent.parent.parent / ".env"`，逐行读 `ANTIGRAVITY_*` 一类键到缓存，取值时 `os.environ.get(name) or cache.get(name)`），让 token 不依赖环境变量注入，能消掉一大类误判。

判断口诀：**闸门返回 True 而会话没有工具 = 会话/网关侧陈旧；闸门返回 False = 配置或凭证侧的问题。** 先分流再动手，不要在两侧之间反复横跳。

## 踩坑

- **A2AFans 模型名会不定期改名/下架，报 HTTP 422 `Image model is not configured` 时先查实时列表**：直接 `GET https://openapi.a2afans.cn/api/v1/images/models` 拉取最新 `model_name` 与 `resolution_prices`（同代模型的原生 API 档在 2K 下可能反而比性价款更便宜），同步更新 `config.yaml` 的 `image_gen.a2afans.model` 与团队文档，不要死守旧模型名。
- **重新启用出图插件后必须同步切 `image_gen.provider`**：仅跑 `hermes -p <name> plugins enable image_gen/<provider>` 不会改掉 `config.yaml` 里的 `image_gen.provider`（可能仍指向已禁用的旧通道）。必须补跑 `hermes -p <name> config set image_gen.provider <provider>` 并读回确认。
- **锁死唯一生图通道必须禁用多余 `image_gen/*` 插件，不能只靠装新技能或口头派单**：当主人指定只用某条出图线（如 `google-flow-image`）时，仅把技能装进 worker 仍会被它优先调用内置 `image_generate`（默认走到旧插件模型）。必须对每个出图 profile 执行 `hermes -p <name> plugins disable image_gen/<旧插件>`，并同步写进各自 `MEMORY.md` 与团队 `README.md`，否则会静默用错模型。
- **出图回合在最后一步 `vision_analyze` 超时被强停 ≠ 生图失败**：先查该 profile 的 `cache/generated/images/` 和最近会话工具记录，图往往已经生成成功，只是 `auxiliary.vision` 指向慢/卡死的通道拖到群聊单回合超时。修法：用 `hermes -p <name> config set auxiliary.vision.provider/model` 切到快视觉通道，`config unset auxiliary.vision.base_url` 清旧代理地址，并把对应 API key 同步到该 profile 的 `.env`；随后让机器人直接复用缓存里已出好的图验收落盘，不要重画。
- **中转模型改名时绝不凭 `/images/models` 的 `min_agt_price` 盲切「原生API」**：中转会静默下线旧模型名（返回 422 `Image model is not configured`），且 `/images/models` 里的 `min_agt_price` 可能只是基准系数（如 `A2A Img-2.6-原生API` 标 `2.03`，实际 `1152×2048` 实扣 **71.05 AGT/张**，而 `A2A Img 2.6-性价款` 才是原 `Image 2.6 Sunburst` 的平价线，原价 6 AGT / 权益卡 4 AGT）。换模型前**必须**先调通 `GET /api/v1/images/estimate_price?model_name=<名>&width=<宽>&height=<高>&quality=<档>`（是 `GET` 不是 `POST`，参数为 `model_name`/`width`/`height`/`quality`，传 `model`/`size`/`resolution`/`n` 会 405/422），拿到 `200` 响应里的真实 `agt_price` 确认单价后再出图；估价没通前严禁发起真实生图请求。
- **硬锁出图通道必须物理断路，不能只写进记忆**：只在 `MEMORY.md` 或派单里写「只用 X 通道」，bot 仍会调内置 `image_generate` 或在群聊排队回合里继续跑旧通道技能。锁死单通道要同步做四步：① `hermes -p <bot> plugins disable` 禁用不用的 `image_gen/*` 插件；② 删除该 bot `skills/` 下被禁用的出图技能目录（如不需要 Flow 的角色删掉 `skills/google-flow-image`），物理断路防止异步/排队回合偷跑；③ 更新 `config.yaml` 的 `image_gen.provider` 与 `model`；④ 同步更新 `MEMORY.md` 与团队 `README.md` 并读盘验证。若规则中途变更且有严格通道/成本闸门，不要继续放任无人监控的群聊自动排队执行，改由单主控同步逐环节验收推进。
- **付费生图插件必须自带代码层价格熔断，不能只靠文档约束**：把防误烧规则只写在 `MEMORY.md` 或技能里仍可能被人为脚本或模型改名绕过。凡是按次计费且带估价端点的中转插件，必须在 `generate()` 发出扣费请求前强制调一次只读估价接口（如 `GET /images/estimate_price`），**核价失败或单价超过阈值（如 `max_agt_price=10.0`）直接返回错误并拦截**，同时把插件 `DEFAULT_MODEL` 同步成当前有效的平价模型名。
- **给 `generate()` 传原始比例串会静默变成 16:9**：`resolve_aspect_ratio()` 只认 `square` / `landscape` / `portrait` 三个语义名，传 `"1:1"` / `"16:9"` 不报错而是回落到默认 landscape，出的图是 16:9、文件名带 `16x9`。要方图必须传 `square`；验收时按返回图的真实像素比例核对，不要信入参。
- **工具不在会话里不一定是配置错**：`image_generate` 是按 active provider 动态注册的，provider 没加载成功时它整个不出现，报错信息也不会指向 config。先看 `plugins list`，再怀疑 key；完整定位顺序见上节「诊断：provider 能用，但 `image_generate` 工具不出现在 agent 会话」。
- **CDN 域名解析进 fake-ip 段会被 SSRF 守卫拦**：中转返回的图片域名若解析到 `198.18.x.x` 之类的代理保留段，`image_generate` 拉图会报 `Blocked request to private/internal address`，任务全白跑。让插件自己在 `generate()` 里下载字节、写本地文件、返回本地绝对路径，不要只把远程 URL 交回去——远程链接本身还会过期。
- **`data[].url` 要立刻落盘**：中转给的 URL 是临时的，落盘后再 `vision_analyze` 本地文件，比先看图后下载稳。
- **改 profile 的 config 不要用 `write_file` 覆盖**：会撞 `stale_write_blocked`。用 Python 读写整份文本、正则定位段落替换，改完回读确认段落在。
- **`gateway stop` 之后不要立刻跑 `hermes -p <名字> -z`**：会撞 `Gateway starting: deadline` 或直接卡到超时。先显式 `hermes -p <名字> gateway start`，等 `gateway status` 报 running 再跑。能用 `plugins enable` 解决的不要动 gateway。
- **本地 CLI 的登录态可能“假在线”**：`libtv status` 这类命令读的是本地凭据文件，报 `loggedIn: true` 不代表服务端认；真实接口会回 401 / `用户未授权`。接任何需要登录的 CLI 前，除了看 status，再真发一个鉴权请求确认，否则会在“建到一半”才发现要重登。

## 资产策略：哪些角色不该单独出图

要给一群无独立戏份的人（弟子、路人、宾客、士兵、围观者、家丁）建资产时，**不要单独出四宫格或立绘**——把他们直接画进场景图，另出一张“群像版”场景图，与空场景母版并存。

原因：单独出图再贴进视频，接触阴影、光区归属、遮挡层次、色彩反射都对不上，一眼就是贴纸；人和空间由同一张图生成，这些物理关系天然一致。这也顺带省掉了每个路人一张图的钱。

交付结构：同一场次两张图——`S0X_场景名_母版.png`（空场，给需要干净背景的镜头）+ `S0X_场景名_群像版.png`（给群像出场的镜头），并注明各自用在哪些视频编号。场景图里写清人数、站位分层、谁在亮区谁在暗部、前景中景远景各站谁。

## 验收

接完不是“配置写好了”，是**真出过图且自己看过**：

1. 每个比例各出一张（`landscape` / `portrait`），记录返回的真实像素尺寸。
2. 用 `vision_analyze` 看本地文件：四宫格查四视角齐全、人物一致、非纸片脸；场景查空场无人、三层景深、光源唯一、入口出口可见。
3. 不合格改提示词重出，**最多两次**；仍不行把图和问题一起交主人，不要静默降级。
4. 端到端再跑一遍：`hermes -p <名字> -z "<真实出图任务>"`，确认它自己能走完“组装提示词 → 出图 → 自检 → 交付绝对路径”，而不是只有你手搓脚本能出图。

### 自己看图时要分清「达标」和「能用」

自检过了不代表主人满意。**技术项全绿但审美被否是常见结局**：四视角齐全、四格一致、无鹿角无四爪、3D 体积感也在，主人一句「很丑、不够大气、不够有威慑力」就全否。所以看异兽/怪物图时，除了勾技术项，还要专门回答三个感受性问题：①一眼能不能看出体量（有没有参照物、压迫感）；②有没有骨骼与肌肉重量，还是光滑外壳；③像神话存在，还是像手办/摆件。

这三项不过，根因几乎总在提示词的前缀审美取向（见 SKILL.md 里“前缀要按题材类别分套”），不是模型能力。改前缀重出，不要靠加 “8K、超高清、史诗” 这类堆叠词硬拉——前缀里「哑光」「不表现硬核PBR」「不是CG高模」会持续把气势压回去。
