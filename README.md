![dsh-antigravity-bridge banner](https://raw.githubusercontent.com/gsskvn/dsh-antigravity-bridge/main/docs/assets/banner.svg)

# dsh-multi-agent-bridge

**简体中文** · [English](./README.en.md)

> 原名 `dsh-antigravity-bridge`（GitHub 仓库地址保持不变，原有环境变量、本地邮箱与历史聊天卡片 100% 向下兼容）

[![Release](https://img.shields.io/github/v/release/gsskvn/dsh-antigravity-bridge?color=6366f1&label=Release)](https://github.com/gsskvn/dsh-antigravity-bridge/releases/latest) [![Tests](https://img.shields.io/github/actions/workflow/status/gsskvn/dsh-antigravity-bridge/test.yml?label=Tests)](https://github.com/gsskvn/dsh-antigravity-bridge/actions/workflows/test.yml) ![Components](https://img.shields.io/badge/Components-3%20Modular-2563eb) ![DSH Version](https://img.shields.io/badge/DSH-0.3%20%7C%200.4-0ea5e9) ![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-22c55e) ![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-10b981) [![MIT License](https://img.shields.io/badge/License-MIT-blue)](./LICENSE)

> **零外部依赖 · 零前置插件 · 不开放本地端口 · 三合一独立可开关多 Agent 通信中枢**  
> 一个插件同时打通 **跨软件 Agent 协作**（Google Antigravity / Claude Code / Codex / Cursor ↔ DSH）与 **DSH 内部会话互相聊天**（同步直取完整回复 + 异步派活 + 防死锁保护），并自带 **四色阵营专属自动展开聊天卡片**。

[三大组件一览](#三大独立可开关组件) · [四色卡片预览](#效果预览四色阵营聊天卡片与长文折叠) · [快速安装](#快速安装) · [DSH 内部互聊](#功能一dsh-内部会话互相聊天默认开启) · [跨软件协作](#功能二外部软件--dsh-跨软件协作默认开启) · [双向主动呼叫](#功能三dsh-主动呼叫外部-agent实验性--默认关闭) · [沙箱配置](#沙箱零提权配置) · [FAQ](#常见问题-faq)

---

## 三大独立可开关组件

安装后在 DSH 插件详情页 → **「包含的组件」** 中，三个模块各自拥有独立的图标与可视化开关，互不干扰、按需启停：

| 组件 | 入口 | 默认状态 | 核心能力 |
|---|---|---|---|
| **外部 Agent 桥接（主通道）** | `dsh-multi-agent-bridge` | **默认开启** | 让 Google Antigravity、Claude Code、Codex、Cursor 或本地脚本主动发消息给 DSH 活跃/离线会话并自动拿回完整回复 |
| **DSH 内部会话协作** | `dsh-multi-agent-bridge/peer` | **默认开启** | 让 DSH 内部不同独立会话互相发现、发消息、**默认同步直取完整回复**或异步派活、只读查历史/续等超时回合、内置防死锁与防刷屏 |
| **DSH 主动呼叫外部 Agent** | `dsh-multi-agent-bridge/reverse` | **默认关闭** | 按需开启后注册 `send_to_antigravity` 工具，搭配外部 `listen` 监听实现 DSH 主动呼叫外部 Agent 与离线未读信箱防丢 |

---

## 效果预览：四色阵营聊天卡片与长文折叠

![DSH Brand-Aware Auto-Expanding Bridge Cards Preview](https://raw.githubusercontent.com/gsskvn/dsh-antigravity-bridge/main/docs/assets/card-preview.svg)

前端 UI 插件（`lib/client.js`）专为 DSH `0.3.x / 0.4.x` 深度打磨，绝不破坏 React 托管节点，自带四项开箱即用的体验升级：

- **按阵营自动分色**：一眼分辨是谁发来的消息，自动适配浅色与深色主题：
  - 🔵 **DeepSeek 蓝 (`#2563eb`)** —— DSH 内部同伴会话来信（`💬 来自 DSH 会话 · <标题>`）
  - 🟣 **星光紫 (`#6366f1`)** —— Google Antigravity / Gemini 及默认外部来信
  - 🟠 **Claude 暖橙 (`#ea580c`)** —— Claude / Claude Code / Anthropic 来信（自动识别）
  - 🟢 **翡翠绿 (`#10a37f`)** —— Codex / OpenAI / ChatGPT 来信（自动识别）
- **仅自动展开桥接消息**：通过只读识别精确区分本插件消息与 DSH 其他系统通知，收到桥接消息时默认直接展开成聊天框；你手动折起后绝不强行弹回。
- **顶部标题自带单行摘要**：彩色标题右侧无缝拼接一句灰色内容预览，即使折起卡片也能一眼知道说了什么。
- **长消息清爽截断 + 发送方双向回显**：正文超过 4 行或 180 字时自动截断并附带同色系 **`展开全部内容（共 N 字）▾ / 收起部分内容 ▴`** 按钮；发送方的工具结果卡片也会同时展示 **`📤 发给……`** 与 **`📥 对方回复`**。

---

## 核心特性与生态定位

| 特性 | 说明 |
|---|---|
| **零前置第三方插件、零 npm 依赖** | Host、Peer、Reverse、CLI 与 Client 全部仅使用 Node.js 内置模块和 DSH 官方公开服务 |
| **零本地网络端口** | 跨软件通信采用纯本地原子文件队列（`.tmp → rename`），无端口冲突、无防火墙弹窗、无 HTTP 暴露面 |
| **同步直取回复 + 异步派活双模式** | 无论是跨软件还是 DSH 内部互聊，都支持「像打电话一样原地拿回对方完整回复」和「像留纸条一样发完即走」，超时还保留部分回复并支持无缝续等 |
| **原生防循环死锁 + 滑动窗口限流** | DSH 内部同步互聊内置进程内调用等待图，自动拦截 `A → B → A` 环形阻塞死锁；每对会话 60 秒滚动窗口上限防刷屏 |
| **在线直达 + 离线自动唤醒** | 目标在线直接投递；离线自动通过 `sessionController.resolveAgent()` 恢复（保留原会话模型选择） |
| **与社区插件零冲突** | 全部采用独立工具名（`dsh_list_sessions`、`dsh_message_session`、`dsh_read_session`、`send_to_antigravity`）与独立协议标签，可与官方 `session_send_message` 或 `dsh-agent-message` 和平共存或按需选用 |
| **沙箱友好** | 通过 `bridge.local.json` 或环境变量即可将邮箱映射到外部 Agent 工作区，沙箱内零提权弹窗直接收发 |

---

## 环境要求

| 组件 | 要求 |
|---|---|
| **DeepSeek Harness (DSH)** | `>=0.3.0-rc.1 <0.5.0-0`（已实机验证 `0.3.x` 与 `0.4.0-rc.1` Desktop / Web profile；纯 `headless`/`sdk` profile 不含 `sessionController`） |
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

### 方式二：在 DSH 官方实验性市场「发现」页一键订阅安装

本仓库根目录内置了符合 DSH 官方规范（`@deepseek-ai/dsh-plugin-market-index` Format 1）的插件索引文件 **`index.json`**：

1. 在 DSH 中打开 **插件 → 实验性插件**，开启 **「自定义插件索引」**；
2. 切换到新出现的 **「发现」** 标签页，点击 **「添加索引源」**，粘贴下面任意一个地址即可浏览介绍并一键安装：
   - Git 索引源：`https://github.com/gsskvn/dsh-antigravity-bridge`
   - 直链 JSON 源：`https://raw.githubusercontent.com/gsskvn/dsh-antigravity-bridge/main/index.json`

### 方式三：直接让你的 DSH Agent 自动安装

打开任意一个 DSH 会话，发送下面这句话：

> 帮我安装多 Agent 桥接插件，执行：`dsh plugin --profile desktop add github:gsskvn/dsh-antigravity-bridge`

### 方式四：本地克隆安装（推荐需要配置沙箱邮箱或二次开发的用户）

```bash
git clone https://github.com/gsskvn/dsh-antigravity-bridge.git
dsh plugin --profile desktop add "file:/绝对路径/dsh-antigravity-bridge"
```

> Windows 示例：`dsh plugin --profile desktop add "file:D:/tools/dsh-antigravity-bridge"`

> [!IMPORTANT]
> 安装完成后，请**彻底退出并重启一次 DSH Desktop / Web**（确认系统托盘图标也已退出）。插件通过内置 `cordis.patch.yml` 自动注册三大组件，无需手动修改配置文件。

---

## 功能一：DSH 内部会话互相聊天（默认开启）

开启 **「DSH 内部会话协作」**（默认开启）后，所有独立 DSH 会话自动获得 3 个协作工具（真实子代理与归档会话自动隔离，完美兼容 DSH 原生 `@` 会话引用）：

| 工具名 | 作用 | 核心亮点 |
|---|---|---|
| `dsh_list_sessions` | 查找 DSH 内所有可协作的独立会话 | 支持按标题 / 工作目录 / ID 关键词筛选，自动排除本会话、归档会话与真实子代理，清晰标注在线/离线状态 |
| `dsh_message_session` | 给目标 DSH 会话发消息 | **`followup` 默认 `waitForReply: true`**（像打电话直接把对方本轮完整回复带回，对方无需再调工具反向发信）；派后台长活可传 `waitForReply: false`；支持 `followup` / `inject` / `steer`、离线自动唤醒、**防环形死锁检测**与 60 秒限流 |
| `dsh_read_session` | 只读看历史 / 续等超时回合 | 不传 `waitTurn` 时只读查看对方最近 8~30 条消息（不唤醒离线会话，自动美化桥接标签）；传入 `waitTurn` 或 `waitMessageId` 时无缝续等长回合完成并拿回完整回复 |

### 日常怎么用？
- **直接让它问同伴**：`帮我问一下「后端联调」会话，接口字段改完了没` → 自动调用 `dsh_list_sessions` + `dsh_message_session`，原地把对方回复汇报给你；
- **配合官方 `@` 引用**：在输入框打 `@` 选目标会话，说 `@前端会话 帮我核对一下构建产物` → 直接用引用里的 `sessionId` 通信；
- **派后台活不等结果**：`告诉「测试会话」跑一遍全量回归，不用等它跑完` → 自动传 `waitForReply: false` 立刻返回。

---

## 功能二：外部软件 → DSH 跨软件协作（默认开启）

> [!TIP]
> - 通过 **方式一 / 方式二 / 方式三** 安装时，CLI 脚本位于：`~/.dsh/profiles/desktop/node_modules/dsh-multi-agent-bridge/scripts/send.mjs`
> - 通过 **方式四** 本地克隆安装时，CLI 脚本即仓库根目录下的 `scripts/send.mjs`

### 常用命令速查

```bash
# 1. 实时心跳检测（查看版本、三大组件在线状态与监听灯）
node scripts/send.mjs ping

# 2. 列出所有可通信的独立 DSH 会话
node scripts/send.mjs list

# 3. 以 Google Antigravity 身份发消息（渲染为 🟣 紫卡）并自动等待完整回复
node scripts/send.mjs send <sessionId> "请只读核对当前项目的测试状态，不要修改文件。" \
  --from "Google Antigravity" --sender "Gemini"

# 4. 以 Claude Code 身份发消息（自动渲染为 🟠 Claude 暖橙卡）
node scripts/send.mjs send <sessionId> "请帮我验证刚才的补丁改动。" \
  --from "Claude Code" --sender "Claude"

# 5. 以 Codex 身份发消息（自动渲染为 🟢 翡翠绿卡）
node scripts/send.mjs send <sessionId> "构建已完成，请继续端到端验证。" \
  --from "Codex" --sender "OpenAI Codex"

# 6. 长回合超时后无缝续等（按 turn 或 --message-id）
node scripts/send.mjs wait <sessionId> <turn> --timeout 300000

# 7. 只读查看目标会话最近 10 条消息（不唤醒、不触发新轮次）
node scripts/send.mjs recent <sessionId> --limit 10
```

### 全部 CLI 命令与参数

| 命令 | 说明 |
|---|---|
| `node scripts/send.mjs status` | 查看 `status.json`、实时监听开关（`listenerOnline`）与未读信件数（`unreadFromDsh`） |
| `node scripts/send.mjs ping` | 向运行中的 DSH 发送实时心跳探测（返回 `peerToolsEnabled`、`reverseToolEnabled` 等状态） |
| `node scripts/send.mjs list` | 列出全部可投递的独立会话 |
| `node scripts/send.mjs send <sessionId> <消息>` | 投递外部 Agent 消息，默认等待本轮完成并返回完整回复（超时带回部分文本） |
| `node scripts/send.mjs wait <sessionId> <turn>` | 无缝继续等待指定轮次（或 `--message-id <id>`）结束并拿回完整回复 |
| `node scripts/send.mjs recent <sessionId>` | 只读读取最近 N 条消息 |
| `node scripts/send.mjs inbox` | 查看 DSH Agent 通过 `send_to_antigravity` 主动发来的未读消息 |
| `node scripts/send.mjs listen` | 实时监听 DSH 主动来信（收到即输出 JSON 退出，适配后台异步唤醒） |
| `node scripts/send.mjs reply <messageId> <回复>` | 回复正在等待中的 DSH `send_to_antigravity` 调用并归档来信 |
| `node scripts/send.mjs ack <messageId>` | 归档已读的 DSH 通知消息 |

| 参数 | 环境变量 | 默认值 | 说明 |
|---|---|---|---|
| `--from <app>` | `DSH_BRIDGE_FROM` | `Google Antigravity` | 来源软件名（同时自动决定卡片品牌色：紫 / 橙 / 绿） |
| `--sender <name>` | `DSH_BRIDGE_SENDER` | `Antigravity Agent` | 发送方显示名称 |
| `--mode <mode>` | — | `followup` | `followup`（新轮次）/ `inject`（补充上下文）/ `steer`（立即介入，仅 running） |
| `--no-wait` | — | `false` | 入队后立即返回，不等待回复 |
| `--message-id <id>` | — | — | 配合 `wait` 使用，按 `messageId` 继续等待 |
| `--timeout <ms>` | — | `300000` | 等待超时（毫秒，默认 5 分钟；`listen` 传 `0` 为持续监听） |
| `--limit <n>` | — | `10` | `recent` 读取条数（最大 50） |
| `--dir <path>` | `DSH_MULTI_AGENT_BRIDGE_DIR` | 自动解析 | 覆盖邮箱目录路径（兼容旧 `DSH_ANTIGRAVITY_BRIDGE_DIR`） |

---

## 功能三：DSH 主动呼叫外部 Agent（实验性 · 默认关闭）

> **为什么默认关闭？**
>
> 由于 Google Antigravity 等外部客户端的安全机制限制，目前暂不支持由 DSH 直接向外部软件的空闲对话强行发起新对话。因此反向通道默认关闭，日常只开启“外部 → DSH”与“DSH ↔ DSH 内部协作”。

如需体验 **DSH 主动呼叫正在工作的外部 Agent**，只需两步：
1. 在 DSH 插件详情页 → **「包含的组件」** 中，打开 **「DSH 主动呼叫外部 Agent（实验性 · 默认关闭）」**；
2. 在 Antigravity 等外部 Agent 聊天框中说一句 **「开启 DSH 监听」**（内部会后台运行 `node scripts/send.mjs listen` 并在每次回复后自动续听）。

- **重启提醒**：关闭或重启外部软件时监听进程会同步退出，重启后再次发送 **「开启 DSH 监听」** 即可恢复实时双向通话；
- **离线防丢**：未开启监听时，DSH 发出的消息不会丢失，会安全存入 `from-dsh/` 未读信箱，卡片上也会给出清晰提示，随时说 **「查收 DSH 信箱」** 即可读取。

---

## 一键接入各大外部 Agent

仓库自带通用技能指南 **[AGENT_SKILL.md](./AGENT_SKILL.md)**，也可以直接把对应提示词发给你的外部 Agent：

### Google Antigravity（🟣 紫卡）

```text
请先阅读 dsh-antigravity-bridge/AGENT_SKILL.md。之后我让你联系 DSH 里的某个会话时，直接运行 node dsh-antigravity-bridge/scripts/send.mjs list / send 与它通信并把结果汇报给我；我喊“开启监听 / 关闭监听 / 查收 DSH 信箱”时按文档执行。
```

### Claude Code（🟠 橙卡）

将以下指令加入 `CLAUDE.md` 或直接发给 Claude Code：

```text
本机已安装 dsh-antigravity-bridge，你可以通过以下命令与 DeepSeek Harness (DSH) 会话直接互动（卡片将自动渲染为 Claude 暖橙色）：
- 查列表：node <脚本路径>/scripts/send.mjs list
- 发消息并等回复：node <脚本路径>/scripts/send.mjs send <sessionId> "<内容>" --from "Claude Code" --sender "Claude"
- 超时续等：node <脚本路径>/scripts/send.mjs wait <sessionId> <turn>
- 读最近记录：node <脚本路径>/scripts/send.mjs recent <sessionId> --limit 10
```

### Codex / Cursor（🟢 绿卡 / 🟣 紫卡）

将 `AGENT_SKILL.md` 加入 `AGENTS.md` / `.cursorrules`，调用 `send` 时将 `--from` 设为 `"Codex"`（自动渲染翡翠绿卡）或 `"Cursor"` 即可。

---

## 沙箱零提权配置

Host 插件与 `scripts/send.mjs` 按以下优先级解析邮箱目录：

1. 命令行 `--dir <path>`（仅 CLI）
2. 环境变量 `DSH_MULTI_AGENT_BRIDGE_DIR`（兼容旧 `DSH_ANTIGRAVITY_BRIDGE_DIR`）
3. 插件配置 `config.mailboxDir`（仅 Host）
4. 插件根目录下的本地文件 **`bridge.local.json`**（已被 `.gitignore` 忽略，绝不会被提交）
5. 默认跨平台路径：`$DSH_HOME/antigravity-bridge`（默认 `~/.dsh/antigravity-bridge`）

> [!TIP]
> **沙箱内零弹窗技巧**：如果外部 Agent 运行在工作区沙箱内，无法直接读写 `~/.dsh/`，只需将本仓库克隆到工作区，并在根目录新建 `bridge.local.json`：
> ```json
> {
>   "mailboxDir": "/你的工作区绝对路径/dsh-antigravity-bridge/mailbox",
>   "senderApp": "Google Antigravity",
>   "senderName": "Gemini"
> }
> ```
> 重启一次 DSH 后，Host 与外部 Agent 读写同一工作区目录，即可在沙箱内免提权完成全部通信。

---

## 工作原理与架构

```mermaid
flowchart LR
    subgraph EXT["外部 AI Agent（紫 / 橙 / 绿）"]
      CLI["scripts/send.mjs CLI"]
    end

    subgraph MB["本地原子文件邮箱（零端口）"]
      IN["inbox / outbox"]
      REV["from-dsh / replies / listener.json"]
    end

    subgraph DSH["DeepSeek Harness 0.3+ 进程"]
      CORE["lib/dsh-core.js（共用会话/回合引擎）"]
      HOST["lib/index.js（主通道 · 默认开）"]
      PEER["lib/peer.js（内部协作 · 默认开）"]
      RMOD["lib/reverse.js（反向呼叫 · 默认关）"]
      UI["lib/client.js（四色自动展开卡片 UI）"]
      S1["DSH 会话 A"]
      S2["DSH 会话 B"]
    end

    CLI <-->|"原子读写"| IN
    IN <--> HOST
    HOST --> CORE
    PEER --> CORE
    CORE <--> S1
    CORE <--> S2
    S1 -.->|"dsh_message_session (🔵 蓝卡 + 防死锁)"| S2
    S1 -->|"send_to_antigravity"| RMOD
    RMOD <--> REV
    REV <-->|"listen / reply / inbox"| CLI
    UI -.->|"自动展开 + 品牌色 + 长文截断"| S1
    UI -.->|"自动展开 + 品牌色 + 长文截断"| S2
```

### 本地邮箱 JSON 协议一览

| Action | 请求字段（`inbox/<id>.json`） | 返回核心字段（`outbox/<id>.json`） |
|---|---|---|
| `ping` | `{ id, action: "ping" }` | `{ ok, plugin, version, pid, liveAgentCount, peerToolsEnabled, reverseToolEnabled, listenerOnline, time }` |
| `list_sessions` | `{ id, action: "list_sessions" }` | `{ ok, sessions: [{ id, title, cwd, status }] }` |
| `send_message` | `{ id, action: "send_message", sessionId, text, senderApp?, senderName?, mode?, waitForReply?, timeoutMs? }` | `{ ok, sessionId, messageId, mode, completed, turn, turnReason, replyText, partial? }` |
| `wait_turn` | `{ id, action: "wait_turn", sessionId, turn?, messageId?, timeoutMs? }` | `{ ok, sessionId, completed, turn, turnReason, replyText, partial? }` |
| `read_recent` | `{ id, action: "read_recent", sessionId, limit? }` | `{ ok, sessionId, messages: [{ role, seq, source?, turn?, text }] }` |

---

## 安全边界与常见问题 (FAQ)

### 安全边界
- **仅限本机同用户访问**：不开放任何 TCP/HTTP 端口，完全受操作系统文件权限保护。
- **隔离归档会话与子代理**：跨软件与 DSH 内部协作均拒绝向已归档会话或 `origin: "subagent"` 子代理投递消息，且子代理无法调用内部互聊工具。
- **协议标签防注入**：正文包含 `<antigravity-bridge>` 或 `<dsh-peer-bridge>` 保留标签时会被直接拒绝。
- **防死锁与防刷屏**：内部同步等待自动检测环形阻塞依赖，且每对会话 60 秒默认限流 12 条（可通过 `pairRateLimit` 调整）。

### 常见问题

**Q1：装了 `dsh-plugin-console`（插件控制台）后，激活新工具提示 `unable to update the active tool set` 怎么办？**
如果你此前卸载或停用了其他跨会话插件，但 `~/.dsh/plugin-console/tool-governance.json` 的 `pinnedTools` 里还残留着旧的失效工具名，`dsh-plugin-console` 会因为检测不到旧固定工具而拒绝更新工具列表。只需把 `tool-governance.json` 中的旧工具名清理掉（清空为 `[]` 或替换为 `["dsh_list_sessions", "dsh_message_session", "dsh_read_session"]`）并重载插件控制台 / 重启 DSH 即可。

**Q2：运行 `node scripts/send.mjs ping` 提示超时怎么办？**
1. 确认安装完插件后已经**彻底退出并重启** DSH Desktop / Web（注意系统托盘）；
2. 运行 `node scripts/send.mjs status`，核对 CLI 与 DSH 解析出的 `mailboxDir` 是否一致；
3. 若使用了 `bridge.local.json`，检查 JSON 语法是否合法。

**Q3：收到桥接消息时会自动展开其他无关的系统通知吗？**
不会。`lib/client.js` 只会精确识别携带本插件协议标签的桥接卡片并自动展开一次；其他定时任务、Webhook 等无关触发通知保持 DSH 原样完全不动。

---

## 项目结构

```text
dsh-antigravity-bridge/
├── lib/
│   ├── dsh-core.js       # 共用底层：会话枚举、离线唤醒、回合等待、超时续等与历史格式化
│   ├── index.js          # 主通道 Host 组件：外部邮箱轮询、relay 投递与回复收集
│   ├── peer.js           # 内部协作 Host 组件（默认开）：dsh_list_sessions / dsh_message_session / dsh_read_session
│   ├── reverse.js        # 反向呼叫 Host 组件（默认关）：send_to_antigravity 工具
│   ├── shared.js         # 邮箱路径解析、原子写入、在线心跳与卡片预览工具
│   └── client.js         # Client 端插件：四色品牌卡片、自动展开、顶部预览与长文截断按钮
├── locale/               # 主通道中英文组件元信息
├── peer/                 # DSH 内部会话协作专属深海蓝图标与中英文元信息
├── reverse/              # 反向呼叫组件专属图标与中英文元信息
├── scripts/
│   └── send.mjs          # 零依赖 CLI（ping / list / send / wait / recent / inbox / listen / reply / ack / status）
├── test/
│   └── bridge.test.mjs   # Node 原生单元测试（10 项全覆盖，node --test）
├── docs/assets/          # 全新 Banner 与四色卡片预览矢量图
├── cordis.patch.yml      # DSH 三组件自注册补丁
├── index.json            # DSH 官方实验性市场标准插件索引（Format 1）
├── AGENT_SKILL.md        # 通用外部 Agent 协作技能文档
├── icon.svg              # 插件主图标
└── package.json
```

## 本地开发与测试

```bash
npm test
```

欢迎提交 Issue 或 PR 一起完善多 Agent 协作体验！

## License

[MIT](./LICENSE)
