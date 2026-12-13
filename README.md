<div align="center">

<img src="./docs/assets/banner.svg" alt="dsh-antigravity-bridge banner" width="100%" />

<h1>dsh-antigravity-bridge</h1>

<p>
  <strong>零外部依赖 · 零前置插件 · 不开放本地端口</strong><br />
  让 <strong>Google Antigravity、Claude Code、Codex、Cursor</strong> 或任意外部脚本，直接与运行中的 <strong>DeepSeek Harness (DSH)</strong> 会话实时通信协作
</p>

<p>
  <a href="https://github.com/gsskvn/dsh-antigravity-bridge/releases/latest"><img src="https://img.shields.io/github/v/release/gsskvn/dsh-antigravity-bridge?color=6366f1&label=Release" alt="Release" /></a>
  <a href="https://github.com/gsskvn/dsh-antigravity-bridge/actions/workflows/test.yml"><img src="https://github.com/gsskvn/dsh-antigravity-bridge/actions/workflows/test.yml/badge.svg" alt="Tests" /></a>
  <img src="https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.1-0ea5e9" alt="DSH Version" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D18-22c55e" alt="Node.js" />
  <img src="https://img.shields.io/badge/Dependencies-0-10b981" alt="Zero Dependencies" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License" /></a>
</p>

<p>
  <strong>简体中文</strong> · <a href="./README.en.md">English</a>
</p>

<p>
  <a href="#快速安装">快速安装</a> ·
  <a href="#效果预览">效果预览</a> ·
  <a href="#与其他方案对比">方案对比</a> ·
  <a href="#使用指南">使用指南</a> ·
  <a href="#沙箱零提权配置">沙箱配置</a> ·
  <a href="#工作原理与协议">工作原理</a> ·
  <a href="#常见问题-faq">FAQ</a>
</p>

</div>

---

## 为什么做这个插件？

当你在同一台电脑上同时使用 **DeepSeek Harness (DSH)** 和其他 AI Agent 工具（如 Google Antigravity、Claude Code、Codex、Cursor）时，往往会遇到三个痛点：

1. **手动复制粘贴效率低**：想让 Antigravity 写好代码、再交由 DSH 里熟悉本机环境的 Agent 做部署验证，全靠人肉来回粘贴；
2. **冒充人类身份不清晰**：手动贴进 DSH 聊天框时，底层来源是 `user`，DSH Agent 根本分不清这是人类在说话，还是外部 Agent 发来的协作交底；
3. **跨进程通信难打通**：DSH 桌面端默认不对外开放远程投递接口，而 `dsh --profile headless` 又无法直接接管桌面端正在运行的 `cordis` 预设会话。

**`dsh-antigravity-bridge`** 用一种极简、安全、零依赖的本地文件邮箱机制彻底打通了这一环：
- 外部 Agent 通过轻量 CLI 列出 DSH 里的全部活跃会话；
- 向任意在线或离线会话投递带**真实外部来源标记**的消息（离线自动通过 `sessionController` 唤醒）；
- DSH 聊天界面自动渲染为醒目的**外部 Agent 专属卡片**；
- 等待对方完成这一轮思考与回复后，**自动把完整正文传回外部 Agent**。

---

## 效果预览

<div align="center">
  <img src="./docs/assets/card-preview.svg" alt="DSH External Agent Relay Card Preview" width="88%" />
</div>

> [!NOTE]
> 消息底层持久化为 `source.kind = "dsh-antigravity-bridge"`、`form = "relay"`，并附带模型可见的 `<antigravity-bridge>` 协议头；前端 `lib/client.js` 会自动剥离原始协议头并渲染为带蓝紫色左边框的 **`🔗 来自 <App> · <Sender>:`** 卡片，浅色/深色主题自动适配。

---

## 核心特性

| 特性 | 说明 |
|---|---|
| **零前置第三方插件** | 不依赖 `dsh-agent-message`、`@muou000/dsh-antigravity` 或任何第三方 npm 包；Host 与 CLI 全部仅使用 Node.js 内置模块与 DSH 官方服务 |
| **零本地网络端口** | 纯本地原子文件队列（`inbox/` + `outbox/`），无端口冲突、无防火墙拦截、无浏览器 SSRF/CORS 风险 |
| **沙箱友好** | 支持通过 `bridge.local.json` 或环境变量把邮箱目录映射到外部 Agent 工作区，沙箱内免授权直接收发 |
| **真实外部身份** | 绝不伪装成 `user` 输入；目标 DSH Agent 能 100% 识别发信方软件与名称 |
| **在线直达 + 离线唤醒** | 目标在线时直接排队；离线时自动通过 `sessionController.resolveAgent()` 恢复后投递，并保留原会话模型设置 |
| **多种投递与只读模式** | 支持 `followup`（新开独立轮次）、`inject`（补充上下文）、`steer`（立即介入）、`--no-wait`（发完即走）及 `recent`（只读历史） |
| **全平台、全工具通用** | 支持 Windows / macOS / Linux；适用于 Antigravity、Claude Code、Codex、Cursor 及任意自动化脚本 |

---

## 与其他方案对比

| 能力 / 特性 | 手动复制粘贴 | `dsh-agent-message` | `dsh --profile headless` | **`dsh-antigravity-bridge`** |
|---|:---:|:---:|:---:|:---:|
| 跨软件通信（Antigravity / Claude Code ↔ DSH） | 手动 | ❌ 仅限 DSH 同进程 | ⚠️ 无法接管桌面端 `cordis` 会话 | ✅ **原生支持** |
| 真实外部 Agent 身份卡片（不伪装人类） | ❌ | ✅ 进程内会话卡片 | ❌ | ✅ **外部来源专属卡片** |
| 自动拿回目标回复 | 手动 | 需对方反向调用 | ✅ | ✅ **自动等待并回传** |
| 不开放本地 TCP/HTTP 端口 | ✅ | ✅ | ✅ | ✅ **纯本地原子文件队列** |
| 离线会话自动唤醒 | 手动打开 | ✅ | ❌ | ✅ **自动 `resolveAgent()`** |
| 第三方前置插件依赖 | 无 | 无 | 无 | **无** |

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
> - 通过 **方式一/方式二** 安装时，CLI 脚本路径通常为：`~/.dsh/profiles/desktop/node_modules/dsh-antigravity-bridge/scripts/send.mjs`
> - 通过 **方式三** 本地克隆安装时，脚本路径即仓库根目录下的 `scripts/send.mjs`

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
| `node scripts/send.mjs recent <sessionId>` | 只读读取最近 N 条消息，不唤醒也不触发新轮次 |

| 参数 | 环境变量 | 默认值 | 说明 |
|---|---|---|---|
| `--from <app>` | `DSH_BRIDGE_FROM` | `Google Antigravity` | 来源软件名称（显示在卡片头部） |
| `--sender <name>` | `DSH_BRIDGE_SENDER` | `Antigravity Agent` | 发送方昵称（显示在卡片头部） |
| `--mode <mode>` | — | `followup` | `followup`（新轮次）/ `inject`（补充上下文）/ `steer`（立即介入，仅 running） |
| `--no-wait` | — | `false` | 投递入队后立即返回，不等待回复 |
| `--timeout <ms>` | — | `120000` | 等待目标回复的超时时间（毫秒） |
| `--limit <n>` | — | `10` | `recent` 命令读取条数（最大 50） |
| `--dir <path>` | `DSH_ANTIGRAVITY_BRIDGE_DIR` | 自动解析 | 覆盖邮箱目录路径 |

---

## 一键接入各大外部 Agent

仓库自带通用指导文件 **[AGENT_SKILL.md](./AGENT_SKILL.md)**，也可直接复制下方提示词发给对应的外部 Agent：

<details>
<summary><strong>Google Antigravity（推荐）</strong></summary>

将仓库克隆到你的 Antigravity 工作区，新建 `bridge.local.json`（见下方沙箱配置），然后直接对 Antigravity 说：

```text
请先阅读 dsh-antigravity-bridge/AGENT_SKILL.md。之后我让你联系 DSH 里的某个 Agent 时，直接运行 node dsh-antigravity-bridge/scripts/send.mjs list / send 与它通信并把结果汇报给我。
```

</details>

<details>
<summary><strong>Claude Code / Codex / Cursor</strong></summary>

将 `AGENT_SKILL.md` 的内容加入项目的 `CLAUDE.md` / `AGENTS.md` / `.cursorrules`，或直接发给 Agent：

```text
本机已安装 dsh-antigravity-bridge，你可以通过以下命令和我的 DeepSeek Harness (DSH) 会话直接互动：
- 查列表：node <脚本路径>/scripts/send.mjs list
- 发消息并等回复：node <脚本路径>/scripts/send.mjs send <sessionId> "<内容>" --from "Claude Code" --sender "Claude"
- 读最近记录：node <脚本路径>/scripts/send.mjs recent <sessionId> --limit 10
```

</details>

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

<details>
<summary><strong>查看完整本地邮箱 JSON 协议定义</strong></summary>

#### 1. `ping`
```json
// Request (inbox/<id>.json)
{ "id": "req-1", "action": "ping" }

// Response (outbox/<id>.json)
{ "id": "req-1", "ok": true, "plugin": "dsh-antigravity-bridge", "version": "1.0.0", "pid": 12408, "liveAgentCount": 1, "time": "..." }
```

#### 2. `list_sessions`
```json
// Request
{ "id": "req-2", "action": "list_sessions" }

// Response
{
  "id": "req-2",
  "ok": true,
  "sessions": [
    { "id": "session-...", "title": "插件设置", "cwd": "/path/to/workspace", "status": "idle" }
  ]
}
```

#### 3. `send_message`
```json
// Request
{
  "id": "req-3",
  "action": "send_message",
  "sessionId": "session-...",
  "text": "你好！",
  "senderApp": "Google Antigravity",
  "senderName": "Gemini",
  "mode": "followup",
  "waitForReply": true,
  "timeoutMs": 120000
}

// Response
{
  "id": "req-3",
  "ok": true,
  "sessionId": "session-...",
  "messageId": "uuid",
  "mode": "followup",
  "deliveredAt": "...",
  "completedAt": "...",
  "waited": true,
  "completed": true,
  "turn": 136,
  "turnReason": { "kind": "completed" },
  "replyText": "目标 Agent 的完整文本回复"
}
```

#### 4. `read_recent`
```json
// Request
{ "id": "req-4", "action": "read_recent", "sessionId": "session-...", "limit": 10 }

// Response
{
  "id": "req-4",
  "ok": true,
  "sessionId": "session-...",
  "messages": [
    { "role": "user", "seq": 10, "source": "user", "text": "..." },
    { "role": "assistant", "seq": 15, "turn": 2, "text": "..." }
  ]
}
```

</details>

---

## 安全边界与协作规范

- **仅限本机同用户访问**：不监听任何本地 TCP/HTTP 端口，完全由操作系统文件权限保护。
- **拒绝归档会话与子代理**：自动拒绝向已归档会话或 `origin: "subagent"` 子代理投递消息。
- **保留协议标签校验**：消息正文若包含 `<antigravity-bridge>` 或 `</antigravity-bridge>` 会直接拒绝，防止标签注入。
- **不绕过 DSH 权限体系**：目标会话被触发后执行的工具调用仍严格受 DSH 原生权限模式和审批策略约束。
- **协作建议**：让外部 Agent 与 DSH Agent 协同时，请避免双方**同时修改同一批文件**（可约定一方只读审查、一方写入，或分目录作业）。

---

## 常见问题 (FAQ)

<details>
<summary><strong>Q1: 运行 <code>node scripts/send.mjs ping</code> 提示超时怎么办？</strong></summary>

1. 确认安装完插件后已经**彻底退出并重启** DSH Desktop / Web（注意检查右下角托盘图标是否真的退出）；
2. 运行 `node scripts/send.mjs status`，核对 CLI 解析出的 `mailboxDir` 与 DSH 侧是否一致；
3. 若使用了 `bridge.local.json`，确认 JSON 格式合法且与 `dsh plugin add` 指向的是同一个目录。

</details>

<details>
<summary><strong>Q2: DSH 界面里能实时看到外部 Agent 发来的消息吗？</strong></summary>

可以。打开目标会话窗口即可实时看到一条蓝紫色左边框的 **`🔗 来自 <App> · <Sender>:`** 卡片弹出，紧接着 DSH Agent 会自动开始流式回复；即便目标窗口当前未打开（`offline`），插件也会自动唤醒会话并完成这一轮对话，稍后你点开窗口一样能看到完整记录。

</details>

<details>
<summary><strong>Q3: 支持 DSH 0.2.x 吗？</strong></summary>

本插件基于 DSH `0.3.0-rc.1` 的 `agents`、`sessionQuery`、`sessionController.resolveAgent()` 公开服务开发与测试，推荐在 `0.3.0-rc.1+` 上使用。

</details>

---

## 项目结构

```text
dsh-antigravity-bridge/
├── lib/
│   ├── index.js          # Host 端插件：邮箱轮询、会话解析、relay 投递、回复收集
│   └── client.js         # Client 端插件：剥离协议头并渲染外部 Agent 专属 UI 卡片
├── scripts/
│   └── send.mjs          # 零依赖 CLI 客户端（ping / list / send / recent / status）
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
