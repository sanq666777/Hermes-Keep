---
name: hermes-session-stuck
description: Hermes 会话异常：卡死清队列、消息重复显示排查。
---

# Hermes 会话异常排查

## 一、卡死：发消息一直「思考」不返回

### 症状
- 某个对话发消息一直"思考"不返回
- 换模型报 `unknown_execution` / "模型切换失败"
- `logs/gateway.log` 出现 `Session <id> paused: unknown_execution at _claim_next:1160`

### 根因
待处理队列（admissions）里卡了一条 `status='unknown'` 的僵尸任务，通常是一次工具调用/进程被中途打断留下的。它堵在 FIFO 队头，`_claim_next` 每次都抛 `unknown_execution`，整个会话暂停。注意这与模型网关本身是否可用无关——两件事要分开查。

### 修法（走官方命令，不手改数据库）
1. 只读确认有几条：`hermes sessions discard <session_id>`（非 tty 会列出条目后要求 --yes，不会真删）。
2. 执行清理：`hermes sessions discard <session_id> --yes`。
3. 验证：`hermes sessions discard <session_id>` 应回报 `Nothing to discard ... has no unknown admission`。

hermes 可执行文件在 `C:/Users/Administrator/AppData/Local/hermes/bin/hermes.exe`。命令走 `prompt.resolve_unknown`，只清僵尸任务、不重放也不改动已发消息内容。

### 教训
- 判断"模型问题"前先看 gateway 日志里的 `paused` 行；会话暂停会伪装成模型故障。
- 用 `hermes sessions discard` 而不是直接改 SQLite 的 admissions 表——网关内存里有 live session 状态，直改库会造成不一致。

## 二、消息重复显示：同一句话在对话里出现两次

主人问「我发的话出现两次是不是 bug」时，**先分清「真的发了两遍」还是「只显示了两遍」**——这决定了要不要动手。查 `state.db` 的 `messages` 表：

```python
import sqlite3
c = sqlite3.connect("<profile>/state.db").cursor()
c.execute("SELECT id, role, active, display_order, message_uid, timestamp, content "
          "FROM messages WHERE content LIKE ? ORDER BY id", ("%<那句话的特征词>%",))
```

**判据看 `message_uid`：**

- 同一 `message_uid` 出现两行、`timestamp` 完全相同、除 `id`/`active`/`display_order` 外每个字段都一致，一行 `active=0`、一行 `active=1` → **只存了一份有效**，模型读到一份，对话内容没被污染，是渲染层把同一条画了两遍。
- 两条 `message_uid` 不同 → 用户真的发了两遍，不是 bug。

**成因**：上下文压缩时会把边界附近的消息以新 id 重写、标 `active=1`，旧行留在原位标 `active=0`。界面把重放的消息当成新到达的追加到末尾，旧的那份显示没被移除，于是同一条话一前一后各出现一次，中间夹着回复和系统卡片。

**处理**：不影响对话内容，下次压缩滑出窗口就看不见了。要清就删 `active=0` 的副本（先逐字段比对确认与 `active=1` 完全一致、不丢信息），**但删库记录要主人点头**，不擅自动手。

**别误判成工具坏了**：全库查「同一 `message_uid` 有两条且都 `active=1`」应为 0 组；是 0 就说明存储侧没重复，问题纯在显示层。
