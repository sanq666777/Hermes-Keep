---
name: hermes-group-chat
description: Use when a Hermes group chat won't show in Desktop sidebar.
version: 1.0.0
---

# Hermes 群聊：必须从桌面端界面建，不能后台 API 建

## 症状

后台用 `groups.create` 建群成功、`groups.list` 也查得到、`groups.send` 甚至能跑通全员回话，但用户在桌面端侧栏**看不到**这个群；甚至「刚才还能看到，现在没了」。

## 根因

群不是全局对象，它挂在**建群时那个 profile 的 state.db** 里（`hosted_rooms` 表），并且需要**桌面端自己那条连接的身份**做成员条目。后台脚本拿的是 `hermes gateway tickets --serve` 的 interactive ticket，身份是 host-scoped，建出来的房缺少桌面端认的绑定，前端不渲染；`groups.list` 也只对建群那个 profile 返回，换个 profile 查是空数组。

判断线索：
- `groups.list` 带 `profile=<当前选中的智能体>` 才返回房间，不带或换 profile 返回 `[]`。
- 房间行落在 `D:\hermes\home\profiles\<profile>\state.db` 而不是 `D:\hermes\home\state.db`。

## 正确做法

**必须让用户（或你用 computer_use）在桌面端点「新建群聊」按钮建。** 那条路径会写桌面端认的成员身份，侧栏立刻出现「群聊」分组。

用 computer_use 点复选框时的坑：
1. **每点一个必须重新 capture 拿新索引**。选中一个后上方会出现 chip 标签行，整个列表下移 33~44px，按旧坐标再点会点到别人身上或取消刚选中的。
2. 群名输入框用 `click` 聚焦后再 `type`，`set_value` 会报「does not implement ValuePattern」。
3. `type` 在 Electron/Chromium 窗口上后台投递会被丢弃，必须 `delivery_mode="foreground"`。
4. 建群时如果没填群名，前端会用成员名拼接当群名，事后用 `groups.rename` 改。

建完之后可以用 RPC 补群说明：`groups.context`（`purpose` / `notes` / `routing` / `lead_member_id`）。

## 通过 RPC 给群发消息（groups.send）

1. **发消息前先查 `groups.list` 核对目标 profile 与 `room_id`，优先核对用户当前所在的 `default` profile** — 不同 profile 下可能存在**同名群聊**（各自落在对应 `state.db`），直接沿用旧记录里的 `profile` + `room_id` 会把消息发进另一个 profile 的同名群，导致用户在当前窗口点开群聊一片空白。
2. **动态探测网关 WebSocket 端口，不写死旧端口** — 桌面端网关重启后监听端口会变化；用 `Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1` 筛出 `python` 监听端口，逐个以 `hermes-gateway-v1` + ticket 探测 `/api/ws`。
3. **payload 形状**：只接受精确字段 `{text, thread_id}`（可选 `attachments`）。多带 `kind`、`turn_id` 之类会报 `4001 invalid_params / admitted: false`。

## 验证

不要只看 `groups.create` 的返回值。真正的验收：
1. 读 `profiles/<建群profile>/state.db` 的 `hosted_rooms` 确认 room_id、name、members_json。
2. `computer_use capture` 截侧栏，确认「群聊」分组下有该群名。
3. `groups.send` 发一条 `@<handle>` 测试，读 `hosted_room_events` 确认有 `message.member` 回复。

## 群聊单回合超时排查（turn exceeded its configured time limit）

群里某个出图/多步骤机器人报 `This Group Chat turn exceeded its configured time limit and was stopped` 时，**先查落盘状态再下结论，不要直接让它重跑**：
1. 查目标 profile 的 `state.db`（`messages` 表最后几条）和 `cache/generated/images/`——常见情况是图片已全部生成落盘到缓存，仅在最后一步 `vision_analyze` 验图卡死导致整回合超时。
2. 查该 profile 的 `config.yaml` 中 `auxiliary.vision`：若挂在慢/卡死的免费模型或代理通道，先经主人同意后用 `hermes -p <bot> config set auxiliary.vision.provider/model` 切到稳定快速的视觉通道，同时 `hermes -p <bot> config unset auxiliary.vision.base_url` 并同步密钥到该 profile 的 `.env`。
3. 在群里唤醒该机器人时，**明确指令复用缓存里已生成的图片做验收与搬运，禁止重画**，避免白烧生图额度。

## 清理

建错的群用 `groups.disband`（带 `cancel_id`）退掉；只 disband 不删行，`disbanded_at` 打时间戳，`groups.list` 就不再返回。
