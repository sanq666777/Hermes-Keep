# 外部短剧/漫剧 skill 仓库：实测结论

对比评估的通用步骤见 SKILL.md「零之二」。这里只记已经跑过、可以直接引用的事实，省得下次重新验。

## eternityspring/shuohao-skills（AI 短剧制作 skill 集合）

- Apache-2.0，7 个自包含 skill：novel-outline（改编大纲）→ novel-characters（角色设定）／novel-art（场景+道具）／novel-script（剧本）→ novel-staging（开场站位）→ novel-storyboard（分镜）；另加 character-refs（角色参考图，可独立用）。
- 形态：每个 skill 一个 `SKILL.md` + `scripts/<name>.mjs`（零依赖、只用 Node 标准库）+ `references/` + `examples/`，中间产物是 JSON，配 `validate` / `render` / `seed` 子命令；README 承诺每个 skill 都有 `scripts/selftest.mjs` 且不调模型。
- **本机实测（Windows + Node 26）**：`for f in skills/*/scripts/selftest.mjs; do node "$f"; done` → 7 个 skill 共 1559 项断言全过。README 自称只在 macOS + Node 24 验过，实际跨平台没问题，可以放心引用它当工具。
- 代码干净度：脚本里没有遥测、没有硬编码赞助商端点（只有 character-refs 里可选的自定义出图命令 / `api.openai.com`）。赞助商（APIMart、秘塔 MiniMax H3）、付费社群、作者自家付费工作台 Reelbench Studio 都只在 README 和 assets 里。
- 质量门数量（全是脚本确定性检查）：大纲 14、角色 10、美术 10、剧本 10、站位 8、分镜 18。
- 目标平台提示词：MiniMax H3（I2VA 结构）和 Seedance，段 ≤15 秒、切 2–5 秒；`export` 出「每段提示词 + 分镜图清单」的投产包。不出口型、不出视频、不剪辑。
- 值得吸收的**只有一条：机器验证的形态**——单条命令、退出码非零即不通过、失败点名到具体镜号、验证器自带 selftest 防验证器本身坏掉。节拍认领、台词秒数对账是它的具体实现，可借机制，但提示词语法不借。我们已有半套：`check_script.py`、`check_assets.py` 是真脚本；分镜硬检只是 `references/storyboard-audit-script.md` 里的代码片段，靠人每次贴进 execute_code，等于没有闸门。
- **站位层不是我们的缺口**（不要重复这个误判）：V8 已有 `角色站位[真实位置]` + `继承状态` + 电影级运镜与转场模块，跨编号衔接靠这套写死。novel-staging 唯一值得看的是「可拖动的俯视平面」这个交互形态，不是规则。
- 抄过来是倒退的部分：H3/Seedance 官方提示词结构和韵皓-V8 + LibTV 画布是两套语法，换等于重写母本；它的 character-refs 走「正面全身锚点 → 其它角度只参考锚点」的多张图路线，我们已跑通 2×2 四宫格 + 谷歌订阅出图，换过去成本高且有已沉淀的错题护着；它把对白/声景/配乐都塞进视频提示词，我们是干声进模型，BGM/字幕/duck 由主人自己在剪映里做——剪辑不在我们的工序里。
