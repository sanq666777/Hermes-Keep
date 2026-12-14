# 诊断另一个机器人到底做了什么

## 只读读它的对话状态

`state.db` 带 WAL，用只读 URI 打开，别用写模式直接 connect：

```python
import sqlite3
p = "$HERMES_HOME/profiles/<名字>/state.db"
con = sqlite3.connect("file:" + p + "?mode=ro", uri=True)
con.row_factory = sqlite3.Row
cur = con.cursor()
cur.execute("SELECT id,title,started_at,last_activity_at,ended_at,message_count "
            "FROM sessions ORDER BY COALESCE(last_activity_at,started_at) DESC LIMIT 12")
# 拿一条 session id 后看它真正调用了什么工具
cur.execute("SELECT role,content,tool_name,timestamp,display_order FROM messages "
            "WHERE session_id=? ORDER BY display_order,timestamp", (sid,))
con.close()
```

- `sessions.ended_at IS NULL` 且有 `last_activity_at`：还在进行中的对话，主人说的“它正在做”通常指这个。
- `messages.tool_name` 非空才是一次真实工具调用；拿它和相邻的 `role=assistant` 文字结论对照。文字说“建好了”而周围没有对应 tool_call，就是空口。
- 时间戳是 Unix 秒（浮点）。
- 只做只读查询，别去写别的 profile 的库。

## 判断机器人是否真的被建出来

- `$HERMES_HOME/profiles/<名字>/` 存在且有 `profile.yaml`：档案本体。
- `$HERMES_HOME/bot-recipes/<名字>.json`：配方，正规流程会留。
- `$HERMES_HOME/shared/BOTS.md`：名册会自动刷新，新机器人应出现在这里。
- 三处都没有就是没建。工作目录里那几份 `.md` 系统提示词不算机器人，它们只是说明书。

## 写文档不等于建机器人

系统提示词写得再完整也不会自己出现在左侧配置档案切换器里。主人要“能看见、能单独对话”的机器人时，必须走 `hermes profile create`；不要用“再解释一遍两者区别”代替动手建，除非主人明确只想要文档。反过来，主人问“为什么看不到机器人”时，先查档案有没有建出来，再决定是解释还是直接补建。
