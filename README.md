![dsh-antigravity-bridge banner](https://raw.githubusercontent.com/gsskvn/dsh-antigravity-bridge/main/docs/assets/banner.svg)

# dsh-antigravity-bridge

**简体中文** · [English](./README.en.md)

[![Release](https://img.shields.io/github/v/release/gsskvn/dsh-antigravity-bridge?color=6366f1&label=Release)](https://github.com/gsskvn/dsh-antigravity-bridge/releases/latest) [![Tests](https://github.com/gsskvn/dsh-antigravity-bridge/actions/workflows/test.yml/badge.svg)](https://github.com/gsskvn/dsh-antigravity-bridge/actions/workflows/test.yml) ![DSH Version](https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.1-0ea5e9) ![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-22c55e) ![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-10b981) [![MIT License](https://img.shields.io/badge/License-MIT-blue)](./LICENSE)

> **零外部依赖 · 零前置插件 · 不开放本地端口**  
> 让 **Google Antigravity、Claude Code、Codex、Cursor** 或任意本地脚本，直接与正在运行的 **DeepSeek Harness (DSH)** 会话实时通信协作。

[快速安装](#快速安装) · [效果预览](#效果预览) · [适用场景](#适用场景与生态互补) · [使用指南](#使用指南) · [沙箱配置](#沙箱零提权配置) · [工作原理](#工作原理与协议) · [FAQ](#常见问题-faq)

---

## 为什么做这个插件？

当你在同一台电脑上同时使用 **DeepSeek Harness (DSH)** 和其他 AI Agent 工具（如 Google Antigravity、Claude Code、Codex、Cursor）时，常常希望两边能直接配合干活：

- **免去手动复制粘贴**：外部 Agent 写好代码或做完诊断后，可以直接把交底发给 DSH 里熟悉本机环境的会话继续验证；
- **保留清晰的外部身份**：避免把外部 Agent 的话直接贴成人类 `user` 输入，让 DSH Agent 明确区分“用户指令”和“外部 Agent 协作消息”；
- **实时联动桌面端会话**：直接对接正在运行的 DSH Desktop / Web 会话，在线直达、离线自动唤醒，并自动把回复传回外部 Agent。

---

## 效果预览

![DSH External Agent Relay Card Preview](https://raw.githubusercontent.com/gsskvn/dsh-antigravity-bridge/main/docs/assets/card-preview.svg)

> [!NOTE]
> 消息底层持久化为 `source.kind = "dsh-antigravity-bridge"`、`form = "relay"`，并附带模型可见的 `<antigravity-bridge>` 协议头；前端 `lib/client.js` 会自动剥离原始协议头，渲染为带蓝紫色左边框的 **`🔗 来自 <App> · <Sender>:`** 卡片，自动适配浅色与深色主题。

---

## 核心特性

| 特性 | 说明 |
|---|---|
| **零前置第三方插件** | 不依赖任何第三方插件或 npm 包；Host 与 CLI 仅使用 Node.js 内置模块与 DSH 官方内置服务 |
| **零本地网络端口** | 纯本地原子文件队列（`inbox/` + `outbox/`），无端口冲突、无防火墙拦截、无本地 HTTP 暴露面 |
| **沙箱友好** | 支持通过 `bridge.local.json` 或环境变量把邮箱目录映射到外部 Agent 工作区，沙箱内免提权直接收发 |
| **真实外部身份** | 绝不伪装成 `user` 输入；目标 DSH Agent 能准确识别发信方软件与名称 |
| **在线直达 + 离线唤醒** | 目标在线时直接排队；离线时自动通过 `sessionController.resolveAgent()` 恢复后投递，并保留原会话模型设置 |
| **多种投递与只读模式** | 支持 `followup`（独立新轮次）、`inject`（补充上下文）、`steer`（立即介入）、`--no-wait`（发完即走）与 `recent`（只读历史） |
| **全平台、全工具通用** | 支持 Windows / macOS / Linux；适用于 Antigravity、Claude Code、Codex、Cursor 及任意自动化脚本 |

---

## 适用场景与生态互补

DSH 生态中不同通信工具各自面向不同场景，可以按需搭配使用、互不冲突：

| 你的使用场景 | 推荐方案 | 说明 |
|---|---|---|
| **DSH 内部多个会话互相协作** | 官方 `session_send_message` 或社区插件 `dsh-agent-message` | 专为同进程内 DSH 会话互发消息设计，原生 `@会话` 导航与回执体系非常完善 |
| **自动化脚本 / CI 跑一次性任务** | 官方 `dsh --profile headless` / `sdk` / `acp` | 轻量无界面启动，适合批处理、流水线与独立 SDK 集成 |
| **从外部 AI 软件直连运行中的 DSH 桌面端 / Web 会话** | **`dsh-antigravity-bridge`（本插件）** | 专注跨软件桥接，让 Antigravity / Claude Code / Codex / Cursor 直接给 DSH 活会话发卡片并自动收回复 |

---

## 环境要求

| 组件 | 要求 |
|---|---|
| **DeepSeek Harness (DSH)** | `>=0.3.0-rc.1 <0.4.0`（Desktop 或 Web profile；纯 `headless`/`sdk` profile 不含 `sessionController`） |
| **Node.js** | `>= 18.0.0`（DSH 0.3 运行环境默认满足） |
| **前置第三方插件** | **无** |

---

## 快速安装

### 方式一：一行命令从 GitHub 安装（最推荐）

**桌面端（Desktop profile）：**

```bash
dsh plugin --profile desktop add github:gsskvn/dsh-antigravity-bridge
```

**网页端（Web profile）：**

```bash
dsh plugin --profile web add github:gsskvn/dsh-antigravity-bridge
```

### 方式二：直接让你的 DSH Agent 自动安装

打开任意一个 DSH 会话，发送下面这句话：

> 帮我安装外部 Agent 桥接插件，执行：`dsh plugin --profile desktop add github:gsskvn/dsh-antigravity-bridge`

### 方式三：本地克隆安装（推荐需要配置沙箱邮箱或二次开发的用户）

```bash
git clone https://github.com/gsskvn/dsh-antigravity-bridge.git
dsh plugin --profile desktop add "file:/绝对路径/dsh-antigravity-bridge"
```

> Windows 示例：`dsh plugin --profile desktop add "file:D:/tools/dsh-antigravity-bridge"`

> [!IMPORTANT]
> 安装完成后，请**彻底退出并重启一次 DSH Desktop / Web**（确认系统托盘也已退出）。插件通过内置 `cordis.patch.yml` 自动注册，无需手动修改配置文件。

---

## 使用指南

> [!TIP]
> - 通过 **方式一 / 方式二** 安装时，CLI 脚本位于：`~/.dsh/profiles/desktop/node_modules/dsh-antigravity-bridge/scripts/send.mjs`
> - 通过 **方式三** 本地克隆安装时，CLI 脚本即仓库根目录下的 `scripts/send.mjs`

### 1. 检查桥接连通性

```bash
node scripts/send.mjs ping
```

```json
{
  "id": "req-1797166814032-94552115",
  "ok": true,
  "plugin": "dsh-antigravity-bridge",
  "version": "1.0.0",
  "pid": 12408,
  "liveAgentCount": 1,
  "time": "2026-12-14T00:00:00.000Z"
}
```

### 2. 列出所有可通信的 DSH 会话

```bash
node scripts/send.mjs list
```

返回所有未归档、非子代理的独立会话列表（含 `id`、`title`、`cwd`、`status`）。

### 3. 发消息并自动等待回复

```bash
node scripts/send.mjs send <sessionId> "你好！请帮我只读核对一下当前项目的测试状态，不要修改文件。"
```

### 4. 全部 CLI 命令与参数

| 命令 | 说明 |
|---|---|
| `node scripts/send.mjs status` | 读取 `status.json`，查看插件进程 PID、启动时间与当前邮箱目录 |
| `node scripts/send.mjs ping` | 向运行中的 DSH 发送实时心跳探测 |
| `node scripts/send.mjs list` | 列出全部可投递的独立会话 |
| `node scripts/send.mjs send <sessionId> <消息>` | 投递外部 Agent 消息，默认等待该轮完成并返回完整回复 |
| `node scripts/send.mjs wait <sessionId> <turn>` | 无缝继续等待指定轮次（或 `--message-id <id>`）结束并拿回完整回复 |
| `node scripts/send.mjs recent <sessionId>` | 只读读取最近 N 条消息，不唤醒也不触发新轮次 |
| `node scripts/send.mjs inbox` | 查看 DSH Agent 通过 `send_to_antigravity` 主动发来的未读消息 |
| `node scripts/send.mjs listen` | 实时监听 DSH 主动来信（收到即输出 JSON 退出，适配后台异步唤醒） |
| `node scripts/send.mjs reply <messageId> <回复>` | 回复正在等待中的 DSH `send_to_antigravity` 工具调用并归档来信 |
| `node scripts/send.mjs ack <messageId>` | 归档已读的 DSH 通知消息（无需工具回复时使用） |

| 参数 | 环境变量 | 默认值 | 说明 |
|---|---|---|---|
| `--from <app>` | `DSH_BRIDGE_FROM` | `Google Antigravity` | 来源软件名称（显示在卡片头部） |
| `--sender <name>` | `DSH_BRIDGE_SENDER` | `Antigravity Agent` | 发送方昵称（显示在卡片头部） |
| `--mode <mode>` | — | `followup` | `followup`（新轮次）/ `inject`（补充上下文）/ `steer`（立即介入，仅 running） |
| `--no-wait` | — | `false` | 投递入队后立即返回，不等待回复 |
| `--message-id <id>` | — | — | 配合 `wait` 使用，按 `messageId` 继续等待（适用于 `turn` 尚未分配时） |
| `--timeout <ms>` | — | `300000` | 等待目标回复的超时时间（毫秒，默认 5 分钟） |
| `--limit <n>` | — | `10` | `recent` 命令读取条数（最大 50） |
| `--dir <path>` | `DSH_ANTIGRAVITY_BRIDGE_DIR` | 自动解析 | 覆盖邮箱目录路径 |

### 5. 实验性双向通道：让 DSH 主动给外部 Agent 发消息（默认关闭，按需开启）

> **重要说明（为什么反向通道默认关闭）**
>
> 由于 Google Antigravity 等外部客户端的安全机制限制，目前暂不支持由 DSH 或其他插件从外部直接向 Antigravity 已有会话发起对话。
>
> - **默认状态（推荐日常使用）**：仅默认开启主通道——**Antigravity 主动向 DSH 发送消息，DSH 正常回复 Antigravity**；DSH 侧的反向主动呼叫组件（`send_to_antigravity`）默认处于**关闭**状态，避免给 DSH 模型增加不必要的工具占用。
> - **按需开启实验性双向通话**：如果你希望体验 DSH 主动呼叫当前正在工作的 Antigravity 会话，只需完成两步：
>   1. 在 DSH 插件详情页 → **「包含的组件」** 中，手动打开 **「DSH 主动呼叫外部 Agent（实验性 · 默认关闭）」** 开关；
>   2. 在 Antigravity 聊天框里对它说一句 **「开启 DSH 监听」**（收到来信并回复后会自动继续保持监听）。
> - **重启提醒**：由于关闭或重启 Antigravity 时后台监听进程会一并结束，每次重启 Antigravity 后，如需继续实时双向通话，请再次对它说一句 **「开启 DSH 监听」**。未开启监听时，DSH 发出的消息也不会丢失，会安全暂存在未读信箱（`from-dsh/`）中。

两端开关一目了然：

| 开关位置 | 默认状态 | 怎么操作 | 效果 |
|---|---|---|---|
| **DSH 插件页 · 主通道** | **默认开启** | DSH 插件详情页 →「包含的组件」→ 外部 Agent 桥接（主通道） | Antigravity 等外部 Agent 主动发消息给 DSH，DSH 自动回复 |
| **DSH 插件页 · 反向通道** | **默认关闭** | DSH 插件详情页 →「包含的组件」→ DSH 主动呼叫外部 Agent（实验性） | 手动打开后注册 `send_to_antigravity` 工具，允许 DSH 主动发信 |
| **Antigravity / 外部 Agent 监听** | **按需开启** | 在聊天框说 **「开启 DSH 监听」** / **「关闭 DSH 监听」** / **「查收 DSH 信箱」** | 开启后实时唤醒当前会话并自动续听；重启 Antigravity 后需重新开启 |
| **查看实时状态灯** | — | 运行 `node scripts/send.mjs status` | 一眼查看主通道状态、实时监听开关（`listenerOnline`）与未读信件数（`unreadFromDsh`） |

- **实时双工模式**：外部 Agent 在后台运行 `node scripts/send.mjs listen` 后，会写入 `listener.json` 在线心跳；此时 DSH 里的任意 Agent 调用 `send_to_antigravity`，外部 Agent 会立刻收到来信并被唤醒，随后通过 `node scripts/send.mjs reply <messageId> "<回复>"` 直接把结果传回 DSH 当轮对话。
- **离线防丢模式**：如果外部 Agent 当时未开启 `listen`，`send_to_antigravity` 会把消息安全存入 `from-dsh/` 未读信箱并立即返回（卡片上也会给出开启监听的快捷提示），不会阻塞 DSH；等外部 Agent 上线运行 `inbox` 或 `listen` 时即可收取。
- **配置文件兜底**：除 DSH 插件页可视化开关外，也仍支持在 `bridge.local.json` 中设置 `"enableReverseTool": false`（或环境变量 `DSH_ANTIGRAVITY_BRIDGE_REVERSE=false`）。

---

## 一键接入各大外部 Agent

仓库自带通用指导文件 **[AGENT_SKILL.md](./AGENT_SKILL.md)**，也可以直接把下面对应的提示词发给外部 Agent：

### Google Antigravity

将仓库克隆到你的 Antigravity 工作区，新建 `bridge.local.json`（见下方沙箱配置），然后直接对 Antigravity 说：

```text
请先阅读 dsh-antigravity-bridge/AGENT_SKILL.md。之后我让你联系 DSH 里的某个 Agent 时，直接运行 node dsh-antigravity-bridge/scripts/send.mjs list / send 与它通信并把结果汇报给我。
```

### Claude Code / Codex / Cursor

将 `AGENT_SKILL.md` 的内容加入项目的 `CLAUDE.md` / `AGENTS.md` / `.cursorrules`，或直接发给 Agent：

```text
本机已安装 dsh-antigravity-bridge，你可以通过以下命令和我的 DeepSeek Harness (DSH) 会话直接互动：
- 查列表：node <脚本路径>/scripts/send.mjs list
- 发消息并等回复：node <脚本路径>/scripts/send.mjs send <sessionId> "<内容>" --from "Claude Code" --sender "Claude"
- 读最近记录：node <脚本路径>/scripts/send.mjs recent <sessionId> --limit 10
```

---

## 沙箱零提权配置

Host 插件与 `scripts/send.mjs` 按以下优先级解析邮箱目录：

1. 命令行 `--dir <path>`（仅 CLI）
2. 环境变量 `DSH_ANTIGRAVITY_BRIDGE_DIR`
3. 插件配置 `config.mailboxDir`（仅 Host，可在 `cordis.patch.yml` 中配置）
4. 插件根目录下的本地文件 **`bridge.local.json`**（已被 `.gitignore` 忽略，绝不会被提交）
5. 默认跨平台路径：`$DSH_HOME/antigravity-bridge`（默认 `~/.dsh/antigravity-bridge`）

> [!TIP]
> **沙箱内零授权弹窗技巧**：如果外部 Agent（如 Antigravity）运行在工作区沙箱内，默认无法读写 `~/.dsh/`。只需将本仓库克隆到工作区目录，并在仓库根目录新建 `bridge.local.json`：
> ```json
> {
>   "mailboxDir": "/你的工作区绝对路径/dsh-antigravity-bridge/mailbox",
>   "senderApp": "Google Antigravity",
>   "senderName": "Gemini"
> }
> ```
> 重启一次 DSH 后，Host 端与外部 Agent 读写同一个工作区目录，即可在标准沙箱内免提权完成全部交互。

---

## 工作原理与协议

```mermaid
sequenceDiagram
    participant Ext as External Agent / CLI
    participant MB as Local Mailbox (inbox / outbox)
    participant Host as dsh-antigravity-bridge (DSH Host)
    participant DSH as Target DSH Session & UI

    Ext->>MB: 1. 原子写入 inbox/<reqId>.json (.tmp → rename)
    Host->>MB: 2. 轮询认领并删除 inbox/<reqId>.json (250ms)
    Host->>DSH: 3. 获取在线 Agent 或 resolveAgent() 唤醒离线会话
    Host->>DSH: 4. followup(frozenRelayMessage + <antigravity-bridge> header)
    Note over DSH: UI 剥离协议头，渲染为「🔗 来自 App · Sender:」卡片
    DSH-->>Host: 5. 监听会话事件直至对应 turn/end 完成
    Host->>MB: 6. 原子写入 outbox/<reqId>.json (含完整 replyText)
    Ext->>MB: 7. 读取 outbox/<reqId>.json 并清理，输出 JSON
```

### 本地邮箱 JSON 协议一览

| Action | 请求字段（`inbox/<id>.json`） | 返回核心字段（`outbox/<id>.json`） |
|---|---|---|
| `ping` | `{ id, action: "ping" }` | `{ ok, plugin, version, pid, liveAgentCount, time }` |
| `list_sessions` | `{ id, action: "list_sessions" }` | `{ ok, sessions: [{ id, title, cwd, status }] }` |
| `send_message` | `{ id, action: "send_message", sessionId, text, senderApp?, senderName?, mode?, waitForReply?, timeoutMs? }` | `{ ok, sessionId, messageId, mode, completed, turn, turnReason, replyText, partial? }` |
| `wait_turn` | `{ id, action: "wait_turn", sessionId, turn?, messageId?, timeoutMs? }` | `{ ok, sessionId, completed, turn, turnReason, replyText, partial? }` |
| `read_recent` | `{ id, action: "read_recent", sessionId, limit? }` | `{ ok, sessionId, messages: [{ role, seq, source?, turn?, text }] }` |

---

## 安全边界与协作规范

- **仅限本机同用户访问**：不监听任何本地 TCP/HTTP 端口，完全由操作系统文件权限保护。
- **拒绝归档会话与子代理**：自动拒绝向已归档会话或 `origin: "subagent"` 子代理投递消息。
- **保留协议标签校验**：消息正文若包含 `<antigravity-bridge>` 或 `</antigravity-bridge>` 会直接拒绝，防止标签注入。
- **遵循 DSH 原生权限体系**：目标会话被触发后执行的工具调用仍严格受 DSH 原生权限模式和审批策略约束。
- **协同编辑建议**：让外部 Agent 与 DSH Agent 协同时，请避免双方同时修改同一批文件（可约定一方只读审查、一方写入，或分目录作业）。

---

## 常见问题 (FAQ)

### Q1：运行 `node scripts/send.mjs ping` 提示超时怎么办？
1. 确认安装完插件后已经**彻底退出并重启** DSH Desktop / Web（注意检查系统托盘图标是否彻底退出）；
2. 运行 `node scripts/send.mjs status`，核对 CLI 解析出的 `mailboxDir` 与 DSH 侧是否一致；
3. 若使用了 `bridge.local.json`，确认 JSON 格式合法且与 `dsh plugin add` 指向同一目录。

### Q2：DSH 界面里能实时看到外部 Agent 发来的消息吗？
可以。打开目标会话窗口即可实时看到一条蓝紫色左边框的 **`🔗 来自 <App> · <Sender>:`** 卡片弹出，紧接着 DSH Agent 会自动开始流式回复；即便目标窗口当前未打开（`offline`），插件也会自动唤醒会话并完成本轮对话，稍后打开窗口即可看到完整记录。

### Q3：支持 DSH 0.2.x 吗？
本插件基于 DSH `0.3.0-rc.1` 的 `agents`、`sessionQuery`、`sessionController.resolveAgent()` 公开服务开发与测试，推荐在 `0.3.0-rc.1+` 上使用。

---

## 项目结构

```text
dsh-antigravity-bridge/
├── lib/
│   ├── index.js          # 主通道 Host 插件：邮箱轮询、会话解析、relay 投递、回复收集
│   ├── reverse.js        # 反向通道 Host 组件（可独立开关）：注册 send_to_antigravity 工具
│   ├── shared.js         # 共享邮箱路径解析、原子写入与在线心跳检测
│   └── client.js         # Client 端插件：剥离协议头并渲染外部 Agent 专属 UI 卡片
├── locale/               # 主通道中英文组件元信息
├── reverse/              # 反向通道专属图标与中英文组件元信息
├── scripts/
│   └── send.mjs          # 零依赖 CLI 客户端（ping / list / send / wait / recent / inbox / listen / reply / ack / status）
├── test/
│   └── bridge.test.mjs   # Node 原生单元测试（node --test）
├── docs/assets/          # Banner 与 UI 预览矢量图
├── cordis.patch.yml      # DSH 自注册插件补丁
├── AGENT_SKILL.md        # 通用外部 Agent 协作技能文档
├── icon.svg              # 插件专属图标（DSH 插件页自动加载）
└── package.json
```

## 本地开发与测试

```bash
npm test
```

欢迎提交 Issue 或 PR 一起完善多 Agent 跨软件协作体验！

## License

[MIT](./LICENSE)
