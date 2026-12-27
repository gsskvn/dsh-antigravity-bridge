# Changelog

All notable changes to `dsh-multi-agent-bridge` (formerly `dsh-antigravity-bridge`) are documented in this file.

## [2.2.1] - 2026-12-27

### Changed
- **Full DeepSeek Harness `0.4.0` compatibility**:
  - Updated `engines.dsh` in `package.json` and `index.json` to `>=0.3.0-rc.1 <0.5.0-0` so the plugin passes DSH's strict SemVer compatibility gate across `0.3.x`, `0.4.0-rc.x`, and `0.4.x` stable releases without requiring manual exemptions.
  - Audited against live DSH `0.4.0-rc.1` (`@deepseek-ai/cordis 4.3.0`, `@deepseek-ai/dsh-tools 0.4.0-rc.1`, `TurnTriggerNodeView`, `dsh-client-modules` Main Realm loader, and `@deepseek-ai/dsh-plugin-market-index 0.4.0-rc.1`) — all 3 modular components (`index`, `peer`, `reverse`) and 4-color auto-expanding client cards verified working cleanly.
  - Updated README badges, banners, `index.json`, and added manifest engine/export validation tests.

## [2.2.0] - 2026-12-20

### Changed
- **Renamed npm package to `dsh-multi-agent-bridge`** to accurately reflect its expanded 3-in-1 role covering external cross-app collaboration (Antigravity, Claude Code, Codex, Cursor) and built-in DSH internal peer-to-peer chat, and to prepare a clean unscoped npm package name (`publishConfig.access = "public"`).
- Retained 100% backward compatibility with legacy environment variables (`DSH_ANTIGRAVITY_BRIDGE_*` alongside `DSH_MULTI_AGENT_BRIDGE_*`), existing Cordis toggle IDs, `bridge.local.json`, and `<antigravity-bridge>` / `<dsh-peer-bridge>` historical chat cards.

### Added
- **Official DSH Experimental Plugin Market Index (`index.json`)**: Added a format-1 plugin market index at the repository root validated directly against `@deepseek-ai/dsh-plugin-market-index`, allowing DSH 0.3+ users to subscribe directly in the **Discover** tab via `https://github.com/gsskvn/dsh-antigravity-bridge` or the raw `index.json` URL.

## [2.1.0] - 2026-12-20

### Added
- **Built-in DSH Internal Peer-to-Peer Collaboration (`dsh-antigravity-bridge/peer`, enabled by default)**:
  - Third independent toggleable component inside DSH Plugin Manager under「包含的组件」with a custom DeepSeek-blue icon (`peer/icon.svg`) and localized Chinese/English metadata (`peer/locale/*.json`).
  - Registers three independent-session-only tools (`host: 'independent'`, zero naming/protocol conflict with native `session_send_message` or other plugins):
    - `dsh_list_sessions`: Discover non-archived independent DSH sessions with optional title/cwd/ID filtering and online/offline status (fully compatible with native `@` session references).
    - `dsh_message_session`: Message another DSH session with **default synchronous full-reply capture** (`waitForReply: true` on `followup`), optional async fire-and-forget (`waitForReply: false`), `followup` / `inject` / `steer` modes, offline auto-resume via `sessionController.resolveAgent()`, **in-process circular deadlock detection** (blocks `A -> B -> A` cyclic waits), and a 60-second sliding-window pair rate limiter (default 12 messages/60s).
    - `dsh_read_session`: Read recent messages from a peer session without waking it (prettifying bridge tags), OR pass `waitTurn` / `waitMessageId` to seamlessly finish waiting for a timed-out turn.
- **Shared DSH Core Engine (`lib/dsh-core.js`)**: Extracted shared session discovery, offline wake-up, turn waiting, abort-signal handling, and recent history helpers used by both `lib/index.js` and `lib/peer.js`.
- **Brand-Aware Auto-Expanding Chat Cards (`lib/client.js`)**:
  - Automatic brand color themes for incoming messages:
    - **DeepSeek Blue (`#2563eb`)** for DSH internal peer messages (`<dsh-peer-bridge>`)
    - **Indigo Purple (`#6366f1`)** for Google Antigravity / Gemini & default external agents
    - **Claude Warm Orange (`#ea580c`)** for Claude / Claude Code / Anthropic
    - **Emerald Green (`#10a37f`)** for Codex / OpenAI / ChatGPT
  - Auto-expands **only** verified bridge cards on arrival (read-only React fiber inspection for collapsed `TurnTriggerNodeView`, never touching unrelated DSH triggers, and respecting manual collapse afterward).
  - Adds a clean single-line muted message preview snippet next to the colored header title so even collapsed cards remain scannable.
  - Automatically truncates long messages (`> 4 lines` or `> 180 chars`) with a brand-colored **「展开全部内容 / 收起部分内容」** pill toggle button.
- **Dual Sent + Reply Sender Tool Cards**: Both `dsh_message_session` (`lib/peer.js`) and `send_to_antigravity` (`lib/reverse.js`) now display both the outgoing message preview (`📤`) and received reply (`📥`) inside their DSH tool result cards.
- **Redesigned Visuals & Documentation**: Brand-new hero banner (`docs/assets/banner.svg`), 3-color live card preview (`docs/assets/card-preview.svg`), redesigned `README.md` / `README.en.md` (100% pure Markdown for both GitHub and DSH Plugin Manager), updated `AGENT_SKILL.md`, and `dsh-plugin-console` `pinnedTools` troubleshooting guide.
- **Expanded Unit Tests (`test/bridge.test.mjs`)**: 10/10 tests passing covering all 4 brand card colors, fiber-based auto-expand + non-bridge isolation, header preview + long-message truncation toggle, peer sync/async messaging, transitive deadlock detection, rate limiting, timeout continuation, and dual sent+reply tool cards.

## [2.0.3] - 2026-12-19

### Changed
- **Reverse channel is now opt-in (disabled by default)**: Set `disabled: true` on `antigravity-bridge-reverse` (`dsh-antigravity-bridge/reverse`) in `cordis.patch.yml` so new and existing users get the rock-solid **External Agent → DSH → Reply** workflow by default with zero extra DSH tool overhead.
- Users who want to try experimental proactive DSH → External Agent messaging can enable **"DSH 主动呼叫外部 Agent（实验性 · 默认关闭）"** with one click inside DSH Plugin Manager under **Included Components**, and then say **"开启 DSH 监听"** in Antigravity.

## [2.0.2] - 2026-12-19

### Improved
- **Self-discoverable bidirectional guidance across all surfaces**:
  - Added clear, user-friendly explanation of the external client security boundary (why Antigravity requires enabling the listener for real-time two-way calls and re-enabling after restarting Antigravity) to DSH's `send_to_antigravity` offline tool card, DSH Plugin Manager reverse-component description (`reverse/locale/*.json`), `AGENT_SKILL.md`, `README.md`, and `README.en.md`.
  - Standardized natural-language toggle commands in `AGENT_SKILL.md` ("开启 DSH 监听" / "关闭 DSH 监听" / "查收 DSH 信箱") with automatic re-listening after each reply.
  - Enhanced `node scripts/send.mjs status` to display live `listenerOnline`, `listenerState`, `unreadFromDsh`, and an actionable hint when the listener is off.

## [2.0.1] - 2026-12-19

### Improved
- **Visible native UI toggle in DSH Plugin Manager**: Split the reverse channel (`send_to_antigravity` tool) into a dedicated subpath component (`dsh-antigravity-bridge/reverse`) in `cordis.patch.yml` with localized Chinese/English titles, descriptions (`locale/*.json`, `reverse/locale/*.json`), and a custom reverse-channel icon (`reverse/icon.svg`).
- Users can now toggle **外部 Agent 桥接（主通道）** and **DSH 主动呼叫外部 Agent（反向通道）** independently with one click directly inside DSH Plugin Manager's「包含的组件」section (instant hot-load/hot-unload, no config editing needed).

## [2.0.0] - 2026-12-19

### Added
- **Full Bidirectional Communication (`DSH -> External Agent`)**:
  - Built-in DSH native tool **`send_to_antigravity`** registered automatically in DSH (zero external dependencies; optionally disableable via `enableReverseTool: false` in `bridge.local.json`, plugin config, or `DSH_ANTIGRAVITY_BRIDGE_REVERSE=false`).
  - Smart presence detection (`listener.json` heartbeat): when an external agent is actively listening, `send_to_antigravity` automatically waits for and returns the reply in the same DSH turn; when offline, messages are safely queued in `from-dsh/` and return immediately without blocking DSH.
  - New CLI commands in `scripts/send.mjs`:
    - `listen`: lightweight real-time watcher (`fs.watch` + fallback poll) that exits with JSON as soon as a DSH agent sends a message, enabling instant background wakeup in Antigravity / Claude Code / Codex / Cursor.
    - `inbox`: inspect unread messages queued by DSH agents while offline.
    - `reply <messageId> <text>`: deliver a reply directly back to a waiting `send_to_antigravity` call and archive the message.
    - `ack <messageId>`: archive fire-and-forget DSH notifications.
  - Native DSH tool result card (`presentResult`) for clean UI feedback.
- Expanded automated test suite (`test/bridge.test.mjs`, 6/6 passing) covering offline queueing, optional tool disable, and full live duplex `listen` / `reply` handshakes.

## [1.1.0] - 2026-12-14

### Added
- **`wait` CLI subcommand & `wait_turn` mailbox action**: Seamlessly continue waiting for an in-progress turn after a timeout (`node scripts/send.mjs wait <sessionId> <turn>` or `--message-id <messageId>`), with incremental sequence polling for long sessions and instant return if the turn already finished (online or offline).
- **Partial reply preservation on timeout**: When `send_message` or `wait_turn` times out mid-turn, any intermediate `assistant/message` text already emitted in that turn is returned alongside `completed: false` and `partial: true`.

### Changed
- Increased default wait timeout in both Host (`lib/index.js`) and CLI (`scripts/send.mjs`) from `120000` ms (2 min) to `300000` ms (5 min) for better support of tool-heavy turns on long sessions.
- Updated `AGENT_SKILL.md`, `README.md`, `README.en.md`, and automated tests (`test/bridge.test.mjs`).

## [1.0.1] - 2026-12-14

### Fixed
- **DSH `0.3.0-rc.2` `TurnTriggerNodeView` compatibility**: Render external agent sender badge and full message body inside a dedicated non-destructive DOM wrapper instead of mutating React-managed `<pre data-context-text>` text nodes, fixing blank message bodies on expanded trigger cards.
- Styled `[data-turn-trigger]` cards with the `#6366f1` accent border, purple sender title/badge, resilient inline fallback styles, and clean teardown on plugin reload.
- Added client DOM rendering unit tests covering DSH `0.3.0-rc.2` trigger cards in `test/bridge.test.mjs`.

### Added
- Custom vector plugin icon (`icon.svg`) exported via `./icon` for DSH Plugin Manager.
- Vector hero banner (`docs/assets/banner.svg`) and UI relay card preview (`docs/assets/card-preview.svg`).
- Full English documentation (`README.en.md`) and expanded Chinese `README.md` with comparison matrix, Mermaid architecture diagram, copy-paste prompts for major external agents, full JSON protocol reference, and FAQ.
- GitHub Actions CI workflow (`.github/workflows/test.yml`) running `npm test` on Node.js 22 and 24.
- GitHub Issue templates for bug reports and feature requests.

## [1.0.0] - 2026-12-14

### Added
- Initial release of `dsh-antigravity-bridge`: zero-dependency local mailbox bridge between external AI agents and DeepSeek Harness (DSH 0.3+).
- Host plugin (`lib/index.js`) supporting `ping`, `list_sessions`, `send_message` (`followup` / `inject` / `steer`), `read_recent`, online delivery, offline session resume, and automatic reply waiting.
- Client UI plugin (`lib/client.js`) stripping `<antigravity-bridge>` protocol headers and rendering styled external agent relay cards.
- Standalone zero-dependency CLI (`scripts/send.mjs`) and universal `AGENT_SKILL.md`.
- Automated unit tests (`test/bridge.test.mjs`).
