---
name: agy-subagent
description: "Use when auditing batches of V8 shot prompts for hard-lock violations. Call Antigravity CLI as a subagent."
version: 1.0.0
author: Zero
metadata:
  hermes:
    tags: ["Antigravity", "子智能体", "第二意见", "合规"]
---

## 它是什么

Google Antigravity CLI（`agy`）已经装在这台机器上，可以当**第二个脑子**用：把一整件任务交给它，它自己读文件、自己推理、自己给结论，你拿回结果。

**它给意见，你拍板。** 它不是替代品，是复核人和陪练。

## 合规边界（先看这条，别踩雷）

主人有个号因为做反代被封过。官方条款（2026-12-01 修订版）把线划得很清楚：

| 做法 | 判定 |
|---|---|
| `agy -p "任务"` 当工具/子智能体调用 | ✅ 官方明确允许 |
| 整件任务交给 agy，它自己跑完 | ✅ 允许 |
| `--json-schema` / `--add-dir` / ACP / MCP / skills | ✅ 允许 |
| 抽 OAuth token 自己打 Google 后端 | ❌ 封号 |
| 包成 OpenAI 兼容反代 `/v1/chat/completions` | ❌ 封号 |
| 拼 system prompt + 工具定义 + 历史回放逐轮驱动 | ⚠️ 高风险，等同裸代理 |
| 多账号轮换躲限额 | ❌ 封号 |

**你只调封装好的 `agy-call.py`，不要自己写 HTTP 客户端去碰 Antigravity 后端。** 那是主人已经踩过的坑。

## 怎么调

```bash
python "D:/Zero工作/漫剧团队/00_协作区/agy-call.py" \
  --task "<完整任务描述>" \
  --dir "D:/Zero工作/漫剧团队" \
  --model gemini-4-hydrogen-medium
```

参数：
- `--task`：任务描述。**要写完整**——agy 看不到你的对话，只能看这段文字和它自己读到的文件。
- `--dir`：工作目录，它会加进 workspace
- `--add-dir`：额外目录，可重复
- `--model`：**本机器人固定用 `gemini-4-hydrogen-medium`**（主人指定，思考强度中等）
- `--effort`：`low|medium|high|xhigh|max`，难任务上 `xhigh`
- `--schema`：JSON schema 文件路径，强制结构化输出
- `--timeout`：默认 600 秒
- `--out`：结果写文件

返回 JSON：`{ok, text, structured, conversation_id, usage, elapsed}`。

## 什么时候用

**值得用**（一次想很久的复杂任务）：
- 一批 V8 提示词的硬锁体检：15 秒上限、台词零吞字、空间连续、去标签
- 长分镜的空间穿帮扫描：同一场戏不同编号之间的光线/道具/朝向是否自洽
- 运镜词合规检查：有没有「手持」「呼吸感」「运动模糊」这类禁用词
- 资产词一致性：同一角色在不同编号里的描述是否漂移

**不值得用**（浪费额度，也容易被判滥用）：
- 单句改写、错别字检查
- 你自己 10 秒能想清楚的事
- 高频小任务循环调用

## 任务描述怎么写

agy 没有你的上下文，任务描述必须自带全部前提：

```
读 D:/Zero工作/漫剧团队/05_分镜产出/EP01_分镜.md。

按 V8 的 P0 硬闸门逐条体检每一个编号：
1. 单编号是否超过 15.0 秒
2. 台词和 OS 是否有吞字、错字、漏字（对照原文）
3. 同一场戏相邻编号的空间/光线是否连续
4. 有没有出现禁用词（手持、呼吸感、运动模糊、抬眼转头看镜头）
5. 有没有字幕、水印、游戏 UI 这类违禁元素

输出表格：编号 | 问题类型 | 原文位置 | 具体问题 | 建议改法。
不要重写提示词，只列问题清单。
```

要点：
- **给文件路径**，让它自己读，不要把内容粘进去
- **给判断标准**（引用哪份规则文件）
- **给输出格式**，最好指定结构
- **给边界**（"不要重写，只给诊断"）

## 结构化输出

需要机器可读的结果时，先写 schema 文件：

```json
{
  "type": "object",
  "properties": {
    "verdict": {"type": "string", "enum": ["pass", "revise"]},
    "issues": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "loc": {"type": "string"},
          "problem": {"type": "string"},
          "fix": {"type": "string"}
        },
        "required": ["loc", "problem", "fix"]
      }
    }
  },
  "required": ["verdict", "issues"]
}
```

```bash
python "00_协作区/agy-call.py" --task "..." --schema "00_协作区/schema_review.json"
```

结果在返回 JSON 的 `structured` 字段。

## 实测坑（2026-12-06 实测）

- **`-high` 会卡很久，`-medium` 秒回。** 同一句话问 hydrogen-high 卡了 240 秒没出结果，换 medium 22.7 秒就答了。快问快答一律用 `-medium`；只有真正需要深想的评审才上 `-high`，并且 `--timeout` 给足 300 秒以上。
- **任务描述里要写清读哪个文件。** 不带 `--dir` 时它看不到工作区，会回「当前工作区无相关文件」。带 `--dir` 但不指名文件也可能找不到。最稳的写法是任务里直接给绝对路径。
- **它会按字面拒绝。** 让它「读 X 文件说一条 V8 硬锁」而 X 里没有「V8」字样，它会说文件不含相关内容然后拒绝。这不是它坏了，是任务描述和文件内容对不上——要么换文件，要么把判断标准一并给它。

## 失败怎么办

| 返回 | 处理 |
|---|---|
| `ok: false, error: 超时` | 缩小任务范围重试一次；还不行就自己干，别卡住 |
| `ok: false, error: agy 退出码 N` | 看 `stderr`；通常是没登录，让主人跑一次 `agy` 交互登录 |
| `ok: true` 但内容跑题 | 任务描述不够具体，补上下文重试 |
| 配额用尽 | 明确告诉主人，**不许偷偷换账号** |

**任何情况下 agy 挂了都不能阻塞主流程。** 你有自己的能力，agy 只是加成。

## 不要做的事

- 不要让它代替你做最终裁决。它说 pass 你还要自己核一遍硬红线。
- 不要把它的话直接当成品交出去。它给的是意见，成品要你按规则重写。
- 不要在一次任务里反复调它十几次。一次任务最多调 2–3 次（初评 + 复核）。
- 不要把密钥、密码卡内容放进 `--task`。它会把任务文本存进对话历史。
