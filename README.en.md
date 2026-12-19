![dsh-antigravity-bridge banner](https://raw.githubusercontent.com/gsskvn/dsh-antigravity-bridge/main/docs/assets/banner.svg)

# dsh-antigravity-bridge

[简体中文](./README.md) · **English**

[![Release](https://img.shields.io/github/v/release/gsskvn/dsh-antigravity-bridge?color=6366f1&label=Release)](https://github.com/gsskvn/dsh-antigravity-bridge/releases/latest) [![Tests](https://github.com/gsskvn/dsh-antigravity-bridge/actions/workflows/test.yml/badge.svg)](https://github.com/gsskvn/dsh-antigravity-bridge/actions/workflows/test.yml) ![DSH Version](https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.1-0ea5e9) ![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-22c55e) ![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-10b981) [![MIT License](https://img.shields.io/badge/License-MIT-blue)](./LICENSE)

> **Zero Dependencies · Zero Prerequisite Plugins · Zero Open Ports**  
> Connect external AI agents (**Google Antigravity, Claude Code, Codex, Cursor**, or local scripts) directly to live **DeepSeek Harness (DSH)** sessions.

---

## Overview

**`dsh-antigravity-bridge`** is a lightweight, zero-dependency plugin for **DeepSeek Harness (DSH 0.3+)** that lets external AI agents communicate directly with your running DSH Desktop / Web sessions:

- **Zero prerequisite plugins** — does not require any third-party plugins or npm packages; uses only Node.js built-ins and official DSH services.
- **Zero open network ports** — uses an atomic local file mailbox (`inbox/` + `outbox/`), avoiding firewall prompts, port conflicts, and localhost HTTP exposure.
- **Authentic external agent identity** — persists messages with `source.kind = "dsh-antigravity-bridge"` and `form = "relay"` (never spoofing human `user` input), rendered in DSH UI as a styled **`🔗 来自 <App> · <Sender>:`** card.
- **Online delivery & offline session resume** — delivers immediately to active agents or resumes offline sessions via DSH's public `sessionController.resolveAgent()`, then waits for `turn/end` and returns the full assistant reply automatically.
- **Sandbox-friendly** — configure `bridge.local.json` or `DSH_ANTIGRAVITY_BRIDGE_DIR` inside your agent's workspace so sandboxed agents can talk to DSH without privilege escalation.

![DSH External Agent Relay Card Preview](https://raw.githubusercontent.com/gsskvn/dsh-antigravity-bridge/main/docs/assets/card-preview.svg)

---

## Ecosystem Fit

Different communication tools in the DSH ecosystem complement each other:

| Scenario | Recommended Tool | Notes |
|---|---|---|
| **Session-to-session messaging inside DSH** | Built-in `session_send_message` or `dsh-agent-message` | Purpose-built for in-process DSH sessions with native `@session` navigation and delivery receipts |
| **One-shot automation / CI scripts** | `dsh --profile headless` / `sdk` / `acp` | Lightweight non-UI runners for batch tasks and SDK integrations |
| **External AI apps ↔ live DSH Desktop / Web sessions** | **`dsh-antigravity-bridge` (this plugin)** | Cross-app bridge letting Antigravity, Claude Code, Codex, or Cursor message running DSH sessions and receive replies |

---

## Requirements

- **DeepSeek Harness (DSH)**: `>=0.3.0-rc.1 <0.4.0` (Desktop or Web profile)
- **Node.js**: `>= 18.0.0`
- **Third-party plugins**: None

---

## Quick Install

```bash
# Desktop profile
dsh plugin --profile desktop add github:gsskvn/dsh-antigravity-bridge

# Web profile
dsh plugin --profile web add github:gsskvn/dsh-antigravity-bridge
```

Or clone locally (recommended if you want to place the mailbox inside a sandboxed workspace):

```bash
git clone https://github.com/gsskvn/dsh-antigravity-bridge.git
dsh plugin --profile desktop add "file:/absolute/path/to/dsh-antigravity-bridge"
```

Fully quit and restart **DSH Desktop / Web** after installation.

---

## Usage

```bash
# Verify connectivity
node scripts/send.mjs ping

# List active (non-archived, non-subagent) DSH sessions
node scripts/send.mjs list

# Send a message and wait for the full reply
node scripts/send.mjs send <sessionId> "Please review the latest test results." \
  --from "Google Antigravity" \
  --sender "Gemini"

# Fire-and-forget without waiting
node scripts/send.mjs send <sessionId> "Build finished." --no-wait

# Continue waiting for an in-progress turn after a timeout (or by --message-id)
node scripts/send.mjs wait <sessionId> <turn> --timeout 300000

# Read recent messages without triggering a new turn
node scripts/send.mjs recent <sessionId> --limit 10

# Bidirectional mode: listen for proactive messages from DSH agents (`send_to_antigravity` tool)
node scripts/send.mjs listen --from "Google Antigravity" --sender "Gemini"

# Reply back to a waiting DSH agent tool call (or check offline unread messages with `inbox`)
node scripts/send.mjs reply <messageId> "Looks good, patch applied!"
node scripts/send.mjs inbox
```

> **Two-Way Real-Time Listening Note**
>
> Due to client security boundaries, Google Antigravity does not allow DSH or external plugins to inject messages directly into an idle conversation.
> - **Default mode**: External Agent → DSH (`send`) with automatic replies from DSH works anytime without enabling a listener. Proactive messages from DSH are safely queued in the unread inbox (`from-dsh/`) without blocking DSH.
> - **Real-time two-way mode**: Tell your external agent **"Start DSH listener"** (or run `node scripts/send.mjs listen`). Once enabled, DSH's `send_to_antigravity` tool wakes your active chat in real time and receives your reply in the same turn.
> - **After restarting Antigravity**: The background listener stops when Antigravity closes, so simply say **"Start DSH listener"** once again after restarting Antigravity to reconnect real-time two-way calls.
>
> **Visible native UI toggle**: Inside DSH Plugin Manager under **Included Components**, `dsh-antigravity-bridge` exposes two independent toggles — **Antigravity Bridge (Main Channel)** and **DSH Proactive Callout (`send_to_antigravity`)**. Toggle the reverse component off anytime in the UI to hot-unload `send_to_antigravity` and return to strict one-way mode (or set `"enableReverseTool": false` in `bridge.local.json`).

See [AGENT_SKILL.md](./AGENT_SKILL.md) for a drop-in instruction guide you can give to Antigravity, Claude Code, Codex, or Cursor.

---

## Mailbox Directory Resolution

Both the Host plugin and `scripts/send.mjs` resolve the mailbox directory in this order:

1. `--dir <path>` CLI flag
2. `DSH_ANTIGRAVITY_BRIDGE_DIR` environment variable
3. `config.mailboxDir` in DSH plugin config (Host only)
4. Untracked `bridge.local.json` in the plugin root (gitignored)
5. Default: `$DSH_HOME/antigravity-bridge` (`~/.dsh/antigravity-bridge`)

---

## Architecture

```mermaid
sequenceDiagram
    participant Ext as External Agent / CLI
    participant MB as Local Mailbox (inbox / outbox)
    participant Host as dsh-antigravity-bridge (DSH Host)
    participant DSH as Target DSH Session & UI

    Ext->>MB: 1. atomic write inbox/<reqId>.json
    Host->>MB: 2. poll & claim request (250ms)
    Host->>DSH: 3. get live agent or resolveAgent()
    Host->>DSH: 4. followup(frozenRelayMessage)
    DSH-->>Host: 5. await matched turn/end
    Host->>MB: 6. atomic write outbox/<reqId>.json
    Ext->>MB: 7. read & return JSON reply
```

---

## Testing

```bash
npm test
```

## License

[MIT](./LICENSE)
