# dsh-pixel-office

DeepSeek Harness（DSH）原生双半插件：一个 **像素办公室** 主面板 + 一个轻量团队调度层。

主管（当前会话的 Boss）用工具派出可续聊的子智能体（Researcher / Analyst / Writer…），每个成员在 Canvas 2D 像素办公室里有一个工位与像素小人，实时显示 `working / thinking / idle / blocked / error / done` 状态。面板从左侧菜单的「像素办公室」图标打开（和「记忆系统」同一机制：`sidebar.panellist` 入口 + `main` 面板），面板左上角「‹ 返回会话」回到对话。面板内容是：**左侧办公室场景**（主管办公室 / 会议桌 / 开放工位 / 茶水间）+ **底部成员卡与「+ 添加成员」** + **右侧 Command Center**（活动 / 终端 / 任务 / 记忆 四个页签、统计条、当前成员摘要与操作、QUEUE 输入框）。点击小人或成员卡可看摘要、发消息插话、中断、打开对应 DSH 会话；「+ 添加成员」会通过 Host 用运行中的 Boss root 直接 `spawn` 一个新成员；子成员的审批请求（`approval/request`）会出现在 Command Center 顶部，可直接「允许一次 / 拒绝」，也可交给 DSH 原生审批；QUEUE 支持给 Boss 排队（`agent.followup`）或给成员排队，并在任务页签里看到队列态。记忆层复用 `dsh-mnemon`：只读展示共享记忆摘要，任务交接返回 `memoryAnchor` 让 Boss 在轮内用 `mnemon_remember` 落锚点。

不依赖 `dsh-agent-teams`，不移植 Electron / node-pty / hive 文件邮箱；子会话就是 DSH 自己的 subagent 会话。

## 安装

从 GitHub 源安装（推荐）：

```sh
dsh plugin --profile web add github:wzwei1990/dsh-pixel-office
```

或在 DSH 的「插件 / Plugins」页用插件源 `github:wzwei1990/dsh-pixel-office` 添加，安装后重启/刷新 DSH。无第三方依赖、无构建步骤。

安装后：`team_spawn_agent` 等工具会出现在 Agent 的工具列表里；网页端**左侧菜单**出现「像素办公室」图标（order 35，在「记忆系统」旁边），点开即进入办公室面板，点「‹ 返回会话」回到对话。

## 使用方法

1. **打开面板**：左侧菜单点击「像素办公室」（图标：像素办公室平面图）。进入后面板占满中间主区域；左上角「‹ 返回会话」回到聊天。侧栏按钮由 DSH 负责切换，当前面板在侧栏高亮。
2. **开箱自动招人 + 模型按任务换队**：默认 `teamPreset: auto`。新会话第一次打开面板（或首次用 `team_*` 工具）时**自动招好默认成员 Researcher / Analyst / Writer**，打开面板就能看到三人在工位待命；之后 Boss 根据任务类型调用 `team_setup(preset)` 可换队：`software`（Engineer / Reviewer / Tester）、`content`（Researcher / Writer / Editor）、`knowledge`（Researcher / Analyst / Writer），或传 `members` 自定义名册——换队会替换掉「自动/ setup 招来且不在新名单里」的成员，**手工招的成员保留**；也可以直接把活派给某个角色（`team_assign_task({ agentId: "Engineer", task: "…" })`），该角色不存在时按需招聘。同角色已存在会复用（`team_spawn_agent` 返回 `reused: true` 并唤醒派活），不会重复招；解雇后不会自动补回。**每位成员会自动获得一个人性化昵称**（Boss 默认「明远」；新增时可在面板「昵称」或 `team_spawn_agent / team_setup` 的 `nickname` 字段自定义；技术名 `name` 保持不变）。想固定成配置名单：`teamPreset: knowledge|software|content` 或 `defaultMembers: [{role, name?, nickname?, prompt?, model?}]`；`teamPreset: none` / `defaultMembers: []` 关闭自动招人（`team_setup` 仍可由 Boss 调用）。
3. **派活 / 插话 / 中断**：
   - 聊天里让 Boss 调 `team_assign_task(agentId, task, dependsOn?)`、`team_send_message(to, content)`、`team_interrupt(agentId)`、`team_get_status()`；`agentId` 可用 agentId、成员名或角色名。
   - 面板里点小人或底部成员卡选中成员，右侧详情区可直接发消息（Enter 或「发送」）或「中断」；「打开会话」用 `uiWorkspace.openSession` 跳到该成员的 DSH 会话。
4. **看活动 / 终端 / 任务 / 记忆**：Command Center 四个页签——「活动」按时间列 tool/assistant/user/system/error；「终端」用 `$`/`>` 行样式看最近轨迹；「任务」列任务与依赖（`↳ 依赖: …`）以及 QUEUE 条目（排队中 / 已送达）；「记忆」显示该成员匹配到的 `dsh-mnemon` 共享记忆摘要（只读）。
5. **审批**：子成员触发需要审批的工具时，Command Center 顶部出现「⚠ 待审批 · 成员 · 工具」卡片，点「允许一次 / 拒绝」直接回传给该子会话（`approval/request` 的 `allowed-once / rejected`）；点「交给 DSH 原生审批」或等待超过 `approvalWaitMs`（默认 90 秒）会回退到 DSH 原生审批 UI。Boss 自己的审批始终走原生 UI。
6. **排队 QUEUE**：Command Center 底部选择目标（Boss 或某成员）、输入内容后回车/「发送 →」。给 Boss 排队走 `agent.followup`（当前轮结束后作为下一轮用户消息处理）；给成员走 `sendMessage`（运行中下一步送达 / 空闲起新回合）。任务页签里的 QUEUE 列表会显示「排队中 → 已送达」。
7. **统计与视觉**：标题栏显示各状态人数与累计 `↑ tokens ↓ tokens`、工具调用数、任务数；成员卡有昵称、角色、模型、当前工具/任务、`ctx tokens/window` 进度条与更新时间。小人走动参考 Munder Difflin：工作留工位、等待审批去等待区、协作工具 `team_*` 去会议桌；**空闲时（包括空闲的 Boss）按 8px 网格 BFS 寻路随机闲逛**（随机停顿 1–4s、每次在约 96px 内选可行走格、48px/s），闲逛 30s 后走回自己的工位休息 30s 再继续，偶尔会去茶水间待 8–14s（最多 2 人同时）；新任务到达会立即打断闲逛回工位。碰撞按人物身体尺寸留净空：桌子碰撞体积加宽并向下延伸，走道不会再压着桌面走过去；主管桌/会议桌/柜子也是实体，Boss 通过主管桌后方“起身点”进出座位。完成时冒星光。
8. **记忆摘要**：默认自动探测 `dsh-mnemon` 的共享数据目录（`MNEMON_DATA_DIR`，或 profile `cordis.patch.yml` 中 `dsh-mnemon` 的 `dataDir`），读 `runtime/memories.json` 按成员名/角色匹配最近条目；找不到时面板左下角显示 `memory · —`。
9. **自动协作 + 自动汇总（`team_run`）**：对 Boss 说「用 `team_run` 完成 X，自己拆任务并汇总」，或由 Boss 调 `team_run({ goal, tasks: [{ id, title, task, assignee, dependsOn }] })`：
   - Host 按 `dependsOn` 组成任务 DAG（校验未知依赖/环）；没有依赖的就绪任务自动派给空闲成员，同一成员一次只跑一个任务；缺失的 assignee 角色按需招聘；
   - 上游任务完成后，结果自动注入下游任务的提示词（不用 Boss 手工转交）；成员之间也可以用 `team_send_message` 直接联系对方，收件人会看到 `[来自 昵称（角色）的消息]`；
   - 全部任务完成后，自动选一个空闲成员（优先 Writer / Analyst / Editor / Reviewer…）把各任务结果写成一份中文汇总；`summarize:false` 则直接汇编原始结果；默认等待完成并在工具结果里返回 `summary`（同时写入状态与面板「任务」页签的「团队协作汇总」），`wait:false` 可后台运行、稍后用 `team_get_status` 查看。
   - **默认派活规则**：插件通过 `ctx.systemPrompt.section()` 只给根会话（Boss）追加一条系统提示（不是聊天消息，也不会注入子智能体），提醒 Boss 遇到多步骤/可拆分的任务优先用 `team_run`，不要独自全做；配置 `delegationRule: false` 可关闭。子智能体各自独立上下文：`team_run` 只把该任务直接依赖的上游任务**最终结果**（每项约 2000 字、总计约 12000 字上限）附给下游；并行兄弟任务互不可见，除非增加 `dependsOn` 或用 `team_send_message` 直接联系；不会共享完整对话/工具历史。
   - **静默待命**：自动招来的默认/预设成员首次“就位待命”结束产生的 DSH 原生完成通知由 Host 在 `agent/pre-step` 过滤掉，不会唤醒 Boss 回复“收到，Writer 已待命”；只有真正派发的任务完成通知才正常回传。

### 团队模型（多会话 / 多 Boss）

- **一个主会话 = 一个 Boss = 一个团队**。你在某个会话里让 Boss 用 `team_spawn_agent`（或面板「+ 添加成员」）**招聘**的子智能体归属这个 Boss 的团队（`teamId` = Boss 的会话 id）。一个项目工作区可以开多个会话，因此可以有多个 Boss，彼此是独立团队。
- **团队成员是持久名册，不是每轮的一次性执行**：`team_spawn_agent` / 「+ 添加成员」= 招一个可续聊成员（`spawn` provider 的 continuable 子会话，记录带 `hired: true`）；它做完一轮任务只是回到「空闲」，不会死，之后 `team_assign_task` / `team_send_message` 会唤醒同一个成员继续干，座位与记忆保留。**内置 `subagent` / 一次性子任务不进入名册**（不在办公室显示、不计入成员数）；旧状态文件里遗留的非 `hired` 子 Agent 加载时会被清掉。不再需要的成员用 Boss 的 `team_remove_agent(agentId)` 或面板详情里的「移除成员」解雇：从办公室与名册移除并释放其 activation，**不删除 DSH 会话日志**。
- 面板**按团队分组，只显示当前选中的团队**：打开面板时**自动跟随你当前所在的会话**（`uiSession.adapter.current`）——当前会话是某团队的 Boss 就显示那个团队；看其他团队用右上角团队下拉，按「工作区目录名 · Boss 会话首条用户消息摘要 · 成员数」区分（Boss 都叫 `Boss`，靠标题/工作区分辨；真正的身份是会话 id）。手动切换会被记住直到当前会话变化。成员卡、办公室小人、待审批、任务、QUEUE 与命令都只作用于所选团队。
- **`+ 添加成员` 绑定当前所选团队**：请求带 `teamId`，只在该团队的 Boss 会话处于 live 状态时生效；若该会话不在运行中会返回 `team-not-live`（先在那个会话里发条消息唤醒），不会借用别的团队的 Boss。
- 默认 `auto`：先自动招默认知识三人组保证可见，Boss 可用 `team_setup` 按任务换队（替换自动招来的、保留手工招的）或按需招聘；想固定成配置名单可设 `teamPreset` 或 `defaultMembers`。`mnemon-review-owner-v1-*` 等后台会话不会创建团队；团队下拉只显示有成员的团队 + 当前会话团队。成员做完事回「空闲」，需要时再叫醒；不要让 Boss 每轮用内置 `subagent` 重新召临时工——临时工不进名册，也不是同一套常驻身份。需要并行做不相干的事时再开新会话（新 Boss），面板里用右上角团队下拉切换。记忆摘要仍从全局共享的 `dsh-mnemon` 里按成员名/角色匹配，不按团队隔离。办公室固定摆满 **14 个工位**（主办公区 5×2 + 右上角 2×2），空位也显示桌子，只有已招成员会坐人；Boss 工作时在主管位，空闲时也会出去巡视走动、回主管位休息。成员昵称显示在小人头顶、成员卡和右侧详情里，角色仍单独显示。
- 参考项目做法：`dsh-agent-teams` 用「团队 = workspace + captainSessionId + teamId」，会话内面板只显示 `captainSessionId === sessionId` 的团队，另设跨工作区的团队控制台（工作区筛选 + 历史归档）；Munder Difflin 是「一个 office 窗口 = 一个固定 Michael（orchestrator）+ 若干 agent」，多开用独立 office 窗口（New Floor，渲染状态隔离、共享 hive），项目是按文件夹/worktree 分组，不是一会话一 Boss；DS-Bot 是「持久 Bot 身份 + 群聊」，每个 Bot 只有一条连续会话（没有会话列表），群聊是协作单元（群管理员/群会话/群共享记忆），Main Bot 是总管。

## 工具

| 工具 | 作用 |
| --- | --- |
| `team_setup(preset?, members?)` | 按任务选团队名册：`knowledge` / `software` / `content` 或自定义 `members`；缺的角色招聘、已有同角色复用（默认由 Boss 调用） |
| `team_spawn_agent(role, prompt, name?, model?)` | 用 `spawn` provider 启动可续聊子会话并登记成员 |
| `team_assign_task(agentId, task, dependsOn?)` | 立即派发单个任务（`sendMessage`），返回 `taskId` 与 `memoryAnchor`；`dependsOn` 仅记录展示，需要自动依赖调度请用 `team_run` |
| `team_run(goal, tasks[], summarize?, summarizer?, wait?, timeoutSeconds?)` | **自动协作编排**：DAG 依赖调度、就绪任务自动派发、上游结果自动注入下游、完成后自动汇总（默认等待返回 `summary`） |
| `team_send_message(to, content)` | Boss 或成员之间直连消息（成员发给同伴会带发送者昵称/角色标识） |
| `team_interrupt(agentId)` | 中断成员当前执行（可恢复） |
| `team_remove_agent(agentId)` | 从团队名册移除（解雇）成员；不删除 DSH 会话记录，可重新招 |
| `team_get_status()` | 只读读取团队状态 |

## 接口与流程

- Host：`index.js`。`ctx.subagents.startActivation({ provider: 'spawn', delivery: 'parent', … })` 创建可续聊子会话；`sendMessage / interrupt` 续聊；订阅 `subagent/start|end`、`agent/status|paused|resumed|error`、`session/event` 维护状态；`ctx.webServer.register` 暴露 `GET /pixel-office/state` 与 `POST /pixel-office/command`（要求 `x-pixel-office: 1` 且校验 Origin）。
- Host 还会从 `session/event` 收集每个成员的**活动流**（tool/assistant/user/system/error）、`model`、`contextTokens`（最近一次 usage.inputTokens）与 `contextWindow`（`request/context`），并支持 `/pixel-office/command` 的 `spawn / send / queue / interrupt`。
- 审批：Host 以 `{ prepend: true }` 监听 `approval/request`，只认领本团队子成员的请求（Boss 的审批仍走原生 UI），面板决定后返回 `allowed-once / rejected`；等待超过 `approvalWaitMs` 未决定则 `next()` 交回 DSH 原生审批。
- 队列：`queue` 给 Boss 用 `agent.followup(createUserMessage(text))` 排到下一轮，给子成员用 `sendMessage`（运行中下一步送达 / 空闲起新回合）；`state.queue` 记录条目，目标收到 `user/message` 后标记 `delivered`。
- 面板额外：统计条（累计 tokens↑↓ / 工具调用数 / 任务数 / 排队数）、任务依赖展示、成员卡上下文进度条、完成时星光庆祝、使用 `team_*` 协作工具时走到会议桌。
- Client：`client.js`。注册 `main` 面板（key `pixel-office`）与 `sidebar.panellist` 入口（id `pixel-office`，order 35）——与「记忆系统」同款左菜单/主面板机制；「返回会话」调用 `ctx.layout.selectPanel(null)`。面板内是 Canvas 2D 像素办公室 + Command Center + 成员卡 + 加人弹窗 + QUEUE；状态切换时小人会在工位 / 等待区 / 会议桌之间寻路走动，空闲时进入闲逛 + 回工位休息循环（偶发茶水间 break）。
- 记忆：只读 `dsh-mnemon` 数据目录的 `runtime/memories.json`；目录解析顺序 `mnemonDataDir` → `MNEMON_DATA_DIR` → profile 的 `cordis.patch.yml`/`cordis.yml` 的 `dataDir:`。

## 配置（`cordis.patch.yml` 的 `pixel-office` 行）

| 键 | 说明 |
| --- | --- |
| `provider` | 子会话 provider，默认 `spawn` |
| `stateFile` | 状态文件，留空 = `~/.dsh/pixel-office/state.json` |
| `mnemonDataDir` | mnemon 数据目录，留空自动探测 |
| `approvalViaOverlay` | 是否由像素办公室面板认领子成员审批，默认 `true` |
| `approvalWaitMs` | 面板审批等待上限（毫秒），超时回退 DSH 原生审批，默认 `90000` |
| `teamPreset` | 团队名册策略：`auto`（默认：自动招 Researcher/Analyst/Writer 保证可见，Boss 可用 `team_setup` 按任务换队 / 按需招聘）、`knowledge`（固定 Researcher/Analyst/Writer）、`software`（固定 Engineer/Reviewer/Tester）、`content`（固定 Researcher/Writer/Editor）、`none`（不自动招人，`team_setup` 仍可用） |
| `defaultMembers` | 显式自定义固定名册数组（`role`、`name?`、`nickname?`、`prompt?`、`model?`），优先于 `teamPreset`；`[]` 关闭配置型自动招人 |
| `delegationRule` | 是否给根 Boss 会话注入默认派活规则（系统提示段，非聊天消息；默认 `true`） |

## 测试

```sh
node test/host-smoke.mjs      # Host：工具注册、spawn/派发/中断、事件状态机、HTTP 路由、记忆匹配
node test/auto-team-smoke.mjs # Host：auto 模式由模型 team_setup/按需招聘、固定预设、自定义名册、none、同角色复用、昵称分配/覆盖
node test/client-render.mjs   # Client：vm 沙箱下验证左菜单/主面板注册、返回会话、选中卡、四页签与动画绘制路径
node test/client-movement.mjs # Client：14 固定工位不重叠、BFS/碰撞、30/30 闲逛休息循环、Boss 空闲走动、工作打断、审批/会议定点、茶水间限流
node test/team-run-smoke.mjs  # Host：默认派活规则（仅 Boss）、team_run 任务 DAG 校验、就绪自动派发、依赖结果注入、自动汇总、summarize:false、后台运行
```

## 状态 / 路线图

- **P0 已完成**：双半骨架、`team_spawn_agent`/`team_get_status`、像素浮层、状态映射、点击摘要卡。
- **P1 完成**：任务派发/插话/中断、真正可排队的 QUEUE（含给 Boss `followup`）、只读 mnemon 记忆摘要、交接锚点提示、**完整办公室布局 + Command Center 四页签 + 成员卡 + 浮层内加人 + 浮层内审批/拒绝 + 置顶持久化**、小人行走/状态气泡；任务依赖在任务页签展示。交接锚点仍按 mnemon 的轮次约束由 Boss 在同轮 `mnemon_remember` 写入（Host 不在轮次外调 mnemon）。
- **P2 部分完成**：行走、完成星光庆祝、协作工具会议桌落位、显示器随工具变色、活动/任务/队列/记忆视图、token/工具/任务/排队统计条。未做：图形化任务 DAG、费用统计、像素帧精灵动画、Pixi.js 迁移、多办公室。

详细说明见 [docs/DETAIL.md](docs/DETAIL.md)。

## 许可

MIT
