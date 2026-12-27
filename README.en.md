![dsh-antigravity-bridge banner](https://raw.githubusercontent.com/gsskvn/dsh-antigravity-bridge/main/docs/assets/banner.svg)

# dsh-multi-agent-bridge

[简体中文](./README.md) · **English**

> Formerly `dsh-antigravity-bridge` (GitHub repo URL, legacy env vars, local mailbox, and historical chat cards remain 100% backward-compatible).

[![Release](https://img.shields.io/github/v/release/gsskvn/dsh-antigravity-bridge?color=6366f1&label=Release)](https://github.com/gsskvn/dsh-antigravity-bridge/releases/latest) [![Tests](https://img.shields.io/github/actions/workflow/status/gsskvn/dsh-antigravity-bridge/test.yml?label=Tests)](https://github.com/gsskvn/dsh-antigravity-bridge/actions/workflows/test.yml) ![Components](https://img.shields.io/badge/Components-3%20Modular-2563eb) ![DSH Version](https://img.shields.io/badge/DSH-0.3%20%7C%200.4-0ea5e9) ![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-22c55e) ![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-10b981) [![MIT License](https://img.shields.io/badge/License-MIT-blue)](./LICENSE)

> **Zero Dependencies · Zero Prerequisite Plugins · Zero Open Ports · 3-in-1 Modular Multi-Agent Hub**  
> Connect external AI agents (**Google Antigravity, Claude Code, Codex, Cursor**) with live **DeepSeek Harness (DSH)** sessions **and** let DSH sessions collaborate directly with each other—complete with synchronous full-reply capture, deadlock protection, and brand-colored auto-expanding chat cards.

---

## 3 Independent Toggleable Components

Inside DSH Plugin Manager → **Included Components**, each capability ships as an independent module with its own icon and one-click toggle:

| Component | Entrypoint | Default | What It Does |
|---|---|---|---|
| **External Agent Bridge (Main)** | `dsh-multi-agent-bridge` | **ON** | Lets Antigravity, Claude Code, Codex, Cursor, or local scripts message live/offline DSH sessions and receive full replies |
| **DSH Internal Peer Chat** | `dsh-multi-agent-bridge/peer` | **ON** | Lets independent DSH sessions discover each other, chat with **synchronous full-reply capture** or async handoff, auto-resume offline peers, prevent deadlocks, and inspect recent history |
| **DSH Proactive Callout** | `dsh-multi-agent-bridge/reverse` | **OFF** | Opt-in component registering `send_to_antigravity` so DSH sessions can proactively call out to an actively listening external agent (or queue to offline inbox) |

---

## Brand-Aware Auto-Expanding Cards

![DSH Brand-Aware Auto-Expanding Bridge Cards Preview](https://raw.githubusercontent.com/gsskvn/dsh-antigravity-bridge/main/docs/assets/card-preview.svg)

The non-destructive client UI (`lib/client.js`) automatically renders distinct brand themes for DSH `0.3.x / 0.4.x`:

- 🔵 **DeepSeek Blue (`#2563eb`)** — DSH internal peer-to-peer messages (`💬 来自 DSH 会话 · <Title>`)
- 🟣 **Indigo Purple (`#6366f1`)** — Google Antigravity / Gemini & default external agents
- 🟠 **Claude Warm Orange (`#ea580c`)** — Claude / Claude Code / Anthropic (auto-detected)
- 🟢 **Emerald Green (`#10a37f`)** — Codex / OpenAI / ChatGPT (auto-detected)

Additional UI refinements:
- **Auto-expands bridge cards only**: Automatically opens incoming bridge cards so you immediately see the chat box without ever touching unrelated DSH triggers, and respects manual collapse afterward.
- **Header single-line preview**: Displays a muted one-line message snippet right next to the colored sender title so even collapsed cards stay scannable.
- **Smart long-message truncation**: Truncates messages longer than 4 lines or 180 characters with a brand-colored **Expand / Collapse** pill button.
- **Dual Sent + Reply tool cards**: Sender-side tool result cards for both `dsh_message_session` and `send_to_antigravity` show both the outgoing prompt (`📤`) and incoming reply (`📥`).

---

## Requirements

- **DeepSeek Harness (DSH)**: `>=0.3.0-rc.1 <0.5.0-0` (verified on `0.3.x` and `0.4.0-rc.1` Desktop / Web profiles)
- **Node.js**: `>= 18.0.0`
- **Third-party plugins / npm deps**: None

---

## Quick Install

### Option 1: Install via CLI from GitHub

```bash
# Desktop profile
dsh plugin --profile desktop add github:gsskvn/dsh-antigravity-bridge

# Web profile
dsh plugin --profile web add github:gsskvn/dsh-antigravity-bridge
```

### Option 2: Subscribe in DSH Official Experimental Market (Discover Tab)

This repository includes a spec-validated DSH format-1 plugin index (`index.json`) at its root:
1. In DSH, open **Plugins → Experimental Plugins** and enable **Custom plugin indexes**.
2. Open the **Discover** tab → **Add index source**, and paste either:
   - Git index URL: `https://github.com/gsskvn/dsh-antigravity-bridge`
   - Direct JSON URL: `https://raw.githubusercontent.com/gsskvn/dsh-antigravity-bridge/main/index.json`

### Option 3: Local Clone (Sandbox Workspace)

```bash
git clone https://github.com/gsskvn/dsh-antigravity-bridge.git
dsh plugin --profile desktop add "file:/absolute/path/to/dsh-antigravity-bridge"
```

Fully quit and restart **DSH Desktop / Web** after installation.

---

## Feature 1: DSH Internal Peer Chat (ON by Default)

Registers three independent-session-only tools (automatically hidden from subagents, fully compatible with DSH's native `@` session reference, and zero tool-name overlap with `session_send_message` or `dsh-agent-message`):

| Tool | Purpose |
|---|---|
| `dsh_list_sessions` | Discover non-archived independent DSH sessions with optional title/cwd/ID `query` filter and live/offline status |
| `dsh_message_session` | Send a message to another DSH session. Defaults to **`waitForReply: true`** on `followup` (capturing the peer's full turn reply directly without needing the peer to call a tool back); supports `waitForReply: false` async handoff, `followup` / `inject` / `steer`, offline wake-up, **circular deadlock detection**, and 60s pair rate-limiting |
| `dsh_read_session` | Read the latest 8–30 messages from a peer session without waking it, OR pass `waitTurn` / `waitMessageId` to seamlessly finish waiting for a timed-out turn |

---

## Feature 2: External Agent → DSH Bridge (ON by Default)

```bash
# Check connectivity and component status
node scripts/send.mjs ping

# List active/offline independent DSH sessions
node scripts/send.mjs list

# Send from Google Antigravity (purple card) and wait for reply
node scripts/send.mjs send <sessionId> "Please review the latest test results." \
  --from "Google Antigravity" --sender "Gemini"

# Send from Claude Code (auto-styled orange card)
node scripts/send.mjs send <sessionId> "Please verify the refactored modules." \
  --from "Claude Code" --sender "Claude"

# Send from Codex (auto-styled green card)
node scripts/send.mjs send <sessionId> "Build is green; ready for verification." \
  --from "Codex" --sender "OpenAI Codex"

# Fire-and-forget or continue waiting after a timeout
node scripts/send.mjs send <sessionId> "Background task dispatched." --no-wait
node scripts/send.mjs wait <sessionId> <turn> --timeout 300000

# Read recent messages without triggering a turn
node scripts/send.mjs recent <sessionId> --limit 10
```

---

## Feature 3: Proactive DSH → External Callout (Experimental · OFF by Default)

Due to client security boundaries, external apps such as Google Antigravity do not allow external plugins to inject messages into an idle conversation. Therefore `dsh-antigravity-bridge/reverse` ships disabled by default.

To opt in for real-time two-way calls:
1. Open DSH Plugin Manager → **Included Components** → enable **DSH Proactive Callout (Experimental · Off by Default)**.
2. Tell your external agent **"Start DSH listener"** (or run `node scripts/send.mjs listen --timeout 0`).
3. Re-enable the listener once after restarting Antigravity; messages sent while offline queue safely in `from-dsh/` and can be fetched anytime via `node scripts/send.mjs inbox`.

```bash
node scripts/send.mjs listen --timeout 0 --from "Google Antigravity" --sender "Gemini"
node scripts/send.mjs reply <messageId> "Looks good, patch applied!"
node scripts/send.mjs inbox
```

See [AGENT_SKILL.md](./AGENT_SKILL.md) for a drop-in prompt guide for Antigravity, Claude Code, Codex, and Cursor.

---

## Mailbox Directory Resolution

Both Host and CLI resolve the mailbox path in this order:

1. `--dir <path>` CLI flag
2. `DSH_MULTI_AGENT_BRIDGE_DIR` (or legacy `DSH_ANTIGRAVITY_BRIDGE_DIR`) environment variable
3. `config.mailboxDir` in DSH plugin config (Host only)
4. Untracked `bridge.local.json` in the plugin root (gitignored)
5. Default: `$DSH_HOME/antigravity-bridge` (`~/.dsh/antigravity-bridge`)

---

## Troubleshooting Note (`dsh-plugin-console`)

If you use `dsh-plugin-console` and see `unable to update the active tool set` after switching away from an older cross-session plugin, check `~/.dsh/plugin-console/tool-governance.json` and remove any obsolete tool names from `pinnedTools` (either clear to `[]` or pin `["dsh_list_sessions", "dsh_message_session", "dsh_read_session"]`), then reload/restart DSH.

---

## Testing

```bash
npm test
```

## License

[MIT](./LICENSE)
