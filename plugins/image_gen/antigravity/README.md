# Antigravity image provider for Hermes

把 `dsh-image-gen`（Apache-2.0）的生图核心移植到 Hermes 的 `image_gen` 插件。走的是你的 **Google AI Pro / Antigravity 订阅**，不花 API key、不走 Vertex AI 账单。

## 它怎么工作

1. `login.py` 用 PKCE + 浏览器授权拿到 Google OAuth token（token 只写进本 profile 的 `.env`，不进 config、记忆、配方、日志）。
2. 调 `loadCodeAssist` 发现账号项目。
3. 用 Antigravity IDE 的身份头调内部端点 `v1internal:streamGenerateContent?alt=sse`，模型 `gemini-3.1-flash-image`（Nano Banana 2）。
4. 从 SSE 流里取 `inlineData` 图片，落盘后交给 Hermes。

`oauth_clients.json` 里的 client id/secret 是从本机 `agy.exe` 提取的公开客户端常量（社区惯例，同 Codex CLI 的做法），不是你的账号密码。

## 你要做的（一次性）

```bash
python "<profile>/plugins/image_gen/antigravity/login.py"
```

（必须用 Hermes 的 venv python——只有它装了 `httpx`；系统 `python` 没有，会直接报缺依赖。）

浏览器会打开 Google 登录页，用**有 Antigravity / AI Pro 订阅的那个账号**登录并授权。回调由本机 51121 端口接收，脚本会打印登录邮箱并把凭证写进 `.env`。token 不会显示在屏幕上。

## 启用

```bash
hermes -p zero plugins enable image_gen/antigravity
hermes -p zero plugins list | grep antigravity
```

然后在 Hermes 里把 **Tools → Image Generation** 选成 `antigravity`，或让 agent 直接调 `image_generate`（它会用当前 active provider）。

## 能力

- 文生图：支持 `square` / `landscape`(16:9) / `portrait`(9:16)
- 图生图/编辑：最多 5 张参考图（本地路径、data URL 或 http URL）
- token 过期自动刷新，失败会提示重跑 `login.py`

## 风险（务必知道）

- 这是**模拟 Antigravity IDE 调 Google 内部端点**，不是官方公开 API。端点、UA 版本校验、客户端常量都可能变，坏了需要更新这个插件。
- 订阅条款层面属于灰色地带。**你 2026-12-06 被封的那个 Google 号就是这类用法的典型后果**——用哪个号登录，你自己定；一旦出事，本插件无法恢复账号。
- 插件从不把 token 发给除 Google 之外的任何地址；但任何第三方脚本都带着你的订阅登录态在运行，这是 unavoidable 的信任面。

## 排错

- `403 #3501 You do not have a valid license of this product`：UA 版本过旧。删掉运行时缓存的版本重跑（脚本每次进程启动会重新拉一次版本号），或把 `__init__.py` 里 `_VERSION_FALLBACK` 调高。
- `auth_required`：token 过期且刷新失败，重跑 `login.py`。
- `no image in response`：账号可能没有 Antigravity 图片权益，或提示词被安全策略拦了。

## 来源

生图核心移植自 [shanliuling/dsh-image-gen](https://github.com/shanliuling/dsh-image-gen) `src/subscription/vendors/antigravity.ts`（Apache-2.0），OAuth 原语来自同仓库 `src/subscription/oauth.ts`。
