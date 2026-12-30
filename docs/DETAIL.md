# 像素办公室（dsh-pixel-office）

基于 DSH 原生插件 API 的「主管 + 常驻子智能体 + 像素办公室」双半插件。不依赖 `dsh-agent-teams`，不移植 Electron / node-pty / hive 文件邮箱；子会话就是 DSH 自己的 subagent 会话，记忆层复用现有的 `dsh-mnemon`。

## 组成

- **Host 侧（`index.js`）**：轻量调度层 + 状态采集
  - 工具：`team_spawn_agent`、`team_assign_task`、`team_send_message`、`team_interrupt`、`team_get_status`
  - 子会话：`ctx.subagents.startActivation({ provider: 'spawn', delivery: 'parent', … })`（continuable），后续通过 `ctx.subagents.sendMessage / interrupt` 续聊、插话、中断
  - 状态：订阅 `subagent/start|end`、`agent/status|paused|resumed|error`、`session/event`（`tool/call`、`tool/result`、`assistant/message`、`turn/end`）
  - 对 Client：`GET /pixel-office/state`、`POST /pixel-office/command`（`webServer` 匿名前缀路由；POST 要求 `x-pixel-office: 1` 且校验 Origin）
  - 持久化：内存 + 小型 JSON 文件（默认 `~/.dsh/pixel-office/state.json`）
- **Client 侧（`client.js`）**：`shell.overlay` 浮层（非模态、可拖拽/折叠/调大小并记住位置），React 只画外壳，场景由 Canvas 2D 独占绘制
  - 主管桌 + 工位 + 咖啡区；`working / thinking / idle / blocked / error / done` 状态映射
  - 点击小人：摘要卡（角色、状态、当前工具、当前任务、最近摘要、最近记忆）、打开会话、发消息插话、中断
  - 底部消息队列（投递给指定成员）
- **记忆**：`GET /pixel-office/state` 的每个成员带 `memory[]`，只读读取 `dsh-mnemon` 数据目录下的 `runtime/memories.json`，按名称/角色关键词匹配最近条目（无匹配则回退到最近 3 条）。数据目录解析顺序：插件配置 `mnemonDataDir` → 环境变量 `MNEMON_DATA_DIR` → profile 的 `cordis.patch.yml` / `cordis.yml` 中的 `dataDir:`。不修改 mnemon 核心。

## 工具契约（给模型/Boss）

| 工具 | 作用 |
| --- | --- |
| `team_spawn_agent(role, prompt, name?, model?)` | 用 `spawn` provider 启动可续聊子会话并登记成员，返回 `agentId` / `name` |
| `team_assign_task(agentId, task, dependsOn?)` | 向成员派发任务（`sendMessage`），记录任务，返回 `taskId` 与 `memoryAnchor`（可在同一轮用 `mnemon_remember` 沉淀） |
| `team_send_message(to, content)` | 直接给成员发消息（不建任务） |
| `team_interrupt(agentId)` | 中断成员当前执行（成员保持可恢复） |
| `team_get_status()` | 只读读取团队状态 |

`agentId` 可填 `agentId`、成员名或角色名。

## 配置（`cordis.patch.yml` 中 `pixel-office` 行）

| 键 | 说明 |
| --- | --- |
| `provider` | 子会话 provider，默认 `spawn`（DSH 内置 `subagent-spawn-in-process` 的 providerName） |
| `stateFile` | 状态文件路径，留空 = `~/.dsh/pixel-office/state.json` |
| `mnemonDataDir` | mnemon 数据目录，留空则自动探测（见上） |
| `approvalViaOverlay` | 是否由浮层认领子成员审批（`approval/request` 以 `prepend` 监听），默认 `true`；Boss（root）的审批始终走 DSH 原生 UI |
| `approvalWaitMs` | 浮层审批等待上限（毫秒），超时或请求被取消时回退原生/`cancelled`，默认 `90000` |

## 安装

从 GitHub 源安装：

```sh
dsh plugin --profile web add github:wzwei1990/dsh-pixel-office
```

或在 DSH 的「插件 / Plugins」页用插件源 `github:wzwei1990/dsh-pixel-office` 添加，安装后重启/刷新 DSH。无需构建步骤（Host/Client 都是手写 ESM/浏览器模块，无第三方依赖）。

## 当前进度

- **P0（已完成）**：Host + Client 骨架；`team_spawn_agent` / `team_get_status`；`shell.overlay` 浮层 + Canvas 2D 场景；working / thinking / idle / blocked / error / done 状态映射；点击小人摘要卡（角色、状态、工具、任务、摘要、打开会话）。
- **P1（完成）**：`team_assign_task` / `team_send_message` / `team_interrupt` / 浮层内发消息与中断均已实现；QUEUE 具备真实语义：给 Boss 用 `agent.followup(createUserMessage)` 排到下一轮，给子成员用 `sendMessage`（运行中下一步 / 空闲起新回合），条目在任务页签展示并在目标 `user/message` 到达后标记 delivered；浮层内审批（`approval/request` prepend 认领子成员请求，允许一次 / 拒绝 / 交原生，超时回退）；摘要卡展示 dsh-mnemon 只读记忆摘要（目录自动扫描 profile）；任务交接由 `team_assign_task` 的返回提示 Boss 在同一轮调用 `mnemon_remember` 写锚点（Host 不在轮次外直接调 mnemon，遵守 activeTurn 限制）；置顶/拖拽/折叠/缩放/位置持久化；界面为办公室场景 + 成员卡 + 加人弹窗 + Command Center 四页签 + 统计条。
- **P2（部分完成）**：行走动画、完成星光庆祝、`team_*` 协作工具时走到会议桌、显示器随工具变色、任务依赖展示、令牌/工具/任务/排队统计条。**未做**：图形化任务 DAG、费用统计、像素帧精灵动画、Pixi.js 迁移、多办公室。

## 关键接口确认（DSH 0.4.0-rc.2 实测）

1. 双半结构：`package.json` 声明 `dsh.bundle.patch` 与 `dsh.client`（`platform: web`, `immediately: true`, `inject`），`exports` 暴露 `.`、`./client`；Client 用 `window.__ModuleLoader__.load({ id, factory })`，在 `apply(ctx)` 里 `ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id, order, label, inject }, Component))`。
2. 子 Agent：`ctx.subagents.startActivation({ provider: 'spawn', label, name?, prompt: ContentBlock[], parent: Agent, agentOptions?, signal, delivery: 'parent' })` 返回 `{ childId, name, result, dispose }`；后续 `ctx.subagents.sendMessage(sender, targetId, content, { signal })`、`ctx.subagents.interrupt(targetId, { kind: 'ancestor', agent })`。状态事件见上。
3. Host → Client：`ctx.webServer.register({ kind: 'prefix', path, auth: 'anonymous', handler })`，Client 同源 `fetch` 轮询（1s）。未使用需要 Typert 构建管线的 `@Remote`。
4. `dsh-mnemon`：无对外 Cordis 服务；共享存储为数据目录下 `runtime/memories.json`（及 `data/.dsh-memory-bodies.json`）。读摘要用文件只读；写入由模型在本轮内调 `mnemon_remember`（Host 不在轮次外调用 mnemon）。
5. Client 打开会话：`ctx.uiWorkspace.openSession(sessionId)`（Client 服务 `uiWorkspace`）；已用于摘要卡「打开会话」按钮。

## 本地自检

`node --check index.js && node --check client.js`，以及 `node test/host-smoke.mjs`（用桩 ctx 驱动 Host：工具注册、派发/中断路径、事件状态机、HTTP 路由与命令校验）。
