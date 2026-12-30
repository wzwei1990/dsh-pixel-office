# dsh-pixel-office

DeepSeek Harness（DSH）原生双半插件：一个 **像素办公室** 可视化浮层 + 一个轻量团队调度层。

主管（当前会话的 Boss）用工具派出可续聊的子智能体（Researcher / Analyst / Writer…），每个成员在 `shell.overlay` 的 Canvas 2D 像素办公室里有一个工位与像素小人，实时显示 `working / thinking / idle / blocked / error / done` 状态。浮层是一个完整面板：**左侧办公室场景**（主管办公室 / 会议桌 / 开放工位 / 茶水间）+ **底部成员卡与「+ 添加成员」** + **右侧 Command Center**（活动 / 终端 / 任务 / 记忆 四个页签、统计条、当前成员摘要与操作、QUEUE 输入框）。点击小人或成员卡可看摘要、发消息插话、中断、打开对应 DSH 会话；「+ 添加成员」会通过 Host 用运行中的 Boss root 直接 `spawn` 一个新成员；子成员的审批请求（`approval/request`）会出现在浮层里，可直接「允许一次 / 拒绝」，也可交给 DSH 原生审批；QUEUE 支持给 Boss 排队（`agent.followup`）或给成员排队，并在任务页签里看到队列态。记忆层复用 `dsh-mnemon`：只读展示共享记忆摘要，任务交接返回 `memoryAnchor` 让 Boss 在轮内用 `mnemon_remember` 落锚点。

不依赖 `dsh-agent-teams`，不移植 Electron / node-pty / hive 文件邮箱；子会话就是 DSH 自己的 subagent 会话。

## 安装

从 GitHub 源安装（推荐）：

```sh
dsh plugin --profile web add github:wzwei1990/dsh-pixel-office
```

或在 DSH 的「插件 / Plugins」页用插件源 `github:wzwei1990/dsh-pixel-office` 添加，安装后重启/刷新 DSH。无第三方依赖、无构建步骤。

安装后：`team_spawn_agent` 等工具会出现在 Agent 的工具列表里；网页端 `shell.overlay` 左上角附近（order 40）出现「像素办公室」浮层（可在标题栏拖拽、折叠、右下角缩放，位置会记住）。

## 工具

| 工具 | 作用 |
| --- | --- |
| `team_spawn_agent(role, prompt, name?, model?)` | 用 `spawn` provider 启动可续聊子会话并登记成员 |
| `team_assign_task(agentId, task, dependsOn?)` | 派发任务（`sendMessage`），返回 `taskId` 与 `memoryAnchor` |
| `team_send_message(to, content)` | 直接给成员发消息 |
| `team_interrupt(agentId)` | 中断成员当前执行（可恢复） |
| `team_get_status()` | 只读读取团队状态 |

## 接口与流程

- Host：`index.js`。`ctx.subagents.startActivation({ provider: 'spawn', delivery: 'parent', … })` 创建可续聊子会话；`sendMessage / interrupt` 续聊；订阅 `subagent/start|end`、`agent/status|paused|resumed|error`、`session/event` 维护状态；`ctx.webServer.register` 暴露 `GET /pixel-office/state` 与 `POST /pixel-office/command`（要求 `x-pixel-office: 1` 且校验 Origin）。
- Host 还会从 `session/event` 收集每个成员的**活动流**（tool/assistant/user/system/error）、`model`、`contextTokens`（最近一次 usage.inputTokens）与 `contextWindow`（`request/context`），并支持 `/pixel-office/command` 的 `spawn / send / queue / interrupt`。
- 审批：Host 以 `{ prepend: true }` 监听 `approval/request`，只认领本团队子成员的请求（Boss 的审批仍走原生 UI），浮层决定后返回 `allowed-once / rejected`；等待超过 `approvalWaitMs` 未决定则 `next()` 交回 DSH 原生审批。
- 队列：`queue` 给 Boss 用 `agent.followup(createUserMessage(text))` 排到下一轮，给子成员用 `sendMessage`（运行中下一步送达 / 空闲起新回合）；`state.queue` 记录条目，目标收到 `user/message` 后标记 `delivered`。
- 浮层额外：置顶按钮（z-index 与位置/尺寸/折叠一起持久化）、统计条（累计 tokens↑↓ / 工具调用数 / 任务数 / 排队数）、任务依赖展示、成员卡上下文进度条、完成时星光庆祝、使用 `team_*` 协作工具时走到会议桌。
- Client：`client.js`。`shell.overlay` 非模态浮层（可拖拽/折叠/缩放并记住位置）；Canvas 2D 像素办公室 + Command Center + 成员卡 + 加人弹窗 + QUEUE；状态切换时小人会在工位 / 茶水间 / 审批队列之间走动。
- 记忆：只读 `dsh-mnemon` 数据目录的 `runtime/memories.json`；目录解析顺序 `mnemonDataDir` → `MNEMON_DATA_DIR` → profile 的 `cordis.patch.yml`/`cordis.yml` 的 `dataDir:`。

## 配置（`cordis.patch.yml` 的 `pixel-office` 行）

| 键 | 说明 |
| --- | --- |
| `provider` | 子会话 provider，默认 `spawn` |
| `stateFile` | 状态文件，留空 = `~/.dsh/pixel-office/state.json` |
| `mnemonDataDir` | mnemon 数据目录，留空自动探测 |
| `approvalViaOverlay` | 是否由浮层认领子成员审批，默认 `true` |
| `approvalWaitMs` | 浮层审批等待上限（毫秒），超时回退 DSH 原生审批，默认 `90000` |

## 测试

```sh
node test/host-smoke.mjs      # Host：工具注册、spawn/派发/中断、事件状态机、HTTP 路由、记忆匹配
node test/client-render.mjs   # Client：vm 沙箱下渲染空态/选中卡/折叠态，验证动画绘制路径
```

## 状态 / 路线图

- **P0 已完成**：双半骨架、`team_spawn_agent`/`team_get_status`、像素浮层、状态映射、点击摘要卡。
- **P1 完成**：任务派发/插话/中断、真正可排队的 QUEUE（含给 Boss `followup`）、只读 mnemon 记忆摘要、交接锚点提示、**完整办公室布局 + Command Center 四页签 + 成员卡 + 浮层内加人 + 浮层内审批/拒绝 + 置顶持久化**、小人行走/状态气泡；任务依赖在任务页签展示。交接锚点仍按 mnemon 的轮次约束由 Boss 在同轮 `mnemon_remember` 写入（Host 不在轮次外调 mnemon）。
- **P2 部分完成**：行走、完成星光庆祝、协作工具会议桌落位、显示器随工具变色、活动/任务/队列/记忆视图、token/工具/任务/排队统计条。未做：图形化任务 DAG、费用统计、像素帧精灵动画、Pixi.js 迁移、多办公室。

详细说明见 [docs/DETAIL.md](docs/DETAIL.md)。

## 许可

MIT
