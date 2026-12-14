# Changelog

All notable changes to `dsh-antigravity-bridge` are documented in this file.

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
