# dsh-pixel-office

DeepSeek Harness（DSH）原生双半插件：一个 **像素办公室** 可视化浮层 + 一个轻量团队调度层。

主管（当前会话的 Boss）用工具派出可续聊的子智能体（Researcher / Analyst / Writer…），每个成员在 `shell.overlay` 的 Canvas 2D 像素办公室里有一个工位与像素小人，实时显示 `working / thinking / idle / blocked / error / done` 状态；点击小人可看摘要、发消息插话、中断、打开对应 DSH 会话。记忆层复用 `dsh-mnemon`：摘要卡只读展示共享记忆摘要，任务交接返回 `memoryAnchor` 让 Boss 在轮内用 `mnemon_remember` 落锚点。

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
- Client：`client.js`。`shell.overlay` 非模态浮层（可拖拽/折叠/缩放并记住位置）；Canvas 2D 画主管桌、工位、咖啡区与像素小人；摘要卡 + 消息队列输入。
- 记忆：只读 `dsh-mnemon` 数据目录的 `runtime/memories.json`；目录解析顺序 `mnemonDataDir` → `MNEMON_DATA_DIR` → profile 的 `cordis.patch.yml`/`cordis.yml` 的 `dataDir:`。

## 配置（`cordis.patch.yml` 的 `pixel-office` 行）

| 键 | 说明 |
| --- | --- |
| `provider` | 子会话 provider，默认 `spawn` |
| `stateFile` | 状态文件，留空 = `~/.dsh/pixel-office/state.json` |
| `mnemonDataDir` | mnemon 数据目录，留空自动探测 |

## 测试

```sh
node test/host-smoke.mjs      # Host：工具注册、spawn/派发/中断、事件状态机、HTTP 路由、记忆匹配
node test/client-render.mjs   # Client：vm 沙箱下渲染空态/选中卡/折叠态，验证动画绘制路径
```

## 状态 / 路线图

- **P0 已完成**：双半骨架、`team_spawn_agent`/`team_get_status`、像素浮层、状态映射、点击摘要卡。
- **P1 部分完成**：任务派发/插话/中断/队列输入、只读 mnemon 记忆摘要、交接锚点提示。未做：浮层内直接批/拒审批（blocked 仅可视化，审批走 DSH 原生 UI）；给 Boss 的队列投递。
- **P2 未做**：行走动画、任务 DAG 视图、费用统计条、Pixi.js 迁移。

详细说明见 [docs/DETAIL.md](docs/DETAIL.md)。

## 许可

MIT
