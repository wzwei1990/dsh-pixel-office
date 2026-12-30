# 像素办公室（dsh-pixel-office）

基于 DSH 原生插件 API 的「主管 + 常驻子智能体 + 像素办公室」双半插件。协作调度形态参考 `dsh-agent-teams`（任务 DAG、就绪自动派发、把已完成依赖结果注入下游、成员直连消息、统一汇总）与 Munder Difflin 的「Boss 派活 + 结果回报」；不直接依赖这些项目，不移植 Electron / node-pty / hive 文件邮箱；子会话就是 DSH 自己的 subagent 会话，记忆层复用现有的 `dsh-mnemon`。

## 组成

- **Host 侧（`index.js`）**：轻量调度层 + 状态采集
  - 工具：`team_setup`、`team_spawn_agent`、`team_assign_task`、`team_send_message`、`team_interrupt`、`team_remove_agent`、`team_run`、`team_get_status`
  - 子会话：`ctx.subagents.startActivation({ provider: 'spawn', delivery: 'parent', … })`（continuable），后续通过 `ctx.subagents.sendMessage / interrupt` 续聊、插话、中断
  - 状态：订阅 `subagent/start|end`、`agent/status|paused|resumed|error`、`session/event`（`tool/call`、`tool/result`、`assistant/message`、`turn/end`）
  - 对 Client：`GET /pixel-office/state`、`POST /pixel-office/command`（`webServer` 匿名前缀路由；POST 要求 `x-pixel-office: 1` 且校验 Origin）
  - 持久化：内存 + 小型 JSON 文件（默认 `~/.dsh/pixel-office/state.json`）
- **Client 侧（`client.js`）**：左侧菜单入口（`sidebar.panellist`，id `pixel-office`，order 35）+ `main` 主面板（key `pixel-office`），和「记忆系统」同款机制；面板左上角「‹ 返回会话」调用 `ctx.layout.selectPanel(null)` 回到对话；React 只画外壳，场景由 Canvas 2D 独占绘制
  - 主管办公室 + 会议桌 + 14 个固定工位 + 茶水间；工位为主办公区 5×2 + 右上角 2×2，**全部 14 张桌子始终绘制**（与已招人数无关；空位不坐人，只有有成员的桌子显示器亮起）；`working / thinking / idle / blocked / error / done` 状态映射
  - 移动逻辑（参考 Munder Difflin）：8px 可行走网格 + 四向 BFS 寻路；`working/thinking/error` 留在本人工位，`blocked` 去等待区，`team_*` 协作工具去会议桌；**空闲 Boss 也会出去走动**，工作时回主管位（Munder 的 god 原本常驻工位，这里是按用户要求做的增强）；`idle/done` 进入 **Idle 30/30 loop**——闲逛 30s（随机停顿 1–4s、在约 96px 内随机选可行走格、48px/s）→ 走回本人工位休息 30s → 循环；闲逛阶段偶发茶水间 break（最多 2 人同时、8–14s）；新工作任务到达立即打断闲逛并回到目标位。寻路/状态机在 `client.js` 内，测试见 `test/client-movement.mjs`。
  - 碰撞体积：人物约 20px 宽、40px 高（脚底锚点）；工位碰撞从桌面外扩 8px 两侧且下延到 `y+70` 预留身体净空（原 `y+46` 会贴着桌前走而穿模），14 个座位仍保留约 4px 净空；会议桌扩展为 `{350,96,240,120}`，主管桌 `{40,154,182,70}`、文件柜也加入 `WALK_RECTS`。Boss 座位在主管桌碰撞区内，`findPath` 对 `BOSS_SEAT` 特判：先走到桌后起身点 `{131,146}`，再进入/离开座位（桌体最后绘制遮住就座段）。
  - 昵称：Host 为每个 agent 维护独立的 `nickname`（与模型寻址用的技术 `name` 解耦）；Boss 默认「明远」，内置角色默认昵称（Researcher 林溪 / Analyst 周衡 / Writer 苏禾 / Engineer 陆川 / Reviewer 顾言 / Tester 沈星 / Editor 叶青 / Designer 知夏），其余角色从昵称池按 id 稳定分配并保证同团队不重名；`team_spawn_agent`、`team_setup.members`、面板「+ 添加成员」的昵称字段可显式覆盖，`/state` 返回 `nickname`，办公室名牌/成员卡/详情/任务与队列署名称谓都优先显示昵称。
  - 点击小人/成员卡：选中后 Command Center 显示摘要（角色、状态、当前工具、当前任务、最近摘要、最近记忆），可打开会话、发消息插话、中断
  - Command Center：活动 / 终端 / 任务（含依赖、QUEUE 与自动协作汇总卡片）/ 记忆 四页签、审批卡片、统计条；底部 QUEUE 可投递给 Boss 或指定成员
- **记忆**：`GET /pixel-office/state` 的每个成员带 `memory[]`，只读读取 `dsh-mnemon` 数据目录下的 `runtime/memories.json`，按名称/角色关键词匹配最近条目（无匹配则回退到最近 3 条）。数据目录解析顺序：插件配置 `mnemonDataDir` → 环境变量 `MNEMON_DATA_DIR` → profile 的 `cordis.patch.yml` / `cordis.yml` 中的 `dataDir:`。不修改 mnemon 核心。

## 工具契约（给模型/Boss）

| 工具 | 作用 |
| --- | --- |
| `team_setup(preset?, members?)` | 按任务选名册：`knowledge`（Researcher/Analyst/Writer）/ `software`（Engineer/Reviewer/Tester）/ `content`（Researcher/Writer/Editor）或自定义 `members`；缺的角色招聘、已有同角色复用（默认由 Boss 模型调用） |
| `team_spawn_agent(role, prompt, name?, model?)` | 用 `spawn` provider 启动可续聊子会话并登记成员，返回 `agentId` / `name` |
| `team_assign_task(agentId, task, dependsOn?)` | 立即向成员派发单个任务（`sendMessage`），记录任务，返回 `taskId` 与 `memoryAnchor`（可在同一轮用 `mnemon_remember` 沉淀）；`dependsOn` 仅记录展示 |
| `team_run(goal, tasks, summarize?, summarizer?, wait?, timeoutSeconds?)` | 自动协作编排：校验任务 DAG、就绪任务自动派给空闲成员、把已完成上游结果注入下游提示词、全部完成后自动让空闲成员生成汇总（默认等待返回 `summary`；`wait:false` 后台跑、`team_get_status` 查看） |
| `team_send_message(to, content)` | Boss 或成员之间直连消息（不建任务）；成员发送时自动带 `[来自 昵称（角色）的消息]` 标识 |
| `team_interrupt(agentId)` | 中断成员当前执行（成员保持可恢复） |
| `team_remove_agent(agentId)` | 从团队名册移除（解雇）成员：释放 activation、从办公室消失，不删除 DSH 会话记录 |
| `team_get_status()` | 只读读取团队状态 |

`agentId` 可填 `agentId`、成员名或角色名。

## 配置（`cordis.patch.yml` 中 `pixel-office` 行）

| 键 | 说明 |
| --- | --- |
| `provider` | 子会话 provider，默认 `spawn`（DSH 内置 `subagent-spawn-in-process` 的 providerName） |
| `stateFile` | 状态文件路径，留空 = `~/.dsh/pixel-office/state.json` |
| `mnemonDataDir` | mnemon 数据目录，留空则自动探测（见上） |
| `approvalViaOverlay` | 是否由像素办公室面板认领子成员审批（`approval/request` 以 `prepend` 监听），默认 `true`；Boss（root）的审批始终走 DSH 原生 UI |
| `approvalWaitMs` | 面板审批等待上限（毫秒），超时或请求被取消时回退原生/`cancelled`，默认 `90000` |
| `teamPreset` | 团队名册策略：`auto`（默认：Boss 模型按任务用 `team_setup` 选 / 把活派给新角色时按需招聘）、`knowledge` / `software` / `content`（配置固定预设，每团队自动招一次）、`none`（不做配置型自动招人） |
| `defaultMembers` | 显式自定义固定名册数组（`role / name? / nickname? / prompt? / model?`），优先于 `teamPreset`；`[]` 关闭配置型自动招人 |
| `delegationRule` | 给根 Boss 注入默认派活系统提示段，默认 `true`；`false` 关闭 |

## 安装

从 GitHub 源安装：

```sh
dsh plugin --profile web add github:wzwei1990/dsh-pixel-office
```

或在 DSH 的「插件 / Plugins」页用插件源 `github:wzwei1990/dsh-pixel-office` 添加，安装后重启/刷新 DSH。无需构建步骤（Host/Client 都是手写 ESM/浏览器模块，无第三方依赖）。

## 使用方法

1. 左侧菜单点「像素办公室」打开面板；面板左上角「‹ 返回会话」回到聊天（或点侧栏其他面板）。
2. 聊天里让 Boss 调 `team_spawn_agent`，或在面板底部点「+ 添加成员」；成员出现在工位，状态实时刷新。
3. 点小人/成员卡选中：右侧 Command Center 可看活动/终端/任务/记忆，直接发消息、中断、打开会话。
4. 子成员需要审批时，Command Center 顶部出现审批卡片，可「允许一次 / 拒绝 / 交给 DSH 原生审批」；Boss 自己的审批在 DSH 原生 UI。
5. Command Center 底部 QUEUE 选 Boss 或成员排队（Boss 走 `agent.followup` 排到下一轮，成员走 `sendMessage`）；任务页签查看 QUEUE 状态与任务依赖。

### 团队模型（多会话 / 多 Boss）

- 一个主会话 = 一个 Boss = 一个团队（`teamId` = Boss 的会话 id）；该会话派出的所有子智能体（`team_spawn_agent` 或内置 subagent）都属于它。
- 名册语义：只有显式招聘（`team_spawn_agent` / 面板「+ 添加成员」）的成员才进名册并带 `hired: true`；内置 `subagent` / 一次性子任务不进名册（`subagent/start` 只更新已在名册中的成员；旧状态里非 `hired` 子 Agent 在加载时剔除）。成员是 continuable 子会话：每轮结束回到「空闲」，可继续被 `team_assign_task` / `team_send_message` 唤醒复用，不是一次性消耗品；`team_remove_agent` / 面板「移除成员」= 解雇（`state.agents` 移除 + interrupt + `activation.dispose()`，保留 DSH 会话日志）。
- 组队策略：默认 `teamPreset: auto`——每个团队首次使用时（面板 `ensureTeam` / 首次 `team_*` 工具）自动招一次默认名册（Researcher/Analyst/Writer，`rosterManaged: true`），保证开箱可见；之后 Boss 可调 `team_setup(preset | members)` 换队：会先移除「setup/自动招来（`rosterManaged`）且不在新名册」的成员，再补招缺的角色（`rosterManaged: true`），手工招的成员保留。`team_assign_task` / `team_send_message` 指向不存在的角色时按需招聘该角色（非 managed）并立即派活；`team_spawn_agent` 同角色/同名复用（`reused: true`，传入 `nickname` 可改显示昵称）。配置 `teamPreset: knowledge|software|content` 或 `defaultMembers` 则固定为首轮名册；`teamPreset: none` / `defaultMembers: []` 不自动招人（`team_setup` 仍可用）。`mnemon-review-owner-v1-*` 等内部后台会话被拒绝建团队；旧状态里的这类空团队在加载时清理；团队下拉只显示有成员团队 + 当前会话团队。成员昵称独立于技术 `name`，并在状态加载/创建时自动补齐（同团队去重）。
- 自动协作（`team_run`）：与 `dsh-agent-teams` 的 scheduler 同构——事件驱动（成员 `turn/end` / `subagent/end` 时推进），不忙轮询；任务 DAG 先做未知依赖/自依赖/环校验；同一成员一次只派一个任务（`activeTaskId` 互斥），就绪任务并发派发；每个任务完成时记录该轮完整 `lastAssistantFull` 为 `output`，下游任务提示词自动带上**直接 dependsOn 上游任务**的输出（每项 2000 字、总预算 12000 字，截断）；所有任务结束且全部成功时，自动选择空闲成员（显式 `summarizer` 优先，否则按 Writer→Analyst→Editor→Reviewer→Researcher→Engineer→Tester→任意空闲成员）发送汇总请求，该轮结束将汇总写入 `run.summary`；任何任务失败/跳过则自动汇编结果并把 run 标为 failed。`summarize:false` 直接汇编；无空闲成员/汇总失败自动回退汇编并在 `note` 说明。`team_run` 默认 `wait:true` 返回结果，`wait:false` 后台运行；状态与最近 10 个 run 写入 `/state` 的 `runs` 并在任务页签显示。成员间 `team_send_message` 通过 root 通道投递但带发送者昵称/角色前缀，不依赖文件邮箱。
- 默认派活规则：`ctx.systemPrompt.section()` 注册 `plugin:dsh-pixel-office:delegation-rule`（order 610），text 回调读取 assembly 的 `session`，仅对根会话（非 `header.origin=subagent`、无 `header.parentSession`、非 mnemon 内部会话 id）返回规则 + 当前团队名单（昵称/角色）；子智能体返回空字符串。它是系统提示段，不写入会话用户消息，不会改变子智能体提示词。`delegationRule:false` 不注册该段。规则内容：Boss 负责拆解/派活/验收，多步骤或可拆分任务优先 `team_run`，简单问答/单步可直接处理，不绕过团队用内置 subagent 重做。
- 静默待命：`provisionMembers` 招来的成员（自动默认队、`team_setup`、按需招聘）初始轮是“就位待命”，`agent.quietSettlements=1`；`agent/pre-step` 监听器只过滤 `source.kind==='subagent-settled'` 且 `senderSessionId` 对应成员有 quiet 配额的 DSH 原生通知，若整批只有该通知且当前 turn 尚无 `step/start` 则返回 `{kind:'reject'}`，混合用户消息时只丢弃该通知；真实任务完成（配额为 0）仍走原生通知唤醒 Boss。直接 `team_spawn_agent` 带实际任务的招聘不设 quiet 配额；面板加人只有未填初始任务时才静默。`subagent/end` / `turn/end` 仍照常更新成员状态。
- 上下文边界：每个子智能体是独立 DSH 会话，各自有独立上下文窗口；`team_run` 不把 Boss 的完整对话或成员历史共享给成员，只把任务描述、协作目标、**直接 `dependsOn` 上游任务**的最终输出（`buildTaskPrompt`，每项 2000 字、总预算 12000 字）注入该任务消息；兄弟任务互不可见（除非加依赖或用 `team_send_message`）。工具结果返回给 Boss 的仅 summary + 每任务最多 800 字输出，不返回成员完整轨迹。
- 多个会话 → 多个 Boss（都显示为 `Boss`），面板按团队分组：打开时自动跟随当前会话（`uiSession.adapter.current` → 若当前会话是某团队的 Boss 就选该团队）；右上角团队下拉按「工作区目录名 · Boss 会话首条用户消息摘要 · 成员数」区分，手动切换记住到会话变化；场景、成员卡、任务、QUEUE、待审批与命令都只作用于所选团队。
- `+ 添加成员` 的 `spawn` 命令带 `teamId`，只使用该团队 live 的 Boss root；不在运行中时返回 `team-not-live`，不会借用其他团队。
- 记忆摘要仍从全局 `dsh-mnemon` 共享存储按成员名/角色匹配。

## 当前进度

- **P0（已完成）**：Host + Client 骨架；`team_spawn_agent` / `team_get_status`；左菜单 + `main` 主面板 + Canvas 2D 场景；working / thinking / idle / blocked / error / done 状态映射；点击小人摘要卡（角色、状态、工具、任务、摘要、打开会话）。
- **P1（完成）**：`team_assign_task` / `team_send_message` / `team_interrupt` / 面板内发消息与中断均已实现；QUEUE 具备真实语义：给 Boss 用 `agent.followup(createUserMessage)` 排到下一轮，给子成员用 `sendMessage`（运行中下一步 / 空闲起新回合），条目在任务页签展示并在目标 `user/message` 到达后标记 delivered；面板内审批（`approval/request` prepend 认领子成员请求，允许一次 / 拒绝 / 交原生，超时回退）；摘要卡展示 dsh-mnemon 只读记忆摘要（目录自动扫描 profile）；任务交接由 `team_assign_task` 的返回提示 Boss 在同一轮调用 `mnemon_remember` 写锚点（Host 不在轮次外直接调 mnemon，遵守 activeTurn 限制）；界面为左侧菜单打开的办公室面板 + 成员卡 + 加人弹窗 + Command Center 四页签 + 统计条。
- **P2（部分完成）**：行走动画、完成星光庆祝、`team_*` 协作工具时走到会议桌、显示器随工具变色、任务依赖展示、令牌/工具/任务/排队统计条。**未做**：图形化任务 DAG、费用统计、像素帧精灵动画、Pixi.js 迁移、多办公室。

## 关键接口确认（DSH 0.4.0-rc.2 实测）

1. 双半结构：`package.json` 声明 `dsh.bundle.patch` 与 `dsh.client`（`platform: web`, `immediately: true`, `inject`），`exports` 暴露 `.`、`./client`；Client 用 `window.__ModuleLoader__.load({ id, factory })`，在 `apply(ctx)` 里注册 `ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'pixel-office', inject }, Component))` 与 `ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'pixel-office', order: 35, label }, Icon))`；返回会话用 `ctx.layout.selectPanel(null)`（Client 服务 `layout` 需在插件 `inject` 中声明）。
2. 子 Agent：`ctx.subagents.startActivation({ provider: 'spawn', label, name?, prompt: ContentBlock[], parent: Agent, agentOptions?, signal, delivery: 'parent' })` 返回 `{ childId, name, result, dispose }`；后续 `ctx.subagents.sendMessage(sender, targetId, content, { signal })`、`ctx.subagents.interrupt(targetId, { kind: 'ancestor', agent })`。状态事件见上。
3. Host → Client：`ctx.webServer.register({ kind: 'prefix', path, auth: 'anonymous', handler })`，Client 同源 `fetch` 轮询（1s）。未使用需要 Typert 构建管线的 `@Remote`。
4. `dsh-mnemon`：无对外 Cordis 服务；共享存储为数据目录下 `runtime/memories.json`（及 `data/.dsh-memory-bodies.json`）。读摘要用文件只读；写入由模型在本轮内调 `mnemon_remember`（Host 不在轮次外调用 mnemon）。
5. Client 打开会话：`ctx.uiWorkspace.openSession(sessionId)`（Client 服务 `uiWorkspace`）；已用于摘要卡「打开会话」按钮。

## 本地自检

`node --check index.js && node --check client.js`，以及 `node test/host-smoke.mjs`（用桩 ctx 驱动 Host：工具注册、派发/中断路径、事件状态机、HTTP 路由与命令校验）。
另见 `node test/auto-team-smoke.mjs`（`auto` 模式：首次使用自动招默认三人、`team_setup(software)` 换队替换 setup-managed 成员并保留手工成员、同角色复用、按需招聘 Writer/Designer、移除后不重招、自定义 members、默认/自定义昵称与同角色覆盖昵称；固定预设 `knowledge`/`software`；`none` 关闭配置型自动招人但 `team_setup` 仍可；`defaultMembers` 覆盖与 `[]` 关闭；内部 `mnemon-review-owner-v1-*` 会话拒绝且加载时清理）。`host-smoke` 传 `defaultMembers: []` 保持确定性。`client-render` 断言 14 张固定工位始终绘制、昵称/角色显示与协作汇总卡片。移动层单测 `node test/client-movement.mjs`：全部工位/等待区/会议位/茶水间可达、14 工位不重叠、路径点始终可行走、30/30 循环时序、空闲 Boss 走动与工作回位、工作打断回工位、审批/会议定点、茶水间并发上限与移除清理。`node test/team-run-smoke.mjs`：默认派活规则只对 Boss 注册（子智能体/内部会话不注入，配置可关闭）、DAG 环/未知依赖拒绝、根任务先发、上游完成自动派发下游并注入依赖结果、全部完成后自动汇总并持久化、`summarize:false` 汇编、`wait:false` 后台运行与状态查询。
