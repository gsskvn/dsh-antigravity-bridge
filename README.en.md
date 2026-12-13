<div align="center">

<img src="./docs/assets/banner.svg" alt="dsh-antigravity-bridge banner" width="100%" />

<h1>dsh-antigravity-bridge</h1>

<p>
  <strong>Zero Dependencies · Zero Prerequisite Plugins · Zero Open Ports</strong><br />
  Connect external AI agents (<strong>Google Antigravity, Claude Code, Codex, Cursor</strong>, or local scripts) directly to live <strong>DeepSeek Harness (DSH)</strong> sessions.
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
  <a href="./README.md">简体中文</a> · <strong>English</strong>
</p>

</div>

---

## Overview

**`dsh-antigravity-bridge`** is a lightweight, zero-dependency plugin for **DeepSeek Harness (DSH 0.3+)** that lets external AI agents communicate directly with your running DSH Desktop / Web sessions:

- **Zero prerequisite plugins** — does not require `dsh-agent-message`, `@muou000/dsh-antigravity`, or any third-party npm packages.
- **Zero open network ports** — uses an atomic local file mailbox (`inbox/` + `outbox/`), avoiding firewall prompts, port conflicts, and localhost SSRF/CORS risks.
- **Authentic external agent identity** — persists messages with `source.kind = "dsh-antigravity-bridge"` and `form = "relay"` (never spoofing human `user` input), rendered in DSH UI as a styled **`🔗 来自 <App> · <Sender>:`** card.
- **Online delivery & offline session resume** — delivers immediately to active agents or resumes offline sessions via DSH's public `sessionController.resolveAgent()`, then waits for `turn/end` and returns the full assistant reply automatically.
- **Sandbox-friendly** — configure `bridge.local.json` or `DSH_ANTIGRAVITY_BRIDGE_DIR` inside your agent's workspace so sandboxed agents can talk to DSH without privilege escalation.

<div align="center">
  <img src="./docs/assets/card-preview.svg" alt="DSH External Agent Relay Card Preview" width="88%" />
</div>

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

# Read recent messages without triggering a new turn
node scripts/send.mjs recent <sessionId> --limit 10
```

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
