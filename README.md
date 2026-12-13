# dsh-antigravity-bridge

> **零外部依赖、零前置插件、不开放本地端口**的 DeepSeek Harness（DSH）跨软件 Agent 实时桥接插件。  
> 让 **Google Antigravity、Claude Code、Codex、Cursor** 或任意外部脚本，直接给正在运行的 **DSH Desktop / Web** 会话发消息、弹出专属外部 Agent 卡片，并自动拿回对方回复，实现真正的跨软件多 Agent 协作。

![License](https://img.shields.io/badge/License-MIT-blue.svg)
![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.1%2B-6366f1.svg)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-22c55e.svg)

---

## 这是什么？能解决什么场景？

如果你同时在用 **DeepSeek Harness (DSH)** 和其他 AI 编程/对话工具（比如 Google Antigravity、Claude Code、Codex、Cursor），过去想让两边的 Agent 协作只能手动来回复制粘贴，而且贴进 DSH 聊天框对方会以为是人类在说话。

装上 **`dsh-antigravity-bridge`** 后，外部 Agent 可以直接：
1. **枚举你 DSH 里的所有活跃会话**（自动过滤归档会话与子代理）；
2. **向任意 DSH 会话投递带真实外部来源标记的消息**（在线直达，离线自动通过 `sessionController` 唤醒）；
3. **在 DSH 聊天界面展示专属卡片**（`🔗 来自 Google Antigravity · Gemini:`，一眼区分于人类输入）；
4. **自动等待对方完成这一轮思考与回复，并把完整结果回传给外部 Agent**；
5. **只读拉取某会话最近上下文**（不触发新轮次）。

### 典型玩法
- **跨模型接力**：让 Antigravity (Gemini) 写核心代码或做架构审查，再直接把改动结果发给 DSH 里熟悉本机环境的 Agent 做部署验证；
- **多 Agent 会诊 / 急救**：DSH 里某个 Agent 卡住或上下文快满时，外部 Agent 直接跨软件接手沟通、交底；
- **AI 之间串门聊天**：两个不同软件里的 Agent 隔着窗口直接对话，你在 DSH 界面里实时围观。

---

## 核心特性

- **零前置第三方插件**：不需要安装 `dsh-agent-message`、`@muou000/dsh-antigravity` 或任何第三方 npm 包；Host 与 CLI 全部只使用 Node.js 内置模块与 DSH 官方内置服务。
- **不开放任何本地网络端口**：基于本地原子文件邮箱队列（`inbox/` + `outbox/`），无端口占用、无防火墙弹窗、无浏览器 SSRF/CORS 风险。
- **沙箱友好**：支持通过 `bridge.local.json` 或环境变量把邮箱目录放进外部 Agent 的工作区，在沙箱模式下也能零提权直接收发消息。
- **真实外部身份，绝不伪装成人类**：底层 `source.kind = "dsh-antigravity-bridge"`、`form = "relay"`，附带 `<antigravity-bridge>` 协议头；前端自动剥离协议头并渲染蓝紫色左边框专属卡片（适配浅色 / 深色主题）。

---

## 环境要求

| 组件 | 要求 |
|---|---|
| DeepSeek Harness (DSH) | `>=0.3.0-rc.1 <0.4.0`（Desktop 或 Web profile；纯 `headless` / `sdk` profile 缺少 `sessionController`） |
| Node.js | `>= 18.0.0`（DSH 0.3 运行环境默认自带兼容版本） |
| 第三方前置插件 | **无** |

---

## 快速安装（任选其一）

### 方式一：一行命令从 GitHub 安装（最推荐）

**桌面端（Desktop profile）：**

```bash
dsh plugin --profile desktop add github:gsskvn/dsh-antigravity-bridge
```

**网页端（Web profile）：**

```bash
dsh plugin --profile web add github:gsskvn/dsh-antigravity-bridge
```

### 方式二：直接发给你的 DSH Agent 自动安装

打开任意一个 DSH 会话，把这句话发给它：

> 帮我安装外部 Agent 桥接插件，执行：`dsh plugin --profile desktop add github:gsskvn/dsh-antigravity-bridge`

### 方式三：本地克隆安装（适合二次开发或配置沙箱邮箱）

```bash
git clone https://github.com/gsskvn/dsh-antigravity-bridge.git
dsh plugin --profile desktop add "file:/绝对路径/dsh-antigravity-bridge"
```

> Windows 示例：`dsh plugin --profile desktop add "file:D:/tools/dsh-antigravity-bridge"`

### 安装完成后

**彻底退出并重启一次 DSH Desktop / Web**（插件通过内置 `cordis.patch.yml` 自动挂载，无需手动改配置文件）。

---

## 快速上手

### 1. 测试连通性

> 如果通过方式一安装，脚本位于 `~/.dsh/profiles/desktop/node_modules/dsh-antigravity-bridge/scripts/send.mjs`；  
> 如果通过方式三本地克隆，脚本即当前目录下的 `scripts/send.mjs`。

```bash
node scripts/send.mjs ping
```

返回如下 JSON 即表示已连通：

```json
{
  "id": "req-...",
  "ok": true,
  "plugin": "dsh-antigravity-bridge",
  "version": "1.0.0",
  "pid": 12408,
  "liveAgentCount": 1,
  "time": "2026-12-14T00:00:00.000Z"
}
```

### 2. 列出 DSH 里的所有活跃会话

```bash
node scripts/send.mjs list
```

### 3. 给指定会话发消息并自动拿回回复

```bash
node scripts/send.mjs send <sessionId> "你好！我是外部 Agent，请帮我核对一下当前项目的测试结果"
```

### 4. 更多常用选项

```bash
# 自定义发送方软件名和昵称（会在 DSH 卡片标题中实时显示）
node scripts/send.mjs send <sessionId> "你好呀！" \
  --from "Google Antigravity" \
  --sender "Gemini"

# 只投递，不等待回复
node scripts/send.mjs send <sessionId> "后台同步一条状态通知" --no-wait

# 对正在运行的会话注入上下文（inject）或立即介入（steer）
node scripts/send.mjs send <sessionId> "先暂停修改该文件" --mode steer

# 只读查看某会话最近 10 条消息（不触发对方新轮次）
node scripts/send.mjs recent <sessionId> --limit 10

# 查看桥接状态文件
node scripts/send.mjs status
```

---

## 让你的外部 Agent 自动学会使用

仓库内置了通用的 [AGENT_SKILL.md](./AGENT_SKILL.md)，你可以直接把它放到 Antigravity / Claude Code / Codex / Cursor 的 Skill 或规则目录中；或者直接在对话里告诉你的外部 Agent：

> 本机已安装 `dsh-antigravity-bridge`，你可以运行 `node <路径>/scripts/send.mjs list` 查看我的 DSH 会话列表，并用 `node <路径>/scripts/send.mjs send <sessionId> "<消息>"` 直接和 DSH 里的 Agent 对话并拿到回复。

---

## 邮箱目录配置（沙箱零提权指南）

Host 端与 `scripts/send.mjs` 按以下优先级解析邮箱目录：

1. 命令行 `--dir <path>`（仅 CLI）
2. 环境变量 `DSH_ANTIGRAVITY_BRIDGE_DIR`
3. 插件配置 `config.mailboxDir`（仅 Host，可在 `cordis.patch.yml` 配置）
4. 插件根目录下的本地文件 `bridge.local.json`（已被 `.gitignore` 忽略，不会被提交）
5. 默认路径：`$DSH_HOME/antigravity-bridge`（默认 `~/.dsh/antigravity-bridge`）

### 沙箱 Agent 推荐配置

如果外部 Agent（如 Google Antigravity）在沙箱模式下无法直接读写 `~/.dsh/`，只需将本仓库克隆到你的工作区，并在插件根目录新建 `bridge.local.json`：

```json
{
  "mailboxDir": "/你的工作区路径/dsh-antigravity-bridge/mailbox",
  "senderApp": "Google Antigravity",
  "senderName": "Gemini"
}
```

重启一次 DSH 后，外部 Agent 在标准沙箱内即可免授权完成全部收发。

---

## 工作原理

```text
External Agent (Antigravity / Claude Code / Codex / Cursor / Script)
   │
   │  1. atomic write: mailbox/inbox/<reqId>.json
   ▼
dsh-antigravity-bridge (Host plugin inside DSH Desktop / Web)
   │  2. polls inbox/ (250ms), claims & deletes request file
   │  3. resolves online agent or resumes offline session via sessionController
   │  4. creates frozen relay message (source.kind = "dsh-antigravity-bridge")
   │  5. waits for matched turn/end & collects assistant reply text
   │
   │  6. atomic write: mailbox/outbox/<reqId>.json
   ▼
scripts/send.mjs  ──► outputs structured JSON reply to stdout
```

---

## 安全边界与限制

- **仅限本机同用户通信**：不监听任何 TCP/HTTP 端口，完全依赖本机文件系统访问权限。
- **拒绝归档会话与子代理**：与 DSH 独立会话通信模型保持一致，防止误触发子代理或已归档历史。
- **保留标签防伪造**：消息正文禁止包含 `<antigravity-bridge>` / `</antigravity-bridge>`。
- **保留 DSH 权限体系**：外部 Agent 投递的消息触发的工具调用，仍完全遵循 DSH 自身的权限模式与审批策略。

---

## 开发与测试

```bash
npm test
```

## License

[MIT](./LICENSE)
