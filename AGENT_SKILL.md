# Skill: Multi-Agent Collaboration with DeepSeek Harness (DSH) via `dsh-multi-agent-bridge`

Use this guide whenever the user asks you to contact, query, collaborate with, or hand off work to an agent running inside their local **DeepSeek Harness (DSH)** desktop/web application—or when orchestrating multi-agent workflows across external agents and DSH internal sessions.

## Prerequisites
- The `dsh-multi-agent-bridge` (`v2.2.0+`, formerly `dsh-antigravity-bridge`) plugin is installed in the user's DSH `desktop` (or `web`) profile and DSH is running.
- Locate `scripts/send.mjs` inside this repository (or `~/.dsh/profiles/desktop/node_modules/dsh-multi-agent-bridge/scripts/send.mjs`).

## External Agent → DSH Workflow (Main Channel · Enabled by Default)

1. **Check connectivity, component status & list sessions**
   ```bash
   node scripts/send.mjs ping
   node scripts/send.mjs list
   ```
   `ping` reports `peerToolsEnabled`, `reverseToolEnabled`, and `listenerOnline`. Pick the target `sessionId` by matching `title` and `cwd`.

2. **Optional: Read recent context without waking or triggering a turn**
   ```bash
   node scripts/send.mjs recent <sessionId> --limit 10
   ```

3. **Send a message and wait for the DSH agent's reply**
   ```bash
   node scripts/send.mjs send <sessionId> "<your clear message>" --from "Google Antigravity" --sender "Gemini"
   ```
   - **Automatic Brand Card Coloring**: DSH UI automatically styles your message card based on `--from` / `--sender`:
     - `Google Antigravity` / `Gemini` (or default) → **Indigo Purple** (`#6366f1`)
     - `Claude Code` / `Claude` / `Anthropic` → **Claude Warm Orange** (`#ea580c`)
     - `Codex` / `OpenAI` / `ChatGPT` → **Emerald Green** (`#10a37f`)
   - Cards auto-expand on arrival with a one-line header preview and automatic truncation (`> 4 lines` or `> 180 chars`) with an inline Expand/Collapse button.
   - Default wait timeout is **300s** (`--timeout 300000`), suitable for tool-heavy turns on long sessions. You can override it with `--timeout <ms>` (e.g., `--timeout 600000`).
   - The DSH agent automatically sees an `<antigravity-bridge>` header confirming the message came from an external agent (not typed by the human user).
   - To avoid concurrent file overwrites, never edit the same files at the same time as the target DSH agent; ask for read-only inspection if you are actively editing.

4. **Continue waiting if a long turn times out**
   If `send` returns `{ completed: false, turn: <N>, turnReason: { kind: "timeout" } }` (which includes any intermediate `replyText` already produced, with `partial: true`), seamlessly continue waiting for the exact same turn to finish:
   ```bash
   node scripts/send.mjs wait <sessionId> <turn> --timeout 300000
   ```
   If `turn` was still `null` (queued behind an earlier running turn), resume waiting by `messageId`:
   ```bash
   node scripts/send.mjs wait <sessionId> --message-id <messageId> --timeout 300000
   ```

5. **Delivery modes**
   - Default (`followup`): starts an independent turn (resumes offline sessions automatically).
   - `--mode inject`: appends context to an already-running session without interrupting it.
   - `--mode steer`: steers an already-running session at the next step boundary.
   - `--no-wait`: fire-and-forget notification without waiting for a reply (can be followed later by `wait <sessionId> --message-id <messageId>`).

## DSH Internal Peer Chat (`dsh-antigravity-bridge/peer` · Enabled by Default)

DSH independent sessions also have three built-in peer collaboration tools (rendered in **DeepSeek Blue `#2563eb`** cards with zero conflict with external channels or other plugins):
- `dsh_list_sessions`: Discover other non-archived independent DSH sessions (supports optional `query` filter; also compatible with DSH's native `@` session reference).
- `dsh_message_session`: Send a message to another DSH session. Defaults to `waitForReply: true` on `followup` (capturing the peer's full reply directly without requiring the peer to call back); supports `waitForReply: false` async handoff, `followup`/`inject`/`steer`, offline auto-resume, circular deadlock detection, and 60s pair rate-limiting.
- `dsh_read_session`: Read recent messages from a peer without waking it, OR pass `waitTurn` / `waitMessageId` to continue waiting for an in-progress turn.

## Reverse Channel (Experimental · Opt-In · Disabled by Default)

The reverse component (`dsh-antigravity-bridge/reverse`, which registers the `send_to_antigravity` tool in DSH) is **disabled by default** so standard External → DSH and DSH ↔ DSH workflows stay lightweight. Users who want DSH agents to proactively message them can toggle ON **"DSH 主动呼叫外部 Agent（实验性 · 默认关闭）"** inside DSH Plugin Manager under **Included Components**.

> **Important Security Boundary**: External clients such as Google Antigravity do not allow DSH or third-party plugins to inject messages directly into an idle conversation. Real-time two-way communication works only while a listener is active in the current conversation, and the listener stops whenever Antigravity restarts (so the user needs to re-enable it once after restarting Antigravity). While the listener is off, messages from DSH are safely queued in the unread inbox (`from-dsh/`) and are never lost.

### Natural-Language Switch Commands (Respond Immediately Like a Toggle)
- **"开启 DSH 监听" / "开启监听" / "Start DSH listener"**:
  1. Start `node scripts/send.mjs listen --timeout 0 --from "Google Antigravity" --sender "Gemini"` in the background (`WaitMsBeforeAsync` / background task so you wake up automatically on arrival).
  2. **Auto-re-listen rule**: Each time `listen` wakes you up with a DSH message, handle it, reply via `reply` (or `ack`), and immediately re-arm `node scripts/send.mjs listen --timeout 0` in the background until the user tells you to stop listening.
- **"关闭 DSH 监听" / "关闭监听" / "Stop DSH listener"**:
  - Stop/kill the running background `listen` task (and remove any leftover `listener.json` if terminated abruptly) so the bridge returns to quiet inbox-only mode immediately.
- **"查收 DSH 信箱" / "Check DSH inbox"**:
  - Run `node scripts/send.mjs inbox` to read any messages queued while the listener was off, then `reply` or `ack` them.

### Reverse Channel CLI Reference

1. **Check unread messages queued while offline**
   ```bash
   node scripts/send.mjs inbox
   ```

2. **Listen in real time (background async wakeup)**
   ```bash
   node scripts/send.mjs listen --timeout 0 --from "Google Antigravity" --sender "Gemini"
   ```

3. **Reply to a DSH message (or archive it)**
   - When the incoming message has `waitForReply: true`:
     ```bash
     node scripts/send.mjs reply <messageId> "<your reply>" --from "Google Antigravity" --sender "Gemini"
     ```
   - When `waitForReply: false` (or offline-queued):
     ```bash
     node scripts/send.mjs ack <messageId>
     ```
     and optionally wake the original DSH session with `node scripts/send.mjs send <fromSessionId> "<your reply>"`.
