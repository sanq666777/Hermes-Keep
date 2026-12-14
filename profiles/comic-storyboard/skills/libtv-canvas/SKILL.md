---
name: libtv-canvas
description: "Use to push finished V8 shots into a LibTV canvas: create nodes, fill prompts, set model/ratio/duration, never generate."
version: 1.0.0
author: Zero
metadata:
  hermes:
    tags: ["LibTV", "画布", "节点", "出片参数"]
---

## 硬边界（先看这条）
**只建画布、建节点、填提示词、选参数。绝不点生成。**
生成由主人在画布上自己确认后点。这条没有例外，主人没明确说"可以生成"就不许跑 `--run`。

## 固定参数（主人已定）
| 项 | 值 |
|---|---|
| 模型 | `Seedance 2.0 Fast VIP`（modelKey `star-video2-fast`） |
| 清晰度 | `480p` |
| 比例 | `16:9`（默认；要改先问主人） |
| 时长 | 按分镜实际秒数，单节点 4–15 秒，超了拆节点 |
| 音轨 | `off` |

## 执行流程
1. **登录态检查**：`libtv status` 看 `savedAt`；再跑 `libtv account info`，返回 401 就是过期，请主人跑 `libtv login web`。
2. **建画布**：`libtv project create "<剧名>-EP01" -d "<简介>"`，记下返回的 `uuid`。**不碰主人已有画布。**
3. **传参考图**（有人物/场景定稿图时）：`libtv upload "<角色名>" -p <uuid> -f "<本地png路径>"`。
4. **建视频节点**（每个 15 秒编号一个节点）：
   ```bash
   libtv node create "S01-场次名" -t video -p <uuid> \
     -s "model=Seedance 2.0 Fast VIP" \
     -s "ratio=16:9" -s "duration=<秒>" -s "resolution=480p" -s "enableSound=off" \
     --prompt "<V8 第三部分完整提示词，一字不改>"
   ```
5. **挂参考图**：追加 `-s "modeType=image2video" --left "<参考图节点名>"`。**必须同时加 modeType**，否则报「已连接媒体输入，无法使用纯文生视频」。
6. **核对**：`libtv node "<节点名>" -p <uuid>` 读回，逐项确认 model / resolution / ratio / duration / prompt 都对。
7. **交付**：把画布链接和节点清单交给主人，注明"参数已设好，等你检查后点生成"。

## 常见错误
- `model` 只接受 modelName（`Seedance 2.0 Fast VIP`），传 modelKey 会报错。
- `-u` 写节点本体（rows/content），`-s` 写生成参数，两者不能混。
- CLI **没有 project delete**，测试画布只能改名标记，交主人手动删。
- 时长上限 15 秒，`duration` 超过会被拒或截断，超长必须拆节点。
