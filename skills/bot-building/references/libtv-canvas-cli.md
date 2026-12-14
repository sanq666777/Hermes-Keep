# LibTV 画布 CLI 操作手册

`libtv` 是 liblib.tv 画布的命令行。层级：`workspace`(项目) → `project`(画布) → `group`(分组) → `node`(节点)。当前目录的绑定写在 `.libtv/project.json`。

## 0. 先确认登录态

```bash
libtv status              # loggedIn: true 不代表能用
libtv account info        # 401 未登录 = token 失效
```

凭据在 `C:\Users\<user>\.libtv\credentials.json`，看 `savedAt` 判断新鲜度。

**重新登录**（必须后台起，不能前台等）：

```bash
libtv login web
```

它会打印一条 `https://www.liblib.tv/zh?callback_url=http://127.0.0.1:<端口>/callback`，然后阻塞等本机回调。
- **回调端口每次不同**，不要把旧链接给主人。
- 主人点开登录成功后，进程自己打印「登录成功，凭据已保存」并 exit 0，不需要 kill。
- 前台跑会占住终端直到超时；用后台进程 + 完成通知。

## 1. 建画布

```bash
libtv project create "<剧名>-EP01" -d "<简介>"
# → { projectMeta: { uuid, name, ... } }
```

其他：`project list`、`project update <uuid> --name "..."`、`project use <uuid>`（绑定当前目录）。

**CLI 没有 `project delete`**（`--help` 里只有 create/list/update/use/unuse）。一次性测试画布用完只能：删光节点 → `project update --name "可手动删"` → 告诉主人手动清。不要自己去猜接口删。

## 2. 传参考图

```bash
libtv upload "<角色名>" -p <uuid> --resource "D:/path/to/portrait.png"
# → { nodeKey: "i-xxxxxxxx" }
```

`-t` 可选，省略时按扩展名推断（图片/视频/音频）。`--x/--y` 设画布坐标。

## 3. 建视频节点

```bash
libtv node create "S01-场次名" -t video -p <uuid> \
  -s "model=<modelName>" \
  -s "ratio=16:9" \
  -s "duration=15" \
  -s "resolution=480p" \
  -s "enableSound=off" \
  --prompt "<完整分镜提示词>"
```

返回的 `data.params` 结构：

```
params.prompt
params.model          ← 写入 modelName，读回可能是 modelKey
params.modeType       ← text2video / image2video，默认 text2video
params.count          ← 1/2/4
params.imageList / videoList / audioList   ← 已连的参考素材
params.settings.ratio / resolution / duration / enableSound / enablePortraitCheck
params.advancedSettings.search_enabled / autoCompliance
```

**`model` 只接受 modelName**（如 `Seedance 2.0 Fast VIP`），传 modelKey（`star-video2-fast`）会报错。

**`-s` 和 `-u` 不能混**：`-s 键=值` 写生成参数（进 `params.settings`），`-u 键=值` 改节点本体（`content`、`rows`、`name`）。

## 4. 挂参考图（必须声明模式）

```bash
libtv node create "S02-带参考" -t video -p <uuid> \
  -s "model=..." -s "modeType=image2video" \
  --prompt "..." --left "<参考图节点名>"
```

只加 `--left` 不加 `modeType` 会报：

```
校验失败:
  - 已连接媒体输入，无法使用纯文生视频
```

连边选项：`--left` / `--left-add`（追加而不是替换）/ `--left-rm <nodeId>`（移除单条边，名字不是 add 的反义词）。

### 4.1 连了线 ≠ 模型认得图：提示词内必须写 `{{Node <id>}}`

这是最容易漏、也最难自查的一步。`--left-add` 只把图挂进 `params.imageList`、在画布上画一条边，**提示词里没有对应引用时，模型根本不知道哪张图是哪个角色、哪个场景**。一个节点挂 5 张图却 0 处引用，等于把 5 张无关图一起丢进去让它猜。

正确写法是把节点 ID 内联到提示词里对应那一行：

```
【场景与连续状态】
{{Node i-XeoUnDXw5W}} 场景：九霄山脉外围水潭·外·晴昼…
{{Node i-1FGypCOAAl}} 场景：寒潭水下干燥地下洞府·内·明石常亮…

【出场人物】
{{Node i-2D7Yxgz66N}} 楚天阳：参考第二部分角色3设定｜开镜在场…
{{Node i-ViolMjiv3d}} 龙渊（白霜冰蛇·10米）：参考第二部分角色1设定…
```

规则：场景行前缀贴场景图引用，出场人物每行前缀贴对应角色图引用。

**验收方式是集合相等，不是数量相等**：读回节点后取 `imageList[].nodeId` 的集合，与提示词里 `re.findall(r"\{\{Node (i-[\w]+)\}\}")` 的集合做 `==` 比对。多一个（连了没引用）少一个（引用了没连）都算错。数量碰巧相同不代表对上了。可复用 `libtv-video-nodes/scripts/verify_nodes.py`。

### 4.2 挂几张图由「用途：」行决定，不由出场人物猜

分镜第二部分每条资产都有「用途：用于视频编号XX」，那是唯一权威映射。两条额外约束：

- **场景图数量必须等于该编号的 `场景：` 行数**。多场景编号写成 `场景A｜镜头XX—XX` / `场景B｜…`，就有几个 `场景：` 行。挂多了模型会拿错图当主场景。
- **群像版场景图不进视频参考**。群像版是给群像镜头单独用的场景资产；分镜里没有对应块时挂上它，模型会把它当主场景用。没有匹配块就不挂，需要时 `--left-rm` 摘掉。

## 5. 建脚本节点（分镜表）

```bash
libtv node create "分镜表" -t script -p <uuid>
libtv node "分镜表" -p <uuid> -u 'rows=[{"shot":"S01","content":"...","duration":12}]'
```

`rows` 是自由结构 JSON 数组，`viewMode: table` 时在画布上渲染成表格。

## 6. 建完必须读回核对

```bash
libtv node "<节点名>" -p <uuid>
```

逐项确认 `model` / `settings.resolution` / `settings.ratio` / `settings.duration` / `prompt` 与要求一致。**创建成功的返回不等于参数正确**——CLI 会静默用默认值填没传的项（`resolution` 默认 `720p`、`enableSound` 默认 `on`、`count` 默认 `1`），漏传一个 `-s` 就悄悄跑偏。

## 7. 删节点

```bash
libtv node delete "<节点名>" -p <uuid>
# → { mode: "delete", deletedNodeKey, deletedConnectionCount, ... }
```

传节点名，不是 nodeKey。删节点会连带删掉它的连线（返回里报 `deletedConnectionCount`）。

## 8. 模型查询

```bash
libtv model search "<关键词>"        # → [{ modelKey, modelName, supportModality }]
libtv model "<modelName>"            # → 参数 schema（默认值 + 枚举）
```

示例（Seedance 2.0 Fast VIP）：`ratio` 默认 16:9，枚举 `[adaptive,16:9,9:16,4:3,1:1,3:4,21:9]`；`duration` 默认 5，min 4 / max 15 / step 1；`resolution` 默认 720p，枚举 `[480p,720p]`；`enableSound` on/off；`count` `[1,2,4]`。

## 执行注意

- 用 CLI 自带的子命令做验证，不要临时写 `python - <<'PY'` heredoc 去调接口：无人值守回合（例如由后台进程通知触发的那一轮）会因「危险命令无法批准」被直接拦掉，白跑一轮。
- 主人正在用的画布一律不动。测试只用新建的一次性画布。
