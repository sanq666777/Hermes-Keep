# Bot Mode 互通：让一组机器人真的能互相讨论

适用：主人说「他们现在不能互相交流」「我要他们像 grokbot 那样自己一层层安排下去」。目标不是写一层 CLI 串行脚本，而是让它们走 Hermes 自带的机器人互通通道。

## 门槛在会话标题，不在档案身份

`message_agent` 的注入条件是：本机至少有一个 bot-managed 档案（`profile.yaml` 里有 `ui_meta.hermes-bots` 块）**且**当前会话标题正好等于 `Bot Chat`。源码 `bots/roster_probe.py: is_bot_mode_managed` + `tools/message_agent_tool.py` 的授权检查。

常见误判：以为「只有 zero / default 两个内置机器人能用」。那只是源码里给内置档案留的特例，不是全部条件。用 `hermes -p <name> -z "..."` 起的是无标题会话，所以拿不到这个工具——这也是很多人以为「机器人之间不能交流」的真正原因。

## 建 Bot Chat 会话

每个角色建一次（`--create-if-missing` 可重复执行，已存在则复用）：

```bash
hermes -p <profile> chat --in "<项目目录>" -c "Bot Chat" --create-if-missing -Q -q "<探活指令>"
```

`-q` 是小写，`-Q` 是静默模式；顺序是 `-Q -q "<提示词>"`。写成 `-Q "提示词"` 会报 `unrecognized arguments`。

**建出来的会话是 `hidden=1`，主人界面上看不见。** 这是最容易误判的一步：机器人明明一直在互相发消息，主人打开桌面端却一个会话都找不到，于是得出「他们不能互相交流」的结论，回头让人去重写编排。建完顺手把它们放出来：

```python
c.execute("update sessions set hidden=0 where title='Bot Chat'")
```

改之前先 `shutil.copy2(db, str(db)+'.bak')` 备份。改完主人在左侧切到该机器人就能看到 `Bot Chat` 会话，点进去就是真实的收发记录——比任何汇报都直观，也是让他自己确认「他们确实在聊」的最快办法。界面若仍不刷新，让他关掉该机器人的标签页重开或重启桌面端（会话列表有缓存）。

建完让每个机器人自报一次工具与名册，作为验收：

```
你现在的工具列表里有没有 message_agent？如果有，说出你能联系到哪些队友（名字或 handle）。
```

它应当能列出全部队友的 `@handle` 与职责。这一步比读配置可靠——配置对不代表工具真的注入了会话。

## 投递与回信是自动的

`message_agent` 在本地投递时会自己起一个后台进程（`bots/dm_delivery.py`）：

```
hermes -p <目标> chat --in ~ -c "Bot Chat" --create-if-missing -Q --query-file <tmp>
```

对方跑完的**完成通知就是回信**，会唤醒发送方。所以：

- 发完就结束这一轮，不要轮询、不要 `sleep` 等。
- 回信格式是「Message from 🤖 <名字> (@handle)」。
- 不要为了礼貌回一句「收到」——两个机器人会来回客套烧钱。没有实质内容就输出 `[SILENT]`。

**只当通知发 vs 要回复**：`expecting` 参数决定对方要不要回。不传 `expecting` 时对方会把回信标成 `[no reply needed]`。要验证完整往返，必须带 `expecting` 让它真回一次；只测「发出去」会得到假阳性。

## 从外部驱动某个机器人（调试/验收用）

```bash
hermes -p <profile> chat --in "<项目目录>" -c "Bot Chat" -Q -q "<指令>"
```

长任务放后台 + `notify_on_complete`，前台容易顶到单次超时。

### 指令里有反引号就改用 `--query-file`

`-q` 把指令当命令行字符串传，指令里一出现反引号（写代码块围栏 ` ``` `、行内代码、V8 里的模板片段）bash 会当成命令替换符，报 `unexpected EOF while looking for matching \``，整个进程 exit 2，指令根本没送到机器人手里。

不要试着转义——改走文件：

```bash
# 先用 write_file 把指令写成 UTF-8 纯文本
hermes -p <profile> chat --in "<项目目录>" -c "Bot Chat" -Q --query-file "<绝对路径>.txt"
```

长指令（带违规清单、逐条要求、不改范围）一律走 `--query-file`，不仅避开 shell 元字符，还避免多层引号嵌套把自己绕进去。写文件时用绝对路径，不要用 `$TMPDIR` 下的裸 `/tmp`——native 程序不认 MSYS 路径。

## 三种形态选哪一个

| 形态 | 通道 | 能来回讨论 | 主人看得见 | 适用 |
|---|---|---|---|---|
| 一次性调用 | `hermes -p x -z "..."` | ❌ | ❌ | 批处理、验收、跑一道题 |
| 点对点私聊 | `message_agent` | ✅ | ❌（只有收发双方） | 总包派活、逐棒复核 |
| **群聊房间** | `groups.send` / Room | ✅ | ✅（全体成员同一聊天框） | 主人说「可视化」「互相看得见」「像群聊」时 |

主人说「我要他们互相发消息的那种，可视化的，在聊天框里互相发，最远能去另一个聊天框发」时，他要的是 **Room**，不是把 `message_agent` 用得更花。`message_agent` 是私信：只有收发两个人知道，主人不在里面，也没有一条共同的对话线。

## Room（群聊房间）

### 先查本机已有的房间，不要凭空建

Room 存在 `state.db` 的 `hosted_rooms` 表，**在发起方那个 profile 的库里**（谁建的在谁那儿）。会话行标题是 `Group: <room_id>`，`hidden=1`——所以它不会出现在普通会话列表里，靠标题搜 `Group:` 就能找到。

```python
import sqlite3
c = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=5)
for row in c.execute("select room_id,name,members_json,created_at from hosted_rooms"):
    print(row)
print("events:", c.execute("select count(*) from hosted_room_events").fetchone()[0])
```

成员结构长这样（`members_json` 一列存全部成员）：

```json
[{"display_name": "Zero", "handle": "zero", "member_id": "zero",
  "profile": "zero", "target": {"kind": "local", "profile": "zero"}},
 {"display_name": "Hermes", "handle": "hermes", "member_id": "default",
  "profile": "default", "target": {"kind": "local", "profile": "default"}}]
```

`member_id` 不等于 `profile`（Hermes 的 profile 是 `default`，member_id 是 `default` 但 handle 是 `hermes`），照抄一份能用的成员行再改，别自己拼。

### 表与接口

- `hosted_rooms`：`room_id / name / members_json / authority_gateway_id / authority_epoch / next_seq / event_bytes / revision / created_at / updated_at / disbanded_at`
- `hosted_room_events`：`room_id / seq / event_id / kind / actor_json / authority_epoch / payload_json / created_at`（单调递增的日志，Room 的「聊天记录」就是它）
- 还有 `hosted_room_links`（跨机 peer 的授权链接）、`hosted_room_remote_runs`（远端成员每次执行落在哪个会话）、`hosted_room_retired_ids` 等配套表；同机协作只碰前两张。

网关方法（`gateway/session_group_controls.py`，权限各不相同）：

| 方法 | 参数 | 权限 |
|---|---|---|
| `groups.capabilities` | — | read |
| `groups.list` | `limit/offset/include_disbanded` | read |
| `groups.state` | `room_id` | read |
| `groups.log` | `room_id/since_seq/limit` | read |
| `groups.create` | `room_id/name/members` | control |
| `groups.rename` | `room_id/event_id/name` | control |
| `groups.context` | `room_id/purpose/notes/routing/lead_member_id` | control |
| `groups.send` | `room_id/event_id/payload` | submit |
| `groups.disband` | `room_id/cancel_id` | control |
| `groups.continue/stop/retry/discard` | `room_id/...` | control |
| `groups.approve` | `room_id/member_id/task_id/choice` | approve |
| `profiles.list` | `include_sessions` | read |

`groups.capabilities` 会返回 `seatable_profiles`——建房间前先问它「这一台现在能把哪些档案排进去」，比拿 `profiles/` 目录自己猜准。

### 群聊在界面上属于建它的那个档案，主人看不到时先查这一点

`hosted_rooms` 写在建房间那个 profile 的 `state.db` 里（用 host ticket 建就是 `default`），会话行 `title='Group: <room_id>'`、`hidden=1`。于是：

- 主人只在**那个档案**的对话列表里能看到它。他左侧选中的是某个设计师时，那里没有群聊——这不是群没建成。回答前先确认他当前选中的是哪个 agent，直接说「左侧点 <档案名>，上面就有群聊分组」。
- `hidden=1` 不会挡住界面显示（群聊走单独的 roster），但会挡住普通会话列表和标题搜索，别拿 `select ... where hidden=0` 判断房间是否存在。
- **`groups.list` 是按 actor 授权的**：用别的档案的 ticket 去问，返回的是空列表而不是报错。**「列表为空」不等于「房间不存在」**——要确认存在性，直接只读打开发起方那个 `state.db` 查 `hosted_rooms`。

### 改成员用 `groups.members.update`，不要解散重建

主人说「某人不要进去」「只留这几个人」时，重建房间会丢掉共享聊天记录。改法：先 `groups.state` 拿当前 `revision`，再提交新成员表：

```python
await call("groups.members.update", {"room_id": rid, "event_id": uuid4().hex,
                                     "expected_revision": room["revision"], "members": [...]})
```

`expected_revision` 过期就重新读一次，不要盲重试。改完 `groups.log` 里会多一条 `room.members_changed`，用 `groups.state` 回读成员表确认人数与 handle。

**只能改空闲的房间**：有回合在跑时先等它 settle（`groups.state` 的 `working` 为 false），或 `groups.stop` 停掉；硬改会被拒。

### 前提：网关必须跑着，端口要问出来不要猜

Room 是网关的 hosted 服务，不是纯本地文件。**网关端口是动态的，不要猜 `8642`**（那是旧默认值，实测经常是别的端口）：

```bash
hermes gateway attach --json
# → {"state":"ready","url":"ws://127.0.0.1:<port>/api/ws","protocols":[...],"ticket":"..."}
```

`state` 不是 `ready` 就是桌面端/网关没起，此时建不了，别写一堆代码然后卡在最后一步。

### 建房间：ticket 的作用域决定能不能排进队友

`groups.*` 走 `/api/ws` 的 JSON-RPC（`{"jsonrpc":"2.0","id":...,"method":...,"params":...}`，WebSocket 子协议带 `hermes-gateway-ticket.<ticket>`）。**成败全在 ticket 的作用域：**

- `hermes gateway attach --json` 给的是 **profile 绑定** ticket。拿它调 `groups.capabilities`，`seatable_profiles` 只有你自己那一个，建含队友的房间会被拒（`member N profile 'x' is not local to this gateway`）；带 `profile` 参数去问别的档案则直接 `profile_mismatch`。
- 要排进别的档案，必须用 **host 作用域**的 interactive ticket：

```bash
hermes gateway tickets --serve
# stdout 第一行是 hello（含 endpoint），之后每写一行请求就回一行：
{"id":1,"purpose":"interactive"}
# → {"ok":true,"ticket":"...","expires_in":30}
```

`interactive` 不接受 `profile` 字段（传了报 `invalid_request`），它天生覆盖本机全部档案。用这张 ticket 连上去，`groups.capabilities` 就会列出全部 `seatable_profiles`。

**脚本需要 WS 客户端，先探哪个解释器装了再写代码**：本机可能同时有多个 python，Hermes 自带的那个未必带 `websockets`。先并行试 `python -c "import websockets; print(websockets.__version__)"` 找出能用的那个（常见是 retoolkit/winpython 那个），再用它跑脚本；一上手就写长脚本，很容易白跑几轮才发现是 import 失败。

建房间（`members` 每项必填 `member_id`/`profile`/`handle`，`display_name` 可选）：

```python
await call("groups.create", {"room_id": "manju-team", "name": "漫剧团队", "members": [
  {"member_id":"default","profile":"default","handle":"hermes","display_name":"Hermes"},
  {"member_id":"comic-director","profile":"comic-director","handle":"comic-director","display_name":"漫剧导演"},
]})
```

成员 2–6 个，handle 不能是 `all`/`everyone`，`member_id`、`handle`、`target` 三者都要唯一。

### 四个必踩的参数坑

- **`groups.send` 前必须按 profile 核对 `groups.list` 与活跃 `room_id`**。不同 profile（如 `default` 与某个子机器人）下可以存在同名群聊，各自落在独立的 `state.db`；沿用旧 `room_id` 往子机器人名下发消息会让主人在 `default` 侧栏打开的同名群一直显示空白。发前先查主人所在 profile 的 `groups.list`，确认发往其正在看的 `room_id`。
- **`groups.context` 的 `routing` 是枚举 `everyone|lead|auto`，不是自由文本。** 塞一句中文说明会整条 `invalid_params`；purpose/notes 才是写说明的地方。
- **`groups.send` 的 `payload` 只收 `{"thread_id": "<id>", "text": "<正文>"}`**（可选 `attachments`），缺 `thread_id` 直接 `invalid_params`。actor 由服务端定，别自己塞。
- **`routing: "lead"` 只唤醒领队**，其余成员静默——`groups.log` 里只有 lead 一条 `message.member`，随后 `room.activity` 标 `silent_round`。要全员开口就用 `routing: "everyone"`（默认），或正文里 `@all`。**验收「群聊通不通」必须让每个人都真回一句**，只看到领队回复不等于房间是通的。
- **每发一条群消息就是给全体成员各开一轮真实推理**：验收语里必须自带硬约束（「只回一句」「不要读原文」「不要写文件」「不要开工」），否则它们会当成正式派活直接干起来，额度当场烧掉。验证连通只需一轮 `@all 每人回一句「<名字> 在线」`。
- **`turn.settled` 的 `passed: false` 是常态**，那表示这一轮没有「通过」语义，不是失败；判断成功看有没有对应 `message.member` 和正文。

### 群聊会话自己也带 cwd

Room 在每个成员的库里落一行 `title='Group: <room_id>'`、`hidden=1` 的会话，**它有独立的 `sessions.cwd`**。换项目目录时这一条也要一起改，否则群里干活仍然落在旧目录。

### 建之前必须问主人

Room 一旦跑起来，多个机器人会**互相唤醒、自己接着聊**，额度烧得比私聊快得多。所以建房间、加哪些成员，都要主人点头——默认给「判断密度高、需要讨论」的岗（导演/编剧/分镜），纯执行岗（人物/场景）留在私聊派活就够了。问的时候把这两句说清：进几个、他桌面端是否开着（网关得活着）。

## 跨档案读聊天记录

主人问「为什么你看不到别的 bot 的聊天记录」不是权限问题——每个 profile 一个独立 `state.db`，会话物理上就分家。要核查别处说了什么，只读打开那个库（**`mode=ro`，不要写**）：

```python
import sqlite3
c = sqlite3.connect(f"file:{profile_dir}/state.db?mode=ro", uri=True, timeout=5)
# 会话总览：title 为 None 的是 hermes -p x -z 一次性跑出来的，Bot Chat 与 GUI 会话有标题
c.execute("select id,title,started_at,(select count(*) from messages m where m.session_id=s.id) from sessions s order by started_at desc limit 10")
```

坑：`messages` 表**没有 `created_at`**，时间列叫 `timestamp`（浮点秒）；排序用 `timestamp` 而不是自己猜列名。

同一个档案内部也不共享上下文：GUI 会话、`Bot Chat` 会话、一次性会话三者各说各的，只有 `MEMORY.md` 跨会话。所以**定调结论必须落盘到共享文件**（定调卡、台账、`00_协作区/`），不能靠「他刚才在另一个框里说过」。

## 实测坑


- **先跑通再谈流水线**：主人抱怨「不能互相交流」时，先花五分钟验证双向收发（A→B 收到原文、B→A 收到回信），再动编排。直接写 CLI 串行脚本能「跑通」，但拿不到来回讨论——而主人要的往往正是讨论。
- **别把 `hermes -p x -z` 当成等价替代**：它能派活、能拿结果，但对方问不了、答不了，一次性的。串行脚本适合「不需要回话的批处理」，不适合「要商量」的协作。
- **验收看原文，不看「已入队」**：「已通过 message_agent 发送（已入队）」只证明发出去了。让收件人把收到的原文念出来，才算送达。
- **一个角色一个 Bot Chat 会话，不要共用**：会话标题相同但 profile 不同，是各自的会话；共用会导致上下文串味。
- **无人值守回合（后台进程通知触发的那一轮）会拦 `execute_code` 和 `python -c`**：改配置、写记忆这类事要么在主人当轮在场时做，要么改用 `patch` / `write_file` 逐个文件改。
